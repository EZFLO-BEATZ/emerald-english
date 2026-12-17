// Offline cache. Bump CACHE whenever any file below changes so phones pick up the update.
const CACHE = 'emerald-v10';
const FILES = ['./', 'index.html', 'app.css', 'app.js', 'apkg.js', 'manifest.webmanifest',
  'vendor/jszip.min.js', 'vendor/sql-wasm.js', 'vendor/sql-wasm.wasm', 'decks/emerald.apkg', 'anim/index.json',
  'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(async c => {
  await c.addAll(FILES);
  const words = await (await fetch('anim/index.json')).json(); // card animations listed there
  await c.addAll(words.map(w => `anim/${encodeURIComponent(w)}.svg`));
}).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(r => r || fetch(e.request))));
