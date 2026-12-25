import os
from typing import Any

import firebase_admin
from firebase_admin import credentials, messaging

from .config import settings
from .models import NotificationLog, SessionLocal, UserDeviceToken


def _ensure_firebase_initialized() -> bool:
    if firebase_admin._apps:
        return True
    cred_path = settings.firebase_service_account_path.strip()
    if not cred_path or not os.path.exists(cred_path):
        return False
    cred = credentials.Certificate(cred_path)
    firebase_admin.initialize_app(cred)
    return True


def dispatch_matching_fcm(
    opportunity_id: str,
    title: str,
    body: str,
    category: str,
    states: list[str] | None = None,
) -> dict[str, Any]:
    """Send Firebase Cloud Messaging multicast alerts to users whose preferences match."""
    db = SessionLocal()
    try:
        tokens_query = db.query(UserDeviceToken).filter(UserDeviceToken.active.is_(True)).all()
        matching_tokens: list[str] = []
        state_set = set(states or [])
        for row in tokens_query:
            cats = row.preferred_categories or []
            st_prefs = row.preferred_states or []
            cat_match = not cats or category in cats
            state_match = not st_prefs or not state_set or "All India" in state_set or bool(state_set.intersection(st_prefs))
            if cat_match and state_match:
                matching_tokens.append(row.fcm_token)

        if not _ensure_firebase_initialized():
            log = NotificationLog(
                opportunity_id=opportunity_id,
                title=title[:160],
                category=category[:80],
                recipient_count=len(matching_tokens),
                delivered_count=0,
                status="skipped_unconfigured",
                error_message="FIREBASE_SERVICE_ACCOUNT_PATH is not configured.",
            )
            db.add(log)
            db.commit()
            return {"status": "skipped_unconfigured", "recipients": len(matching_tokens), "delivered": 0}

        if not matching_tokens:
            log = NotificationLog(
                opportunity_id=opportunity_id,
                title=title[:160],
                category=category[:80],
                recipient_count=0,
                delivered_count=0,
                status="sent",
            )
            db.add(log)
            db.commit()
            return {"status": "sent", "recipients": 0, "delivered": 0}

        delivered = 0
        # FCM multicast accepts up to 500 tokens per batch
        for i in range(0, len(matching_tokens), 500):
            batch = matching_tokens[i : i + 500]
            msg = messaging.MulticastMessage(
                notification=messaging.Notification(title=title[:140], body=body[:240]),
                data={"opportunityId": opportunity_id, "category": category},
                tokens=batch,
            )
            result = messaging.send_each_for_multicast(msg)
            delivered += result.success_count

        status_str = "sent" if delivered == len(matching_tokens) else "partial"
        log = NotificationLog(
            opportunity_id=opportunity_id,
            title=title[:160],
            category=category[:80],
            recipient_count=len(matching_tokens),
            delivered_count=delivered,
            status=status_str,
        )
        db.add(log)
        db.commit()
        return {"status": status_str, "recipients": len(matching_tokens), "delivered": delivered}
    except Exception as exc:
        log = NotificationLog(
            opportunity_id=opportunity_id,
            title=title[:160],
            category=category[:80],
            status="failed",
            error_message=str(exc)[:400],
        )
        db.add(log)
        db.commit()
        return {"status": "failed", "error": str(exc)}
    finally:
        db.close()
