from datetime import datetime, timezone
from fastapi import Depends, FastAPI, HTTPException
from pydantic import BaseModel, HttpUrl
from sqlalchemy.orm import Session

from .models import (
    AppRelease,
    AppReleaseAudit,
    Base,
    CollectionRun,
    OpportunityRecord,
    OpportunityVersion,
    RecruitmentSource,
    SessionLocal,
    UserDeviceToken,
    engine,
)
from .security import is_safe_public_url, verify_worker_secret
from .tasks import check_due_sources, collect_single_source, monitor_deadlines_and_expiry, send_opportunity_alerts

Base.metadata.create_all(bind=engine)

app = FastAPI(title="GovCareer Automation Worker API", version="2.0.0")


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


class SourceCreate(BaseModel):
    id: str
    name: str
    organisation: str
    category: str
    state: str = "All India"
    website_url: HttpUrl
    check_interval_minutes: int = 360
    auto_collect_enabled: bool = True


class VerifyApproveRequest(BaseModel):
    actor: str
    application_url: HttpUrl
    source_url: HttpUrl
    notes: str = ""


class RegisterDeviceRequest(BaseModel):
    user_uid: str
    fcm_token: str
    preferred_categories: list[str] = []
    preferred_states: list[str] = []


@app.get("/health")
def health():
    return {"ok": True, "service": "govcareer-worker-api", "timestamp": datetime.now(timezone.utc).isoformat()}


@app.get("/sources", dependencies=[Depends(verify_worker_secret)])
def list_sources(db: Session = Depends(get_db)):
    rows = db.query(RecruitmentSource).all()
    return [
        {
            "id": r.id,
            "name": r.name,
            "website_url": r.website_url,
            "health_status": r.health_status,
            "check_interval_minutes": r.check_interval_minutes,
            "last_successful_collection_at": r.last_successful_collection_at,
            "consecutive_failures": r.consecutive_failures,
            "last_error": r.last_error,
        }
        for r in rows
    ]


@app.post("/sources", dependencies=[Depends(verify_worker_secret)])
def upsert_source(payload: SourceCreate, db: Session = Depends(get_db)):
    if not is_safe_public_url(str(payload.website_url)):
        raise HTTPException(status_code=400, detail="Only public http(s) URLs are allowed.")
    src = db.query(RecruitmentSource).filter(RecruitmentSource.id == payload.id).first()
    if src:
        src.name = payload.name
        src.website_url = str(payload.website_url)
        src.check_interval_minutes = max(payload.check_interval_minutes, 15)
        src.auto_collect_enabled = payload.auto_collect_enabled
    else:
        src = RecruitmentSource(
            id=payload.id,
            name=payload.name,
            organisation=payload.organisation,
            category=payload.category,
            state=payload.state,
            website_url=str(payload.website_url),
            check_interval_minutes=max(payload.check_interval_minutes, 15),
            auto_collect_enabled=payload.auto_collect_enabled,
        )
        db.add(src)
    db.commit()
    return {"ok": True, "id": src.id}


@app.post("/sources/{source_id}/run", dependencies=[Depends(verify_worker_secret)])
def trigger_source_check(source_id: str, db: Session = Depends(get_db)):
    src = db.query(RecruitmentSource).filter(RecruitmentSource.id == source_id).first()
    if not src:
        raise HTTPException(status_code=404, detail="Source not found.")
    task = collect_single_source.delay(source_id, "manual")
    return {"ok": True, "task_id": task.id, "source_id": source_id}


@app.post("/scheduler/run-due", dependencies=[Depends(verify_worker_secret)])
def trigger_due_checks():
    task = check_due_sources.delay()
    return {"ok": True, "task_id": task.id}


@app.post("/scheduler/run-expiry", dependencies=[Depends(verify_worker_secret)])
def trigger_expiry_audit():
    task = monitor_deadlines_and_expiry.delay()
    return {"ok": True, "task_id": task.id}


@app.get("/runs", dependencies=[Depends(verify_worker_secret)])
def list_recent_runs(limit: int = 50, db: Session = Depends(get_db)):
    rows = db.query(CollectionRun).order_by(CollectionRun.created_at.desc()).limit(min(limit, 200)).all()
    return [
        {
            "id": r.id,
            "source_id": r.source_id,
            "trigger_type": r.trigger_type,
            "status": r.status,
            "http_status": r.http_status,
            "bytes_fetched": r.bytes_fetched,
            "retry_count": r.retry_count,
            "detected_draft_title": r.detected_draft_title,
            "error_message": r.error_message,
            "created_at": r.created_at,
        }
        for r in rows
    ]


@app.post("/opportunities/{opp_id}/approve", dependencies=[Depends(verify_worker_secret)])
def approve_and_publish(opp_id: str, body: VerifyApproveRequest, db: Session = Depends(get_db)):
    if not is_safe_public_url(str(body.source_url)) or not is_safe_public_url(str(body.application_url)):
        raise HTTPException(status_code=400, detail="Valid public source and application URLs are required.")
    opp = db.query(OpportunityRecord).filter(OpportunityRecord.id == opp_id).first()
    if not opp:
        raise HTTPException(status_code=404, detail="Opportunity not found.")

    opp.source_url = str(body.source_url)
    opp.application_url = str(body.application_url)
    opp.status = "published"
    opp.is_verified = True
    opp.verified_by = body.actor
    opp.verified_at = datetime.now(timezone.utc)
    opp.version = (opp.version or 1) + 1
    db.add(
        OpportunityVersion(
            opportunity_id=opp.id,
            version=opp.version,
            actor=body.actor,
            action="APPROVED_AND_PUBLISHED",
            note=body.notes,
            snapshot_json={"status": "published", "application_url": opp.application_url, "source_url": opp.source_url},
        )
    )
    db.commit()
    send_opportunity_alerts.delay(opp.id)
    return {"ok": True, "id": opp.id, "status": "published"}


@app.post("/devices/register", dependencies=[Depends(verify_worker_secret)])
def register_fcm_token(body: RegisterDeviceRequest, db: Session = Depends(get_db)):
    existing = db.query(UserDeviceToken).filter(UserDeviceToken.fcm_token == body.fcm_token).first()
    if existing:
        existing.user_uid = body.user_uid
        existing.preferred_categories = body.preferred_categories
        existing.preferred_states = body.preferred_states
        existing.active = True
    else:
        db.add(
            UserDeviceToken(
                user_uid=body.user_uid,
                fcm_token=body.fcm_token,
                preferred_categories=body.preferred_categories,
                preferred_states=body.preferred_states,
                active=True,
            )
        )
    db.commit()
    return {"ok": True}


# ── Unified Shared API for Website + Native Android App ──────────────────────
@app.get("/api/v1/opportunities")
def list_public_opportunities(category: str = "", state: str = "", q: str = "", limit: int = 50, db: Session = Depends(get_db)):
    query = db.query(OpportunityRecord).filter(
        OpportunityRecord.status.in_(["published", "upcoming", "closing_soon", "postponed", "cancelled", "expired"])
    )
    if category:
        query = query.filter(OpportunityRecord.category == category)
    rows = query.order_by(OpportunityRecord.updated_at.desc()).limit(min(limit, 100)).all()
    out = []
    q_low = q.strip().lower()
    for r in rows:
        if state and state != "All India" and state not in (r.states or []) and "All India" not in (r.states or []):
            continue
        if q_low and q_low not in r.title.lower() and q_low not in r.organisation.lower():
            continue
        out.append(
            {
                "id": r.id,
                "title": r.title,
                "organisation": r.organisation,
                "sector": r.sector,
                "category": r.category,
                "states": r.states or [],
                "qualifications": r.qualifications or [],
                "skills": r.skills or [],
                "summary": r.summary,
                "sourceUrl": r.source_url,
                "applicationUrl": r.application_url,
                "applicationEndDate": r.application_end_date,
                "status": r.status,
                "isVerified": r.is_verified,
                "version": r.version,
                "cancellationReason": r.cancellation_reason,
                "postponedNote": r.postponed_note,
            }
        )
    return {"items": out, "count": len(out)}


@app.get("/api/v1/sources/coverage")
def get_sources_coverage(db: Session = Depends(get_db)):
    from .models import DiscoveredDocument

    rows = db.query(RecruitmentSource).all()
    by_level: dict[str, int] = {"central": 0, "state": 0, "ut": 0}
    by_health: dict[str, int] = {"healthy": 0, "degraded": 0, "error": 0, "unchecked": 0}
    by_compliance: dict[str, int] = {}
    by_category: dict[str, int] = {}
    states_covered: set[str] = set()
    uts_covered: set[str] = set()

    for r in rows:
        lvl = r.government_level or "central"
        by_level[lvl] = by_level.get(lvl, 0) + 1
        h = r.health_status or "unchecked"
        by_health[h] = by_health.get(h, 0) + 1
        cm = r.compliance_mode or "permitted_html_pdf"
        by_compliance[cm] = by_compliance.get(cm, 0) + 1
        cat = r.category or "Other"
        by_category[cat] = by_category.get(cat, 0) + 1
        if lvl == "state" and r.state:
            states_covered.add(r.state)
        if lvl == "ut" and r.state:
            uts_covered.add(r.state)

    discovered_docs = db.query(DiscoveredDocument).count()
    return {
        "totalSources": len(rows),
        "byLevel": by_level,
        "statesCoveredCount": len(states_covered),
        "utsCoveredCount": len(uts_covered),
        "statesCovered": sorted(states_covered),
        "utsCovered": sorted(uts_covered),
        "byHealth": by_health,
        "byCompliance": by_compliance,
        "byCategory": by_category,
        "discoveredDocuments": discovered_docs,
    }


class AppReleaseCreate(BaseModel):
    id: str
    version_name: str
    version_code: int
    min_android_version: str
    package_name: str = "in.govcareer.app"
    signing_cert_sha256: str
    file_size_bytes: int
    sha256_checksum: str
    object_storage_url: HttpUrl
    release_notes: str = ""
    update_type: str = "optional"
    malware_scan_status: str = "pending"
    actor: str = "super-admin"


@app.get("/api/v1/app/latest-version")
@app.get("/api/v1/app/releases/latest")
def get_latest_app_version(client_version_code: int = 0, db: Session = Depends(get_db)):
    rel = (
        db.query(AppRelease)
        .filter(AppRelease.status == "approved", AppRelease.is_current.is_(True))
        .order_by(AppRelease.version_code.desc())
        .first()
    )
    if not rel or rel.malware_scan_status == "flagged":
        return {"available": False, "packageName": "in.govcareer.app", "updateAvailable": False, "updateRequired": False}
    update_available = rel.version_code > client_version_code
    return {
        "available": True,
        "id": rel.id,
        "packageName": rel.package_name,
        "version": rel.version_name,
        "versionName": rel.version_name,
        "versionCode": rel.version_code,
        "releaseDate": rel.release_date,
        "minAndroidVersion": rel.min_android_version,
        "fileSizeBytes": rel.file_size_bytes,
        "sha256Checksum": rel.sha256_checksum,
        "signingCertSha256": rel.signing_cert_sha256,
        "downloadUrl": rel.object_storage_url,
        "apiDownloadUrl": f"/api/v1/app/releases/download?release_id={rel.id}",
        "releaseNotes": rel.release_notes,
        "updateType": rel.update_type,
        "downloadCount": rel.download_count,
        "updateAvailable": update_available,
        "updateRequired": update_available and rel.update_type == "critical",
    }


@app.get("/api/v1/app/releases/history")
def get_app_release_history(db: Session = Depends(get_db)):
    rows = (
        db.query(AppRelease)
        .filter(AppRelease.status == "approved", AppRelease.malware_scan_status != "flagged")
        .order_by(AppRelease.is_current.desc(), AppRelease.version_code.desc())
        .all()
    )
    return {
        "packageName": "in.govcareer.app",
        "count": len(rows),
        "items": [
            {
                "id": r.id,
                "versionName": r.version_name,
                "versionCode": r.version_code,
                "releaseDate": r.release_date,
                "minAndroidVersion": r.min_android_version,
                "fileSizeBytes": r.file_size_bytes,
                "sha256Checksum": r.sha256_checksum,
                "signingCertSha256": r.signing_cert_sha256,
                "downloadUrl": r.object_storage_url,
                "apiDownloadUrl": f"/api/v1/app/releases/download?release_id={r.id}",
                "releaseNotes": r.release_notes,
                "updateType": r.update_type,
                "isCurrent": r.is_current,
                "downloadCount": r.download_count,
            }
            for r in rows
        ],
    }


@app.get("/api/v1/app/releases/download")
def download_approved_apk(release_id: str = "", version_code: int = 0, db: Session = Depends(get_db)):
    from fastapi.responses import RedirectResponse

    query = db.query(AppRelease).filter(
        AppRelease.status == "approved",
        AppRelease.malware_scan_status != "flagged",
    )
    if release_id:
        rel = query.filter(AppRelease.id == release_id).first()
    elif version_code > 0:
        rel = query.filter(AppRelease.version_code == version_code).first()
    else:
        rel = query.filter(AppRelease.is_current.is_(True)).order_by(AppRelease.version_code.desc()).first()

    if not rel:
        raise HTTPException(status_code=404, detail="No approved signed APK release found.")
    if not str(rel.object_storage_url).startswith("https://") or not is_safe_public_url(str(rel.object_storage_url)):
        raise HTTPException(status_code=400, detail="Configured APK storage URL failed HTTPS security validation.")

    rel.download_count = (rel.download_count or 0) + 1
    db.commit()
    return RedirectResponse(url=str(rel.object_storage_url), status_code=302)


@app.post("/api/v1/app/releases", dependencies=[Depends(verify_worker_secret)])
def create_app_release(body: AppReleaseCreate, db: Session = Depends(get_db)):
    if body.package_name != "in.govcareer.app":
        raise HTTPException(status_code=400, detail="Package name must equal in.govcareer.app")
    if not str(body.object_storage_url).startswith("https://"):
        raise HTTPException(status_code=400, detail="Object storage APK URL must use HTTPS.")
    if len(body.sha256_checksum.strip()) != 64:
        raise HTTPException(status_code=400, detail="SHA-256 checksum must be 64 hex characters.")
    cert_norm = body.signing_cert_sha256.strip().lower().replace(":", "")
    prev = db.query(AppRelease).filter(AppRelease.status == "approved").first()
    if prev and prev.signing_cert_sha256.lower().replace(":", "") != cert_norm:
        raise HTTPException(status_code=400, detail="Signing certificate does not match existing production release key.")

    rel = AppRelease(
        id=body.id,
        version_name=body.version_name,
        version_code=body.version_code,
        release_date=datetime.now(timezone.utc).strftime("%Y-%m-%d"),
        min_android_version=body.min_android_version,
        package_name=body.package_name,
        signing_cert_sha256=cert_norm,
        file_size_bytes=body.file_size_bytes,
        sha256_checksum=body.sha256_checksum.strip().lower(),
        object_storage_url=str(body.object_storage_url),
        release_notes=body.release_notes,
        update_type="critical" if body.update_type == "critical" else "optional",
        status="draft",
        is_current=False,
        malware_scan_status=body.malware_scan_status,
    )
    db.add(rel)
    db.add(AppReleaseAudit(release_id=rel.id, actor=body.actor, action="CREATED_DRAFT", summary=f"v{rel.version_name} ({rel.version_code})"))
    db.commit()
    return {"ok": True, "id": rel.id, "status": "draft"}


@app.post("/api/v1/app/releases/{release_id}/approve", dependencies=[Depends(verify_worker_secret)])
def approve_app_release(release_id: str, actor: str = "super-admin", db: Session = Depends(get_db)):
    rel = db.query(AppRelease).filter(AppRelease.id == release_id).first()
    if not rel:
        raise HTTPException(status_code=404, detail="Release not found.")
    if rel.malware_scan_status == "flagged":
        raise HTTPException(status_code=400, detail="Cannot approve a flagged APK release.")
    db.query(AppRelease).filter(AppRelease.is_current.is_(True)).update({"is_current": False})
    rel.status = "approved"
    rel.is_current = True
    rel.approved_by = actor
    db.add(AppReleaseAudit(release_id=rel.id, actor=actor, action="APPROVED_AND_PUBLISHED", summary=f"v{rel.version_name}"))
    db.commit()
    return {"ok": True, "id": rel.id, "is_current": True}


@app.post("/api/v1/app/releases/{release_id}/disable", dependencies=[Depends(verify_worker_secret)])
def disable_app_release(release_id: str, actor: str = "super-admin", db: Session = Depends(get_db)):
    rel = db.query(AppRelease).filter(AppRelease.id == release_id).first()
    if not rel:
        raise HTTPException(status_code=404, detail="Release not found.")
    rel.status = "disabled"
    rel.is_current = False
    db.add(AppReleaseAudit(release_id=rel.id, actor=actor, action="DISABLED_RELEASE", summary=f"v{rel.version_name}"))
    db.commit()
    return {"ok": True, "id": rel.id, "status": "disabled"}


@app.post("/api/v1/app/releases/{release_id}/download-event")
def track_apk_download(release_id: str, db: Session = Depends(get_db)):
    rel = db.query(AppRelease).filter(AppRelease.id == release_id, AppRelease.status == "approved").first()
    if not rel:
        raise HTTPException(status_code=404, detail="Approved release not found.")
    rel.download_count = (rel.download_count or 0) + 1
    db.commit()
    return {"ok": True, "download_count": rel.download_count}

