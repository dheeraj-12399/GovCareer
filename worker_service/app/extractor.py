import hashlib
import io
import json
import time
from typing import Any
from urllib.parse import urljoin, urlparse
from urllib.robotparser import RobotFileParser

import httpx
from bs4 import BeautifulSoup
from google import genai
from google.genai import types
from pypdf import PdfReader

from .config import settings
from .security import is_safe_public_url

USER_AGENT = "GovCareer-BackgroundWorker/2.0 (+https://govcareer.in)"
_ROBOTS_CACHE: dict[str, tuple[float, RobotFileParser | None, str]] = {}
_DOMAIN_LAST_HIT: dict[str, float] = {}
MIN_DOMAIN_INTERVAL_SECONDS = 1.0


def _throttle_domain(host: str) -> None:
    now = time.monotonic()
    last = _DOMAIN_LAST_HIT.get(host, 0.0)
    elapsed = now - last
    if elapsed < MIN_DOMAIN_INTERVAL_SECONDS:
        time.sleep(MIN_DOMAIN_INTERVAL_SECONDS - elapsed)
    _DOMAIN_LAST_HIT[host] = time.monotonic()


def check_robots_txt(url: str) -> tuple[bool, str, str]:
    """Check robots.txt respectfully using stdlib RobotFileParser. Returns (allowed, status, note)."""
    parsed = urlparse(url)
    origin = f"{parsed.scheme}://{parsed.netloc}"
    now = time.monotonic()

    cached = _ROBOTS_CACHE.get(origin)
    if cached and cached[0] > now:
        rp, status = cached[1], cached[2]
        if rp is None:
            return True, status, f"robots.txt status: {status} (cached)."
        allowed = rp.can_fetch(USER_AGENT, url)
        return allowed, ("allowed" if allowed else "disallowed"), ("Permitted by robots.txt." if allowed else "Disallowed by robots.txt.")

    robots_url = f"{origin}/robots.txt"
    if not is_safe_public_url(robots_url):
        return False, "unreachable", "Blocked unsafe robots.txt host."

    try:
        with httpx.Client(timeout=6.0, follow_redirects=False, headers={"User-Agent": USER_AGENT}) as client:
            resp = client.get(robots_url)
        if resp.status_code in (404, 410):
            _ROBOTS_CACHE[origin] = (now + 1800, None, "missing")
            return True, "missing", f"No robots.txt published (HTTP {resp.status_code})."
        if resp.status_code >= 400:
            _ROBOTS_CACHE[origin] = (now + 600, None, "unreachable")
            return True, "unreachable", f"robots.txt returned HTTP {resp.status_code}."
        rp = RobotFileParser()
        rp.set_url(robots_url)
        rp.parse(resp.text[:64_000].splitlines())
        _ROBOTS_CACHE[origin] = (now + 1800, rp, "allowed")
        allowed = rp.can_fetch(USER_AGENT, url)
        return allowed, ("allowed" if allowed else "disallowed"), ("Permitted by robots.txt." if allowed else "Disallowed by robots.txt.")
    except Exception as exc:
        _ROBOTS_CACHE[origin] = (now + 300, None, "unreachable")
        return True, "unreachable", f"robots.txt unavailable: {str(exc)[:120]}"


def _discover_same_host_pdfs(soup: BeautifulSoup, base_url: str) -> list[dict[str, str]]:
    """Extract up to 25 deduplicated same-host/subdomain public PDF notification links."""
    base_host = (urlparse(base_url).hostname or "").lower().removeprefix("www.")
    seen: set[str] = set()
    found: list[dict[str, str]] = []

    for anchor in soup.find_all("a", href=True):
        if len(found) >= 25:
            break
        raw_href = str(anchor["href"]).strip()
        if not raw_href or raw_href.lower().startswith(("javascript:", "mailto:", "#")):
            continue
        full_url = urljoin(base_url, raw_href)
        parsed = urlparse(full_url)
        if parsed.scheme not in ("http", "https"):
            continue
        if not (parsed.path.lower().endswith(".pdf") or ".pdf?" in full_url.lower()):
            continue
        resolved_host = (parsed.hostname or "").lower().removeprefix("www.")
        if not (resolved_host == base_host or resolved_host.endswith(f".{base_host}")):
            continue
        if full_url in seen:
            continue
        seen.add(full_url)
        label = " ".join(anchor.get_text(" ").split()) or parsed.path.rsplit("/", 1)[-1] or "Official PDF"
        found.append({"url": full_url[:500], "label": label[:200]})
    return found


def fetch_and_parse_source(
    url: str,
    etag: str = "",
    last_modified: str = "",
    respect_robots: bool = True,
) -> dict[str, Any]:
    """Download HTML or PDF safely (robots-checked, conditional ETag/Last-Modified, PDF discovery, SSRF-guarded)."""
    if not is_safe_public_url(url):
        raise ValueError("Blocked URL: only public http(s) recruitment portals are allowed.")

    if respect_robots:
        allowed, robots_status, robots_note = check_robots_txt(url)
        if not allowed:
            return {
                "http_status": 0,
                "content_type": "",
                "bytes_fetched": 0,
                "text": "",
                "content_hash": "",
                "redirect_location": "",
                "etag": etag,
                "last_modified": last_modified,
                "not_modified": False,
                "robots_status": robots_status,
                "robots_note": robots_note,
                "discovered_pdfs": [],
            }
    else:
        robots_status, robots_note = "unchecked", ""

    host = (urlparse(url).hostname or "").lower()
    _throttle_domain(host)

    headers = {"User-Agent": USER_AGENT}
    if etag.strip():
        headers["If-None-Match"] = etag.strip()
    if last_modified.strip():
        headers["If-Modified-Since"] = last_modified.strip()

    with httpx.Client(timeout=20.0, follow_redirects=False, headers=headers) as client:
        resp = client.get(url)

    content_type = resp.headers.get("content-type", "").split(";")[0].strip().lower()
    resp_etag = resp.headers.get("etag", etag)
    resp_last_mod = resp.headers.get("last-modified", last_modified)

    if resp.status_code == 304:
        return {
            "http_status": 304,
            "content_type": content_type or "text/html",
            "bytes_fetched": 0,
            "text": "",
            "content_hash": "",
            "redirect_location": "",
            "etag": resp_etag,
            "last_modified": resp_last_mod,
            "not_modified": True,
            "robots_status": robots_status,
            "robots_note": robots_note,
            "discovered_pdfs": [],
        }

    if 300 <= resp.status_code < 400:
        location = resp.headers.get("location", "")
        return {
            "http_status": resp.status_code,
            "content_type": content_type or "redirect",
            "bytes_fetched": 0,
            "text": "",
            "content_hash": "",
            "redirect_location": location,
            "etag": resp_etag,
            "last_modified": resp_last_mod,
            "not_modified": False,
            "robots_status": robots_status,
            "robots_note": robots_note,
            "discovered_pdfs": [],
        }

    resp.raise_for_status()
    raw = resp.content[: settings.max_fetch_bytes]
    is_pdf = content_type == "application/pdf" or raw[:4] == b"%PDF"
    discovered_pdfs: list[dict[str, str]] = []

    if is_pdf:
        reader = PdfReader(io.BytesIO(raw))
        pages = [page.extract_text() or "" for page in reader.pages[:25]]
        text = "\n".join(pages).strip()
        final_type = "application/pdf"
    else:
        soup = BeautifulSoup(resp.text, "html.parser")
        discovered_pdfs = _discover_same_host_pdfs(soup, url)
        for tag in soup(["script", "style", "noscript", "svg", "nav", "footer"]):
            tag.decompose()
        text = " ".join(soup.get_text(separator=" ").split())
        final_type = content_type or "text/html"

    text = text[:22_000]
    content_hash = hashlib.sha256((text or str(len(raw))).encode("utf-8")).hexdigest()[:32]
    return {
        "http_status": resp.status_code,
        "content_type": final_type,
        "bytes_fetched": len(raw),
        "text": text,
        "content_hash": content_hash,
        "redirect_location": "",
        "etag": resp_etag,
        "last_modified": resp_last_mod,
        "not_modified": False,
        "robots_status": robots_status,
        "robots_note": robots_note,
        "discovered_pdfs": discovered_pdfs,
    }


def extract_draft_with_gemini(text: str, source_name: str, source_url: str) -> dict[str, Any] | None:
    """Use official google-genai SDK to extract factual recruitment fields only. Never invents vacancies."""
    if not settings.gemini_api_key or settings.gemini_api_key == "MY_GEMINI_API_KEY":
        return None
    if len(text.strip()) < 120:
        return None

    client = genai.Client(api_key=settings.gemini_api_key)
    prompt = (
        "You are a strict Indian career notification extractor for GovCareer. "
        "Extract ONLY facts explicitly present in the provided official text. "
        "NEVER invent vacancies, salaries, dates, or URLs. "
        "If no concrete recruitment/exam/admission/internship notice is present, return {\"no_vacancy\": true}.\n\n"
        f"Source: {source_name}\nSource URL: {source_url}\n\n"
        f"TEXT:\n{text[:22_000]}"
    )

    response = client.models.generate_content(
        model="gemini-2.5-flash",
        contents=prompt,
        config=types.GenerateContentConfig(response_mime_type="application/json"),
    )
    if not response.text:
        return None

    parsed = json.loads(response.text)
    if parsed.get("no_vacancy") is True:
        return None
    if not parsed.get("title") or not parsed.get("organisation"):
        return None
    return parsed
