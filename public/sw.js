/* GovCareer Progressive Web App Service Worker
 * Handles real VAPID Web Push notifications, deep-link click routing, and light offline shell caching.
 */
const CACHE_NAME = 'govcareer-shell-v1';
const SHELL_ASSETS = ['/', '/manifest.webmanifest', '/icons/icon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS).catch(() => undefined))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

// Network-first for API and HTML; cache fallback for offline resilience.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(() => caches.match('/').then((resp) => resp || new Response('Offline', { status: 503 })))
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => {
      const networkFetch = fetch(req)
        .then((res) => {
          if (res && res.status === 200 && res.type === 'basic') {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => undefined);
          }
          return res;
        })
        .catch(() => cached);
      return cached || networkFetch;
    })
  );
});

// Real VAPID Web Push handler (works on Android Chrome, Edge, Firefox, Desktop & iOS 16.4+ PWA)
self.addEventListener('push', (event) => {
  let payload = {
    title: 'GovCareer Live Job Alert',
    body: 'A verified opportunity has been posted or updated.',
    url: '/',
    tag: 'govcareer-alert',
    opportunityId: '',
    officialUrl: '',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = { ...payload, ...parsed };
    } catch {
      payload.body = event.data.text() || payload.body;
    }
  }

  const actions = [];
  if (payload.officialUrl && /^https?:\/\//i.test(payload.officialUrl)) {
    actions.push({ action: 'official', title: 'Apply Official' });
  }
  actions.push({ action: 'open', title: 'View Details' });

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      tag: payload.tag || payload.opportunityId || 'govcareer-alert',
      renotify: true,
      requireInteraction: false,
      vibrate: [150, 80, 150],
      data: {
        url: payload.url || (payload.opportunityId ? `/?opportunity=${encodeURIComponent(payload.opportunityId)}` : '/'),
        officialUrl: payload.officialUrl || '',
        opportunityId: payload.opportunityId || '',
      },
      actions,
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  if (event.action === 'official' && data.officialUrl && /^https?:\/\//i.test(data.officialUrl)) {
    event.waitUntil(clients.openWindow(data.officialUrl));
    return;
  }

  const targetUrl =
    typeof data.url === 'string' && (data.url.startsWith('/') || data.url.startsWith(self.location.origin))
      ? data.url
      : '/';

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ('focus' in client) {
          client.focus();
          if ('navigate' in client) {
            return client.navigate(targetUrl).catch(() => client);
          }
          return client;
        }
      }
      if (clients.openWindow) return clients.openWindow(targetUrl);
    })
  );
});
