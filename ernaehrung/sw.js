// Offline-Fähigkeit. VERSION bei jeder Veröffentlichung hochzählen – die App kommt immer vollständig aus dem Cache einer Version.
const VERSION = 'et-v21';
const SHELL = ['./', 'index.html', 'quellen.html', 'css/app.css', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-180.png', 'icons/icon-192.png',
  'js/app.js', 'js/calc.js', 'js/foods.js', 'js/xlsx.js', 'js/recipes.js', 'js/plan.js', 'js/kitchen.js', 'js/race.js', 'js/gym.js', 'js/help.js', 'js/quellen.js', 'js/nutri.js', 'js/todo.js', 'js/yearplan.js', 'js/barcode.js', 'js/store.js', 'js/merge.js', 'js/sync.js', 'js/ai.js', 'js/link.js', 'js/charts.js', 'js/stats.js', 'js/weather.js', '../js/fitness.js', '../js/parsers.js'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(VERSION).then((c) => Promise.all(SHELL.map(async (u) => {
  const r = await fetch(`${u}?v=${VERSION}`, { cache: 'reload' }); if (!r.ok) throw new Error(`${u}: ${r.status}`); await c.put(u, r);
}))).then(() => self.skipWaiting())));
// Nur eigene alte Caches löschen – die Vakaros-App liegt auf derselben Adresse
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((x) => x.startsWith('et-') && x !== VERSION).map((x) => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(VERSION).then((c) => c.match(e.request, { ignoreSearch: true })).then((hit) => hit || fetch(e.request)));
});
