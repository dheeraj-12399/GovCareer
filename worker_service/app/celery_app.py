from celery import Celery
from celery.schedules import crontab

from .config import settings

celery_app = Celery(
    "govcareer_worker",
    broker=settings.redis_url,
    backend=settings.redis_url,
    include=["app.tasks"],
)

celery_app.conf.update(
    task_serializer="json",
    result_serializer="json",
    accept_content=["json"],
    timezone="Asia/Kolkata",
    enable_utc=True,
    task_acks_late=True,
    worker_prefetch_multiplier=1,
    beat_schedule={
        # Runs independently even when all browsers and preview tabs are closed
        "check-due-recruitment-sources": {
            "task": "app.tasks.check_due_sources",
            "schedule": float(settings.scheduler_poll_seconds),
        },
        # Daily deadline expiry & closing-soon audit (02:00 AM IST)
        "monitor-application-deadlines": {
            "task": "app.tasks.monitor_deadlines_and_expiry",
            "schedule": crontab(hour=2, minute=0),
        },
    },
)
