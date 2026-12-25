import hmac
import ipaddress
import socket
from urllib.parse import urlparse

from fastapi import Header, HTTPException, status

from .config import settings


def is_safe_public_url(raw_url: str) -> bool:
    """Reject non-http(s) schemes and any private, loopback, or metadata IP addresses."""
    try:
        parsed = urlparse(raw_url)
    except Exception:
        return False

    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return False

    host = parsed.hostname.lower()
    if host in ("localhost", "127.0.0.1", "0.0.0.0", "::1", "metadata.google.internal"):
        return False
    if host.endswith(".local") or host.endswith(".internal"):
        return False

    try:
        infos = socket.getaddrinfo(host, None)
        for info in infos:
            ip_str = info[4][0]
            ip = ipaddress.ip_address(ip_str)
            if (
                ip.is_private
                or ip.is_loopback
                or ip.is_link_local
                or ip.is_multicast
                or ip.is_reserved
                or ip.is_unspecified
            ):
                return False
    except socket.gaierror:
        return True  # unreachable host will be recorded as a fetch failure
    return True


def verify_worker_secret(x_worker_secret: str | None = Header(default=None)) -> None:
    """Protect mutating admin/worker endpoints with constant-time shared secret verification."""
    expected = settings.govcareer_worker_secret.strip()
    if not expected:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="GOVCAREER_WORKER_SECRET is not configured on the worker service.",
        )
    if not x_worker_secret or not hmac.compare_digest(x_worker_secret, expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid worker secret.",
        )
