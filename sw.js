/* =========================================================
   BarqChat v7 — Service Worker (Monochrome P2P Instant Boot)
   ========================================================= */

const APP_CACHE = 'barqchat-mono-v7';
const CDN_CACHE = 'barqchat-cdn-v7';

const CORE_ASSETS = [
  './',
  './index.html',
  './style.css',
  './engine.js',
  './app.js',
  './manifest.json',
  './icon.svg'
];

const CACHEABLE_CDN_HOSTS = [
  'fonts.googleapis.com',
  'fonts.gstatic.com',
  'unpkg.com',
  'cdnjs.cloudflare.com'
];

const NETWORK_ONLY_HOSTS = [
  'firebaseio.com',
  'firebasedatabase.app',
  'firebaseapp.com',
  'identitytoolkit.googleapis.com',
  'securetoken.googleapis.com',
  'firebaseinstallations.googleapis.com',
  'metered.ca'
];

function hostMatches(hostname, list) {
  return list.some((h) => hostname === h || hostname.endsWith(`.${h}`));
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(APP_CACHE).then((cache) =>
      Promise.allSettled(CORE_ASSETS.map((asset) => cache.add(asset)))
    )
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== APP_CACHE && k !== CDN_CACHE)
          .map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (hostMatches(url.hostname, NETWORK_ONLY_HOSTS)) return;

  if (req.mode === 'navigate' && url.origin === location.origin) {
    event.respondWith(
      caches.open(APP_CACHE).then(async (cache) => {
        const cachedShell = await cache.match('./index.html');
        const net = fetch(req)
          .then((res) => {
            if (res && res.status === 200) cache.put('./index.html', res.clone());
            return res;
          })
          .catch(() => null);
        if (cachedShell) {
          event.waitUntil(net);
          return cachedShell;
        }
        return (await net) || new Response('لا يوجد اتصال بالإنترنت حالياً.', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        });
      })
    );
    return;
  }

  if (url.origin === location.origin) {
    event.respondWith(
      caches.open(APP_CACHE).then(async (cache) => {
        const cached = await cache.match(req, { ignoreSearch: true });
        const net = fetch(req)
          .then((res) => {
            if (res && res.status === 200) cache.put(req, res.clone());
            return res;
          })
          .catch(() => null);
        if (cached) {
          event.waitUntil(net);
          return cached;
        }
        return (await net) || Response.error();
      })
    );
    return;
  }

  if (hostMatches(url.hostname, CACHEABLE_CDN_HOSTS)) {
    event.respondWith(
      caches.open(CDN_CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        if (cached) return cached;
        try {
          const res = await fetch(req);
          if (res && (res.status === 200 || res.type === 'opaque')) {
            cache.put(req, res.clone());
          }
          return res;
        } catch (_) {
          return Response.error();
        }
      })
    );
  }
});
