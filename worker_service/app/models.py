from datetime import datetime, timezone
from sqlalchemy import (
    Boolean,
    Column,
    DateTime,
    ForeignKey,
    Integer,
    JSON,
    String,
    Text,
    create_engine,
)
from sqlalchemy.orm import declarative_base, relationship, sessionmaker

from .config import settings

engine = create_engine(settings.database_url, pool_pre_ping=True)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class RecruitmentSource(Base):
    __tablename__ = "recruitment_sources"

    id = Column(String(128), primary_key=True)
    name = Column(String(140), nullable=False)
    organisation = Column(String(140), nullable=False)
    category = Column(String(80), nullable=False)
    state = Column(String(80), default="All India")
    website_url = Column(String(500), nullable=False)
    recruitment_page_url = Column(String(500), default="")
    government_level = Column(String(20), default="central", index=True)  # central | state | ut
    parent_ministry = Column(String(160), default="")
    collection_method = Column(String(40), default="official_portal_manual")
    compliance_mode = Column(String(32), default="permitted_html_pdf")  # permitted_html_pdf | official_feed_api | manual_anti_bot
    check_interval_minutes = Column(Integer, default=360)
    auto_collect_enabled = Column(Boolean, default=True)
    active = Column(Boolean, default=True)

    # Conditional HTTP & verification metadata
    etag = Column(String(256), default="")
    last_modified = Column(String(128), default="")
    robots_status = Column(String(32), default="unchecked")  # allowed | disallowed | missing | unreachable | unchecked
    verification_status = Column(String(32), default="pending_live_check")  # verified | pending_live_check | manual_only
    verification_evidence = Column(Text, default="")
    approved_by = Column(String(128), default="")

    health_status = Column(String(24), default="unchecked")
    last_checked_at = Column(DateTime(timezone=True), nullable=True)
    last_successful_collection_at = Column(DateTime(timezone=True), nullable=True)
    last_content_hash = Column(String(64), default="")
    last_http_status = Column(Integer, nullable=True)
    last_error = Column(Text, default="")
    consecutive_failures = Column(Integer, default=0)
    next_scheduled_at = Column(DateTime(timezone=True), nullable=True)

    runs = relationship("CollectionRun", back_populates="source", cascade="all, delete-orphan")
    health_events = relationship("SourceHealthEvent", back_populates="source", cascade="all, delete-orphan")
    documents = relationship("DiscoveredDocument", back_populates="source", cascade="all, delete-orphan")


class SourceHealthEvent(Base):
    __tablename__ = "source_health_events"

    id = Column(Integer, primary_key=True, autoincrement=True)
    source_id = Column(String(128), ForeignKey("recruitment_sources.id"), nullable=False, index=True)
    event_type = Column(String(32), nullable=False)  # failure | recovery | robots_blocked | not_modified
    http_status = Column(Integer, nullable=True)
    detail = Column(Text, default="")
    created_at = Column(DateTime(timezone=True), default=utcnow, index=True)

    source = relationship("RecruitmentSource", back_populates="health_events")


class DiscoveredDocument(Base):
    __tablename__ = "source_documents"

    id = Column(Integer, primary_key=True, autoincrement=True)
    source_id = Column(String(128), ForeignKey("recruitment_sources.id"), nullable=False, index=True)
    document_url = Column(String(500), nullable=False, index=True)
    label = Column(String(200), default="")
    content_hash = Column(String(64), default="")
    status = Column(String(32), default="discovered")  # discovered | queued | ignored
    discovered_at = Column(DateTime(timezone=True), default=utcnow, index=True)

    source = relationship("RecruitmentSource", back_populates="documents")


class OpportunityRecord(Base):
    __tablename__ = "opportunities"

    id = Column(String(128), primary_key=True)
    title = Column(String(200), nullable=False)
    organisation = Column(String(160), nullable=False)
    sector = Column(String(40), nullable=False, default="government")
    category = Column(String(80), nullable=False)
    states = Column(JSON, default=list)
    qualifications = Column(JSON, default=list)
    skills = Column(JSON, default=list)
    summary = Column(Text, default="")
    source_name = Column(String(140), nullable=False)
    source_url = Column(String(500), nullable=False)
    notification_url = Column(String(500), default="")
    application_url = Column(String(500), default="")
    application_end_date = Column(String(30), default="")
    checksum = Column(String(64), index=True, default="")
    previous_checksum = Column(String(64), default="")

    # Always enters pending_verification — never auto-published as verified
    status = Column(String(32), nullable=False, default="pending_verification", index=True)
    is_verified = Column(Boolean, default=False)
    verified_by = Column(String(128), default="")
    verified_at = Column(DateTime(timezone=True), nullable=True)
    cancellation_reason = Column(Text, default="")
    postponed_note = Column(Text, default="")
    version = Column(Integer, default=1)
    created_at = Column(DateTime(timezone=True), default=utcnow)
    updated_at = Column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    versions = relationship("OpportunityVersion", back_populates="opportunity", cascade="all, delete-orphan")


class OpportunityVersion(Base):
    __tablename__ = "opportunity_versions"

    id = Column(Integer, primary_key=True, autoincrement=True)
    opportunity_id = Column(String(128), ForeignKey("opportunities.id"), nullable=False, index=True)
    version = Column(Integer, nullable=False)
    actor = Column(String(140), nullable=False)
    action = Column(String(80), nullable=False)
    note = Column(Text, default="")
    snapshot_json = Column(JSON, nullable=False)
    created_at = Column(DateTime(timezone=True), default=utcnow)

    opportunity = relationship("OpportunityRecord", back_populates="versions")


class CollectionRun(Base):
    __tablename__ = "collection_runs"

    id = Column(Integer, primary_key=True, autoincrement=True)
    source_id = Column(String(128), ForeignKey("recruitment_sources.id"), nullable=False, index=True)
    trigger_type = Column(String(24), default="scheduled")  # scheduled | manual | retry
    status = Column(String(24), nullable=False)  # success | unchanged | failed | draft_queued
    http_status = Column(Integer, nullable=True)
    content_type = Column(String(120), default="")
    bytes_fetched = Column(Integer, default=0)
    content_hash = Column(String(64), default="")
    duration_ms = Column(Integer, default=0)
    retry_count = Column(Integer, default=0)
    detected_draft_title = Column(String(200), default="")
    error_message = Column(Text, default="")
    created_at = Column(DateTime(timezone=True), default=utcnow, index=True)

    source = relationship("RecruitmentSource", back_populates="runs")


class UserDeviceToken(Base):
    __tablename__ = "user_device_tokens"

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_uid = Column(String(128), nullable=False, index=True)
    fcm_token = Column(String(512), unique=True, nullable=False)
    preferred_categories = Column(JSON, default=list)
    preferred_states = Column(JSON, default=list)
    active = Column(Boolean, default=True)
    updated_at = Column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)


class NotificationLog(Base):
    __tablename__ = "notification_logs"

    id = Column(Integer, primary_key=True, autoincrement=True)
    opportunity_id = Column(String(128), default="")
    title = Column(String(160), nullable=False)
    category = Column(String(80), nullable=False)
    recipient_count = Column(Integer, default=0)
    delivered_count = Column(Integer, default=0)
    status = Column(String(40), default="logged")  # sent | partial | skipped_unconfigured | failed
    error_message = Column(Text, default="")
    created_at = Column(DateTime(timezone=True), default=utcnow)


class AppRelease(Base):
    __tablename__ = "app_releases"

    id = Column(String(128), primary_key=True)
    version_name = Column(String(40), nullable=False)
    version_code = Column(Integer, unique=True, nullable=False, index=True)
    release_date = Column(String(30), nullable=False)
    min_android_version = Column(String(40), nullable=False)
    package_name = Column(String(120), nullable=False, default="in.govcareer.app")
    signing_cert_sha256 = Column(String(128), nullable=False)
    file_size_bytes = Column(Integer, nullable=False)
    sha256_checksum = Column(String(64), nullable=False)
    object_storage_url = Column(String(600), nullable=False)
    release_notes = Column(Text, default="")
    update_type = Column(String(16), nullable=False, default="optional")  # optional | critical
    status = Column(String(20), nullable=False, default="draft", index=True)  # draft | approved | disabled | archived
    is_current = Column(Boolean, default=False, index=True)
    download_count = Column(Integer, default=0)
    malware_scan_status = Column(String(24), default="pending")  # not_configured | pending | clean | flagged
    approved_by = Column(String(128), default="")
    created_at = Column(DateTime(timezone=True), default=utcnow)
    updated_at = Column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)


class AppReleaseAudit(Base):
    __tablename__ = "app_release_audits"

    id = Column(Integer, primary_key=True, autoincrement=True)
    release_id = Column(String(128), ForeignKey("app_releases.id"), nullable=False, index=True)
    actor = Column(String(140), nullable=False)
    action = Column(String(60), nullable=False)
    summary = Column(Text, default="")
    created_at = Column(DateTime(timezone=True), default=utcnow)

