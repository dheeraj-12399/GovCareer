"""Idempotent bulk seeder for the GovCareer India-Wide Recruitment Source Network.

Loads /worker_service/data/india_sources.json into PostgreSQL `recruitment_sources`
without overwriting existing health status, ETags, content hashes, or failure counters.

Usage:
    python -m app.seed_sources
"""

import json
from pathlib import Path

from .models import Base, RecruitmentSource, SessionLocal, engine

DATA_FILE = Path(__file__).resolve().parent.parent / "data" / "india_sources.json"


def seed_sources() -> dict[str, int]:
    Base.metadata.create_all(bind=engine)
    if not DATA_FILE.exists():
        raise FileNotFoundError(f"Missing source catalog JSON: {DATA_FILE}")

    entries = json.loads(DATA_FILE.read_text(encoding="utf-8"))
    db = SessionLocal()
    inserted = 0
    updated_meta = 0
    try:
        for item in entries:
            src_id = str(item["id"]).strip()
            existing = db.query(RecruitmentSource).filter(RecruitmentSource.id == src_id).first()
            compliance_mode = str(item.get("complianceMode", "permitted_html_pdf"))
            auto_collect = compliance_mode != "manual_anti_bot"
            if existing:
                # Preserve runtime monitoring state; refresh authoritative catalog metadata only.
                existing.name = str(item["name"])[:140]
                existing.organisation = str(item["organisation"])[:140]
                existing.category = str(item["category"])[:80]
                existing.state = str(item.get("state", "All India"))[:80]
                existing.website_url = str(item["websiteUrl"])[:500]
                existing.recruitment_page_url = str(item.get("recruitmentPageUrl", ""))[:500]
                existing.government_level = str(item.get("governmentLevel", "central"))[:20]
                existing.parent_ministry = str(item.get("parentMinistry", ""))[:160]
                existing.compliance_mode = compliance_mode[:32]
                updated_meta += 1
            else:
                db.add(
                    RecruitmentSource(
                        id=src_id,
                        name=str(item["name"])[:140],
                        organisation=str(item["organisation"])[:140],
                        category=str(item["category"])[:80],
                        state=str(item.get("state", "All India"))[:80],
                        website_url=str(item["websiteUrl"])[:500],
                        recruitment_page_url=str(item.get("recruitmentPageUrl", ""))[:500],
                        government_level=str(item.get("governmentLevel", "central"))[:20],
                        parent_ministry=str(item.get("parentMinistry", ""))[:160],
                        collection_method=str(item.get("collectionMethod", "official_portal_manual"))[:40],
                        compliance_mode=compliance_mode[:32],
                        check_interval_minutes=max(int(item.get("checkIntervalMinutes", 720)), 15),
                        auto_collect_enabled=auto_collect,
                        active=True,
                        verification_status="manual_only" if not auto_collect else "pending_live_check",
                    )
                )
                inserted += 1
        db.commit()
        return {"inserted": inserted, "updated_metadata": updated_meta, "total": len(entries)}
    finally:
        db.close()


if __name__ == "__main__":
    summary = seed_sources()
    print(f"GovCareer India Source Network seeded: {summary}")
