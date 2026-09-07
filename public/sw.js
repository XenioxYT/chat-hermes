const CACHE_NAME = 'hermes-chat-v3';
const STATIC_ASSETS = [
  '/manifest.json',
  '/icon.svg'
];

// Install: cache static shell assets, activate immediately
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_ASSETS);
    })
  );
  // Activate immediately without waiting for reload
  self.skipWaiting();
});

// Activate: clean up old caches and stale hashed assets
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      // Drop every cache that isn't the current version (also purges the
      // legacy v2 name after this bump).
      await Promise.all(
        names.filter((name) => name !== CACHE_NAME).map((name) => caches.delete(name))
      );
      // /assets/ files are content-hashed: an entry whose hash the CURRENT
      // build's index.html no longer references can never be reused again,
      // so evict it. Cache Storage has no listing-by-URL API, so walk the
      // cached request keys instead. If the fresh index fetch fails we skip
      // eviction entirely (fail-open: keeping stale entries is the old
      // behaviour and never breaks the app).
      try {
        const cache = await caches.open(CACHE_NAME);
        const keys = await cache.keys();
        const indexResp = await fetch('/', { cache: 'no-store' });
        const html = indexResp.ok ? await indexResp.text() : '';
        const referenced = new Set(
          [...html.matchAll(/assets\/[A-Za-z0-9_.-]+\.(?:js|css|woff2?|png|svg|ico)/g)].map((m) => m[0])
        );
        if (referenced.size > 0) {
          await Promise.all(
            keys
              .map((req) => new URL(req.url).pathname)
              .filter((p) => p.startsWith('/assets/'))
              .filter((p) => !referenced.has(p.slice(1)))
              .map((p) => cache.delete(p))
          );
        }
      } catch (_) {
        /* fail-open: eviction is best-effort */
      }
    })()
  );
  // Take control of all clients immediately
  self.clients.claim();
});

// Fetch handler
self.addEventListener('fetch', (event) => {
  // Only handle GET requests
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);

  // Navigation requests & index.html: NETWORK-FIRST
  // Always fetch the latest HTML so new builds take effect immediately.
  if (event.request.mode === 'navigate' || url.pathname === '/' || url.pathname.endsWith('.html')) {
    event.respondWith(
      fetch(event.request)
        .then((networkResponse) => {
          // Cache the fresh copy for offline fallback
          const clone = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          return networkResponse;
        })
        .catch(() => {
          // Offline: fall back to cached version if available
          return caches.match(event.request).then((cached) => {
            return cached || new Response('Offline', { status: 503 });
          });
        })
    );
    return;
  }

  // Hashed static assets (JS/CSS/fonts in /assets/): CACHE-FIRST
  // Vite filenames include content hashes — they're immutable.
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(event.request).then((cachedResponse) => {
        if (cachedResponse) return cachedResponse;

        return fetch(event.request).then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
            const clone = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return networkResponse;
        });
      })
    );
    return;
  }

  // Everything else (API calls, WebSocket, etc.): network only
  event.respondWith(fetch(event.request));
});

// Web Push uses the same payload shape as native FCM delivery. This handler
// intentionally lives in the service worker so notifications still appear
// when the SPA is closed.
self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch (_) {
    payload = { body: event.data ? event.data.text() : '' };
  }
  const title = payload.title || 'Hermes';
  const body = payload.body || 'New activity from Hermes';
  const sessionId = payload.session_id || '';
  const activityId = payload.activity_id || '';
  event.waitUntil(self.registration.showNotification(title, {
    body,
    tag: activityId ? `activity:${activityId}` : (sessionId ? `session:${sessionId}` : 'hermes'),
    renotify: true,
    data: { session_id: sessionId, activity_id: activityId, category: payload.category || '' },
    icon: '/icon.svg',
    badge: '/icon.svg',
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const sessionId = event.notification.data && event.notification.data.session_id;
  const target = sessionId ? `/#session=${encodeURIComponent(sessionId)}` : '/';
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.navigate(target);
          return client.focus();
        }
      }
      return clients.openWindow(target);
    }),
  );
});
