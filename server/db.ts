import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  REFERENCE_EXAM_CALENDAR,
} from '../src/data/taxonomy.ts';
import {
  INDIA_SOURCE_NETWORK,
  toFirestoreSourcePayload,
} from '../src/data/indiaSourceNetwork.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

export const DB_PATH = process.env.GOVCAREER_DB_PATH
  ? path.resolve(process.env.GOVCAREER_DB_PATH)
  : path.join(ROOT_DIR, 'data', 'govcareer.db');

export const PUBLIC_STATUSES = [
  'published',
  'upcoming',
  'closing_soon',
  'postponed',
] as const;

export const ARCHIVED_STATUSES = ['expired', 'closed', 'cancelled', 'rejected'] as const;

export const DEFAULT_ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'admin@govcareer.local').toLowerCase();
export const DEFAULT_ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'GovCareer@2026';

let dbInstance: DatabaseSync | null = null;

export function getIstDateString(date = new Date()): string {
  // Returns YYYY-MM-DD strictly in Asia/Kolkata (IST) so Indian job deadlines expire accurately
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function makeId(prefix: string): string {
  const rand = crypto.randomBytes(5).toString('hex');
  const ts = Date.now().toString(36);
  return `${prefix}-${ts}-${rand}`;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(keyHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  initSchema(db);
  seedDefaults(db);
  dbInstance = db;
  return db;
}

function initSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      uid TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      passwordHash TEXT NOT NULL,
      fullName TEXT NOT NULL,
      dob TEXT DEFAULT '',
      state TEXT DEFAULT '',
      domicile TEXT DEFAULT '',
      reservationCategory TEXT DEFAULT 'Prefer not to say',
      nationality TEXT DEFAULT 'Indian',
      qualifications TEXT DEFAULT '[]',
      skills TEXT DEFAULT '[]',
      certifications TEXT DEFAULT '[]',
      experienceYears REAL DEFAULT 0,
      examScores TEXT DEFAULT '[]',
      preferredCategories TEXT DEFAULT '[]',
      preferredLocations TEXT DEFAULT '[]',
      workModePreference TEXT DEFAULT 'any',
      notificationCategories TEXT DEFAULT '[]',
      pushEnabled INTEGER DEFAULT 0,
      status TEXT DEFAULT 'active',
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      tokenHash TEXT PRIMARY KEY,
      userId TEXT NOT NULL,
      expiresAt TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      FOREIGN KEY (userId) REFERENCES users(uid) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS staff_roles (
      uid TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      fullName TEXT DEFAULT '',
      role TEXT NOT NULL,
      assignedCategories TEXT DEFAULT '[]',
      assignedStates TEXT DEFAULT '[]',
      active INTEGER DEFAULT 1,
      grantedBy TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS opportunities (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      organisation TEXT NOT NULL,
      department TEXT DEFAULT '',
      sector TEXT NOT NULL,
      category TEXT NOT NULL,
      states TEXT DEFAULT '["All India"]',
      locationText TEXT DEFAULT '',
      workMode TEXT DEFAULT 'varies',
      qualifications TEXT DEFAULT '[]',
      eligibilityGroups TEXT DEFAULT '[]',
      skills TEXT DEFAULT '[]',
      experienceMinYears REAL,
      experienceMaxYears REAL,
      minAge INTEGER,
      maxAge INTEGER,
      minPercentage REAL,
      salaryText TEXT DEFAULT '',
      vacanciesText TEXT DEFAULT '',
      applicationStartDate TEXT DEFAULT '',
      applicationEndDate TEXT DEFAULT '',
      examDate TEXT DEFAULT '',
      summary TEXT DEFAULT '',
      sourceName TEXT NOT NULL,
      sourceUrl TEXT NOT NULL,
      notificationUrl TEXT DEFAULT '',
      applicationUrl TEXT DEFAULT '',
      checksum TEXT DEFAULT '',
      previousChecksum TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending_verification',
      isVerified INTEGER DEFAULT 0,
      isTestData INTEGER DEFAULT 0,
      verificationNotes TEXT DEFAULT '',
      cancellationReason TEXT DEFAULT '',
      postponedNote TEXT DEFAULT '',
      sourceHistory TEXT DEFAULT '[]',
      verifiedBy TEXT DEFAULT '',
      verifiedAt TEXT DEFAULT '',
      lastCheckedAt TEXT DEFAULT '',
      autoRemovedAt TEXT DEFAULT '',
      version INTEGER DEFAULT 1,
      createdBy TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_opp_status ON opportunities(status);
    CREATE INDEX IF NOT EXISTS idx_opp_end_date ON opportunities(applicationEndDate);
    CREATE INDEX IF NOT EXISTS idx_opp_sector ON opportunities(sector);

    CREATE TABLE IF NOT EXISTS opportunity_changes (
      id TEXT PRIMARY KEY,
      opportunityId TEXT NOT NULL,
      opportunityTitle TEXT NOT NULL,
      changeType TEXT NOT NULL,
      changedFields TEXT DEFAULT '[]',
      summary TEXT NOT NULL,
      actor TEXT NOT NULL,
      createdAt TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_opp_changes_opp ON opportunity_changes(opportunityId);

    CREATE TABLE IF NOT EXISTS sources (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      organisation TEXT NOT NULL,
      category TEXT NOT NULL,
      state TEXT DEFAULT 'All India',
      websiteUrl TEXT NOT NULL,
      collectionMethod TEXT NOT NULL DEFAULT 'official_portal_manual',
      schedule TEXT DEFAULT 'Every 6 hours',
      checkIntervalMinutes INTEGER DEFAULT 360,
      autoCollectEnabled INTEGER DEFAULT 1,
      permissionNotes TEXT DEFAULT '',
      healthStatus TEXT DEFAULT 'unchecked',
      lastCheckedAt TEXT DEFAULT '',
      lastSuccessfulCollectionAt TEXT DEFAULT '',
      lastContentHash TEXT DEFAULT '',
      etag TEXT DEFAULT '',
      lastModified TEXT DEFAULT '',
      lastRunStatus TEXT DEFAULT 'unchanged',
      consecutiveFailures INTEGER DEFAULT 0,
      nextScheduledAt TEXT DEFAULT '',
      lastHttpStatus INTEGER DEFAULT 0,
      lastError TEXT DEFAULT '',
      checkHistory TEXT DEFAULT '[]',
      active INTEGER DEFAULT 1,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS collection_runs (
      id TEXT PRIMARY KEY,
      sourceId TEXT NOT NULL,
      sourceName TEXT NOT NULL,
      sourceUrl TEXT NOT NULL,
      triggerType TEXT NOT NULL,
      status TEXT NOT NULL,
      httpStatus INTEGER DEFAULT 0,
      contentType TEXT DEFAULT '',
      bytesFetched INTEGER DEFAULT 0,
      contentHash TEXT DEFAULT '',
      durationMs INTEGER DEFAULT 0,
      retryCount INTEGER DEFAULT 0,
      detectedDraftTitle TEXT DEFAULT '',
      errorMessage TEXT DEFAULT '',
      actorUid TEXT DEFAULT '',
      createdAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS exam_calendar (
      id TEXT PRIMARY KEY,
      examName TEXT NOT NULL,
      conductingBody TEXT NOT NULL,
      category TEXT NOT NULL,
      stage TEXT DEFAULT '',
      expectedDate TEXT NOT NULL,
      officialUrl TEXT NOT NULL,
      isConfirmed INTEGER DEFAULT 0,
      isTestData INTEGER DEFAULT 0,
      notes TEXT DEFAULT '',
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS saved_opportunities (
      id TEXT PRIMARY KEY,
      userId TEXT NOT NULL,
      opportunityId TEXT NOT NULL,
      opportunityTitle TEXT NOT NULL,
      organisation TEXT NOT NULL,
      applicationEndDate TEXT DEFAULT '',
      savedAt TEXT NOT NULL,
      UNIQUE(userId, opportunityId)
    );

    CREATE TABLE IF NOT EXISTS applications (
      id TEXT PRIMARY KEY,
      userId TEXT NOT NULL,
      opportunityId TEXT NOT NULL,
      opportunityTitle TEXT NOT NULL,
      organisation TEXT NOT NULL,
      applicationUrl TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'interested',
      appliedDate TEXT DEFAULT '',
      nextDeadline TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL,
      UNIQUE(userId, opportunityId)
    );

    CREATE TABLE IF NOT EXISTS link_reports (
      id TEXT PRIMARY KEY,
      opportunityId TEXT NOT NULL,
      opportunityTitle TEXT NOT NULL,
      reportedUrl TEXT DEFAULT '',
      reason TEXT NOT NULL,
      details TEXT DEFAULT '',
      reporterId TEXT NOT NULL,
      status TEXT DEFAULT 'open',
      resolutionNote TEXT DEFAULT '',
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      userId TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      category TEXT NOT NULL,
      opportunityId TEXT DEFAULT '',
      officialUrl TEXT DEFAULT '',
      isRead INTEGER DEFAULT 0,
      createdAt TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(userId);

    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id TEXT PRIMARY KEY,
      userId TEXT DEFAULT '',
      endpoint TEXT UNIQUE NOT NULL,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      userAgent TEXT DEFAULT '',
      categories TEXT DEFAULT '[]',
      states TEXT DEFAULT '[]',
      active INTEGER DEFAULT 1,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actorUid TEXT NOT NULL,
      actorEmail TEXT NOT NULL,
      actorRole TEXT NOT NULL,
      action TEXT NOT NULL,
      targetType TEXT NOT NULL,
      targetId TEXT NOT NULL,
      summary TEXT NOT NULL,
      createdAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_releases (
      id TEXT PRIMARY KEY,
      versionName TEXT NOT NULL,
      versionCode INTEGER NOT NULL,
      releaseDate TEXT NOT NULL,
      minAndroidVersion TEXT NOT NULL,
      packageName TEXT NOT NULL,
      signingCertSha256 TEXT DEFAULT '',
      fileSizeBytes INTEGER DEFAULT 0,
      sha256Checksum TEXT NOT NULL,
      objectStorageUrl TEXT NOT NULL,
      releaseNotes TEXT DEFAULT '',
      updateType TEXT DEFAULT 'optional',
      status TEXT DEFAULT 'draft',
      isCurrent INTEGER DEFAULT 0,
      downloadCount INTEGER DEFAULT 0,
      malwareScanStatus TEXT DEFAULT 'pending',
      approvedBy TEXT DEFAULT '',
      createdBy TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS device_tokens (
      tokenHash TEXT PRIMARY KEY,
      userId TEXT DEFAULT '',
      token TEXT NOT NULL,
      platform TEXT NOT NULL DEFAULT 'android',
      deviceModel TEXT DEFAULT '',
      appVersion TEXT DEFAULT '',
      categories TEXT DEFAULT '[]',
      states TEXT DEFAULT '[]',
      active INTEGER DEFAULT 1,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_device_tokens_user ON device_tokens(userId);
    CREATE INDEX IF NOT EXISTS idx_device_tokens_active ON device_tokens(active);

    CREATE TABLE IF NOT EXISTS notification_campaigns (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      category TEXT NOT NULL,
      opportunityId TEXT DEFAULT '',
      targetTopic TEXT DEFAULT '',
      inAppCreated INTEGER DEFAULT 0,
      fcmSent INTEGER DEFAULT 0,
      fcmFailed INTEGER DEFAULT 0,
      webPushSent INTEGER DEFAULT 0,
      webPushFailed INTEGER DEFAULT 0,
      telegramSent INTEGER DEFAULT 0,
      createdBy TEXT NOT NULL,
      createdAt TEXT NOT NULL
    );
  `);

  // Safe additive column migrations (preserves all existing user & job data!)
  const safeAddColumn = (table: string, colDef: string) => {
    try {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${colDef};`);
    } catch {
      // Column already exists
    }
  };
  safeAddColumn('users', "photoURL TEXT DEFAULT ''");
  safeAddColumn('users', "authProvider TEXT DEFAULT 'password'");
  safeAddColumn('users', "firebaseUid TEXT DEFAULT ''");
  safeAddColumn('users', "notificationStates TEXT DEFAULT '[]'");
  safeAddColumn('users', 'deadlineRemindersEnabled INTEGER DEFAULT 1');
  safeAddColumn('users', 'agniveerAlertsEnabled INTEGER DEFAULT 1');
  safeAddColumn('opportunities', "subCategory TEXT DEFAULT ''");
  safeAddColumn('opportunities', "noticeType TEXT DEFAULT 'new'");
}

function seedDefaults(db: DatabaseSync): void {
  const now = new Date().toISOString();

  // 1. Default Super Admin user (local zero-config auth; password configurable via ADMIN_PASSWORD)
  const existingAdmin = db.prepare('SELECT uid FROM users WHERE email = ?').get(DEFAULT_ADMIN_EMAIL) as
    | { uid: string }
    | undefined;

  let adminUid = existingAdmin?.uid ?? 'admin-owner';
  if (!existingAdmin) {
    db.prepare(
      `INSERT INTO users (uid, email, passwordHash, fullName, nationality, qualifications, skills, certifications, examScores, preferredCategories, preferredLocations, notificationCategories, pushEnabled, status, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, 'Indian', '[]', '[]', '[]', '[]', '[]', '[]', '[]', 0, 'active', ?, ?)`
    ).run(adminUid, DEFAULT_ADMIN_EMAIL, hashPassword(DEFAULT_ADMIN_PASSWORD), 'GovCareer Administrator', now, now);
  }
  db.prepare(
    `INSERT OR IGNORE INTO staff_roles (uid, email, fullName, role, assignedCategories, assignedStates, active, grantedBy, updatedAt)
     VALUES (?, ?, 'GovCareer Administrator', 'SUPER_ADMIN', '[]', '[]', 1, 'system', ?)`
  ).run(adminUid, DEFAULT_ADMIN_EMAIL, now);

  // 2. Default scheduler & mobile notification settings
  const defaultSettings: Record<string, string> = {
    autoExpiryEnabled: 'true',
    expiryIntervalSeconds: '60',
    autoSourceSyncEnabled: 'true',
    sourceSyncIntervalMinutes: '15',
    closingSoonDays: '7',
    autoPublishVerifiedFeeds: 'false',
    lastExpirySweepAt: '',
    lastExpiryCount: '0',
    lastSourceSyncAt: '',
    telegramEnabled: 'false',
    telegramBotToken: '',
    telegramChatId: '',
  };
  const insertSetting = db.prepare(
    'INSERT OR IGNORE INTO app_settings (key, value, updatedAt) VALUES (?, ?, ?)'
  );
  for (const [key, value] of Object.entries(defaultSettings)) {
    insertSetting.run(key, value, now);
  }

  // 3. Seed Official Indian Recruitment Source Network (idempotent)
  const sourceCountRow = db.prepare('SELECT COUNT(*) as cnt FROM sources').get() as { cnt: number };
  if (sourceCountRow.cnt === 0) {
    const insertSource = db.prepare(`
      INSERT OR IGNORE INTO sources (
        id, name, organisation, category, state, websiteUrl, collectionMethod,
        schedule, checkIntervalMinutes, autoCollectEnabled, permissionNotes,
        healthStatus, lastCheckedAt, lastSuccessfulCollectionAt, lastContentHash,
        lastRunStatus, consecutiveFailures, nextScheduledAt, lastHttpStatus,
        lastError, checkHistory, active, createdAt, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unchecked', '', '', '', 'unchanged', 0, ?, 0, '', '[]', 1, ?, ?)
    `);
    for (const entry of INDIA_SOURCE_NETWORK) {
      const p = toFirestoreSourcePayload(entry);
      const nextDue = new Date(Date.now() + (p.checkIntervalMinutes ?? 360) * 60_000).toISOString();
      insertSource.run(
        p.id,
        p.name,
        p.organisation,
        p.category,
        p.state ?? 'All India',
        p.websiteUrl,
        p.collectionMethod,
        p.schedule ?? 'Every 6 hours',
        p.checkIntervalMinutes ?? 360,
        p.autoCollectEnabled === false ? 0 : 1,
        p.permissionNotes ?? '',
        nextDue,
        now,
        now
      );
    }
  }

  // 4. Seed Reference Exam Calendar (idempotent)
  const examCountRow = db.prepare('SELECT COUNT(*) as cnt FROM exam_calendar').get() as { cnt: number };
  if (examCountRow.cnt === 0) {
    const insertExam = db.prepare(`
      INSERT OR IGNORE INTO exam_calendar (
        id, examName, conductingBody, category, stage, expectedDate, officialUrl,
        isConfirmed, isTestData, notes, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const e of REFERENCE_EXAM_CALENDAR) {
      insertExam.run(
        e.id,
        e.examName,
        e.conductingBody,
        e.category,
        e.stage ?? '',
        e.expectedDate,
        e.officialUrl,
        e.isConfirmed ? 1 : 0,
        e.isTestData ? 1 : 0,
        e.notes ?? '',
        now
      );
    }
  }

  // 5. Permanently purge ANY legacy fake/test fixture rows — real startup data ONLY!
  db.prepare(`DELETE FROM opportunities WHERE isTestData = 1 OR id LIKE 'test-fixture-%' OR id LIKE 'sample-%'`).run();
  db.prepare(`DELETE FROM exam_calendar WHERE isTestData = 1`).run();

  const notifCount = (db.prepare('SELECT COUNT(*) as cnt FROM notifications').get() as { cnt: number }).cnt;
  if (notifCount === 0) {
    db.prepare(
      `INSERT INTO notifications (id, userId, title, message, category, opportunityId, officialUrl, isRead, createdAt)
       VALUES (?, 'ALL', ?, ?, 'System', '', '', 0, ?)`
    ).run(
      makeId('notif'),
      'Welcome to GovCareer Live',
      'Live government and private-sector jobs sync automatically every 15 minutes. Finished jobs are automatically removed when their deadline passes. Enable Mobile Alerts to get notified on your phone.',
      now
    );
  }
}

// ── Row Mappers ──────────────────────────────────────────────────────────────
export function rowToUser(row: Record<string, unknown> | undefined): Record<string, unknown> | null {
  if (!row) return null;
  return {
    uid: row.uid,
    email: row.email,
    fullName: row.fullName,
    photoURL: row.photoURL || '',
    authProvider: row.authProvider || 'password',
    firebaseUid: row.firebaseUid || '',
    dob: row.dob || '',
    state: row.state || '',
    domicile: row.domicile || '',
    reservationCategory: row.reservationCategory || 'Prefer not to say',
    nationality: row.nationality || 'Indian',
    qualifications: safeJsonParse(row.qualifications, []),
    skills: safeJsonParse(row.skills, []),
    certifications: safeJsonParse(row.certifications, []),
    experienceYears: Number(row.experienceYears ?? 0),
    examScores: safeJsonParse(row.examScores, []),
    preferredCategories: safeJsonParse(row.preferredCategories, []),
    preferredLocations: safeJsonParse(row.preferredLocations, []),
    workModePreference: row.workModePreference || 'any',
    notificationCategories: safeJsonParse(row.notificationCategories, []),
    notificationStates: safeJsonParse(row.notificationStates, []),
    deadlineRemindersEnabled: row.deadlineRemindersEnabled !== 0,
    agniveerAlertsEnabled: row.agniveerAlertsEnabled !== 0,
    pushEnabled: Boolean(row.pushEnabled),
    status: row.status || 'active',
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function rowToStaffRole(row: Record<string, unknown> | undefined): Record<string, unknown> | null {
  if (!row) return null;
  return {
    uid: row.uid,
    email: row.email,
    fullName: row.fullName || '',
    role: row.role,
    assignedCategories: safeJsonParse(row.assignedCategories, []),
    assignedStates: safeJsonParse(row.assignedStates, []),
    active: Boolean(row.active),
    grantedBy: row.grantedBy,
    updatedAt: row.updatedAt,
  };
}

export function rowToOpportunity(row: Record<string, unknown> | undefined): Record<string, unknown> | null {
  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    organisation: row.organisation,
    department: row.department || '',
    sector: row.sector,
    category: row.category,
    subCategory: row.subCategory || '',
    noticeType: row.noticeType || 'new',
    states: safeJsonParse(row.states, ['All India']),
    locationText: row.locationText || '',
    workMode: row.workMode || 'varies',
    qualifications: safeJsonParse(row.qualifications, []),
    eligibilityGroups: safeJsonParse(row.eligibilityGroups, []),
    skills: safeJsonParse(row.skills, []),
    experienceMinYears: row.experienceMinYears ?? undefined,
    experienceMaxYears: row.experienceMaxYears ?? undefined,
    minAge: row.minAge ?? undefined,
    maxAge: row.maxAge ?? undefined,
    minPercentage: row.minPercentage ?? undefined,
    salaryText: row.salaryText || '',
    vacanciesText: row.vacanciesText || '',
    applicationStartDate: row.applicationStartDate || '',
    applicationEndDate: row.applicationEndDate || '',
    examDate: row.examDate || '',
    summary: row.summary || '',
    sourceName: row.sourceName,
    sourceUrl: row.sourceUrl,
    notificationUrl: row.notificationUrl || '',
    applicationUrl: row.applicationUrl || '',
    checksum: row.checksum || '',
    previousChecksum: row.previousChecksum || '',
    status: row.status,
    isVerified: Boolean(row.isVerified),
    isTestData: Boolean(row.isTestData),
    verificationNotes: row.verificationNotes || '',
    cancellationReason: row.cancellationReason || '',
    postponedNote: row.postponedNote || '',
    sourceHistory: safeJsonParse(row.sourceHistory, []),
    verifiedBy: row.verifiedBy || '',
    verifiedAt: row.verifiedAt || '',
    lastCheckedAt: row.lastCheckedAt || '',
    autoRemovedAt: row.autoRemovedAt || '',
    version: Number(row.version ?? 1),
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function rowToSource(row: Record<string, unknown> | undefined): Record<string, unknown> | null {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    organisation: row.organisation,
    category: row.category,
    state: row.state || 'All India',
    websiteUrl: row.websiteUrl,
    collectionMethod: row.collectionMethod,
    schedule: row.schedule || 'Every 6 hours',
    checkIntervalMinutes: Number(row.checkIntervalMinutes ?? 360),
    autoCollectEnabled: Boolean(row.autoCollectEnabled),
    permissionNotes: row.permissionNotes || '',
    healthStatus: row.healthStatus || 'unchecked',
    lastCheckedAt: row.lastCheckedAt || '',
    lastSuccessfulCollectionAt: row.lastSuccessfulCollectionAt || '',
    lastContentHash: row.lastContentHash || '',
    etag: row.etag || '',
    lastModified: row.lastModified || '',
    lastRunStatus: row.lastRunStatus || 'unchanged',
    consecutiveFailures: Number(row.consecutiveFailures ?? 0),
    nextScheduledAt: row.nextScheduledAt || '',
    lastHttpStatus: Number(row.lastHttpStatus ?? 0),
    lastError: row.lastError || '',
    checkHistory: safeJsonParse(row.checkHistory, []),
    active: Boolean(row.active),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function rowToExam(row: Record<string, unknown> | undefined): Record<string, unknown> | null {
  if (!row) return null;
  return {
    id: row.id,
    examName: row.examName,
    conductingBody: row.conductingBody,
    category: row.category,
    stage: row.stage || '',
    expectedDate: row.expectedDate,
    officialUrl: row.officialUrl,
    isConfirmed: Boolean(row.isConfirmed),
    isTestData: Boolean(row.isTestData),
    notes: row.notes || '',
    updatedAt: row.updatedAt,
  };
}

export function rowToRelease(row: Record<string, unknown> | undefined): Record<string, unknown> | null {
  if (!row) return null;
  return {
    id: row.id,
    versionName: row.versionName,
    versionCode: Number(row.versionCode ?? 1),
    releaseDate: row.releaseDate,
    minAndroidVersion: row.minAndroidVersion,
    packageName: row.packageName,
    signingCertSha256: row.signingCertSha256 || '',
    fileSizeBytes: Number(row.fileSizeBytes ?? 0),
    sha256Checksum: row.sha256Checksum,
    objectStorageUrl: row.objectStorageUrl,
    releaseNotes: row.releaseNotes || '',
    updateType: row.updateType === 'critical' ? 'critical' : 'optional',
    status: row.status,
    isCurrent: Boolean(row.isCurrent),
    downloadCount: Number(row.downloadCount ?? 0),
    malwareScanStatus: row.malwareScanStatus || 'pending',
    approvedBy: row.approvedBy || '',
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

// ── Settings Helpers ─────────────────────────────────────────────────────────
export function getSetting(key: string, fallback = ''): string {
  const db = getDb();
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row ? row.value : fallback;
}

export function setSetting(key: string, value: string): void {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO app_settings (key, value, updatedAt) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updatedAt = excluded.updatedAt`
  ).run(key, value, now);
}

export function getAllSettings(): Record<string, string> {
  const db = getDb();
  const rows = db.prepare('SELECT key, value FROM app_settings').all() as Array<{ key: string; value: string }>;
  const out: Record<string, string> = {};
  for (const r of rows) out[r.key] = r.value;
  return out;
}

// ── Opportunity Upsert with Automatic Change Diffing ─────────────────────────
const DIFF_FIELDS = [
  'title',
  'organisation',
  'department',
  'sector',
  'category',
  'locationText',
  'salaryText',
  'vacanciesText',
  'applicationStartDate',
  'applicationEndDate',
  'examDate',
  'applicationUrl',
  'notificationUrl',
  'status',
  'summary',
  'postponedNote',
  'cancellationReason',
] as const;

export interface UpsertResult {
  record: Record<string, unknown>;
  isNew: boolean;
  changedFields: string[];
}

export function upsertOpportunityRecord(
  db: DatabaseSync,
  opp: Record<string, unknown>,
  actor: string
): UpsertResult {
  const now = new Date().toISOString();
  const id = String(opp.id || makeId('opp')).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 100);
  const existingRow = db.prepare('SELECT * FROM opportunities WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  const existing = rowToOpportunity(existingRow);

  const statesJson = JSON.stringify(Array.isArray(opp.states) ? opp.states : existing?.states ?? ['All India']);
  const qualsJson = JSON.stringify(Array.isArray(opp.qualifications) ? opp.qualifications : existing?.qualifications ?? []);
  const groupsJson = JSON.stringify(
    Array.isArray(opp.eligibilityGroups) ? opp.eligibilityGroups : existing?.eligibilityGroups ?? []
  );
  const skillsJson = JSON.stringify(Array.isArray(opp.skills) ? opp.skills : existing?.skills ?? []);
  const historyList = Array.isArray(opp.sourceHistory)
    ? [...opp.sourceHistory]
    : Array.isArray(existing?.sourceHistory)
    ? [...(existing.sourceHistory as unknown[])]
    : [];

  if (!existing) {
    historyList.unshift({ at: now, actor, action: 'CREATED', note: `Status: ${String(opp.status || 'pending_verification')}` });
    const historyJson = JSON.stringify(historyList.slice(0, 30));

    db.prepare(`
      INSERT INTO opportunities (
        id, title, organisation, department, sector, category, states, locationText, workMode,
        qualifications, eligibilityGroups, skills, experienceMinYears, experienceMaxYears,
        minAge, maxAge, minPercentage, salaryText, vacanciesText, applicationStartDate,
        applicationEndDate, examDate, summary, sourceName, sourceUrl, notificationUrl,
        applicationUrl, checksum, previousChecksum, status, isVerified, isTestData,
        verificationNotes, cancellationReason, postponedNote, sourceHistory, verifiedBy,
        verifiedAt, lastCheckedAt, autoRemovedAt, version, createdBy, createdAt, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
    `).run(
      id,
      String(opp.title ?? '').slice(0, 240),
      String(opp.organisation ?? '').slice(0, 180),
      String(opp.department ?? '').slice(0, 140),
      String(opp.sector ?? 'government'),
      String(opp.category ?? 'Central Government').slice(0, 100),
      statesJson,
      String(opp.locationText ?? '').slice(0, 160),
      String(opp.workMode ?? 'varies'),
      qualsJson,
      groupsJson,
      skillsJson,
      typeof opp.experienceMinYears === 'number' ? opp.experienceMinYears : null,
      typeof opp.experienceMaxYears === 'number' ? opp.experienceMaxYears : null,
      typeof opp.minAge === 'number' ? Math.round(opp.minAge) : null,
      typeof opp.maxAge === 'number' ? Math.round(opp.maxAge) : null,
      typeof opp.minPercentage === 'number' ? opp.minPercentage : null,
      String(opp.salaryText ?? '').slice(0, 160),
      String(opp.vacanciesText ?? '').slice(0, 100),
      String(opp.applicationStartDate ?? '').slice(0, 32),
      String(opp.applicationEndDate ?? '').slice(0, 32),
      String(opp.examDate ?? '').slice(0, 48),
      String(opp.summary ?? '').slice(0, 2000),
      String(opp.sourceName ?? 'Official Portal').slice(0, 160),
      String(opp.sourceUrl ?? '').slice(0, 500),
      String(opp.notificationUrl ?? '').slice(0, 500),
      String(opp.applicationUrl ?? '').slice(0, 500),
      String(opp.checksum ?? '').slice(0, 128),
      '',
      String(opp.status ?? 'pending_verification'),
      opp.isVerified ? 1 : 0,
      opp.isTestData ? 1 : 0,
      String(opp.verificationNotes ?? '').slice(0, 600),
      String(opp.cancellationReason ?? '').slice(0, 400),
      String(opp.postponedNote ?? '').slice(0, 400),
      historyJson,
      String(opp.verifiedBy ?? ''),
      opp.verifiedAt ? String(opp.verifiedAt) : '',
      String(opp.lastCheckedAt ?? now),
      '',
      String(opp.createdBy ?? actor),
      now,
      now
    );

    db.prepare(
      `INSERT INTO opportunity_changes (id, opportunityId, opportunityTitle, changeType, changedFields, summary, actor, createdAt)
       VALUES (?, ?, ?, 'created', '[]', ?, ?, ?)`
    ).run(
      makeId('chg'),
      id,
      String(opp.title ?? '').slice(0, 200),
      `Added to database with status "${String(opp.status ?? 'pending_verification')}".`,
      actor,
      now
    );

    const inserted = rowToOpportunity(
      db.prepare('SELECT * FROM opportunities WHERE id = ?').get(id) as Record<string, unknown>
    )!;
    return { record: inserted, isNew: true, changedFields: ['created'] };
  }

  // Compute exact field-level diff for automatic update tracking
  const changedFields: string[] = [];
  for (const field of DIFF_FIELDS) {
    if (opp[field] === undefined) continue;
    const prevVal = String(existing[field] ?? '');
    const nextVal = String(opp[field] ?? '');
    if (prevVal !== nextVal) changedFields.push(field);
  }
  const nextStatus = String(opp.status ?? existing.status);
  const nextVersion = Number(existing.version ?? 1) + (changedFields.length > 0 ? 1 : 0);
  const autoRemovedAt =
    ['expired', 'closed', 'cancelled'].includes(nextStatus)
      ? String(opp.autoRemovedAt || existing.autoRemovedAt || now)
      : '';

  if (changedFields.length > 0) {
    historyList.unshift({
      at: now,
      actor,
      action: nextStatus === 'expired' ? 'AUTO_EXPIRED' : 'UPDATED',
      note: `Updated: ${changedFields.join(', ')}`,
    });
  }
  const historyJson = JSON.stringify(historyList.slice(0, 30));

  db.prepare(`
    UPDATE opportunities SET
      title = ?, organisation = ?, department = ?, sector = ?, category = ?,
      states = ?, locationText = ?, workMode = ?, qualifications = ?,
      eligibilityGroups = ?, skills = ?, experienceMinYears = ?, experienceMaxYears = ?,
      minAge = ?, maxAge = ?, minPercentage = ?, salaryText = ?, vacanciesText = ?,
      applicationStartDate = ?, applicationEndDate = ?, examDate = ?, summary = ?,
      sourceName = ?, sourceUrl = ?, notificationUrl = ?, applicationUrl = ?,
      checksum = ?, previousChecksum = ?, status = ?, isVerified = ?, isTestData = ?,
      verificationNotes = ?, cancellationReason = ?, postponedNote = ?,
      sourceHistory = ?, verifiedBy = ?, verifiedAt = ?, lastCheckedAt = ?,
      autoRemovedAt = ?, version = ?, updatedAt = ?
    WHERE id = ?
  `).run(
    String(opp.title ?? existing.title).slice(0, 240),
    String(opp.organisation ?? existing.organisation).slice(0, 180),
    String(opp.department ?? existing.department ?? '').slice(0, 140),
    String(opp.sector ?? existing.sector),
    String(opp.category ?? existing.category).slice(0, 100),
    statesJson,
    String(opp.locationText ?? existing.locationText ?? '').slice(0, 160),
    String(opp.workMode ?? existing.workMode ?? 'varies'),
    qualsJson,
    groupsJson,
    skillsJson,
    typeof opp.experienceMinYears === 'number'
      ? opp.experienceMinYears
      : typeof existing.experienceMinYears === 'number'
      ? existing.experienceMinYears
      : null,
    typeof opp.experienceMaxYears === 'number'
      ? opp.experienceMaxYears
      : typeof existing.experienceMaxYears === 'number'
      ? existing.experienceMaxYears
      : null,
    typeof opp.minAge === 'number'
      ? Math.round(opp.minAge)
      : typeof existing.minAge === 'number'
      ? Math.round(existing.minAge)
      : null,
    typeof opp.maxAge === 'number'
      ? Math.round(opp.maxAge)
      : typeof existing.maxAge === 'number'
      ? Math.round(existing.maxAge)
      : null,
    typeof opp.minPercentage === 'number'
      ? opp.minPercentage
      : typeof existing.minPercentage === 'number'
      ? existing.minPercentage
      : null,
    String(opp.salaryText ?? existing.salaryText ?? '').slice(0, 160),
    String(opp.vacanciesText ?? existing.vacanciesText ?? '').slice(0, 100),
    String(opp.applicationStartDate ?? existing.applicationStartDate ?? '').slice(0, 32),
    String(opp.applicationEndDate ?? existing.applicationEndDate ?? '').slice(0, 32),
    String(opp.examDate ?? existing.examDate ?? '').slice(0, 48),
    String(opp.summary ?? existing.summary ?? '').slice(0, 2000),
    String(opp.sourceName ?? existing.sourceName).slice(0, 160),
    String(opp.sourceUrl ?? existing.sourceUrl).slice(0, 500),
    String(opp.notificationUrl ?? existing.notificationUrl ?? '').slice(0, 500),
    String(opp.applicationUrl ?? existing.applicationUrl ?? '').slice(0, 500),
    String(opp.checksum ?? existing.checksum ?? '').slice(0, 128),
    String(opp.checksum && opp.checksum !== existing.checksum ? existing.checksum ?? '' : existing.previousChecksum ?? '').slice(0, 128),
    nextStatus,
    (opp.isVerified !== undefined ? Boolean(opp.isVerified) : Boolean(existing.isVerified)) ? 1 : 0,
    (opp.isTestData !== undefined ? Boolean(opp.isTestData) : Boolean(existing.isTestData)) ? 1 : 0,
    String(opp.verificationNotes ?? existing.verificationNotes ?? '').slice(0, 600),
    String(opp.cancellationReason ?? existing.cancellationReason ?? '').slice(0, 400),
    String(opp.postponedNote ?? existing.postponedNote ?? '').slice(0, 400),
    historyJson,
    String(opp.verifiedBy ?? existing.verifiedBy ?? ''),
    String(opp.verifiedAt ?? existing.verifiedAt ?? ''),
    String(opp.lastCheckedAt ?? now),
    autoRemovedAt,
    nextVersion,
    now,
    id
  );

  if (changedFields.length > 0) {
    const changeType =
      nextStatus === 'expired'
        ? 'expired'
        : nextStatus === 'closing_soon'
        ? 'closing_soon'
        : changedFields.includes('applicationEndDate')
        ? 'deadline_updated'
        : 'updated';
    const summaryText =
      changeType === 'expired'
        ? 'Deadline passed — automatically expired and removed from public website.'
        : `Updated fields: ${changedFields.join(', ')}.`;
    db.prepare(
      `INSERT INTO opportunity_changes (id, opportunityId, opportunityTitle, changeType, changedFields, summary, actor, createdAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      makeId('chg'),
      id,
      String(opp.title ?? existing.title).slice(0, 200),
      changeType,
      JSON.stringify(changedFields),
      summaryText,
      actor,
      now
    );
  }

  const updated = rowToOpportunity(
    db.prepare('SELECT * FROM opportunities WHERE id = ?').get(id) as Record<string, unknown>
  )!;
  return { record: updated, isNew: false, changedFields };
}

export function writeAuditLog(entry: {
  actorUid: string;
  actorEmail: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  summary: string;
}): void {
  const db = getDb();
  db.prepare(
    `INSERT INTO audit_logs (id, actorUid, actorEmail, actorRole, action, targetType, targetId, summary, createdAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    makeId('aud'),
    entry.actorUid.slice(0, 128),
    entry.actorEmail.slice(0, 200),
    entry.actorRole.slice(0, 40),
    entry.action.slice(0, 80),
    entry.targetType.slice(0, 60),
    entry.targetId.slice(0, 128),
    entry.summary.slice(0, 500),
    new Date().toISOString()
  );
}

export function createNotificationRecord(payload: {
  userId: string;
  title: string;
  message: string;
  category: string;
  opportunityId?: string;
  officialUrl?: string;
}): Record<string, unknown> {
  const db = getDb();
  const id = makeId('notif');
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO notifications (id, userId, title, message, category, opportunityId, officialUrl, isRead, createdAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`
  ).run(
    id,
    payload.userId,
    payload.title.slice(0, 160),
    payload.message.slice(0, 600),
    payload.category.slice(0, 80),
    (payload.opportunityId ?? '').slice(0, 128),
    (payload.officialUrl ?? '').slice(0, 500),
    now
  );
  return {
    id,
    userId: payload.userId,
    title: payload.title.slice(0, 160),
    message: payload.message.slice(0, 600),
    category: payload.category.slice(0, 80),
    opportunityId: (payload.opportunityId ?? '').slice(0, 128),
    officialUrl: (payload.officialUrl ?? '').slice(0, 500),
    isRead: false,
    createdAt: now,
  };
}
