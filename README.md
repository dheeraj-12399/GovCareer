# GovCareer Full-Stack Platform (v2.0)

**Live Verified Indian Jobs · Auto-Expiring Deadlines · Real-Time Sync · Mobile Push Alerts**

GovCareer is a self-contained, production-ready full-stack web application and installable Progressive Web App (PWA) built from your uploaded `govcareer.zip`.

## What Was Upgraded

1. **Zero-Config Persistent Database (`server/db.ts`)**
   - Migrated from the sandbox AI Studio Firebase project to a real, self-hosted **SQLite WAL database** (`data/govcareer.db`) using Node 24's built-in `node:sqlite`.
   - Automatically seeds the entire **Official Indian Recruitment Source Network** (central, state, UT, PSU, banking, defence, railway, and research portals), **Reference Exam Calendar**, and **clearly labelled starter sample records** on first boot.
   - Tracks every field-level job update in `opportunity_changes` and every lifecycle action in `audit_logs`.

2. **Automatic Removal of Finished / Expired Jobs (`server/scheduler.ts`)**
   - Runs automatically on server startup and every **60 seconds** (configurable in Admin Console → Automation).
   - Uses **IST (`Asia/Kolkata`)** calendar dates.
   - **Auto-expires past-deadline jobs**, removes them immediately from the public website and `/api/opportunities`, logs `AUTO_EXPIRE`, and keeps them archived in **Admin Console → Automation → Auto-Removed & Archived Jobs** (with one-click **Extend & Restore**).
   - Automatically promotes `upcoming` jobs to `published` on their start date and marks jobs within 7 days of closing as `closing_soon` (sending reminders to users who saved them!).

3. **Automatic Database Sync & Real-Time Live Updates (`server/events.ts` + `server/scheduler.ts`)**
   - **Server-Sent Events (SSE)** at `/api/events` push updates instantly to every open browser and mobile phone — new jobs appear and expired jobs disappear **without refreshing the page**.
   - **Official Source Monitor**: SSRF-safe HTML/PDF fetcher with SHA-256 change detection, ETag/Last-Modified caching, same-host PDF link discovery, and **native RSS 2.0 / Atom XML / JSON feed auto-import**.
   - Optional **Gemini AI extraction** when `GEMINI_API_KEY` is set.

4. **Real Mobile Phone Notifications (`server/pushService.ts` + `public/sw.js` + `public/manifest.webmanifest`)**
   - **Built-in VAPID Web Push (RFC 8291)** — generates and persists keys automatically on first boot! Zero Firebase Console setup needed.
   - Installable **Progressive Web App (PWA)** for Android Chrome, Edge, Firefox, and iPhone/iPad (Safari → Share → Add to Home Screen).
   - Lock-screen notifications include deep links directly to the job (`/?opportunity=<id>`) AND a quick **"Apply Official"** action button.
   - Optional **Telegram Mobile Channel Bot** integration right in **Admin Console → Automation**.

5. **Extra Features Added**
   - **Direct Official Apply Links** + `.ics` **Add Deadline to Phone Calendar** reminder download.
   - **One-click Share Job Link** (deep link for WhatsApp/Telegram).
   - **Application Tracker CSV Export** (`/api/export/applications.csv`).
   - **Live Sync Indicator** badge & floating real-time alert toasts.
   - **Self-Hosted Authentication** (email/password hashed with Node `scrypt` + random salt, Bearer session tokens).

## Quick Start

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.

### Default Admin Login
- **Email:** `admin@govcareer.local`
- **Password:** `GovCareer@2026` (override with `ADMIN_EMAIL` / `ADMIN_PASSWORD` env vars)

## Optional Environment Variables (`.env`)

- `PORT` — server port (default `3000`)
- `GOVCAREER_DB_PATH` — custom SQLite database file path (default `data/govcareer.db`)
- `ADMIN_EMAIL` / `ADMIN_PASSWORD` — default Super Admin credentials
- `GEMINI_API_KEY` — enable Gemini AI extraction from pasted notices or changed official portals
- `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` — optional Telegram mobile channel push
- `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` — optional custom VAPID keys (auto-generated if omitted)

## Production Build

```bash
npm run build
NODE_ENV=production npm start
```
