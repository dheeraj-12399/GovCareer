import express, { type Request, type Response, type NextFunction } from 'express';
import dotenv from 'dotenv';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import {
  DEFAULT_ADMIN_EMAIL,
  DEFAULT_ADMIN_PASSWORD,
  DB_PATH,
  PUBLIC_STATUSES,
  createNotificationRecord,
  generateSessionToken,
  getAllSettings,
  getDb,
  getIstDateString,
  hashPassword,
  makeId,
  rowToExam,
  rowToOpportunity,
  rowToRelease,
  rowToSource,
  rowToStaffRole,
  rowToUser,
  setSetting,
  upsertOpportunityRecord,
  verifyPassword,
  writeAuditLog,
} from './server/db.ts';
import { addSseClient, broadcastEvent, getActiveSseCount } from './server/events.ts';
import {
  deactivateDeviceToken,
  dispatchMobileAlert,
  getOrInitVapidConfig,
  getPushPublicStatus,
  removePushSubscription,
  saveDeviceToken,
  savePushSubscription,
  verifyFirebaseIdToken,
} from './server/pushService.ts';
import firebaseConfig from './firebase-applet-config.json';
import {
  getSchedulerStatus,
  isGeminiConfigured,
  isSafeExternalUrl,
  runDueSourcesSweep,
  runExpirySweep,
  runGeminiExtraction,
  runSourceCheckAndUpdateDb,
  startScheduler,
} from './server/scheduler.ts';
import { LIVE_REAL_FEEDS, syncAllLiveFeeds } from './server/liveJobIngest.ts';
import {
  INDIA_SOURCE_NETWORK,
  toFirestoreSourcePayload,
} from './src/data/indiaSourceNetwork.ts';
import {
  REFERENCE_EXAM_CALENDAR,
} from './src/data/taxonomy.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;

// Initialize SQLite database & VAPID keys synchronously before accepting requests
getDb();
getOrInitVapidConfig();

// ── Auth Helpers ─────────────────────────────────────────────────────────────
export interface SessionUser {
  uid: string;
  email: string;
  fullName: string;
  role: 'SUPER_ADMIN' | 'ADMIN' | 'MODERATOR' | 'USER';
  status: string;
}

interface AuthedRequest extends Request {
  authUser?: SessionUser;
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function extractBearerToken(req: Request): string {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice('Bearer '.length).trim();
  }
  const qToken = typeof req.query.token === 'string' ? req.query.token.trim() : '';
  return qToken;
}

function resolveUserFromToken(token: string): SessionUser | null {
  if (!token) return null;
  const db = getDb();
  const tokenHash = hashToken(token);
  const sess = db
    .prepare('SELECT userId, expiresAt FROM sessions WHERE tokenHash = ?')
    .get(tokenHash) as { userId: string; expiresAt: string } | undefined;
  if (!sess) return null;
  if (sess.expiresAt < new Date().toISOString()) {
    db.prepare('DELETE FROM sessions WHERE tokenHash = ?').run(tokenHash);
    return null;
  }
  const userRow = db
    .prepare('SELECT uid, email, fullName, status FROM users WHERE uid = ?')
    .get(sess.userId) as { uid: string; email: string; fullName: string; status: string } | undefined;
  if (!userRow || userRow.status === 'suspended') return null;
  const staffRow = db
    .prepare('SELECT role, active FROM staff_roles WHERE uid = ?')
    .get(userRow.uid) as { role: string; active: number } | undefined;
  const role =
    staffRow && staffRow.active
      ? (staffRow.role as SessionUser['role'])
      : userRow.email.toLowerCase() === DEFAULT_ADMIN_EMAIL
      ? 'SUPER_ADMIN'
      : 'USER';
  return {
    uid: userRow.uid,
    email: userRow.email,
    fullName: userRow.fullName,
    role,
    status: userRow.status,
  };
}

const BOOTSTRAP_SUPER_ADMIN_EMAIL = (process.env.SUPER_ADMIN_EMAIL || 'dheerajchukka886@gmail.com').toLowerCase();

function upsertFirebaseUser(decoded: {
  uid: string;
  email?: string;
  name?: string;
  picture?: string;
  email_verified?: boolean;
  firebase?: { sign_in_provider?: string };
}): SessionUser | null {
  const email = (decoded.email ?? '').trim().toLowerCase();
  if (!email) return null;
  const db = getDb();
  const now = new Date().toISOString();

  // Never create duplicate accounts: match by firebaseUid OR email
  let existing = db
    .prepare('SELECT * FROM users WHERE firebaseUid = ? OR email = ?')
    .get(decoded.uid, email) as Record<string, unknown> | undefined;

  const fullName = (decoded.name || email.split('@')[0] || 'GovCareer User').slice(0, 120);
  const photoURL = (decoded.picture ?? '').slice(0, 500);
  const provider = decoded.firebase?.sign_in_provider === 'google.com' ? 'google' : 'password';

  let uid: string;
  if (existing) {
    uid = String(existing.uid);
    if (existing.status === 'suspended') return null;
    db.prepare(
      `UPDATE users SET
        firebaseUid = ?,
        fullName = CASE WHEN fullName = '' OR fullName = email THEN ? ELSE fullName END,
        photoURL = CASE WHEN ? != '' THEN ? ELSE photoURL END,
        authProvider = ?,
        updatedAt = ?
       WHERE uid = ?`
    ).run(decoded.uid, fullName, photoURL, photoURL, provider, now, uid);
  } else {
    uid = decoded.uid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
    db.prepare(
      `INSERT INTO users (
        uid, email, passwordHash, fullName, photoURL, authProvider, firebaseUid,
        nationality, qualifications, skills, certifications, examScores,
        preferredCategories, preferredLocations, notificationCategories,
        notificationStates, deadlineRemindersEnabled, agniveerAlertsEnabled,
        pushEnabled, status, createdAt, updatedAt
      ) VALUES (?, ?, '', ?, ?, ?, ?, 'Indian', '[]', '[]', '[]', '[]', '[]', '[]', '[]', '[]', 1, 1, 0, 'active', ?, ?)`
    ).run(uid, email, fullName, photoURL, provider, decoded.uid, now, now);

    createNotificationRecord({
      userId: uid,
      title: 'Welcome to GovCareer!',
      message: 'Your Google account is synced across web and Android. Enable notifications for Army/Agniveer, UPSC, SSC, Railway, and Tech alerts.',
      category: 'System',
    });
  }

  const staffRow = db
    .prepare('SELECT role, active FROM staff_roles WHERE uid = ?')
    .get(uid) as { role: string; active: number } | undefined;

  const isBootstrapOwner =
    decoded.email_verified === true &&
    (email === BOOTSTRAP_SUPER_ADMIN_EMAIL || email === DEFAULT_ADMIN_EMAIL);

  const role: SessionUser['role'] = isBootstrapOwner
    ? 'SUPER_ADMIN'
    : staffRow && staffRow.active
    ? (staffRow.role as SessionUser['role'])
    : 'USER';

  return { uid, email, fullName, role, status: 'active' };
}

async function resolveUserFromTokenAsync(token: string): Promise<SessionUser | null> {
  if (!token) return null;
  // 1. Check local session token first (fast path)
  const localUser = resolveUserFromToken(token);
  if (localUser) return localUser;

  // 2. Verify Firebase ID Token (JWTs always contain 2 dots) — shared across Website & Android!
  if (token.split('.').length === 3) {
    try {
      const decoded = await verifyFirebaseIdToken(token);
      return upsertFirebaseUser(decoded);
    } catch {
      return null;
    }
  }
  return null;
}

function attachUser(req: AuthedRequest, _res: Response, next: NextFunction) {
  const token = extractBearerToken(req);
  if (!token) {
    next();
    return;
  }
  resolveUserFromTokenAsync(token)
    .then((u) => {
      req.authUser = u ?? undefined;
      next();
    })
    .catch(() => next());
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  if (req.authUser) {
    next();
    return;
  }
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  resolveUserFromTokenAsync(token)
    .then((user) => {
      if (!user) {
        res.status(401).json({ error: 'Invalid or expired authentication session. Please sign in again.' });
        return;
      }
      req.authUser = user;
      next();
    })
    .catch(() => res.status(401).json({ error: 'Authentication verification failed.' }));
}

function requireStaff(req: AuthedRequest, res: Response, next: NextFunction) {
  requireAuth(req, res, () => {
    const r = req.authUser?.role;
    if (r === 'SUPER_ADMIN' || r === 'ADMIN' || r === 'MODERATOR') {
      next();
      return;
    }
    res.status(403).json({ error: 'Staff permission required (Moderator, Admin, or Super Admin).' });
  });
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  requireAuth(req, res, () => {
    const r = req.authUser?.role;
    if (r === 'SUPER_ADMIN' || r === 'ADMIN') {
      next();
      return;
    }
    res.status(403).json({ error: 'Admin permission required.' });
  });
}

function requireSuperAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  requireAuth(req, res, () => {
    if (req.authUser?.role === 'SUPER_ADMIN') {
      next();
      return;
    }
    res.status(403).json({ error: 'Super Admin permission required.' });
  });
}

function createSession(userId: string): { token: string; expiresAt: string } {
  const db = getDb();
  const token = generateSessionToken();
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  db.prepare(
    'INSERT INTO sessions (tokenHash, userId, expiresAt, createdAt) VALUES (?, ?, ?, ?)'
  ).run(hashToken(token), userId, expiresAt, new Date().toISOString());
  return { token, expiresAt };
}

function escapeCsvCell(value: unknown): string {
  const s = String(value ?? '').replace(/\r?\n/g, ' ');
  if (s.includes(',') || s.includes('"')) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function toIcsDate(dateStr: string): string {
  return dateStr.replace(/-/g, '').slice(0, 8);
}

function escapeIcsText(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

// Simple rate limiter
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
function checkRateLimit(key: string, maxRequests = 40, windowMs = 60_000): boolean {
  const now = Date.now();
  const entry = rateBuckets.get(key);
  if (!entry || entry.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= maxRequests) return false;
  entry.count += 1;
  return true;
}

// ── Express App ──────────────────────────────────────────────────────────────
const app = express();
app.use(express.json({ limit: '2mb' }));
app.use(attachUser);

// ── Public Health Check (Sanitized — zero internal backend details!) ─────────
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    status: 'healthy',
    timestamp: new Date().toISOString(),
  });
});

// ── Admin-Only System Diagnostics ────────────────────────────────────────────
app.get('/api/admin/health', requireAdmin, (_req, res) => {
  const db = getDb();
  const activeCount = (
    db
      .prepare(
        `SELECT COUNT(*) as cnt FROM opportunities WHERE status IN ('published','upcoming','closing_soon','postponed') AND isTestData = 0`
      )
      .get() as { cnt: number }
  ).cnt;
  const expiredCount = (
    db.prepare(`SELECT COUNT(*) as cnt FROM opportunities WHERE status = 'expired'`).get() as {
      cnt: number;
    }
  ).cnt;
  const sourcesCount = (
    db.prepare('SELECT COUNT(*) as cnt FROM sources WHERE active = 1').get() as { cnt: number }
  ).cnt;
  const mem = process.memoryUsage();
  const sched = getSchedulerStatus();
  const push = getPushPublicStatus();

  res.json({
    ok: true,
    service: 'GovCareer API',
    database: 'sqlite',
    nodeVersion: process.version,
    uptimeSeconds: Math.round(process.uptime()),
    memoryRssMb: Math.round(mem.rss / (1024 * 1024)),
    heapUsedMb: Math.round(mem.heapUsed / (1024 * 1024)),
    geminiConfigured: isGeminiConfigured(),
    webPushConfigured: push.webPushReady,
    fcmHttpV1Ready: push.fcmHttpV1Ready,
    pushSubscriptions: push.activeSubscriptions,
    registeredAndroidDevices: push.registeredAndroidDevices,
    telegramConfigured: push.telegramConfigured && push.telegramEnabled,
    activeSseConnections: getActiveSseCount(),
    activeJobs: activeCount,
    expiredRemovedJobs: expiredCount,
    officialSources: sourcesCount,
    scheduler: sched,
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/worker/status', requireAdmin, (_req, res) => {
  const sched = getSchedulerStatus();
  const push = getPushPublicStatus();
  res.json({
    runtimeMode: 'integrated_scheduler_sse_fcm_webpush',
    uptimeSeconds: Math.round(process.uptime()),
    memoryRssMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
    operational: {
      realtimeSseBroadcast: true,
      ssrfSafeHtmlAndPdfCollector: true,
      rssAndJsonFeedAutoImport: true,
      sha256ChangeDetection: true,
      automaticDeadlineExpirySweeper: sched.autoExpiryEnabled,
      fcmHttpV1: push.fcmHttpV1Ready,
      webPushReady: push.webPushReady,
      geminiExtraction: isGeminiConfigured(),
      telegramMobileBot: push.telegramEnabled && push.telegramConfigured,
    },
    scheduler: sched,
    push,
    timestamp: new Date().toISOString(),
  });
});

// ── Real-Time Server-Sent Events (SSE) Stream ────────────────────────────────
app.get('/api/events', (req: AuthedRequest, res) => {
  const cleanup = addSseClient(res, req.authUser?.uid);
  req.on('close', cleanup);
});

// ── Authentication Endpoints (Self-Hosted Email + Password with scrypt) ──────
const registerSchema = z.object({
  email: z.string().email().max(200),
  password: z.string().min(6, 'Password must be at least 6 characters.').max(128),
  fullName: z.string().min(2).max(120),
});

app.post('/api/auth/register', (req, res) => {
  if (!checkRateLimit(`reg:${req.ip}`, 15, 60_000)) {
    res.status(429).json({ error: 'Too many signup attempts. Wait a minute.' });
    return;
  }
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid registration details.' });
    return;
  }
  const db = getDb();
  const email = parsed.data.email.trim().toLowerCase();
  const existing = db.prepare('SELECT uid FROM users WHERE email = ?').get(email);
  if (existing) {
    res.status(409).json({ error: 'An account with this email already exists. Please sign in.' });
    return;
  }
  const uid = makeId('usr');
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO users (uid, email, passwordHash, fullName, nationality, qualifications, skills, certifications, examScores, preferredCategories, preferredLocations, notificationCategories, pushEnabled, status, createdAt, updatedAt)
     VALUES (?, ?, ?, ?, 'Indian', '[]', '[]', '[]', '[]', '[]', '[]', '[]', 0, 'active', ?, ?)`
  ).run(uid, email, hashPassword(parsed.data.password), parsed.data.fullName.trim(), now, now);

  createNotificationRecord({
    userId: uid,
    title: 'Welcome to GovCareer!',
    message: 'Complete your education profile to unlock instant eligibility checks and turn on Mobile Push Alerts for matching jobs.',
    category: 'System',
  });

  const session = createSession(uid);
  const profile = rowToUser(
    db.prepare('SELECT * FROM users WHERE uid = ?').get(uid) as Record<string, unknown>
  );
  res.status(201).json({
    token: session.token,
    expiresAt: session.expiresAt,
    user: { uid, email, fullName: parsed.data.fullName.trim(), role: 'USER' },
    profile,
    staffRole: null,
  });
});

const loginSchema = z.object({
  email: z.string().email().max(200),
  password: z.string().min(1).max(128),
});

app.post('/api/auth/login', (req, res) => {
  if (!checkRateLimit(`login:${req.ip}`, 25, 60_000)) {
    res.status(429).json({ error: 'Too many login attempts. Please wait a minute.' });
    return;
  }
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid email and password.' });
    return;
  }
  const db = getDb();
  const email = parsed.data.email.trim().toLowerCase();
  const row = db.prepare('SELECT * FROM users WHERE email = ?').get(email) as
    | Record<string, unknown>
    | undefined;
  if (!row || !verifyPassword(parsed.data.password, String(row.passwordHash))) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }
  if (row.status === 'suspended') {
    res.status(403).json({ error: 'This account has been suspended by an administrator.' });
    return;
  }
  const uid = String(row.uid);
  const staffRow = rowToStaffRole(
    db.prepare('SELECT * FROM staff_roles WHERE uid = ?').get(uid) as Record<string, unknown> | undefined
  );
  const role =
    staffRow && staffRow.active
      ? String(staffRow.role)
      : email === DEFAULT_ADMIN_EMAIL
      ? 'SUPER_ADMIN'
      : 'USER';

  const session = createSession(uid);
  res.json({
    token: session.token,
    expiresAt: session.expiresAt,
    user: { uid, email, fullName: String(row.fullName), role },
    profile: rowToUser(row),
    staffRole: staffRow,
  });
});

app.post('/api/auth/logout', (req, res) => {
  const token = extractBearerToken(req);
  if (token) {
    getDb().prepare('DELETE FROM sessions WHERE tokenHash = ?').run(hashToken(token));
  }
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const uid = req.authUser!.uid;
  const profile = rowToUser(
    db.prepare('SELECT * FROM users WHERE uid = ?').get(uid) as Record<string, unknown> | undefined
  );
  const staffRole = rowToStaffRole(
    db.prepare('SELECT * FROM staff_roles WHERE uid = ?').get(uid) as Record<string, unknown> | undefined
  );
  res.json({ user: req.authUser, profile, staffRole });
});

app.put('/api/auth/profile', requireAuth, (req: AuthedRequest, res) => {
  const uid = req.authUser!.uid;
  const body = (req.body ?? {}) as Record<string, unknown>;
  const db = getDb();
  const current = db.prepare('SELECT * FROM users WHERE uid = ?').get(uid) as
    | Record<string, unknown>
    | undefined;
  if (!current) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE users SET
      fullName = ?, photoURL = ?, dob = ?, state = ?, domicile = ?, reservationCategory = ?,
      nationality = ?, qualifications = ?, skills = ?, certifications = ?,
      experienceYears = ?, examScores = ?, preferredCategories = ?,
      preferredLocations = ?, workModePreference = ?, notificationCategories = ?,
      notificationStates = ?, deadlineRemindersEnabled = ?, agniveerAlertsEnabled = ?,
      pushEnabled = ?, updatedAt = ?
     WHERE uid = ?`
  ).run(
    String(body.fullName ?? current.fullName).slice(0, 120),
    String(body.photoURL ?? current.photoURL ?? '').slice(0, 500),
    String(body.dob ?? current.dob ?? '').slice(0, 32),
    String(body.state ?? current.state ?? '').slice(0, 80),
    String(body.domicile ?? current.domicile ?? '').slice(0, 80),
    String(body.reservationCategory ?? current.reservationCategory ?? 'Prefer not to say').slice(0, 40),
    String(body.nationality ?? current.nationality ?? 'Indian').slice(0, 60),
    JSON.stringify(body.qualifications !== undefined ? body.qualifications : JSON.parse(String(current.qualifications || '[]'))),
    JSON.stringify(body.skills !== undefined ? body.skills : JSON.parse(String(current.skills || '[]'))),
    JSON.stringify(body.certifications !== undefined ? body.certifications : JSON.parse(String(current.certifications || '[]'))),
    Number(body.experienceYears ?? current.experienceYears ?? 0),
    JSON.stringify(body.examScores !== undefined ? body.examScores : JSON.parse(String(current.examScores || '[]'))),
    JSON.stringify(body.preferredCategories !== undefined ? body.preferredCategories : JSON.parse(String(current.preferredCategories || '[]'))),
    JSON.stringify(body.preferredLocations !== undefined ? body.preferredLocations : JSON.parse(String(current.preferredLocations || '[]'))),
    String(body.workModePreference ?? current.workModePreference ?? 'any').slice(0, 20),
    JSON.stringify(body.notificationCategories !== undefined ? body.notificationCategories : JSON.parse(String(current.notificationCategories || '[]'))),
    JSON.stringify(body.notificationStates !== undefined ? body.notificationStates : JSON.parse(String(current.notificationStates || '[]'))),
    (body.deadlineRemindersEnabled !== undefined ? Boolean(body.deadlineRemindersEnabled) : current.deadlineRemindersEnabled !== 0) ? 1 : 0,
    (body.agniveerAlertsEnabled !== undefined ? Boolean(body.agniveerAlertsEnabled) : current.agniveerAlertsEnabled !== 0) ? 1 : 0,
    (body.pushEnabled !== undefined ? Boolean(body.pushEnabled) : Boolean(current.pushEnabled)) ? 1 : 0,
    now,
    uid
  );
  // Sync notification preferences onto user's registered device tokens & push subscriptions
  if (Array.isArray(body.notificationCategories)) {
    const catsJson = JSON.stringify(body.notificationCategories.slice(0, 25));
    db.prepare('UPDATE device_tokens SET categories = ?, updatedAt = ? WHERE userId = ?').run(catsJson, now, uid);
    db.prepare('UPDATE push_subscriptions SET categories = ?, updatedAt = ? WHERE userId = ?').run(catsJson, now, uid);
  }
  const updated = rowToUser(
    db.prepare('SELECT * FROM users WHERE uid = ?').get(uid) as Record<string, unknown>
  );
  res.json({ profile: updated });
});

// Explicit Account Deletion (removes all personal data across website & Android)
app.delete('/api/auth/account', requireAuth, (req: AuthedRequest, res) => {
  const uid = req.authUser!.uid;
  const db = getDb();
  db.prepare('DELETE FROM saved_opportunities WHERE userId = ?').run(uid);
  db.prepare('DELETE FROM applications WHERE userId = ?').run(uid);
  db.prepare('DELETE FROM notifications WHERE userId = ?').run(uid);
  db.prepare('DELETE FROM device_tokens WHERE userId = ?').run(uid);
  db.prepare('DELETE FROM push_subscriptions WHERE userId = ?').run(uid);
  db.prepare('DELETE FROM sessions WHERE userId = ?').run(uid);
  db.prepare('DELETE FROM users WHERE uid = ?').run(uid);
  writeAuditLog({
    actorUid: uid,
    actorEmail: req.authUser!.email,
    actorRole: req.authUser!.role,
    action: 'ACCOUNT_DELETED',
    targetType: 'user',
    targetId: uid,
    summary: `User deleted their own GovCareer account and all personal records.`,
  });
  res.json({ ok: true, message: 'Your GovCareer account and personal data have been deleted.' });
});

// Public Auth client identifiers ONLY (zero internal database IDs or secrets!)
app.get('/api/auth/config', (_req, res) => {
  res.json({
    androidPackageName: 'com.govcareer.app',
    googleSignInEnabled: true,
  });
});

// ── Public Opportunities (Automatically Excludes Expired/Finished Jobs!) ─────
app.get('/api/opportunities', (req, res) => {
  const db = getDb();
  const istToday = getIstDateString();
  const includeArchived = req.query.includeArchived === 'true';

  const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
  const sector = typeof req.query.sector === 'string' ? req.query.sector.trim() : '';
  const category = typeof req.query.cat === 'string' ? req.query.cat.trim().toLowerCase() : '';
  const qual = typeof req.query.qual === 'string' ? req.query.qual.trim().toLowerCase() : '';
  const state = typeof req.query.state === 'string' ? req.query.state.trim().toLowerCase() : '';
  const defenceOnly = req.query.defence === 'true';
  const subCat = typeof req.query.subCategory === 'string' ? req.query.subCategory.trim().toLowerCase() : '';

  const rows = (
    includeArchived
      ? db.prepare('SELECT * FROM opportunities ORDER BY updatedAt DESC LIMIT 300').all()
      : db
          .prepare(
            `SELECT * FROM opportunities
             WHERE status IN ('published','upcoming','closing_soon','postponed')
               AND isTestData = 0
               AND (applicationEndDate = '' OR applicationEndDate >= ?)
             ORDER BY
               CASE status WHEN 'closing_soon' THEN 0 WHEN 'published' THEN 1 WHEN 'upcoming' THEN 2 ELSE 3 END,
               CASE WHEN applicationEndDate = '' THEN '9999-12-31' ELSE applicationEndDate END ASC,
               updatedAt DESC
             LIMIT 300`
          )
          .all(istToday)
  ) as Array<Record<string, unknown>>;

  let items = rows
    .map((r) => rowToOpportunity(r)!)
    .filter((o) => {
      if (sector && o.sector !== sector) return false;
      if (category && String(o.category).toLowerCase() !== category) return false;
      if (subCat && !String(o.subCategory ?? '').toLowerCase().includes(subCat)) return false;
      if (
        defenceOnly &&
        !['indian army & agniveer', 'indian navy', 'air force & agniveervayu', 'indian coast guard', 'capf & police'].includes(
          String(o.category).toLowerCase()
        )
      ) {
        return false;
      }
      if (qual && !(Array.isArray(o.qualifications) && o.qualifications.some((i) => String(i).toLowerCase().includes(qual)))) {
        return false;
      }
      if (state && state !== 'all india') {
        const list = Array.isArray(o.states) ? o.states.map((s) => String(s).toLowerCase()) : [];
        if (!list.includes('all india') && !list.includes(state)) return false;
      }
      if (q) {
        const hay = `${o.title} ${o.organisation} ${o.department} ${o.category} ${(o.skills as string[]).join(' ')} ${(o.qualifications as string[]).join(' ')} ${o.locationText}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

  res.json({ items, total: items.length, istToday });
});

app.get('/api/opportunities/:id', (req, res) => {
  const db = getDb();
  const opp = rowToOpportunity(
    db.prepare('SELECT * FROM opportunities WHERE id = ?').get(req.params.id) as Record<string, unknown> | undefined
  );
  if (!opp) {
    res.status(404).json({ error: 'Opportunity not found.' });
    return;
  }
  const changes = db
    .prepare('SELECT * FROM opportunity_changes WHERE opportunityId = ? ORDER BY createdAt DESC LIMIT 30')
    .all(req.params.id) as Array<Record<string, unknown>>;
  res.json({
    opportunity: opp,
    changes: changes.map((c) => ({
      id: c.id,
      changeType: c.changeType,
      summary: c.summary,
      createdAt: c.createdAt,
      changedFields: (() => {
        try {
          return JSON.parse(String(c.changedFields || '[]'));
        } catch {
          return [];
        }
      })(),
    })),
  });
});

// Downloadable .ics calendar reminder for phones (Android / iOS / Google / Apple Calendar)
app.get('/api/opportunities/:id/calendar.ics', (req, res) => {
  const db = getDb();
  const opp = rowToOpportunity(
    db.prepare('SELECT * FROM opportunities WHERE id = ?').get(req.params.id) as Record<string, unknown> | undefined
  );
  if (!opp) {
    res.status(404).send('Not found');
    return;
  }
  const targetDate = String(opp.applicationEndDate || opp.examDate || getIstDateString());
  const ymd = toIcsDate(targetDate);
  const nextDay = new Date(`${targetDate}T00:00:00Z`);
  nextDay.setUTCDate(nextDay.getUTCDate() + 1);
  const endYmd = nextDay.toISOString().slice(0, 10).replace(/-/g, '');
  const nowStamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const applyUrl = String(opp.applicationUrl || opp.sourceUrl || '');

  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//GovCareer//Job Deadline Reminder//EN',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${opp.id}@govcareer.in`,
    `DTSTAMP:${nowStamp}`,
    `DTSTART;VALUE=DATE:${ymd}`,
    `DTEND;VALUE=DATE:${endYmd}`,
    `SUMMARY:${escapeIcsText(`Deadline: ${String(opp.title)}`)}`,
    `DESCRIPTION:${escapeIcsText(`${String(opp.organisation)}\nApply on official site: ${applyUrl}`)}`,
    `URL:${applyUrl}`,
    'BEGIN:VALARM',
    'TRIGGER:-P2D',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeIcsText(`2 days left to apply for ${String(opp.title)}`)}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');

  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="govcareer-${String(opp.id).replace(/[^a-zA-Z0-9_-]/g, '')}.ics"`);
  res.send(ics);
});

// ── Admin / Staff Opportunities CRUD + Auto-Notify + Auto-Archive ────────────
app.get('/api/admin/opportunities', requireStaff, (_req, res) => {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM opportunities ORDER BY updatedAt DESC LIMIT 500')
    .all() as Array<Record<string, unknown>>;
  res.json({ items: rows.map((r) => rowToOpportunity(r)!) });
});

app.get('/api/admin/opportunity-changes', requireStaff, (_req, res) => {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM opportunity_changes ORDER BY createdAt DESC LIMIT 120')
    .all() as Array<Record<string, unknown>>;
  res.json({
    items: rows.map((c) => ({
      ...c,
      changedFields: (() => {
        try {
          return JSON.parse(String(c.changedFields || '[]'));
        } catch {
          return [];
        }
      })(),
    })),
  });
});

app.post('/api/opportunities', requireStaff, async (req: AuthedRequest, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const notifyUsers = body.notifyUsers !== false;
  const db = getDb();
  const actor = req.authUser!;
  const result = upsertOpportunityRecord(
    db,
    { ...body, createdBy: String(body.createdBy || actor.uid) },
    actor.email
  );
  writeAuditLog({
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: result.isNew ? 'OPPORTUNITY_CREATED' : 'OPPORTUNITY_UPDATED',
    targetType: 'opportunity',
    targetId: String(result.record.id),
    summary: `${result.isNew ? 'Created' : 'Updated'} "${String(result.record.title)}" (${String(result.record.status)}).`,
  });

  // Immediately evaluate expiry/closing status after save
  await runExpirySweep('post-save');

  // Re-read fresh state
  const fresh = rowToOpportunity(
    db.prepare('SELECT * FROM opportunities WHERE id = ?').get(String(result.record.id)) as Record<string, unknown>
  )!;
  broadcastEvent('opportunities_changed', { id: fresh.id, isNew: result.isNew });

  // Push mobile notification when a live job is published or updated
  if (
    notifyUsers &&
    PUBLIC_STATUSES.includes(String(fresh.status) as (typeof PUBLIC_STATUSES)[number]) &&
    !fresh.isTestData &&
    (result.isNew || result.changedFields.length > 0)
  ) {
    void dispatchMobileAlert({
      title: result.isNew
        ? `New Job: ${String(fresh.title).slice(0, 75)}`
        : `Job Updated: ${String(fresh.title).slice(0, 75)}`,
      body: `${String(fresh.organisation)}${fresh.applicationEndDate ? ` · Last Date: ${String(fresh.applicationEndDate)}` : ''}. Tap to view official apply link.`,
      category: String(fresh.category),
      opportunityId: String(fresh.id),
      officialUrl: String(fresh.applicationUrl || fresh.sourceUrl),
      states: Array.isArray(fresh.states) ? (fresh.states as string[]) : [],
    });
  }

  res.status(result.isNew ? 201 : 200).json({ opportunity: fresh, ...result });
});

app.put('/api/opportunities/:id', requireStaff, async (req: AuthedRequest, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const notifyUsers = body.notifyUsers !== false;
  const db = getDb();
  const actor = req.authUser!;
  const result = upsertOpportunityRecord(db, { ...body, id: req.params.id }, actor.email);
  writeAuditLog({
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'OPPORTUNITY_UPDATED',
    targetType: 'opportunity',
    targetId: req.params.id,
    summary: `Updated "${String(result.record.title)}" — ${result.changedFields.join(', ') || 'metadata'}.`,
  });
  await runExpirySweep('post-update');
  const fresh = rowToOpportunity(
    db.prepare('SELECT * FROM opportunities WHERE id = ?').get(req.params.id) as Record<string, unknown>
  )!;
  broadcastEvent('opportunities_changed', { id: fresh.id, updated: true });

  if (
    notifyUsers &&
    PUBLIC_STATUSES.includes(String(fresh.status) as (typeof PUBLIC_STATUSES)[number]) &&
    !fresh.isTestData &&
    result.changedFields.length > 0
  ) {
    const deadlineChanged = result.changedFields.includes('applicationEndDate');
    void dispatchMobileAlert({
      title: deadlineChanged
        ? `Deadline Updated: ${String(fresh.title).slice(0, 65)}`
        : `Updated: ${String(fresh.title).slice(0, 75)}`,
      body: `${String(fresh.organisation)}${fresh.applicationEndDate ? ` · Last Date: ${String(fresh.applicationEndDate)}` : ''}.`,
      category: String(fresh.category),
      opportunityId: String(fresh.id),
      officialUrl: String(fresh.applicationUrl || fresh.sourceUrl),
      states: Array.isArray(fresh.states) ? (fresh.states as string[]) : [],
    });
  }
  res.json({ opportunity: fresh, changedFields: result.changedFields });
});

// One-click extend deadline & auto-restore expired job
app.post('/api/opportunities/:id/extend', requireStaff, async (req: AuthedRequest, res) => {
  const newEndDate = String(req.body?.applicationEndDate ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(newEndDate)) {
    res.status(400).json({ error: 'Provide a valid deadline date (YYYY-MM-DD).' });
    return;
  }
  const db = getDb();
  const actor = req.authUser!;
  const result = upsertOpportunityRecord(
    db,
    {
      id: req.params.id,
      applicationEndDate: newEndDate,
      status: 'published',
      autoRemovedAt: '',
    },
    actor.email
  );
  await runExpirySweep('deadline-extend');
  const fresh = rowToOpportunity(
    db.prepare('SELECT * FROM opportunities WHERE id = ?').get(req.params.id) as Record<string, unknown>
  )!;
  writeAuditLog({
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'DEADLINE_EXTENDED',
    targetType: 'opportunity',
    targetId: req.params.id,
    summary: `Extended deadline for "${String(fresh.title)}" to ${newEndDate} and restored live listing.`,
  });
  broadcastEvent('opportunities_changed', { id: fresh.id, restored: true });
  void dispatchMobileAlert({
    title: `Deadline Extended: ${String(fresh.title).slice(0, 68)}`,
    body: `Now open until ${newEndDate} at ${String(fresh.organisation)}.`,
    category: String(fresh.category),
    opportunityId: String(fresh.id),
    officialUrl: String(fresh.applicationUrl || fresh.sourceUrl),
    states: Array.isArray(fresh.states) ? (fresh.states as string[]) : [],
  });
  res.json({ opportunity: fresh, changedFields: result.changedFields });
});

app.delete('/api/opportunities/:id', requireAdmin, (req: AuthedRequest, res) => {
  const db = getDb();
  const actor = req.authUser!;
  const existing = db
    .prepare('SELECT title FROM opportunities WHERE id = ?')
    .get(req.params.id) as { title: string } | undefined;
  db.prepare('DELETE FROM opportunities WHERE id = ?').run(req.params.id);
  writeAuditLog({
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'OPPORTUNITY_DELETED',
    targetType: 'opportunity',
    targetId: req.params.id,
    summary: `Deleted opportunity "${existing?.title ?? req.params.id}".`,
  });
  broadcastEvent('opportunities_changed', { id: req.params.id, deleted: true });
  res.json({ ok: true });
});

// ── Live Job Feeds Sync (Staff/Admin ONLY — never exposed publicly!) ─────────
app.get('/api/live-feeds', requireStaff, (_req, res) => {
  res.json({
    feeds: LIVE_REAL_FEEDS,
    scheduler: getSchedulerStatus(),
  });
});

app.post('/api/live-sync', requireStaff, async (req: AuthedRequest, res) => {
  const actor = req.authUser?.email || 'admin-sync';
  const result = await syncAllLiveFeeds({
    actor,
    notifyNew: Boolean(req.body?.notifyNew),
  });
  await runExpirySweep('post-live-sync');
  res.json(result);
});

// ── Automated Expiry & Scheduler Settings Endpoints ──────────────────────────
app.post('/api/admin/run-expiry-sweep', requireStaff, async (req: AuthedRequest, res) => {
  const result = await runExpirySweep(req.authUser!.email);
  res.json(result);
});

app.post('/api/admin/run-due-sources', requireStaff, async (req: AuthedRequest, res) => {
  const maxBatch = Math.min(12, Math.max(1, Number(req.body?.maxBatch) || 6));
  const result = await runDueSourcesSweep(maxBatch, 'manual');
  res.json(result);
});

app.get('/api/admin/settings', requireAdmin, (_req, res) => {
  const s = getAllSettings();
  res.json({
    autoExpiryEnabled: s.autoExpiryEnabled !== 'false',
    expiryIntervalSeconds: Number(s.expiryIntervalSeconds || 60),
    autoSourceSyncEnabled: s.autoSourceSyncEnabled !== 'false',
    sourceSyncIntervalMinutes: Number(s.sourceSyncIntervalMinutes || 60),
    closingSoonDays: Number(s.closingSoonDays || 7),
    autoPublishVerifiedFeeds: s.autoPublishVerifiedFeeds === 'true',
    telegramEnabled: s.telegramEnabled === 'true',
    telegramBotTokenSet: Boolean(s.telegramBotToken?.trim()),
    telegramChatId: s.telegramChatId || '',
    scheduler: getSchedulerStatus(),
    push: getPushPublicStatus(),
  });
});

app.put('/api/admin/settings', requireAdmin, (req: AuthedRequest, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  if (body.autoExpiryEnabled !== undefined) setSetting('autoExpiryEnabled', body.autoExpiryEnabled ? 'true' : 'false');
  if (body.expiryIntervalSeconds !== undefined) {
    setSetting('expiryIntervalSeconds', String(Math.max(30, Math.min(3600, Number(body.expiryIntervalSeconds) || 60))));
  }
  if (body.autoSourceSyncEnabled !== undefined) setSetting('autoSourceSyncEnabled', body.autoSourceSyncEnabled ? 'true' : 'false');
  if (body.sourceSyncIntervalMinutes !== undefined) {
    setSetting('sourceSyncIntervalMinutes', String(Math.max(5, Math.min(1440, Number(body.sourceSyncIntervalMinutes) || 60))));
  }
  if (body.closingSoonDays !== undefined) {
    setSetting('closingSoonDays', String(Math.max(1, Math.min(30, Number(body.closingSoonDays) || 7))));
  }
  if (body.autoPublishVerifiedFeeds !== undefined) {
    setSetting('autoPublishVerifiedFeeds', body.autoPublishVerifiedFeeds ? 'true' : 'false');
  }
  if (body.telegramEnabled !== undefined) setSetting('telegramEnabled', body.telegramEnabled ? 'true' : 'false');
  if (typeof body.telegramBotToken === 'string' && body.telegramBotToken.trim()) {
    setSetting('telegramBotToken', body.telegramBotToken.trim());
  }
  if (typeof body.telegramChatId === 'string') {
    setSetting('telegramChatId', body.telegramChatId.trim());
  }

  // Restart scheduler with updated intervals immediately
  startScheduler();

  writeAuditLog({
    actorUid: req.authUser!.uid,
    actorEmail: req.authUser!.email,
    actorRole: req.authUser!.role,
    action: 'SETTINGS_UPDATED',
    targetType: 'settings',
    targetId: 'scheduler',
    summary: 'Updated automated expiry, source sync, or mobile alert settings.',
  });
  res.json({ ok: true, scheduler: getSchedulerStatus() });
});

// ── Official Sources & Collector ─────────────────────────────────────────────
// Public directory returns only clean non-internal portal fields
app.get('/api/sources', (_req, res) => {
  const db = getDb();
  const rows = db
    .prepare('SELECT id, name, organisation, category, state, websiteUrl FROM sources WHERE active = 1 ORDER BY name ASC LIMIT 300')
    .all();
  res.json({ items: rows });
});

app.post('/api/sources', requireAdmin, (req: AuthedRequest, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const db = getDb();
  const now = new Date().toISOString();
  const id = String(body.id || makeId('src')).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 100);
  const existing = db.prepare('SELECT id FROM sources WHERE id = ?').get(id);
  if (existing) {
    db.prepare(
      `UPDATE sources SET
        name = ?, organisation = ?, category = ?, state = ?, websiteUrl = ?,
        collectionMethod = ?, schedule = ?, checkIntervalMinutes = ?,
        autoCollectEnabled = ?, permissionNotes = ?, healthStatus = ?,
        lastCheckedAt = ?, lastSuccessfulCollectionAt = ?, lastContentHash = ?,
        lastRunStatus = ?, consecutiveFailures = ?, nextScheduledAt = ?,
        lastHttpStatus = ?, lastError = ?, checkHistory = ?, active = ?, updatedAt = ?
       WHERE id = ?`
    ).run(
      String(body.name ?? ''),
      String(body.organisation ?? ''),
      String(body.category ?? ''),
      String(body.state ?? 'All India'),
      String(body.websiteUrl ?? ''),
      String(body.collectionMethod ?? 'official_portal_manual'),
      String(body.schedule ?? 'Every 6 hours'),
      Number(body.checkIntervalMinutes ?? 360),
      body.autoCollectEnabled === false ? 0 : 1,
      String(body.permissionNotes ?? ''),
      String(body.healthStatus ?? 'unchecked'),
      String(body.lastCheckedAt ?? ''),
      String(body.lastSuccessfulCollectionAt ?? ''),
      String(body.lastContentHash ?? ''),
      String(body.lastRunStatus ?? 'unchanged'),
      Number(body.consecutiveFailures ?? 0),
      String(body.nextScheduledAt ?? ''),
      Number(body.lastHttpStatus ?? 0),
      String(body.lastError ?? ''),
      JSON.stringify(Array.isArray(body.checkHistory) ? body.checkHistory.slice(0, 15) : []),
      body.active === false ? 0 : 1,
      now,
      id
    );
  } else {
    db.prepare(
      `INSERT INTO sources (
        id, name, organisation, category, state, websiteUrl, collectionMethod,
        schedule, checkIntervalMinutes, autoCollectEnabled, permissionNotes,
        healthStatus, lastCheckedAt, lastSuccessfulCollectionAt, lastContentHash,
        lastRunStatus, consecutiveFailures, nextScheduledAt, lastHttpStatus,
        lastError, checkHistory, active, createdAt, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      String(body.name ?? ''),
      String(body.organisation ?? ''),
      String(body.category ?? ''),
      String(body.state ?? 'All India'),
      String(body.websiteUrl ?? ''),
      String(body.collectionMethod ?? 'official_portal_manual'),
      String(body.schedule ?? 'Every 6 hours'),
      Number(body.checkIntervalMinutes ?? 360),
      body.autoCollectEnabled === false ? 0 : 1,
      String(body.permissionNotes ?? ''),
      String(body.healthStatus ?? 'unchecked'),
      String(body.lastCheckedAt ?? ''),
      String(body.lastSuccessfulCollectionAt ?? ''),
      String(body.lastContentHash ?? ''),
      String(body.lastRunStatus ?? 'unchanged'),
      Number(body.consecutiveFailures ?? 0),
      String(body.nextScheduledAt ?? now),
      Number(body.lastHttpStatus ?? 0),
      String(body.lastError ?? ''),
      JSON.stringify(Array.isArray(body.checkHistory) ? body.checkHistory.slice(0, 15) : []),
      body.active === false ? 0 : 1,
      now,
      now
    );
  }
  broadcastEvent('sources_changed', { sourceId: id });
  res.json({ ok: true, id });
});

app.post('/api/sources/sync-catalog', requireAdmin, (_req, res) => {
  const db = getDb();
  const now = new Date().toISOString();
  let created = 0;
  let skipped = 0;
  const insert = db.prepare(
    `INSERT OR IGNORE INTO sources (
      id, name, organisation, category, state, websiteUrl, collectionMethod,
      schedule, checkIntervalMinutes, autoCollectEnabled, permissionNotes,
      healthStatus, nextScheduledAt, active, createdAt, updatedAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 'unchecked', ?, 1, ?, ?)`
  );
  for (const entry of INDIA_SOURCE_NETWORK) {
    const p = toFirestoreSourcePayload(entry);
    const info = insert.run(
      p.id,
      p.name,
      p.organisation,
      p.category,
      p.state ?? 'All India',
      p.websiteUrl,
      p.collectionMethod,
      p.schedule ?? 'Every 6 hours',
      p.checkIntervalMinutes ?? 360,
      p.permissionNotes ?? '',
      now,
      now,
      now
    );
    if (info.changes > 0) created += 1;
    else skipped += 1;
  }
  broadcastEvent('sources_changed', { synced: created });
  res.json({ created, skipped, totalCatalog: INDIA_SOURCE_NETWORK.length });
});

app.post('/api/sources/check-url', requireAuth, async (req: AuthedRequest, res) => {
  if (!checkRateLimit(`url:${req.authUser!.uid}`, 30, 60_000)) {
    res.status(429).json({ error: 'Rate limit exceeded.' });
    return;
  }
  const rawUrl = String(req.body?.url ?? '').trim();
  const target = await isSafeExternalUrl(rawUrl);
  if (!target) {
    res.status(400).json({ error: 'Only public http:// or https:// URLs can be checked.' });
    return;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    let response = await fetch(target.toString(), {
      method: 'HEAD',
      redirect: 'manual',
      signal: controller.signal,
      headers: { 'User-Agent': 'GovCareer-LinkMonitor/3.0' },
    }).catch(() => null);
    if (!response || response.status === 405 || response.status === 403) {
      response = await fetch(target.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: { 'User-Agent': 'GovCareer-LinkMonitor/3.0' },
      });
    }
    const status = response.status;
    const reachable = status >= 200 && status < 400;
    res.json({
      url: target.toString(),
      status,
      reachable,
      healthStatus: reachable ? 'healthy' : status >= 500 ? 'error' : 'degraded',
      checkedAt: new Date().toISOString(),
    });
  } catch (err) {
    res.json({
      url: target.toString(),
      status: 0,
      reachable: false,
      healthStatus: 'error',
      error: err instanceof Error ? err.message : 'Network error',
      checkedAt: new Date().toISOString(),
    });
  } finally {
    clearTimeout(timer);
  }
});

app.post('/api/worker/run-source-check', requireStaff, async (req: AuthedRequest, res) => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  const result = await runSourceCheckAndUpdateDb({
    sourceId: String(b.sourceId ?? 'manual'),
    sourceName: String(b.sourceName ?? 'Official Source'),
    websiteUrl: String(b.websiteUrl ?? ''),
    collectionMethod: String(b.collectionMethod ?? ''),
    previousHash: String(b.previousHash ?? ''),
    etag: String(b.etag ?? ''),
    lastModified: String(b.lastModified ?? ''),
    autoExtract: b.autoExtract !== false,
    triggerType: 'manual',
    actorUid: req.authUser!.uid,
  });
  res.json(result);
});

app.get('/api/collection-runs', requireStaff, (_req, res) => {
  const rows = getDb()
    .prepare('SELECT * FROM collection_runs ORDER BY createdAt DESC LIMIT 100')
    .all();
  res.json({ items: rows });
});

app.post('/api/collection-runs', requireStaff, (req: AuthedRequest, res) => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  const id = makeId('run');
  getDb()
    .prepare(
      `INSERT INTO collection_runs (
        id, sourceId, sourceName, sourceUrl, triggerType, status, httpStatus,
        contentType, bytesFetched, contentHash, durationMs, retryCount,
        detectedDraftTitle, errorMessage, actorUid, createdAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      id,
      String(b.sourceId ?? ''),
      String(b.sourceName ?? ''),
      String(b.sourceUrl ?? ''),
      String(b.triggerType ?? 'manual'),
      String(b.status ?? 'unchanged'),
      Number(b.httpStatus ?? 0),
      String(b.contentType ?? ''),
      Number(b.bytesFetched ?? 0),
      String(b.contentHash ?? ''),
      Number(b.durationMs ?? 0),
      Number(b.retryCount ?? 0),
      String(b.detectedDraftTitle ?? ''),
      String(b.errorMessage ?? ''),
      req.authUser!.uid,
      new Date().toISOString()
    );
  res.json({ id });
});

// ── AI Extraction (Optional GEMINI_API_KEY) ──────────────────────────────────
app.post('/api/ai/extract-opportunity', requireStaff, async (req: AuthedRequest, res) => {
  const rawText = String(req.body?.rawText ?? '').trim();
  const sourceUrl = String(req.body?.sourceUrl ?? '').trim();
  const sourceName = String(req.body?.sourceName ?? '').trim();
  if (rawText.length < 40) {
    res.status(400).json({ error: 'Paste at least 40 characters of official notification text.' });
    return;
  }
  if (!isGeminiConfigured()) {
    res.status(503).json({
      error: 'GEMINI_API_KEY is not set in environment variables. Add it to enable AI extraction.',
    });
    return;
  }
  if (sourceUrl && !(await isSafeExternalUrl(sourceUrl))) {
    res.status(400).json({ error: 'Source URL must be a valid public http(s) URL.' });
    return;
  }
  try {
    const extracted = await runGeminiExtraction(rawText, sourceName, sourceUrl);
    const checksum = crypto.createHash('sha256').update(rawText).digest('hex').slice(0, 32);
    res.json({
      extracted,
      checksum,
      notice: 'Extracted fields are queued as pending verification before publishing.',
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Extraction failed.' });
  }
});

// ── Public Push Key (Sanitized — zero internal diagnostics or secret names!) ──
app.get('/api/push/config', (_req, res) => {
  const push = getPushPublicStatus();
  res.json({
    webPushReady: push.webPushReady,
    vapidPublicKey: push.vapidPublicKey,
    serviceWorkerUrl: push.serviceWorkerUrl,
  });
});

// Admin-only full push/FCM diagnostics
app.get('/api/fcm/config', requireAdmin, (_req, res) => {
  const push = getPushPublicStatus();
  res.json({
    fcmHttpV1Ready: push.fcmHttpV1Ready,
    vapidConfigured: push.webPushReady,
    vapidKey: push.vapidPublicKey,
    activeSubscriptions: push.activeSubscriptions,
    registeredAndroidDevices: push.registeredAndroidDevices,
    androidChannelId: push.androidChannelId,
    telegramConfigured: push.telegramConfigured,
    telegramEnabled: push.telegramEnabled,
    serviceWorkerUrl: '/sw.js',
    checkedAt: push.checkedAt,
  });
});

app.post('/api/push/subscribe', (req: AuthedRequest, res) => {
  const sub = req.body?.subscription as { endpoint?: string; keys?: { p256dh?: string; auth?: string } } | undefined;
  if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) {
    res.status(400).json({ error: 'Invalid Web Push subscription payload.' });
    return;
  }
  const categories = Array.isArray(req.body?.categories) ? req.body.categories.map(String) : [];
  const states = Array.isArray(req.body?.states) ? req.body.states.map(String) : [];
  const result = savePushSubscription({
    userId: req.authUser?.uid ?? '',
    endpoint: sub.endpoint,
    keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth },
    userAgent: String(req.headers['user-agent'] ?? ''),
    categories,
    states,
  });
  if (req.authUser?.uid) {
    getDb()
      .prepare('UPDATE users SET pushEnabled = 1, notificationCategories = ?, updatedAt = ? WHERE uid = ?')
      .run(JSON.stringify(categories), new Date().toISOString(), req.authUser.uid);
  }
  res.json({
    subscribed: true,
    ...result,
    message: 'Mobile Web Push enabled! You will receive lock-screen alerts for new jobs, updates, and closing deadlines.',
  });
});

app.post('/api/push/unsubscribe', (req, res) => {
  const endpoint = String(req.body?.endpoint ?? '').trim();
  if (endpoint) removePushSubscription(endpoint);
  res.json({ ok: true });
});

app.post('/api/push/test', requireAuth, async (req: AuthedRequest, res) => {
  const result = await dispatchMobileAlert({
    title: 'GovCareer Mobile Alert Test',
    body: 'Success! Your device is connected to live job updates, deadline reminders, and official link alerts.',
    category: 'System',
    targetUserId: req.authUser!.uid,
  });
  res.json(result);
});

app.post('/api/push/send', requireAdmin, async (req: AuthedRequest, res) => {
  const title = String(req.body?.title ?? '').trim();
  const body = String(req.body?.body ?? '').trim();
  const category = String(req.body?.category ?? 'Broadcast').trim();
  const opportunityId = String(req.body?.opportunityId ?? '').trim();
  const officialUrl = String(req.body?.officialUrl ?? '').trim();
  if (!title || !body) {
    res.status(400).json({ error: 'Title and message body are required.' });
    return;
  }
  const result = await dispatchMobileAlert({
    title,
    body,
    category,
    opportunityId: opportunityId || undefined,
    officialUrl: officialUrl || undefined,
    targetUserId: req.body?.targetUid ? String(req.body.targetUid) : undefined,
  });
  res.json(result);
});

app.post('/api/fcm/register-token', requireAuth, (req: AuthedRequest, res) => {
  const token = String(req.body?.token ?? '').trim();
  if (token.length < 30) {
    res.status(400).json({ error: 'Valid FCM registration token is required.' });
    return;
  }
  const platform = req.body?.platform === 'web' ? 'web' : 'android';
  const categories = Array.isArray(req.body?.categories) ? req.body.categories.map(String) : [];
  const states = Array.isArray(req.body?.states) ? req.body.states.map(String) : [];
  const result = saveDeviceToken({
    userId: req.authUser!.uid,
    token,
    platform,
    deviceModel: String(req.body?.deviceModel ?? ''),
    appVersion: String(req.body?.appVersion ?? ''),
    categories,
    states,
  });
  res.json({ registered: true, persisted: true, ...result, message: 'Device token registered for FCM notifications.' });
});

app.post('/api/fcm/unregister-token', (req, res) => {
  const token = String(req.body?.token ?? '').trim();
  if (token) deactivateDeviceToken(token);
  res.json({ ok: true });
});

app.get('/api/admin/campaigns', requireStaff, (_req, res) => {
  const rows = getDb()
    .prepare('SELECT * FROM notification_campaigns ORDER BY createdAt DESC LIMIT 60')
    .all();
  res.json({ items: rows });
});

app.post('/api/fcm/send', requireAdmin, async (req: AuthedRequest, res) => {
  const result = await dispatchMobileAlert({
    title: String(req.body?.title ?? 'GovCareer Alert'),
    body: String(req.body?.body ?? 'A verified opportunity was updated.'),
    category: String(req.body?.category ?? 'Broadcast'),
    opportunityId: String(req.body?.opportunityId ?? '') || undefined,
    officialUrl: String(req.body?.officialUrl ?? '') || undefined,
    topic: String(req.body?.topic ?? '') || undefined,
    createdBy: req.authUser!.email,
    recordCampaign: true,
  });
  res.json({
    delivered: result.fcmSent > 0 || result.pushSent > 0 || result.inAppCreated,
    sentCount: result.fcmSent + result.pushSent,
    failedCount: result.fcmFailed + result.pushFailed,
    ...result,
  });
});

// Duplicate Detection & Merge API for Admin Dashboard
app.get('/api/admin/duplicates', requireStaff, (_req, res) => {
  const rows = getDb()
    .prepare(
      `SELECT id, title, organisation, category, applicationEndDate, applicationUrl, status, checksum, createdAt
       FROM opportunities ORDER BY createdAt DESC LIMIT 500`
    )
    .all() as Array<Record<string, unknown>>;

  const buckets = new Map<string, Array<Record<string, unknown>>>();
  for (const r of rows) {
    const normTitle = String(r.title ?? '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .split(' ')
      .slice(0, 6)
      .join(' ');
    const normOrg = String(r.organisation ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const key = `${normOrg}::${normTitle}`;
    if (normTitle.length < 8) continue;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key)!.push(r);
  }

  const groups = Array.from(buckets.entries())
    .filter(([, list]) => list.length > 1)
    .map(([key, items]) => ({ key, count: items.length, items }));

  res.json({ groups, totalDuplicateGroups: groups.length });
});

app.post('/api/admin/duplicates/remove', requireAdmin, (req: AuthedRequest, res) => {
  const removeIds = Array.isArray(req.body?.removeIds) ? req.body.removeIds.map(String) : [];
  if (!removeIds.length) {
    res.status(400).json({ error: 'No duplicate IDs provided.' });
    return;
  }
  const db = getDb();
  let deleted = 0;
  for (const id of removeIds) {
    const r = db.prepare('DELETE FROM opportunities WHERE id = ?').run(id);
    deleted += Number(r.changes);
  }
  writeAuditLog({
    actorUid: req.authUser!.uid,
    actorEmail: req.authUser!.email,
    actorRole: req.authUser!.role,
    action: 'DUPLICATES_REMOVED',
    targetType: 'opportunity',
    targetId: removeIds.join(',').slice(0, 120),
    summary: `Removed ${deleted} duplicate job record(s).`,
  });
  broadcastEvent('opportunities_changed', { reason: 'duplicates_removed', deleted });
  res.json({ deleted });
});

// ── Notifications ────────────────────────────────────────────────────────────
app.get('/api/notifications', requireAuth, (req: AuthedRequest, res) => {
  const uid = req.authUser!.uid;
  const rows = getDb()
    .prepare(
      `SELECT * FROM notifications WHERE userId = ? OR userId = 'ALL' ORDER BY createdAt DESC LIMIT 60`
    )
    .all(uid) as Array<Record<string, unknown>>;
  res.json({
    items: rows.map((r) => ({ ...r, isRead: Boolean(r.isRead) })),
  });
});

app.post('/api/notifications', requireAdmin, async (req: AuthedRequest, res) => {
  const title = String(req.body?.title ?? '').trim();
  const message = String(req.body?.message ?? '').trim();
  const category = String(req.body?.category ?? 'Broadcast').trim();
  const userId = String(req.body?.userId ?? 'ALL').trim();
  const opportunityId = String(req.body?.opportunityId ?? '').trim();
  if (!title || !message) {
    res.status(400).json({ error: 'Title and message are required.' });
    return;
  }
  const result = await dispatchMobileAlert({
    title,
    body: message,
    category,
    opportunityId: opportunityId || undefined,
    targetUserId: userId === 'ALL' ? undefined : userId,
  });
  res.status(201).json(result);
});

app.post('/api/notifications/:id/read', requireAuth, (req, res) => {
  getDb().prepare('UPDATE notifications SET isRead = 1 WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

app.post('/api/notifications/read-all', requireAuth, (req: AuthedRequest, res) => {
  const uid = req.authUser!.uid;
  getDb().prepare(`UPDATE notifications SET isRead = 1 WHERE userId = ? OR userId = 'ALL'`).run(uid);
  res.json({ ok: true });
});

// ── Saved Jobs & Application Tracker ─────────────────────────────────────────
app.get('/api/saved', requireAuth, (req: AuthedRequest, res) => {
  const rows = getDb()
    .prepare('SELECT * FROM saved_opportunities WHERE userId = ? ORDER BY savedAt DESC LIMIT 150')
    .all(req.authUser!.uid);
  res.json({ items: rows });
});

app.post('/api/saved/toggle', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const uid = req.authUser!.uid;
  const oppId = String(req.body?.opportunityId ?? '').trim();
  if (!oppId) {
    res.status(400).json({ error: 'opportunityId is required.' });
    return;
  }
  const existing = db
    .prepare('SELECT id FROM saved_opportunities WHERE userId = ? AND opportunityId = ?')
    .get(uid, oppId) as { id: string } | undefined;
  if (existing) {
    db.prepare('DELETE FROM saved_opportunities WHERE id = ?').run(existing.id);
    res.json({ saved: false });
    return;
  }
  const opp = rowToOpportunity(
    db.prepare('SELECT * FROM opportunities WHERE id = ?').get(oppId) as Record<string, unknown> | undefined
  );
  db.prepare(
    `INSERT INTO saved_opportunities (id, userId, opportunityId, opportunityTitle, organisation, applicationEndDate, savedAt)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    makeId('sav'),
    uid,
    oppId,
    String(opp?.title ?? req.body?.opportunityTitle ?? ''),
    String(opp?.organisation ?? req.body?.organisation ?? ''),
    String(opp?.applicationEndDate ?? req.body?.applicationEndDate ?? ''),
    new Date().toISOString()
  );
  res.json({ saved: true });
});

app.get('/api/applications', requireAuth, (req: AuthedRequest, res) => {
  const rows = getDb()
    .prepare('SELECT * FROM applications WHERE userId = ? ORDER BY updatedAt DESC LIMIT 150')
    .all(req.authUser!.uid);
  res.json({ items: rows });
});

app.post('/api/applications', requireAuth, (req: AuthedRequest, res) => {
  const db = getDb();
  const uid = req.authUser!.uid;
  const b = (req.body ?? {}) as Record<string, unknown>;
  const oppId = String(b.opportunityId ?? '').trim();
  if (!oppId) {
    res.status(400).json({ error: 'opportunityId is required.' });
    return;
  }
  const now = new Date().toISOString();
  const existing = db
    .prepare('SELECT id FROM applications WHERE userId = ? AND opportunityId = ?')
    .get(uid, oppId) as { id: string } | undefined;
  if (existing) {
    db.prepare(
      `UPDATE applications SET status = ?, appliedDate = ?, nextDeadline = ?, notes = ?, updatedAt = ? WHERE id = ?`
    ).run(
      String(b.status ?? 'interested'),
      String(b.appliedDate ?? ''),
      String(b.nextDeadline ?? ''),
      String(b.notes ?? '').slice(0, 1000),
      now,
      existing.id
    );
    res.json({ id: existing.id });
    return;
  }
  const id = makeId('app');
  db.prepare(
    `INSERT INTO applications (id, userId, opportunityId, opportunityTitle, organisation, applicationUrl, status, appliedDate, nextDeadline, notes, createdAt, updatedAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    uid,
    oppId,
    String(b.opportunityTitle ?? '').slice(0, 200),
    String(b.organisation ?? '').slice(0, 160),
    String(b.applicationUrl ?? '').slice(0, 500),
    String(b.status ?? 'interested'),
    String(b.appliedDate ?? ''),
    String(b.nextDeadline ?? ''),
    String(b.notes ?? '').slice(0, 1000),
    now,
    now
  );
  res.status(201).json({ id });
});

app.delete('/api/applications/:id', requireAuth, (req: AuthedRequest, res) => {
  getDb()
    .prepare('DELETE FROM applications WHERE id = ? AND userId = ?')
    .run(req.params.id, req.authUser!.uid);
  res.json({ ok: true });
});

// CSV Exports
app.get('/api/export/applications.csv', requireAuth, (req: AuthedRequest, res) => {
  const rows = getDb()
    .prepare('SELECT opportunityTitle, organisation, status, appliedDate, nextDeadline, applicationUrl, notes FROM applications WHERE userId = ?')
    .all(req.authUser!.uid) as Array<Record<string, unknown>>;
  const header = 'Title,Organisation,Status,Applied Date,Deadline,Official URL,Notes';
  const lines = rows.map((r) =>
    [r.opportunityTitle, r.organisation, r.status, r.appliedDate, r.nextDeadline, r.applicationUrl, r.notes]
      .map(escapeCsvCell)
      .join(',')
  );
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="govcareer-applications.csv"');
  res.send([header, ...lines].join('\n'));
});

app.get('/api/admin/export/opportunities.csv', requireStaff, (_req, res) => {
  const rows = getDb()
    .prepare('SELECT id, title, organisation, sector, category, status, applicationEndDate, vacanciesText, salaryText, applicationUrl, sourceUrl FROM opportunities ORDER BY updatedAt DESC')
    .all() as Array<Record<string, unknown>>;
  const header = 'ID,Title,Organisation,Sector,Category,Status,Deadline,Vacancies,Salary,Official Apply URL,Source URL';
  const lines = rows.map((r) =>
    [r.id, r.title, r.organisation, r.sector, r.category, r.status, r.applicationEndDate, r.vacanciesText, r.salaryText, r.applicationUrl, r.sourceUrl]
      .map(escapeCsvCell)
      .join(',')
  );
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="govcareer-opportunities.csv"');
  res.send([header, ...lines].join('\n'));
});

// ── Link Reports ─────────────────────────────────────────────────────────────
app.post('/api/link-reports', requireAuth, (req: AuthedRequest, res) => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  const id = makeId('rep');
  const now = new Date().toISOString();
  getDb()
    .prepare(
      `INSERT INTO link_reports (id, opportunityId, opportunityTitle, reportedUrl, reason, details, reporterId, status, resolutionNote, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'open', '', ?, ?)`
    )
    .run(
      id,
      String(b.opportunityId ?? ''),
      String(b.opportunityTitle ?? ''),
      String(b.reportedUrl ?? ''),
      String(b.reason ?? 'broken_link'),
      String(b.details ?? '').slice(0, 600),
      req.authUser!.uid,
      now,
      now
    );
  res.status(201).json({ id });
});

app.get('/api/link-reports', requireStaff, (_req, res) => {
  const rows = getDb()
    .prepare('SELECT * FROM link_reports ORDER BY createdAt DESC LIMIT 100')
    .all();
  res.json({ items: rows });
});

app.put('/api/link-reports/:id', requireStaff, (req: AuthedRequest, res) => {
  getDb()
    .prepare('UPDATE link_reports SET status = ?, resolutionNote = ?, updatedAt = ? WHERE id = ?')
    .run(
      String(req.body?.status ?? 'resolved'),
      String(req.body?.resolutionNote ?? '').slice(0, 500),
      new Date().toISOString(),
      req.params.id
    );
  res.json({ ok: true });
});

// ── Exam Calendar ────────────────────────────────────────────────────────────
app.get('/api/exams', (_req, res) => {
  const rows = getDb()
    .prepare('SELECT * FROM exam_calendar ORDER BY expectedDate ASC LIMIT 100')
    .all() as Array<Record<string, unknown>>;
  res.json({ items: rows.map((r) => rowToExam(r)!) });
});

app.post('/api/exams/seed', requireAdmin, (_req, res) => {
  const db = getDb();
  const now = new Date().toISOString();
  const stmt = db.prepare(
    `INSERT OR REPLACE INTO exam_calendar (id, examName, conductingBody, category, stage, expectedDate, officialUrl, isConfirmed, isTestData, notes, updatedAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const e of REFERENCE_EXAM_CALENDAR) {
    stmt.run(e.id, e.examName, e.conductingBody, e.category, e.stage ?? '', e.expectedDate, e.officialUrl, e.isConfirmed ? 1 : 0, e.isTestData ? 1 : 0, e.notes ?? '', now);
  }
  broadcastEvent('exams_changed', { seeded: REFERENCE_EXAM_CALENDAR.length });
  res.json({ count: REFERENCE_EXAM_CALENDAR.length });
});

// ── Admin Users, Staff Roles, Audit Logs, Fixture Seed ───────────────────────
app.get('/api/admin/users', requireAdmin, (_req, res) => {
  const rows = getDb().prepare('SELECT * FROM users ORDER BY createdAt DESC LIMIT 200').all() as Array<Record<string, unknown>>;
  res.json({ items: rows.map((r) => rowToUser(r)!) });
});

app.put('/api/admin/users/:uid/status', requireSuperAdmin, (req, res) => {
  const status = req.body?.status === 'suspended' ? 'suspended' : 'active';
  getDb().prepare('UPDATE users SET status = ?, updatedAt = ? WHERE uid = ?').run(status, new Date().toISOString(), req.params.uid);
  res.json({ ok: true });
});

app.get('/api/admin/staff-roles', requireAdmin, (_req, res) => {
  const rows = getDb().prepare('SELECT * FROM staff_roles ORDER BY updatedAt DESC LIMIT 100').all() as Array<Record<string, unknown>>;
  res.json({ items: rows.map((r) => rowToStaffRole(r)!) });
});

app.post('/api/admin/staff-roles', requireSuperAdmin, (req: AuthedRequest, res) => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  const uid = String(b.uid ?? '').trim();
  const email = String(b.email ?? '').trim();
  if (!uid || !email) {
    res.status(400).json({ error: 'uid and email are required.' });
    return;
  }
  getDb()
    .prepare(
      `INSERT INTO staff_roles (uid, email, fullName, role, assignedCategories, assignedStates, active, grantedBy, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(uid) DO UPDATE SET email = excluded.email, fullName = excluded.fullName, role = excluded.role,
         assignedCategories = excluded.assignedCategories, assignedStates = excluded.assignedStates,
         active = excluded.active, grantedBy = excluded.grantedBy, updatedAt = excluded.updatedAt`
    )
    .run(
      uid,
      email,
      String(b.fullName ?? ''),
      String(b.role ?? 'USER'),
      JSON.stringify(Array.isArray(b.assignedCategories) ? b.assignedCategories : []),
      JSON.stringify(Array.isArray(b.assignedStates) ? b.assignedStates : []),
      b.active === false ? 0 : 1,
      req.authUser!.uid,
      new Date().toISOString()
    );
  res.json({ ok: true });
});

app.get('/api/admin/audit-logs', requireStaff, (_req, res) => {
  const rows = getDb().prepare('SELECT * FROM audit_logs ORDER BY createdAt DESC LIMIT 150').all();
  res.json({ items: rows });
});

app.post('/api/admin/audit-logs', requireStaff, (req: AuthedRequest, res) => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  writeAuditLog({
    actorUid: req.authUser!.uid,
    actorEmail: req.authUser!.email,
    actorRole: req.authUser!.role,
    action: String(b.action ?? 'ADMIN_ACTION'),
    targetType: String(b.targetType ?? 'system'),
    targetId: String(b.targetId ?? ''),
    summary: String(b.summary ?? ''),
  });
  res.json({ ok: true });
});

// Also exclude any test fixture rows from public listings
app.post('/api/admin/purge-test-data', requireAdmin, (_req, res) => {
  const db = getDb();
  const r = db.prepare(`DELETE FROM opportunities WHERE isTestData = 1 OR id LIKE 'test-fixture-%' OR id LIKE 'sample-%'`).run();
  broadcastEvent('opportunities_changed', { reason: 'purge_test_data' });
  res.json({ deleted: r.changes });
});

// ── Android App Release Management (Real Signed APK Storage + HTTPS Gateway) ──
const RELEASES_DIR = path.resolve(path.dirname(DB_PATH), 'releases');
fs.mkdirSync(RELEASES_DIR, { recursive: true });

function isApkSignedBuffer(buf: Buffer): boolean {
  // Check APK Signature Scheme v2/v3 magic ("APK Sig Block 42")
  if (buf.includes(Buffer.from('APK Sig Block 42', 'ascii'))) return true;
  // Check JAR v1 signature entries inside ZIP directory (META-INF/*.RSA / .DSA / .EC)
  const latin = buf.toString('latin1');
  return /META-INF\/[^/\x00]+\.(RSA|DSA|EC)/i.test(latin);
}

app.get('/api/app/releases/approved', (_req, res) => {
  const rows = getDb()
    .prepare(`SELECT * FROM app_releases WHERE status = 'approved' ORDER BY isCurrent DESC, versionCode DESC LIMIT 30`)
    .all() as Array<Record<string, unknown>>;
  res.json({
    items: rows.map((r) => {
      const rel = rowToRelease(r)!;
      return {
        id: rel.id,
        packageName: rel.packageName,
        versionName: rel.versionName,
        versionCode: rel.versionCode,
        releaseDate: rel.releaseDate,
        minAndroidVersion: rel.minAndroidVersion,
        fileSizeBytes: rel.fileSizeBytes,
        sha256Checksum: rel.sha256Checksum,
        releaseNotes: rel.releaseNotes,
        updateType: rel.updateType,
        isCurrent: rel.isCurrent,
        downloadCount: rel.downloadCount,
        apiDownloadUrl: `/api/app/releases/download?releaseId=${encodeURIComponent(String(rel.id))}`,
      };
    }),
  });
});

app.get('/api/app/releases/history', (_req, res) => {
  const rows = getDb()
    .prepare(`SELECT * FROM app_releases WHERE status = 'approved' ORDER BY versionCode DESC LIMIT 30`)
    .all() as Array<Record<string, unknown>>;
  res.json({
    packageName: 'com.govcareer.app',
    count: rows.length,
    items: rows.map((r) => {
      const rel = rowToRelease(r)!;
      return {
        id: rel.id,
        packageName: rel.packageName,
        versionName: rel.versionName,
        versionCode: rel.versionCode,
        releaseDate: rel.releaseDate,
        minAndroidVersion: rel.minAndroidVersion,
        fileSizeBytes: rel.fileSizeBytes,
        sha256Checksum: rel.sha256Checksum,
        releaseNotes: rel.releaseNotes,
        updateType: rel.updateType,
        isCurrent: rel.isCurrent,
        downloadCount: rel.downloadCount,
        apiDownloadUrl: `/api/app/releases/download?releaseId=${encodeURIComponent(String(rel.id))}`,
      };
    }),
  });
});

app.get('/api/app/releases/latest', (req, res) => {
  const clientCode = Number(req.query.versionCode ?? req.query.client_version_code ?? 0) || 0;
  const row = getDb()
    .prepare(`SELECT * FROM app_releases WHERE status = 'approved' ORDER BY isCurrent DESC, versionCode DESC LIMIT 1`)
    .get() as Record<string, unknown> | undefined;
  if (!row) {
    res.json({
      available: false,
      appName: 'GovCareer',
      packageName: 'com.govcareer.app',
      clientVersionCode: clientCode,
      updateAvailable: false,
      updateRequired: false,
      message: 'The official signed Android APK is currently being prepared for release.',
    });
    return;
  }
  const rel = rowToRelease(row)!;
  const updateAvailable = Number(rel.versionCode) > clientCode;
  res.json({
    available: true,
    appName: 'GovCareer',
    id: rel.id,
    packageName: rel.packageName,
    versionName: rel.versionName,
    versionCode: rel.versionCode,
    releaseDate: rel.releaseDate,
    minAndroidVersion: rel.minAndroidVersion,
    fileSizeBytes: rel.fileSizeBytes,
    sha256Checksum: rel.sha256Checksum,
    releaseNotes: rel.releaseNotes,
    updateType: rel.updateType,
    isCurrent: rel.isCurrent,
    downloadCount: rel.downloadCount,
    apiDownloadUrl: `/api/app/releases/download?releaseId=${encodeURIComponent(String(rel.id))}`,
    clientVersionCode: clientCode,
    updateAvailable,
    updateRequired: updateAvailable && rel.updateType === 'critical',
  });
});

// Admin-only REAL signed APK binary upload (stores safely in data/releases/, never public/)
app.post(
  '/api/admin/releases/upload',
  requireAdmin,
  express.raw({ type: ['application/vnd.android.package-archive', 'application/octet-stream'], limit: '150mb' }),
  (req: AuthedRequest, res) => {
    const buf = req.body as Buffer;
    if (!Buffer.isBuffer(buf) || buf.length < 1024) {
      res.status(400).json({ error: 'Upload a valid signed Android .apk binary file.' });
      return;
    }
    if (buf[0] !== 0x50 || buf[1] !== 0x4b || buf[2] !== 0x03 || buf[3] !== 0x04) {
      res.status(400).json({ error: 'Invalid file: missing Android APK ZIP signature (PK\\x03\\x04).' });
      return;
    }
    if (!isApkSignedBuffer(buf)) {
      res.status(400).json({ error: 'Rejected: unsigned APK detected. Sign your release APK with jarsigner/apksigner before uploading.' });
      return;
    }

    const rawName = String(req.headers['x-apk-filename'] ?? 'GovCareer.apk').replace(/[^a-zA-Z0-9._-]/g, '');
    const safeFile = `${Date.now()}-${rawName.endsWith('.apk') ? rawName : `${rawName}.apk`}`;
    const destPath = path.join(RELEASES_DIR, safeFile);
    fs.writeFileSync(destPath, buf);

    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    res.json({
      ok: true,
      storageRef: `local:${safeFile}`,
      fileSizeBytes: buf.length,
      sha256Checksum: sha256,
      signed: true,
    });
  }
);

function serveLocalApkFile(req: Request, res: Response, row: Record<string, unknown>, isHead: boolean): boolean {
  const storageUrl = String(row.objectStorageUrl ?? '');
  if (!storageUrl.startsWith('local:')) return false;
  const fileName = path.basename(storageUrl.slice('local:'.length));
  const fullPath = path.join(RELEASES_DIR, fileName);
  if (!fs.existsSync(fullPath)) {
    res.status(404).json({ error: 'APK file is temporarily unavailable.' });
    return true;
  }
  const stat = fs.statSync(fullPath);
  const totalSize = stat.size;
  const safeName = `GovCareer-v${String(row.versionName).replace(/[^a-zA-Z0-9._-]/g, '')}.apk`;

  res.setHeader('Content-Type', 'application/vnd.android.package-archive');
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-APK-SHA256', String(row.sha256Checksum ?? ''));
  res.setHeader('Accept-Ranges', 'bytes');

  if (isHead) {
    res.setHeader('Content-Length', String(totalSize));
    res.status(200).end();
    return true;
  }

  getDb().prepare('UPDATE app_releases SET downloadCount = downloadCount + 1 WHERE id = ?').run(String(row.id));

  const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : '';
  const match = rangeHeader.match(/^bytes=(\d*)-(\d*)$/);
  if (match) {
    const start = match[1] ? Number(match[1]) : 0;
    const end = match[2] ? Math.min(Number(match[2]), totalSize - 1) : totalSize - 1;
    if (start >= totalSize || start > end) {
      res.status(416).setHeader('Content-Range', `bytes */${totalSize}`).end();
      return true;
    }
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
    res.setHeader('Content-Length', String(end - start + 1));
    fs.createReadStream(fullPath, { start, end }).pipe(res);
    return true;
  }

  res.setHeader('Content-Length', String(totalSize));
  fs.createReadStream(fullPath).pipe(res);
  return true;
}

app.head('/api/app/releases/download', (req, res) => {
  const releaseId = typeof req.query.releaseId === 'string' ? req.query.releaseId.trim() : '';
  const db = getDb();
  const row = (
    releaseId
      ? db.prepare(`SELECT * FROM app_releases WHERE id = ? AND status = 'approved'`).get(releaseId)
      : db.prepare(`SELECT * FROM app_releases WHERE status = 'approved' ORDER BY isCurrent DESC, versionCode DESC LIMIT 1`).get()
  ) as Record<string, unknown> | undefined;
  if (!row) {
    res.status(404).end();
    return;
  }
  if (!serveLocalApkFile(req, res, row, true)) {
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('X-APK-SHA256', String(row.sha256Checksum ?? ''));
    if (Number(row.fileSizeBytes) > 0) res.setHeader('Content-Length', String(row.fileSizeBytes));
    res.status(200).end();
  }
});

// Safe APK download gateway — serves local signed APK or proxies HTTPS storage
app.get('/api/app/releases/download', async (req, res) => {
  const releaseId = typeof req.query.releaseId === 'string' ? req.query.releaseId.trim() : '';
  const db = getDb();
  const row = (
    releaseId
      ? db.prepare(`SELECT * FROM app_releases WHERE id = ? AND status = 'approved'`).get(releaseId)
      : db.prepare(`SELECT * FROM app_releases WHERE status = 'approved' ORDER BY isCurrent DESC, versionCode DESC LIMIT 1`).get()
  ) as Record<string, unknown> | undefined;
  if (!row) {
    res.status(404).json({ error: 'No approved signed APK release is currently published.' });
    return;
  }
  if (serveLocalApkFile(req, res, row, false)) return;

  const urlStr = String(row.objectStorageUrl ?? '').trim();
  const safeUrl = await isSafeExternalUrl(urlStr);
  if (!safeUrl || safeUrl.protocol !== 'https:') {
    res.status(400).json({ error: 'APK download source is unavailable.' });
    return;
  }
  try {
    const upstream = await fetch(safeUrl.toString(), {
      headers: { 'User-Agent': 'GovCareer-APK-Gateway/2.0' },
    });
    const ct = (upstream.headers.get('content-type') ?? '').toLowerCase();
    if (!upstream.ok || !upstream.body || ct.includes('text/html')) {
      res.status(502).json({ error: 'Download source did not return a valid Android APK file.' });
      return;
    }
    const reader = upstream.body.getReader();
    const first = await reader.read();
    if (first.done || !first.value || first.value[0] !== 0x50 || first.value[1] !== 0x4b) {
      await reader.cancel();
      res.status(502).json({ error: 'Downloaded file failed APK integrity verification.' });
      return;
    }
    db.prepare('UPDATE app_releases SET downloadCount = downloadCount + 1 WHERE id = ?').run(String(row.id));
    const safeName = `GovCareer-v${String(row.versionName).replace(/[^a-zA-Z0-9._-]/g, '')}.apk`;
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-APK-SHA256', String(row.sha256Checksum ?? ''));
    const len = upstream.headers.get('content-length');
    if (len && /^\d+$/.test(len)) res.setHeader('Content-Length', len);
    res.write(Buffer.from(first.value));
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!res.write(Buffer.from(value))) {
        await new Promise<void>((resolve) => res.once('drain', resolve));
      }
    }
    res.end();
  } catch {
    if (!res.headersSent) {
      res.status(502).json({ error: 'Download interrupted. Please try again.' });
    }
  }
});

app.get('/api/app/releases/all', requireAdmin, (_req, res) => {
  const rows = getDb()
    .prepare('SELECT * FROM app_releases ORDER BY versionCode DESC LIMIT 50')
    .all() as Array<Record<string, unknown>>;
  res.json({ items: rows.map((r) => rowToRelease(r)!) });
});

app.post('/api/app/releases', requireAdmin, (req: AuthedRequest, res) => {
  const db = getDb();
  const b = (req.body ?? {}) as Record<string, unknown>;
  const now = new Date().toISOString();
  const id = String(b.id || makeId('rel')).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 100);
  db.prepare(
    `INSERT INTO app_releases (
      id, versionName, versionCode, releaseDate, minAndroidVersion, packageName,
      signingCertSha256, fileSizeBytes, sha256Checksum, objectStorageUrl, releaseNotes,
      updateType, status, isCurrent, downloadCount, malwareScanStatus, approvedBy,
      createdBy, createdAt, updatedAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      versionName = excluded.versionName, versionCode = excluded.versionCode,
      releaseDate = excluded.releaseDate, minAndroidVersion = excluded.minAndroidVersion,
      signingCertSha256 = excluded.signingCertSha256, fileSizeBytes = excluded.fileSizeBytes,
      sha256Checksum = excluded.sha256Checksum, objectStorageUrl = excluded.objectStorageUrl,
      releaseNotes = excluded.releaseNotes, updateType = excluded.updateType,
      status = excluded.status, malwareScanStatus = excluded.malwareScanStatus,
      updatedAt = excluded.updatedAt`
  ).run(
    id,
    String(b.versionName ?? '1.0.0'),
    Number(b.versionCode ?? 1),
    String(b.releaseDate ?? getIstDateString()),
    String(b.minAndroidVersion ?? 'Android 7.0 (API 24)'),
    String(b.packageName ?? 'com.govcareer.app'),
    String(b.signingCertSha256 ?? ''),
    Number(b.fileSizeBytes ?? 0),
    String(b.sha256Checksum ?? ''),
    String(b.objectStorageUrl ?? ''),
    String(b.releaseNotes ?? ''),
    b.updateType === 'critical' ? 'critical' : 'optional',
    String(b.status ?? 'draft'),
    b.isCurrent ? 1 : 0,
    String(b.malwareScanStatus ?? 'pending'),
    String(b.approvedBy ?? ''),
    req.authUser!.uid,
    now,
    now
  );
  broadcastEvent('releases_changed', { id });
  res.json({ ok: true, id });
});

app.post('/api/app/releases/:id/publish', requireAdmin, (req: AuthedRequest, res) => {
  const db = getDb();
  const row = db.prepare('SELECT objectStorageUrl, sha256Checksum FROM app_releases WHERE id = ?').get(req.params.id) as
    | { objectStorageUrl: string; sha256Checksum: string }
    | undefined;
  if (!row) {
    res.status(404).json({ error: 'Release not found.' });
    return;
  }
  if (!/^[a-f0-9]{64}$/i.test(row.sha256Checksum || '')) {
    res.status(400).json({ error: 'Cannot publish release without a valid 64-character SHA-256 checksum.' });
    return;
  }
  if (!row.objectStorageUrl.startsWith('https://') && !row.objectStorageUrl.startsWith('local:')) {
    res.status(400).json({ error: 'Release must have an uploaded signed APK or valid HTTPS URL.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare('UPDATE app_releases SET isCurrent = 0, updatedAt = ?').run(now);
  db.prepare(`UPDATE app_releases SET status = 'approved', isCurrent = 1, approvedBy = ?, updatedAt = ? WHERE id = ?`).run(
    req.authUser!.uid,
    now,
    req.params.id
  );
  broadcastEvent('releases_changed', { id: req.params.id, published: true });
  res.json({ ok: true });
});

app.post('/api/app/releases/:id/unpublish', requireAdmin, (req, res) => {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`UPDATE app_releases SET status = 'disabled', isCurrent = 0, updatedAt = ? WHERE id = ?`).run(
    now,
    req.params.id
  );
  broadcastEvent('releases_changed', { id: req.params.id, unpublished: true });
  res.json({ ok: true });
});

app.post('/api/app/releases/:id/download', (req, res) => {
  getDb().prepare('UPDATE app_releases SET downloadCount = downloadCount + 1 WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

app.delete('/api/app/releases/:id', requireAdmin, (req, res) => {
  getDb().prepare('DELETE FROM app_releases WHERE id = ?').run(req.params.id);
  broadcastEvent('releases_changed', { id: req.params.id, deleted: true });
  res.json({ ok: true });
});

// ── Start Vite Middleware (dev) or Serve Production Build ────────────────────
async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  const publicDir = path.resolve(__dirname, 'public');
  if (fs.existsSync(publicDir)) {
    app.use(express.static(publicDir));
  }

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log('');
    console.log('====================================================');
    console.log(`  GovCareer Full-Stack Server running!`);
    console.log(`  Local URL   : http://localhost:${PORT}`);
    console.log(`  Database    : SQLite (${DB_PATH})`);
    console.log(`  Admin Login : ${DEFAULT_ADMIN_EMAIL} / ${DEFAULT_ADMIN_PASSWORD}`);
    console.log(`  Push Alerts : VAPID Web Push ENABLED (zero config)`);
    console.log('====================================================');
    console.log('');
    startScheduler();
  });
}

startServer().catch((err) => {
  console.error('Server startup error:', err);
  process.exit(1);
});
