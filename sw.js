/* Mis Gastos · service worker: guarda la app en el teléfono para abrirla sin internet.
   Al publicar una versión nueva, cambia VERSION para que el teléfono descargue los archivos nuevos. */
const VERSION = 'mis-gastos-v1.6.2';
const ARCHIVOS = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/db.js', 'js/sync.js', 'js/voz.js', 'js/app.js',
  'fonts/instrument-sans-latin-400-normal.woff2', 'fonts/instrument-sans-latin-600-normal.woff2',
  'fonts/sofia-sans-condensed-latin-700-normal.woff2', 'fonts/sofia-sans-condensed-latin-800-normal.woff2',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-512-maskable.png', 'icons/apple-touch-icon.png', 'icons/favicon-32.png'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(ARCHIVOS.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // el Apps Script siempre va directo a internet
  // Primero lo guardado (rápido y sin internet); en segundo plano se actualiza la copia
  e.respondWith(caches.open(VERSION).then(async cache => {
    const hit = await cache.match(req, { ignoreSearch: true }) || (req.mode === 'navigate' ? await cache.match('index.html') : null);
    const red = fetch(req).then(res => { if (res && res.ok && res.type === 'basic') cache.put(req, res.clone()); return res; }).catch(() => null);
    if (hit) { e.waitUntil(red); return hit; }
    const r = await red;
    return r || (req.mode === 'navigate' ? cache.match('index.html') : new Response('', { status: 504, statusText: 'Sin conexión' }));
  }));
});
