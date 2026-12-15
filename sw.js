// Service Worker: App offline verfügbar machen, Kartenkacheln beim Ansehen zwischenspeichern.
const VERSION = 'va-v10';
const SHELL = ['./', 'index.html', 'css/app.css', 'js/app.js', 'js/analysis.js', 'js/parsers.js', 'js/db.js', 'js/map.js', 'js/charts.js', 'js/fitness.js', 'js/bio.js', 'js/video.js', 'js/speedtest.js',
  'vendor/leaflet/leaflet.js', 'vendor/leaflet/leaflet.css', 'vendor/uplot/uPlot.iife.min.js', 'vendor/uplot/uPlot.min.css',
  'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-180.png', 'icons/icon-192.png'];
const TILES = 'va-tiles', MAX_TILES = 3000;

self.addEventListener('install', (e) => { e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== TILES).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.hostname.endsWith('tile.openstreetmap.org')) {
    // Kacheln: Cache zuerst, sonst laden und merken (für offline am Wasser)
    e.respondWith(caches.open(TILES).then(async (c) => {
      const hit = await c.match(e.request); if (hit) return hit;
      try {
        const res = await fetch(e.request);
        if (res.ok) { c.put(e.request, res.clone()); c.keys().then((k) => { if (k.length > MAX_TILES) for (const r of k.slice(0, k.length - MAX_TILES)) c.delete(r); }); }
        return res;
      } catch { return new Response('', { status: 504 }); }
    }));
    return;
  }
  if (url.origin === location.origin) {
    // App: Netz zuerst (immer aktuelle Version), offline aus dem Cache
    e.respondWith(fetch(e.request).then((res) => { const cp = res.clone(); caches.open(VERSION).then((c) => c.put(e.request, cp)); return res; }).catch(() => caches.match(e.request, { ignoreSearch: true })));
  }
});
