import crypto from 'node:crypto';
import webpush from 'web-push';
import { initializeApp, getApps, cert, type App as AdminApp } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import { getAuth } from 'firebase-admin/auth';
import firebaseConfig from '../firebase-applet-config.json';
import {
  createNotificationRecord,
  getDb,
  getSetting,
  makeId,
  setSetting,
} from './db.ts';
import { broadcastEvent } from './events.ts';

interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

let cachedVapid: VapidConfig | null = null;
const ADMIN_APP_NAME = 'govcareer-firebase-admin';
let fcmAdminError = '';

// Auth-only Firebase Admin app (uses projectId ONLY — verifies Firebase ID tokens with ZERO secrets required!)
let authAdminApp: AdminApp | null = null;
export function getFirebaseAuthAdmin() {
  if (authAdminApp) return authAdminApp;
  const existing = getApps().find((a) => a.name === 'govcareer-auth-verify');
  if (existing) {
    authAdminApp = existing;
    return existing;
  }
  authAdminApp = initializeApp(
    { projectId: firebaseConfig.projectId },
    'govcareer-auth-verify'
  );
  return authAdminApp;
}

export async function verifyFirebaseIdToken(idToken: string) {
  const app = getFirebaseAuthAdmin();
  return getAuth(app).verifyIdToken(idToken);
}

// Separate FCM Admin app using FIREBASE_SERVICE_ACCOUNT_JSON strictly from server env (NEVER committed or exposed!)
export function getFcmAdminApp(): AdminApp | null {
  const existing = getApps().find((a) => a.name === ADMIN_APP_NAME);
  if (existing) return existing;

  const rawJson = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON ?? '').trim();
  if (!rawJson) {
    fcmAdminError = 'FIREBASE_SERVICE_ACCOUNT_JSON not configured in server environment (FCM HTTP v1 standby; VAPID Web Push is active).';
    return null;
  }
  try {
    const parsed = JSON.parse(rawJson) as {
      project_id?: string;
      client_email?: string;
      private_key?: string;
    };
    if (!parsed.project_id || !parsed.client_email || !parsed.private_key) {
      fcmAdminError = 'FIREBASE_SERVICE_ACCOUNT_JSON missing project_id, client_email, or private_key.';
      return null;
    }
    if (parsed.project_id !== firebaseConfig.projectId) {
      fcmAdminError = `Service account project_id (${parsed.project_id}) does not match ${firebaseConfig.projectId}.`;
      return null;
    }
    fcmAdminError = '';
    return initializeApp(
      {
        credential: cert({
          projectId: parsed.project_id,
          clientEmail: parsed.client_email,
          privateKey: parsed.private_key.replace(/\\n/g, '\n'),
        }),
        projectId: parsed.project_id,
      },
      ADMIN_APP_NAME
    );
  } catch {
    fcmAdminError = 'FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON.';
    return null;
  }
}

export function getOrInitVapidConfig(): VapidConfig {
  if (cachedVapid) return cachedVapid;

  const envPub = (process.env.VAPID_PUBLIC_KEY || process.env.FCM_VAPID_KEY || '').trim();
  const envPriv = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const subject = (process.env.VAPID_SUBJECT || 'mailto:alerts@govcareer.in').trim();

  if (envPub.length >= 40 && envPriv.length >= 20) {
    cachedVapid = { publicKey: envPub, privateKey: envPriv, subject };
    webpush.setVapidDetails(subject, envPub, envPriv);
    return cachedVapid;
  }

  let storedPub = getSetting('vapidPublicKey', '').trim();
  let storedPriv = getSetting('vapidPrivateKey', '').trim();

  if (!storedPub || !storedPriv) {
    const generated = webpush.generateVAPIDKeys();
    storedPub = generated.publicKey;
    storedPriv = generated.privateKey;
    setSetting('vapidPublicKey', storedPub);
    setSetting('vapidPrivateKey', storedPriv);
    console.log('[Push] Generated new local VAPID key pair and saved in SQLite app_settings.');
  }

  cachedVapid = { publicKey: storedPub, privateKey: storedPriv, subject };
  webpush.setVapidDetails(subject, storedPub, storedPriv);
  return cachedVapid;
}

export function getPushPublicStatus() {
  const vapid = getOrInitVapidConfig();
  const fcmApp = getFcmAdminApp();
  const db = getDb();
  const webSubRow = db
    .prepare('SELECT COUNT(*) as cnt FROM push_subscriptions WHERE active = 1')
    .get() as { cnt: number };
  const fcmTokRow = db
    .prepare('SELECT COUNT(*) as cnt FROM device_tokens WHERE active = 1')
    .get() as { cnt: number };
  const androidTokRow = db
    .prepare("SELECT COUNT(*) as cnt FROM device_tokens WHERE active = 1 AND platform = 'android'")
    .get() as { cnt: number };

  const telegramEnabled = getSetting('telegramEnabled', 'false') === 'true';
  const telegramConfigured = Boolean(
    (process.env.TELEGRAM_BOT_TOKEN || getSetting('telegramBotToken', '')).trim() &&
      (process.env.TELEGRAM_CHAT_ID || getSetting('telegramChatId', '')).trim()
  );

  return {
    webPushReady: true,
    vapidPublicKey: vapid.publicKey,
    serviceWorkerUrl: '/sw.js',
    activeSubscriptions: Number(webSubRow.cnt ?? 0),
    fcmHttpV1Ready: Boolean(fcmApp),
    fcmError: fcmApp ? '' : fcmAdminError,
    registeredDeviceTokens: Number(fcmTokRow.cnt ?? 0),
    registeredAndroidDevices: Number(androidTokRow.cnt ?? 0),
    firebaseProjectId: firebaseConfig.projectId,
    androidChannelId: 'gov_jobs_verified',
    telegramEnabled,
    telegramConfigured,
    checkedAt: new Date().toISOString(),
  };
}

export function saveDeviceToken(input: {
  userId?: string;
  token: string;
  platform: 'android' | 'web';
  deviceModel?: string;
  appVersion?: string;
  categories?: string[];
  states?: string[];
}): { tokenHash: string; active: boolean } {
  const db = getDb();
  const now = new Date().toISOString();
  const tokenHash = crypto.createHash('sha256').update(input.token.trim()).digest('hex').slice(0, 32);
  const catsJson = JSON.stringify((input.categories ?? []).slice(0, 25));
  const statesJson = JSON.stringify((input.states ?? []).slice(0, 40));

  db.prepare(
    `INSERT INTO device_tokens (tokenHash, userId, token, platform, deviceModel, appVersion, categories, states, active, createdAt, updatedAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
     ON CONFLICT(tokenHash) DO UPDATE SET
       userId = CASE WHEN excluded.userId != '' THEN excluded.userId ELSE device_tokens.userId END,
       platform = excluded.platform,
       deviceModel = CASE WHEN excluded.deviceModel != '' THEN excluded.deviceModel ELSE device_tokens.deviceModel END,
       appVersion = CASE WHEN excluded.appVersion != '' THEN excluded.appVersion ELSE device_tokens.appVersion END,
       categories = CASE WHEN excluded.categories != '[]' THEN excluded.categories ELSE device_tokens.categories END,
       states = CASE WHEN excluded.states != '[]' THEN excluded.states ELSE device_tokens.states END,
       active = 1,
       updatedAt = excluded.updatedAt`
  ).run(
    tokenHash,
    input.userId ?? '',
    input.token.trim(),
    input.platform,
    (input.deviceModel ?? '').slice(0, 120),
    (input.appVersion ?? '').slice(0, 40),
    catsJson,
    statesJson,
    now,
    now
  );

  if (input.userId) {
    db.prepare('UPDATE users SET pushEnabled = 1, updatedAt = ? WHERE uid = ?').run(now, input.userId);
  }
  return { tokenHash, active: true };
}

export function deactivateDeviceToken(token: string): void {
  const tokenHash = crypto.createHash('sha256').update(token.trim()).digest('hex').slice(0, 32);
  getDb()
    .prepare('UPDATE device_tokens SET active = 0, updatedAt = ? WHERE tokenHash = ?')
    .run(new Date().toISOString(), tokenHash);
}

export function savePushSubscription(input: {
  userId?: string;
  endpoint: string;
  keys: { p256dh: string; auth: string };
  userAgent?: string;
  categories?: string[];
  states?: string[];
}): { id: string; active: boolean } {
  const db = getDb();
  const now = new Date().toISOString();
  const id = makeId('psub');
  const existing = db
    .prepare('SELECT id FROM push_subscriptions WHERE endpoint = ?')
    .get(input.endpoint) as { id: string } | undefined;

  const catsJson = JSON.stringify((input.categories ?? []).slice(0, 25));
  const statesJson = JSON.stringify((input.states ?? []).slice(0, 40));

  if (existing) {
    db.prepare(
      `UPDATE push_subscriptions
       SET userId = ?, p256dh = ?, auth = ?, userAgent = ?, categories = ?, states = ?, active = 1, updatedAt = ?
       WHERE id = ?`
    ).run(
      input.userId ?? '',
      input.keys.p256dh,
      input.keys.auth,
      (input.userAgent ?? '').slice(0, 260),
      catsJson,
      statesJson,
      now,
      existing.id
    );
    return { id: existing.id, active: true };
  }

  db.prepare(
    `INSERT INTO push_subscriptions (id, userId, endpoint, p256dh, auth, userAgent, categories, states, active, createdAt, updatedAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
  ).run(
    id,
    input.userId ?? '',
    input.endpoint,
    input.keys.p256dh,
    input.keys.auth,
    (input.userAgent ?? '').slice(0, 260),
    catsJson,
    statesJson,
    now,
    now
  );
  return { id, active: true };
}

export function removePushSubscription(endpoint: string): void {
  const db = getDb();
  db.prepare('UPDATE push_subscriptions SET active = 0, updatedAt = ? WHERE endpoint = ?').run(
    new Date().toISOString(),
    endpoint
  );
}

export interface MobileAlertPayload {
  title: string;
  body: string;
  category: string;
  opportunityId?: string;
  officialUrl?: string;
  states?: string[];
  targetUserId?: string;
  topic?: string;
  skipInApp?: boolean;
  createdBy?: string;
  recordCampaign?: boolean;
}

export interface PushDispatchResult {
  inAppCreated: boolean;
  fcmSent: number;
  fcmFailed: number;
  pushSent: number;
  pushFailed: number;
  deactivated: number;
  telegramSent: boolean;
  telegramError?: string;
  message: string;
}

export async function sendTelegramMobileAlert(payload: MobileAlertPayload): Promise<{ sent: boolean; error?: string }> {
  const enabled = getSetting('telegramEnabled', 'false') === 'true';
  const botToken = (process.env.TELEGRAM_BOT_TOKEN || getSetting('telegramBotToken', '')).trim();
  const chatId = (process.env.TELEGRAM_CHAT_ID || getSetting('telegramChatId', '')).trim();
  if (!enabled || !botToken || !chatId) return { sent: false };

  const lines = [
    `📢 ${payload.title}`,
    '',
    payload.body,
    payload.category ? `Category: ${payload.category}` : '',
    payload.officialUrl ? `Official Link: ${payload.officialUrl}` : '',
  ].filter(Boolean);

  try {
    const resp = await fetch(`https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: lines.join('\n').slice(0, 3900),
        disable_web_page_preview: false,
      }),
    });
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      return { sent: false, error: `Telegram HTTP ${resp.status}: ${errText.slice(0, 180)}` };
    }
    return { sent: true };
  } catch (err) {
    return { sent: false, error: err instanceof Error ? err.message : 'Telegram network error' };
  }
}

export async function dispatchMobileAlert(payload: MobileAlertPayload): Promise<PushDispatchResult> {
  const vapid = getOrInitVapidConfig();
  webpush.setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey);
  const db = getDb();
  const now = new Date().toISOString();

  // 1. In-app notification + SSE push
  let inAppCreated = false;
  if (!payload.skipInApp) {
    const target = payload.targetUserId || 'ALL';
    const notif = createNotificationRecord({
      userId: target,
      title: payload.title,
      message: payload.body,
      category: payload.category,
      opportunityId: payload.opportunityId,
      officialUrl: payload.officialUrl,
    });
    inAppCreated = true;
    broadcastEvent('notification_created', { notification: notif }, target);
  }

  // 2. Native Android + Web FCM HTTP v1 delivery (when FIREBASE_SERVICE_ACCOUNT_JSON is set)
  let fcmSent = 0;
  let fcmFailed = 0;
  let deactivated = 0;
  const fcmApp = getFcmAdminApp();
  if (fcmApp) {
    const messaging = getMessaging(fcmApp);
    const deepLink = payload.opportunityId
      ? `govcareer://opportunity/${payload.opportunityId}`
      : 'govcareer://notifications';

    if (payload.topic) {
      try {
        const safeTopic = payload.topic.toLowerCase().replace(/[^a-z0-9\-_.~%]+/g, '_').slice(0, 120);
        await messaging.send({
          topic: safeTopic,
          notification: { title: payload.title.slice(0, 140), body: payload.body.slice(0, 240) },
          data: {
            title: payload.title.slice(0, 140),
            body: payload.body.slice(0, 240),
            category: payload.category,
            opportunityId: payload.opportunityId ?? '',
            officialUrl: payload.officialUrl ?? '',
            deepLink,
          },
          android: {
            priority: 'high',
            notification: {
              channelId: 'gov_jobs_verified',
              priority: 'high',
              defaultSound: true,
            },
          },
        });
        fcmSent += 1;
      } catch {
        fcmFailed += 1;
      }
    } else {
      const fcmRows = (
        payload.targetUserId && payload.targetUserId !== 'ALL'
          ? db.prepare('SELECT * FROM device_tokens WHERE active = 1 AND userId = ?').all(payload.targetUserId)
          : db.prepare('SELECT * FROM device_tokens WHERE active = 1').all()
      ) as Array<Record<string, unknown>>;

      const matching = fcmRows.filter((r) => {
        if (payload.targetUserId && payload.targetUserId !== 'ALL') return true;
        let cats: string[] = [];
        try {
          cats = JSON.parse(String(r.categories || '[]'));
        } catch {
          cats = [];
        }
        return (
          cats.length === 0 ||
          payload.category === 'System' ||
          payload.category === 'Broadcast' ||
          cats.some((c) => c.toLowerCase() === payload.category.toLowerCase())
        );
      });

      for (let i = 0; i < matching.length; i += 500) {
        const batch = matching.slice(i, i + 500);
        try {
          const resp = await messaging.sendEachForMulticast({
            tokens: batch.map((b) => String(b.token)),
            notification: {
              title: payload.title.slice(0, 140),
              body: payload.body.slice(0, 240),
            },
            data: {
              title: payload.title.slice(0, 140),
              body: payload.body.slice(0, 240),
              category: payload.category,
              opportunityId: payload.opportunityId ?? '',
              officialUrl: payload.officialUrl ?? '',
              deepLink,
            },
            android: {
              priority: 'high',
              notification: {
                channelId: 'gov_jobs_verified',
                priority: 'high',
                defaultSound: true,
              },
            },
          });
          fcmSent += resp.successCount;
          fcmFailed += resp.failureCount;
          resp.responses.forEach((r, idx) => {
            const code = r.error?.code ?? '';
            if (
              code === 'messaging/registration-token-not-registered' ||
              code === 'messaging/invalid-registration-token'
            ) {
              db.prepare('UPDATE device_tokens SET active = 0, updatedAt = ? WHERE tokenHash = ?').run(
                now,
                String(batch[idx].tokenHash)
              );
              deactivated += 1;
            }
          });
        } catch {
          fcmFailed += batch.length;
        }
      }
    }
  }

  // 3. RFC 8291 VAPID Web Push (works on Android Chrome, Desktop & iOS PWA zero-config!)
  const rows = (
    payload.targetUserId && payload.targetUserId !== 'ALL'
      ? db.prepare('SELECT * FROM push_subscriptions WHERE active = 1 AND userId = ?').all(payload.targetUserId)
      : db.prepare('SELECT * FROM push_subscriptions WHERE active = 1').all()
  ) as Array<Record<string, unknown>>;

  const targets = rows.filter((r) => {
    if (payload.targetUserId && payload.targetUserId !== 'ALL') return true;
    let cats: string[] = [];
    let states: string[] = [];
    try {
      cats = JSON.parse(String(r.categories || '[]'));
      states = JSON.parse(String(r.states || '[]'));
    } catch {
      cats = [];
      states = [];
    }
    const catMatch =
      cats.length === 0 ||
      payload.category === 'System' ||
      payload.category === 'Broadcast' ||
      cats.some((c) => c.toLowerCase() === payload.category.toLowerCase());
    const oppStates = payload.states ?? [];
    const stateMatch =
      states.length === 0 ||
      oppStates.length === 0 ||
      oppStates.includes('All India') ||
      states.some((s) => oppStates.some((os) => os.toLowerCase() === s.toLowerCase()));
    return catMatch && stateMatch;
  });

  const pushJson = JSON.stringify({
    title: payload.title.slice(0, 120),
    body: payload.body.slice(0, 240),
    category: payload.category,
    opportunityId: payload.opportunityId || '',
    officialUrl: payload.officialUrl || '',
    url: payload.opportunityId ? `/?opportunity=${encodeURIComponent(payload.opportunityId)}` : '/?tab=notifications',
    tag: payload.opportunityId || `gc-${payload.category.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
  });

  let pushSent = 0;
  let pushFailed = 0;

  await Promise.allSettled(
    targets.map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: String(sub.endpoint),
            keys: { p256dh: String(sub.p256dh), auth: String(sub.auth) },
          },
          pushJson,
          { TTL: 86_400 }
        );
        pushSent += 1;
      } catch (err: unknown) {
        pushFailed += 1;
        const statusCode = (err as { statusCode?: number })?.statusCode;
        if (statusCode === 404 || statusCode === 410) {
          db.prepare('UPDATE push_subscriptions SET active = 0, updatedAt = ? WHERE id = ?').run(
            now,
            String(sub.id)
          );
          deactivated += 1;
        }
      }
    })
  );

  // 4. Optional Telegram channel push
  const tg = await sendTelegramMobileAlert(payload);

  // 5. Log campaign history for Admin Dashboard
  if (payload.recordCampaign) {
    db.prepare(
      `INSERT INTO notification_campaigns (
        id, title, body, category, opportunityId, targetTopic,
        inAppCreated, fcmSent, fcmFailed, webPushSent, webPushFailed,
        telegramSent, createdBy, createdAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      makeId('cmp'),
      payload.title.slice(0, 160),
      payload.body.slice(0, 600),
      payload.category.slice(0, 80),
      payload.opportunityId ?? '',
      payload.topic ?? '',
      inAppCreated ? 1 : 0,
      fcmSent,
      fcmFailed,
      pushSent,
      pushFailed,
      tg.sent ? 1 : 0,
      payload.createdBy ?? 'system',
      now
    );
  }

  const parts: string[] = [];
  if (inAppCreated) parts.push('in-app alert saved');
  if (fcmSent > 0) parts.push(`FCM sent to ${fcmSent} Android/device(s)`);
  if (pushSent > 0) parts.push(`Web Push sent to ${pushSent} browser(s)`);
  if (tg.sent) parts.push('Telegram notified');
  if (fcmSent === 0 && pushSent === 0 && !tg.sent) {
    parts.push('no matching push devices subscribed yet');
  }

  return {
    inAppCreated,
    fcmSent,
    fcmFailed,
    pushSent,
    pushFailed,
    deactivated,
    telegramSent: tg.sent,
    telegramError: tg.error,
    message: parts.join(' · '),
  };
}
