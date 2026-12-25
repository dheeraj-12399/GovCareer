# GovCareer Production Background Worker Deployment Guide

This directory contains the standalone **FastAPI + PostgreSQL + Celery + Celery Beat + Redis + Gemini + Firebase Cloud Messaging** service designed to run continuously even when all browsers and AI Studio preview tabs are closed.

> **Why this is separate from the AI Studio sandbox:**  
> Inside AI Studio Build, the runtime is a single-process Node.js + Express + Vite container connected to Firebase Firestore (`ai-studio-9a843542-19ba-429e-ae0b-004c2664db7d`). Always-on Celery workers, Redis brokers, and PostgreSQL daemons run in Docker/cloud infrastructure outside the sandbox.

## Services Started by `docker-compose.yml`

1. **`postgres`** — PostgreSQL 16 database storing sources, opportunities, version snapshots, collection runs, failure logs, device tokens, and notification logs.
2. **`redis`** — Redis 7 message broker and Celery result backend.
3. **`api`** — FastAPI server (`:8000`) protected by `GOVCAREER_WORKER_SECRET` for source registration, manual retries, approval/publishing, and health checks.
4. **`worker`** — Persistent Celery worker (`--concurrency=4`) with exponential backoff retries (`max_retries=3`) that downloads permitted HTML/PDF notifications, hashes content (SHA-256), extracts factual fields via Gemini, queues drafts as `pending_verification`, and dispatches FCM multicast alerts after admin approval.
5. **`beat`** — Independent Celery Beat scheduler polling due sources every `SCHEDULER_POLL_SECONDS` (default 300s) and running the daily deadline expiry audit at `02:00 IST`.

## Quick Start (Docker Compose / VPS / Cloud VM)

```bash
cd worker_service
cp .env.example .env
# Edit .env with strong POSTGRES_PASSWORD, GOVCAREER_WORKER_SECRET, GEMINI_API_KEY,
# and optional FIREBASE_SERVICE_ACCOUNT_PATH for FCM push delivery.
docker compose up -d --build
```

## Verify Health & Independence (Closed-Browser Test)

1. Confirm all 5 containers are healthy:
   ```bash
   docker compose ps
   curl http://localhost:8000/health
   ```
2. Register a permitted official source (replace `<SECRET>`):
   ```bash
   curl -X POST http://localhost:8000/sources \
     -H "Content-Type: application/json" \
     -H "X-Worker-Secret: <SECRET>" \
     -d '{
       "id": "upsc-gov",
       "name": "UPSC Active Examinations",
       "organisation": "Union Public Service Commission",
       "category": "Central Government",
       "website_url": "https://upsc.gov.in",
       "check_interval_minutes": 360
     }'
   ```
3. Close every browser tab, then verify background execution logs:
   ```bash
   docker compose logs -f beat worker
   curl -H "X-Worker-Secret: <SECRET>" http://localhost:8000/runs
   ```
4. Test retry & failure alerting: submit an unreachable URL, observe `retry_count` increment with backoff, and confirm `consecutive_failures >= 3` triggers an admin alert log.

## Enabling Firebase Cloud Messaging (FCM)

1. In Firebase Console → **Project Settings → Service Accounts**, generate a private key JSON file and mount it read-only inside the `worker` container.
2. Set `FIREBASE_SERVICE_ACCOUNT_PATH=/run/secrets/firebase-sa.json` in `.env`.
3. In Firebase Console → **Project Settings → Cloud Messaging**, copy the Web Push VAPID key to `FCM_VAPID_KEY` in the web app environment.
4. Register user device tokens via `POST /devices/register` (authenticated with `X-Worker-Secret`).

## Safety Guarantees

- **No auto-publishing**: Every discovered draft enters `status="pending_verification"` with `is_verified=False`.
- **SSRF protection**: All external URLs are scheme-checked (`http/https` only), DNS-resolved, and blocked if they resolve to private, loopback, or link-local metadata IP ranges.
- **No fabricated vacancies**: Gemini extraction is strictly instructed to return `{"no_vacancy": true}` if a page does not describe a concrete notification.
