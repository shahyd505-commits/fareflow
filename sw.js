const CACHE = 'fareflow-v29';
const FILES = ['./', 'index.html', 'style.css?v=3.18.0', 'app.js?v=3.18.0', 'bills.js?v=3.18.0', 'config.js?v=3.18.0', 'cloud.js?v=3.18.0', 'trips.js?v=3.18.0', 'vendor/supabase-2.120.1.js', 'vendor/audiowide-sig.ttf', 'manifest.json', 'icon.svg', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', e => {
  // cache: 'reload' skips the browser's HTTP cache so a new version never stores old files.
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// Network first so updates arrive, falling back to cache when offline.
// no-cache makes the browser check with the server instead of reusing a stale HTTP-cached copy.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  // Leave the account server (Supabase) alone: its answers must never come from the cache.
  if (new URL(e.request.url).origin !== location.origin) return;
  const req = new Request(e.request.url, { cache: 'no-cache', credentials: 'same-origin' });
  e.respondWith(
    fetch(req).then(res => {
      const copy = res.clone();
      if (res.ok) caches.open(CACHE).then(c => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
