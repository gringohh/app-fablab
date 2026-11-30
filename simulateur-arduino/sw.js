/*
  Service worker du simulateur Arduino : garde une copie de l'application
  pour qu'elle s'ouvre sans réseau une fois installée.
*/
const CACHE = 'simulateur-arduino-v1';   // changer ce numéro force la mise à jour
const FICHIERS = ['./', 'index.html', 'style.css', 'manifest.webmanifest', 'js/langage.js', 'js/machine.js', 'js/composants.js',
  'js/projets.js', 'js/app.js', 'icones/icone.svg', 'icones/icone-192.png', 'icones/icone-512.png', 'icones/icone-maskable-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FICHIERS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(cles => Promise.all(cles.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(async cache => {
    const cle = url.search ? url.pathname : e.request;
    const enCache = await cache.match(cle);
    const reseau = fetch(e.request).then(r => { if (r.ok && !url.search) cache.put(e.request, r.clone()); return r; }).catch(() => enCache);
    return enCache || reseau;
  }));
});
