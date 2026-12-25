// Service Worker: App offline verfügbar machen, Kartenkacheln beim Ansehen zwischenspeichern.
// VERSION bei jeder Veröffentlichung hochzählen – die App wird immer vollständig aus dem Cache dieser Version geliefert.
const VERSION = 'va-v49';
const SHELL = ['./', 'index.html', 'css/app.css', 'js/app.js', 'js/analysis.js', 'js/parsers.js', 'js/db.js', 'js/map.js', 'js/charts.js', 'js/fitness.js', 'js/bio.js', 'js/video.js', 'js/speedtest.js', 'js/start.js', 'js/player.js', 'js/cut.js', 'js/insights.js',
  'vendor/leaflet/leaflet.js', 'vendor/leaflet/leaflet.css', 'vendor/uplot/uPlot.iife.min.js', 'vendor/uplot/uPlot.min.css',
  'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-180.png', 'icons/icon-192.png'];
const TILES = 'va-tiles', MAX_TILES = 3000;

// Alle Dateien frisch vom Server holen (weder Browser-Cache noch Zwischenspeicher des Webservers), sonst landen alte in der neuen Version
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => Promise.all(SHELL.map(async (u) => {
    const res = await fetch(`${u}?v=${VERSION}`, { cache: 'reload' });
    if (!res.ok) throw new Error(`${u}: ${res.status}`);
    await c.put(u, res);
  }))));
});
// Nur eigene Caches (va-…) aufräumen: die Kombüse (ernaehrung/) liegt auf derselben Adresse und hat eigene (et-…)
// Neue Version wartet, bis die App sie übernimmt (beim Start automatisch, sonst über den Hinweis „Neue Version“)
self.addEventListener('message', (e) => { if (e.data === 'SKIP_WAITING') self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('va-') && k !== VERSION && k !== TILES).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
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
    // App: immer aus dem Cache dieser Version – alle Dateien passen zusammen, auch bei schwachem Netz; Updates kommen als neue Version
    e.respondWith(caches.open(VERSION).then((c) => c.match(e.request, { ignoreSearch: true })).then((hit) => hit || fetch(e.request)));
  }
});
