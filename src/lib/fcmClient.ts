import { authFetch } from './firebase.ts';

export interface FcmPublicConfig {
  projectId: string;
  messagingSenderId: string;
  appId: string;
  storageBucket: string;
  httpV1Ready: boolean;
  vapidConfigured: boolean;
  vapidKey: string;
  serviceAccountConfigured: boolean;
  serviceAccountError: string;
  serviceWorkerUrl: string;
  activeSubscriptions?: number;
  telegramConfigured?: boolean;
  telegramEnabled?: boolean;
  missing: string[];
  checkedAt?: string;
}

export interface WebPushSetupResult {
  ok: boolean;
  status: 'enabled' | 'missing_vapid' | 'unsupported' | 'permission_denied' | 'sw_error' | 'token_error';
  message: string;
  tokenPreview?: string;
  persisted?: boolean;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function fetchFcmConfig(): Promise<FcmPublicConfig> {
  const resp = await fetch('/api/push/config', { cache: 'no-store' });
  if (!resp.ok) {
    throw new Error(`Unable to fetch alert configuration (HTTP ${resp.status}).`);
  }
  const d = (await resp.json()) as { webPushReady?: boolean; vapidPublicKey?: string; serviceWorkerUrl?: string };
  return {
    projectId: '',
    messagingSenderId: '',
    appId: '',
    storageBucket: '',
    httpV1Ready: false,
    vapidConfigured: Boolean(d.webPushReady && d.vapidPublicKey),
    vapidKey: d.vapidPublicKey ?? '',
    serviceAccountConfigured: false,
    serviceAccountError: '',
    serviceWorkerUrl: d.serviceWorkerUrl || '/sw.js',
    missing: [],
  };
}

export async function registerMessagingServiceWorker(swUrl = '/sw.js'): Promise<ServiceWorkerRegistration> {
  if (!('serviceWorker' in navigator)) {
    throw new Error('Service workers are not supported in this browser.');
  }
  const existing = await navigator.serviceWorker.getRegistration('/');
  if (existing && existing.active?.scriptURL.includes(swUrl)) {
    void existing.update();
    return existing;
  }
  const reg = await navigator.serviceWorker.register(swUrl, { scope: '/' });
  await navigator.serviceWorker.ready;
  return reg;
}

export async function enableWebPushNotifications(
  categories: string[] = [],
  states: string[] = []
): Promise<WebPushSetupResult> {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return {
      ok: false,
      status: 'unsupported',
      message: 'This browser does not support Web Push notifications.',
    };
  }
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    return {
      ok: false,
      status: 'unsupported',
      message:
        'Push notifications require a modern mobile or desktop browser over HTTPS or localhost. On iPhone/iPad, tap Share → Add to Home Screen first.',
    };
  }

  let config: FcmPublicConfig;
  try {
    config = await fetchFcmConfig();
  } catch (err) {
    return {
      ok: false,
      status: 'token_error',
      message: err instanceof Error ? err.message : 'Unable to reach push configuration API.',
    };
  }

  if (!config.vapidKey) {
    return {
      ok: false,
      status: 'missing_vapid',
      message: 'Server VAPID public key is not available yet.',
    };
  }

  const permission =
    Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (permission !== 'granted') {
    return {
      ok: false,
      status: 'permission_denied',
      message: 'Notification permission was blocked. Allow notifications for GovCareer in your browser settings.',
    };
  }

  let swReg: ServiceWorkerRegistration;
  try {
    swReg = await registerMessagingServiceWorker('/sw.js');
  } catch (err) {
    return {
      ok: false,
      status: 'sw_error',
      message: err instanceof Error ? err.message : 'Could not register GovCareer service worker.',
    };
  }

  try {
    let sub = await swReg.pushManager.getSubscription();
    if (!sub) {
      sub = await swReg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(config.vapidKey),
      });
    }

    const resp = await authFetch('/api/push/subscribe', {
      method: 'POST',
      body: JSON.stringify({
        subscription: sub.toJSON(),
        categories,
        states,
      }),
    });
    const data = (await resp.json().catch(() => ({}))) as {
      subscribed?: boolean;
      message?: string;
      error?: string;
    };
    if (!resp.ok) {
      return {
        ok: false,
        status: 'token_error',
        message: data.error || `Subscription failed (HTTP ${resp.status}).`,
      };
    }

    return {
      ok: true,
      status: 'enabled',
      persisted: true,
      tokenPreview: `${sub.endpoint.slice(0, 28)}…`,
      message:
        data.message ||
        'Mobile push notifications enabled! You will be notified when new jobs open, update, or are about to close.',
    };
  } catch (err) {
    return {
      ok: false,
      status: 'token_error',
      message: err instanceof Error ? err.message : 'Failed to subscribe for Web Push alerts.',
    };
  }
}

export async function disableWebPushNotifications(): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  const reg = await navigator.serviceWorker.getRegistration('/');
  const sub = await reg?.pushManager.getSubscription();
  if (sub) {
    await fetch('/api/push/unsubscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: sub.endpoint }),
    }).catch(() => undefined);
    await sub.unsubscribe().catch(() => undefined);
  }
}

export async function refreshFcmTokenIfGranted(categories: string[] = []): Promise<void> {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') return;
  if (Notification.permission !== 'granted') return;
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration('/');
    const sub = await reg?.pushManager.getSubscription();
    if (!sub) return;
    await authFetch('/api/push/subscribe', {
      method: 'POST',
      body: JSON.stringify({ subscription: sub.toJSON(), categories }),
    });
  } catch {
    // non-fatal
  }
}

export async function sendTestPushToSelf(): Promise<{ message: string; pushSent: number; inAppCreated: boolean }> {
  const resp = await authFetch('/api/push/test', { method: 'POST' });
  const data = await resp.json();
  if (!resp.ok) throw new Error(data.error || 'Failed to send test alert.');
  return data;
}

export async function listenForegroundMessages(
  _onNotify: (payload: { title: string; body: string; opportunityId?: string }) => void
): Promise<() => void> {
  return () => {};
}
