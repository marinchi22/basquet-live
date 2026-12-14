// Service worker: permite abrir la app sin conexión. Primero intenta la red (para tomar
// siempre la última versión) y si no hay, usa la copia guardada. Supabase no pasa por acá.
const CACHE = 'basquet-live-v9';
const ARCHIVOS = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/vendor/supabase.js', 'js/config.js', 'js/juego.js', 'js/marcador.js', 'js/nube.js', 'js/escenario.js', 'js/envivo.js', 'js/app.js',
  'img/icono.svg', 'img/icono-192.png', 'img/icono-512.png'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ARCHIVOS)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' }) // revisa siempre con el servidor (GitHub cachea 10 min)
      .then(r => {
        if (r.ok) { const copia = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copia)); }
        return r;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html')))
  );
});
