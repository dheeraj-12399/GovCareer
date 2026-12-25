import time
import uuid
from datetime import datetime, timedelta, timezone

from .celery_app import celery_app
from .extractor import extract_draft_with_gemini, fetch_and_parse_source
from .models import (
    CollectionRun,
    DiscoveredDocument,
    OpportunityRecord,
    OpportunityVersion,
    RecruitmentSource,
    SessionLocal,
    SourceHealthEvent,
)
from .notifications import dispatch_matching_fcm


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _normalize_key(title: str, org: str) -> str:
    clean = lambda s: " ".join("".join(c.lower() if c.isalnum() else " " for c in s).split())
    return f"{clean(org)}::{clean(title)}"


@celery_app.task(name="app.tasks.check_due_sources")
def check_due_sources() -> dict:
    """Enqueue collection tasks for every active source whose interval has elapsed."""
    db = SessionLocal()
    queued = 0
    try:
        now = _utcnow()
        sources = (
            db.query(RecruitmentSource)
            .filter(
                RecruitmentSource.active.is_(True),
                RecruitmentSource.auto_collect_enabled.is_(True),
                RecruitmentSource.compliance_mode != "manual_anti_bot",
            )
            .all()
        )
        for src in sources:
            if src.next_scheduled_at is None or src.next_scheduled_at <= now:
                collect_single_source.delay(src.id, "scheduled")
                queued += 1
        return {"queued_sources": queued, "checked_at": now.isoformat()}
    finally:
        db.close()


@celery_app.task(
    name="app.tasks.collect_single_source",
    bind=True,
    autoretry_for=(Exception,),
    retry_backoff=True,
    retry_backoff_max=600,
    max_retries=3,
)
def collect_single_source(self, source_id: str, trigger_type: str = "scheduled") -> dict:
    """Fetch a permitted recruitment HTML page or PDF with robots.txt, ETag/Last-Modified, PDF discovery, and Gemini draft queuing."""
    started = time.monotonic()
    db = SessionLocal()
    try:
        src = db.query(RecruitmentSource).filter(RecruitmentSource.id == source_id).first()
        if not src:
            return {"status": "missing_source", "source_id": source_id}

        now = _utcnow()
        prev_health = src.health_status
        target_url = src.recruitment_page_url or src.website_url
        try:
            result = fetch_and_parse_source(
                target_url,
                etag=src.etag or "",
                last_modified=src.last_modified or "",
                respect_robots=True,
            )
        except Exception as exc:
            src.health_status = "error"
            src.last_checked_at = now
            src.last_error = str(exc)[:300]
            src.consecutive_failures = (src.consecutive_failures or 0) + 1
            src.next_scheduled_at = now + timedelta(minutes=max(src.check_interval_minutes or 360, 15))
            db.add(
                SourceHealthEvent(
                    source_id=src.id,
                    event_type="failure",
                    http_status=None,
                    detail=str(exc)[:300],
                )
            )
            db.add(
                CollectionRun(
                    source_id=src.id,
                    trigger_type=trigger_type,
                    status="failed",
                    duration_ms=int((time.monotonic() - started) * 1000),
                    retry_count=self.request.retries,
                    error_message=str(exc)[:400],
                )
            )
            db.commit()
            if src.consecutive_failures >= 3:
                dispatch_matching_fcm(
                    opportunity_id="",
                    title=f"Source Alert: {src.name}",
                    body=f"Failed {src.consecutive_failures} consecutive checks: {str(exc)[:140]}",
                    category="Admin Alert",
                )
            raise

        src.last_checked_at = now
        src.last_http_status = result["http_status"]
        src.robots_status = result.get("robots_status", "unchecked")
        if result.get("etag"):
            src.etag = result["etag"][:256]
        if result.get("last_modified"):
            src.last_modified = result["last_modified"][:128]
        src.next_scheduled_at = now + timedelta(minutes=max(src.check_interval_minutes or 360, 15))

        if src.robots_status == "disallowed":
            src.health_status = "degraded"
            src.last_error = result.get("robots_note", "Disallowed by robots.txt")[:300]
            db.add(
                SourceHealthEvent(
                    source_id=src.id,
                    event_type="robots_blocked",
                    http_status=0,
                    detail=src.last_error,
                )
            )
            db.add(
                CollectionRun(
                    source_id=src.id,
                    trigger_type=trigger_type,
                    status="unchanged",
                    http_status=0,
                    duration_ms=int((time.monotonic() - started) * 1000),
                    retry_count=self.request.retries,
                    error_message=src.last_error,
                )
            )
            db.commit()
            return {"source_id": src.id, "status": "robots_blocked", "changed": False}

        if result.get("not_modified"):
            src.health_status = "healthy"
            src.last_successful_collection_at = now
            src.last_error = ""
            src.consecutive_failures = 0
            db.add(
                SourceHealthEvent(
                    source_id=src.id,
                    event_type="not_modified",
                    http_status=304,
                    detail="HTTP 304 Not Modified",
                )
            )
            db.add(
                CollectionRun(
                    source_id=src.id,
                    trigger_type=trigger_type,
                    status="unchanged",
                    http_status=304,
                    content_type=result["content_type"],
                    bytes_fetched=0,
                    content_hash=src.last_content_hash or "",
                    duration_ms=int((time.monotonic() - started) * 1000),
                    retry_count=self.request.retries,
                )
            )
            db.commit()
            return {"source_id": src.id, "status": "not_modified", "changed": False}

        # Persist newly discovered official PDF links
        discovered_count = 0
        for doc_info in result.get("discovered_pdfs", []):
            pdf_url = doc_info.get("url", "")
            if not pdf_url:
                continue
            exists = (
                db.query(DiscoveredDocument)
                .filter(DiscoveredDocument.source_id == src.id, DiscoveredDocument.document_url == pdf_url)
                .first()
            )
            if not exists:
                db.add(
                    DiscoveredDocument(
                        source_id=src.id,
                        document_url=pdf_url,
                        label=doc_info.get("label", "")[:200],
                        status="discovered",
                    )
                )
                discovered_count += 1

        new_hash = result["content_hash"]
        changed = bool(new_hash) and new_hash != (src.last_content_hash or "")
        detected_title = ""
        run_status = "unchanged"

        if changed:
            src.last_content_hash = new_hash
            run_status = "success"
            draft = extract_draft_with_gemini(result["text"], src.name, target_url)
            if draft:
                title = str(draft.get("title", "")).strip()[:200]
                org = str(draft.get("organisation", src.organisation)).strip()[:160]
                existing = (
                    db.query(OpportunityRecord)
                    .filter(OpportunityRecord.checksum == new_hash)
                    .first()
                )
                norm_target = _normalize_key(title, org)
                if not existing:
                    for item in db.query(OpportunityRecord).filter(OpportunityRecord.organisation == org).all():
                        if _normalize_key(item.title, item.organisation) == norm_target:
                            existing = item
                            break

                if existing:
                    prev_checksum = existing.checksum
                    existing.previous_checksum = prev_checksum
                    existing.checksum = new_hash
                    existing.version = (existing.version or 1) + 1
                    existing.updated_at = now
                    db.add(
                        OpportunityVersion(
                            opportunity_id=existing.id,
                            version=existing.version,
                            actor="celery-worker",
                            action="SOURCE_CONTENT_UPDATED",
                            note="Change detected on official source; awaiting human re-verification.",
                            snapshot_json=draft,
                        )
                    )
                    detected_title = f"[Updated] {title}"
                else:
                    opp_id = f"opp-{uuid.uuid4().hex[:16]}"
                    new_opp = OpportunityRecord(
                        id=opp_id,
                        title=title,
                        organisation=org,
                        sector=str(draft.get("sector", "government"))[:40],
                        category=str(draft.get("category", src.category))[:80],
                        states=draft.get("states") or [src.state or "All India"],
                        qualifications=draft.get("qualifications") or [],
                        skills=draft.get("skills") or [],
                        summary=str(draft.get("summary", ""))[:1800],
                        source_name=src.name,
                        source_url=target_url,
                        notification_url=str(draft.get("notificationUrl", target_url))[:500],
                        application_url=str(draft.get("applicationUrl", ""))[:500],
                        application_end_date=str(draft.get("applicationEndDate", ""))[:30],
                        checksum=new_hash,
                        # CRITICAL: Never auto-publish unverified AI extractions!
                        status="pending_verification",
                        is_verified=False,
                        version=1,
                    )
                    db.add(new_opp)
                    db.add(
                        OpportunityVersion(
                            opportunity_id=opp_id,
                            version=1,
                            actor="celery-worker",
                            action="DRAFT_DISCOVERED",
                            note="Automatically detected and queued for Super Admin verification.",
                            snapshot_json=draft,
                        )
                    )
                    detected_title = title
                run_status = "draft_queued"

        if prev_health in ("error", "degraded"):
            db.add(
                SourceHealthEvent(
                    source_id=src.id,
                    event_type="recovery",
                    http_status=result["http_status"],
                    detail=f"Recovered from {prev_health} to healthy.",
                )
            )

        src.health_status = "healthy"
        src.last_successful_collection_at = now
        src.last_error = ""
        src.consecutive_failures = 0

        db.add(
            CollectionRun(
                source_id=src.id,
                trigger_type=trigger_type,
                status=run_status,
                http_status=result["http_status"],
                content_type=result["content_type"],
                bytes_fetched=result["bytes_fetched"],
                content_hash=new_hash,
                duration_ms=int((time.monotonic() - started) * 1000),
                retry_count=self.request.retries,
                detected_draft_title=detected_title,
            )
        )
        db.commit()
        return {
            "source_id": src.id,
            "status": run_status,
            "changed": changed,
            "draft": detected_title,
            "discovered_pdfs": discovered_count,
        }
    finally:
        db.close()


@celery_app.task(name="app.tasks.monitor_deadlines_and_expiry")
def monitor_deadlines_and_expiry() -> dict:
    """Automatically mark expired and closing-soon opportunities and log version history."""
    db = SessionLocal()
    expired_count = 0
    closing_count = 0
    try:
        today = _utcnow().date()
        seven_days = today + timedelta(days=7)
        active_items = (
            db.query(OpportunityRecord)
            .filter(OpportunityRecord.status.in_(["published", "upcoming", "closing_soon"]))
            .all()
        )
        for opp in active_items:
            if not opp.application_end_date:
                continue
            try:
                end_date = datetime.strptime(opp.application_end_date[:10], "%Y-%m-%d").date()
            except ValueError:
                continue

            if end_date < today:
                opp.status = "expired"
                opp.version = (opp.version or 1) + 1
                db.add(
                    OpportunityVersion(
                        opportunity_id=opp.id,
                        version=opp.version,
                        actor="celery-beat",
                        action="AUTO_EXPIRED",
                        note=f"Deadline {opp.application_end_date} passed.",
                        snapshot_json={"status": "expired", "application_end_date": opp.application_end_date},
                    )
                )
                expired_count += 1
            elif end_date <= seven_days and opp.status != "closing_soon":
                opp.status = "closing_soon"
                opp.version = (opp.version or 1) + 1
                db.add(
                    OpportunityVersion(
                        opportunity_id=opp.id,
                        version=opp.version,
                        actor="celery-beat",
                        action="AUTO_CLOSING_SOON",
                        note=f"Deadline {opp.application_end_date} within 7 days.",
                        snapshot_json={"status": "closing_soon", "application_end_date": opp.application_end_date},
                    )
                )
                closing_count += 1

        db.commit()
        return {"expired": expired_count, "closing_soon": closing_count}
    finally:
        db.close()


@celery_app.task(name="app.tasks.send_opportunity_alerts")
def send_opportunity_alerts(opportunity_id: str) -> dict:
    """Send FCM push alerts after an authorized admin verifies and publishes an opportunity."""
    db = SessionLocal()
    try:
        opp = db.query(OpportunityRecord).filter(OpportunityRecord.id == opportunity_id).first()
        if not opp or not opp.is_verified or opp.status != "published":
            return {"status": "skipped_not_published"}
        return dispatch_matching_fcm(
            opportunity_id=opp.id,
            title=f"New Verified Listing: {opp.title}",
            body=f"{opp.organisation} · Apply before {opp.application_end_date or 'official deadline'}",
            category=opp.category,
            states=opp.states or [],
        )
    finally:
        db.close()
