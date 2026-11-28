/* =========================================================
   BarqChat v6 — Service Worker للفتح الفوري والإنترنت الضعيف
   App Shell Cache + Persistent CDN Cache + Instant Navigation
   ========================================================= */

const APP_CACHE = 'barqchat-app-v6';
const CDN_CACHE = 'barqchat-cdn-v6';

const CORE_ASSETS = [
  './',
  './index.html',
  './style.css',
  './crypto-media.js',
  './app.js',
  './manifest.json',
  './icon.svg'
];

// نطاقات الخطوط والمكتبات الثابتة (تُخزّن محلياً لتوفير البيانات على الإنترنت الضعيف)
const CACHEABLE_CDN_HOSTS = [
  'fonts.googleapis.com',
  'fonts.gstatic.com',
  'unpkg.com',
  'cdnjs.cloudflare.com',
  'cdn.jsdelivr.net'
];

// نطاقات الاتصال الحي والمصادقة والمكالمات (تمر مباشرة للشبكة دون تخزين مؤقت)
const NETWORK_ONLY_HOSTS = [
  'firebaseio.com',
  'firebasedatabase.app',
  'firebaseapp.com',
  'identitytoolkit.googleapis.com',
  'securetoken.googleapis.com',
  'firebaseinstallations.googleapis.com',
  'firestore.googleapis.com',
  'firebasestorage.googleapis.com',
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

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // 1. عدم التدخل في اتصالات Firebase الحية والمكالمات والمصادقة
  if (hostMatches(url.hostname, NETWORK_ONLY_HOSTS)) return;

  // 2. التنقل الرئيسي (يدعم الروابط الذكية ?chat= و ?invite= بفتح فوري من الذاكرة)
  if (req.mode === 'navigate' && url.origin === location.origin) {
    event.respondWith(
      caches.open(APP_CACHE).then(async (cache) => {
        const cachedShell = await cache.match('./index.html');
        const networkPromise = fetch(req)
          .then((res) => {
            if (res && res.status === 200) {
              cache.put('./index.html', res.clone());
            }
            return res;
          })
          .catch(() => null);

        if (cachedShell) {
          event.waitUntil(networkPromise);
          return cachedShell;
        }
        return (await networkPromise) || new Response('لا يوجد اتصال بالإنترنت حالياً.', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        });
      })
    );
    return;
  }

  // 3. ملفات التطبيق المحلية: فتح فوري من الكاش مع تحديث صامت في الخلفية
  if (url.origin === location.origin) {
    event.respondWith(
      caches.open(APP_CACHE).then(async (cache) => {
        const cached = await cache.match(req, { ignoreSearch: true });
        const networkPromise = fetch(req)
          .then((res) => {
            if (res && res.status === 200) {
              cache.put(req, res.clone());
            }
            return res;
          })
          .catch(() => null);

        if (cached) {
          event.waitUntil(networkPromise);
          return cached;
        }
        return (await networkPromise) || Response.error();
      })
    );
    return;
  }

  // 4. الخطوط والمكتبات الخارجية: Cache-First (تُحفظ نهائياً لعدم استهلاك الإنترنت الضعيف)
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

// فتح التطبيق والمحادثة مباشرة عند لمس إشعار النظام
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const targetUrl = data.url || './index.html';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          client.focus();
          if (data.chatId) {
            client.postMessage({ type: 'open_chat', chatId: data.chatId });
          }
          return;
        }
      }
      return self.clients.openWindow(
        data.chatId ? `${targetUrl}?chat=${encodeURIComponent(data.chatId)}` : targetUrl
      );
    })
  );
});
