// Leaf service worker.
//
// Two jobs:
//   1. Cache shell pages and static assets so the app loads offline.
//   2. Buffer pending vault uploads when offline → retry when back online.
//
// We deliberately don't cache anything that would survive a sign-out or
// expose data. Manifests, post envelopes, and fragments are NEVER cached.

const VERSION = 'leaf-v1';
const SHELL_CACHE = VERSION + '-shell';
const ASSET_CACHE = VERSION + '-assets';

const SHELL_URLS = [
  '/',
  '/index.html',
  '/dashboard.html',
  '/recorder.html',
  '/vaults.html',
  '/recipients.html',
  '/settings.html',
  '/security.html',
  '/welcome.html',
  '/recover.html',
  '/login.html',
  '/inbox.html',
  '/pricing.html',
  '/privacy.html',
  '/terms.html',
  '/stasis.html',
  '/404.html',
  '/app-shared.css',
  '/doc.css',
  '/config.js',
  '/supabase-client.js',
  '/vault-crypto.js',
  '/html-sanitize.js',
  '/composer.js',
  '/recipients-store.js',
  '/unlock-prompt.js',
  '/app-nav.js',
  '/cookie-consent.js',
  '/favicon.svg',
];

self.addEventListener('install', (e) => {
  // addAll() is all-or-nothing — if a single URL 404s during a deploy
  // mid-flight, the *entire* cache write fails and we ship an empty shell
  // cache (offline = broken until next re-install). Settle each request
  // individually so partial success still gives the user offline access.
  e.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    await Promise.allSettled(SHELL_URLS.map(async (u) => {
      try {
        const r = await fetch(u, { cache: 'no-cache' });
        if (r.ok) await cache.put(u, r);
      } catch {}
    }));
  })());
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => !k.startsWith(VERSION)).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Never cache API calls, authenticated traffic, or storage signed URLs
  if (url.pathname.startsWith('/api/')) return;
  if (url.host !== self.location.host) return; // CORS / external CDN

  // HTML pages: network-first, fall back to cache
  if (req.headers.get('accept')?.includes('text/html')) {
    e.respondWith(networkFirst(req, SHELL_CACHE));
    return;
  }

  // Other GETs (CSS/JS/images): cache-first, then network
  e.respondWith(cacheFirst(req, ASSET_CACHE));
});

async function cacheFirst(req, cacheName) {
  const cached = await caches.match(req);
  if (cached) return cached;
  try {
    const r = await fetch(req);
    if (r.ok) {
      const cache = await caches.open(cacheName);
      cache.put(req, r.clone());
    }
    return r;
  } catch {
    return cached || Response.error();
  }
}

async function networkFirst(req, cacheName) {
  try {
    const r = await fetch(req);
    if (r.ok) {
      const cache = await caches.open(cacheName);
      cache.put(req, r.clone());
    }
    return r;
  } catch {
    const cached = await caches.match(req);
    if (cached) return cached;
    return caches.match('/404.html');
  }
}

// Background sync: when the page schedules a queued vault upload via
// `navigator.serviceWorker.controller.postMessage({ type: 'queue-vault', ... })`,
// we hold it until network returns, then relay back to the page to retry.
const PENDING_KEY = 'leaf-pending-vaults';

self.addEventListener('message', (e) => {
  const msg = e.data || {};
  if (msg.type === 'queue-vault') {
    queueVault(msg.payload).then(() => {
      e.source?.postMessage({ type: 'queued', id: msg.payload.id });
    });
  }
  if (msg.type === 'flush-queue') {
    flushQueue();
  }
});

async function queueVault(payload) {
  const cache = await caches.open(VERSION + '-pending');
  const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
  await cache.put(new Request('/__pending/' + payload.id), new Response(blob));
}

async function flushQueue() {
  const cache = await caches.open(VERSION + '-pending');
  const reqs = await cache.keys();
  for (const req of reqs) {
    const r = await cache.match(req);
    const payload = await r.json();
    const clients = await self.clients.matchAll();
    for (const c of clients) c.postMessage({ type: 'replay-vault', payload });
    await cache.delete(req);
  }
}

// ============================================================
// PUSH NOTIFICATIONS
// ============================================================
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; }
  catch { data = { title: 'Leaf', body: event.data ? event.data.text() : '' }; }

  const title = data.title || 'Leaf';
  const opts = {
    body: data.body || '',
    icon: data.icon || '/favicon.svg',
    badge: '/favicon.svg',
    tag: data.tag || 'leaf',
    data: { url: data.url || '/dashboard.html' },
    actions: data.actions || undefined,
    requireInteraction: data.requireInteraction || false,
  };

  event.waitUntil(self.registration.showNotification(title, opts));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  // Validate the click target. The notification payload arrives from the
  // server push, so values are server-controlled today — but a sloppy
  // future endpoint that forwards user input into push could otherwise
  // hand us `javascript:` / `data:` / off-origin URLs. Restrict to
  // same-origin paths.
  const raw = event.notification.data?.url || '/dashboard.html';
  let url = '/dashboard.html';
  try {
    const parsed = new URL(raw, self.location.origin);
    if (parsed.origin === self.location.origin && /^https?:$/.test(parsed.protocol)) {
      url = parsed.pathname + parsed.search + parsed.hash;
    }
  } catch {}
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      // Focus an existing tab if there is one
      for (const c of list) {
        if (c.url.endsWith(url) && 'focus' in c) return c.focus();
      }
      if (self.clients.openWindow) return self.clients.openWindow(url);
    })
  );
});
