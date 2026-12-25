import webpush from 'web-push';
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
  const db = getDb();
  const countRow = db
    .prepare('SELECT COUNT(*) as cnt FROM push_subscriptions WHERE active = 1')
    .get() as { cnt: number };

  const telegramEnabled = getSetting('telegramEnabled', 'false') === 'true';
  const telegramConfigured = Boolean(
    getSetting('telegramBotToken', '').trim() && getSetting('telegramChatId', '').trim()
  );

  return {
    webPushReady: true,
    vapidPublicKey: vapid.publicKey,
    serviceWorkerUrl: '/sw.js',
    activeSubscriptions: Number(countRow.cnt ?? 0),
    telegramEnabled,
    telegramConfigured,
    checkedAt: new Date().toISOString(),
  };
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
  skipInApp?: boolean;
}

export interface PushDispatchResult {
  inAppCreated: boolean;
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

  // 1. Always create in-app notification + SSE push so web & mobile users see it immediately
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

  // 2. Select matching active Web Push subscriptions
  const rows = (
    payload.targetUserId && payload.targetUserId !== 'ALL'
      ? db
          .prepare('SELECT * FROM push_subscriptions WHERE active = 1 AND userId = ?')
          .all(payload.targetUserId)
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
  let deactivated = 0;
  const now = new Date().toISOString();

  await Promise.allSettled(
    targets.map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: String(sub.endpoint),
            keys: {
              p256dh: String(sub.p256dh),
              auth: String(sub.auth),
            },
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

  // 3. Optional Telegram mobile channel push
  const tg = await sendTelegramMobileAlert(payload);

  const parts: string[] = [];
  if (inAppCreated) parts.push('in-app alert saved');
  if (pushSent > 0) parts.push(`Web Push sent to ${pushSent} device(s)`);
  else if (targets.length === 0) parts.push('no mobile Web Push subscribers matched yet');
  else parts.push(`${pushFailed} Web Push delivery attempt(s) failed`);
  if (tg.sent) parts.push('Telegram mobile channel notified');

  return {
    inAppCreated,
    pushSent,
    pushFailed,
    deactivated,
    telegramSent: tg.sent,
    telegramError: tg.error,
    message: parts.join(' · '),
  };
}
