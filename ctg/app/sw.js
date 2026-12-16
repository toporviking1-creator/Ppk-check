// Service worker КТГ-тренажёра: офлайн-работа. Страница — сначала из сети (чтобы получать
// обновления), при отсутствии сети — из кэша; остальные файлы — из кэша.
// Удаляет только свои старые кэши (ctg-patterns-*): соседние приложения на том же домене не трогает.
const PREFIX = 'ctg-patterns-';
const CACHE = PREFIX + '5.0.0-fe14091298';
const CORE = ['./index.html'];
const EXTRA = ['./manifest.webmanifest', './icon-192.png', './icon-512.png', './icon-maskable-512.png', './apple-touch-icon.png'];
const SCOPE = self.registration.scope;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) =>
        cache
          .addAll(CORE.map((u) => new Request(u, { cache: 'reload' })))
          .then(() => Promise.all(EXTRA.map((u) => cache.add(new Request(u, { cache: 'reload' })).catch(() => null)))),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

const timeout = (ms) => new Promise((resolve, reject) => setTimeout(() => reject(new Error('timeout')), ms));

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || !req.url.startsWith(SCOPE)) return;
  if (req.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE);
        try {
          const res = await Promise.race([fetch(req), timeout(4000)]);
          if (res.ok && res.type === 'basic') await cache.put('./index.html', res.clone());
          return res;
        } catch (e) {
          return (await cache.match('./index.html')) || Response.error();
        }
      })(),
    );
    return;
  }
  event.respondWith(
    caches.match(req).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok && res.type === 'basic') {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        }),
    ),
  );
});
