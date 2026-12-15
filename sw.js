// Service worker del visor OBCIPOL 3.48.1: guarda la página para abrirla sin señal. Los datos de los equipos no
// pasan por aquí (los guarda visor.js en su propia caché, después de leerlos de OneDrive con la sesión del usuario).
'use strict';
const CACHE = 'visor-pagina-3.48.1';
const PAGINA = ['./', 'index.html', 'visor.js', 'formatos.js', 'ilustraciones.js', 'config.js', 'manifest.webmanifest', 'icono-180.png', 'icono-192.png', 'icono-512.png', 'icono-512-mascara.png', 'logo-obcipol.jpg', 'logo-obcipol-ovalo.png', 'logo-obcipol-lema.png', 'tipos/autohormigonera.svg', 'tipos/buldozer.svg', 'tipos/camabaja.svg', 'tipos/camion.svg', 'tipos/camioneta.svg', 'tipos/cargador.svg', 'tipos/excavadora.svg', 'tipos/generico.svg', 'tipos/motoniveladora.svg', 'tipos/retrocargador.svg', 'tipos/tanque.svg', 'tipos/tractocamion.svg', 'tipos/vibrocompactador.svg', 'tipos/volqueta.svg'];
self.addEventListener('install', ev => { ev.waitUntil(caches.open(CACHE).then(c => c.addAll(PAGINA)).then(() => self.skipWaiting())); });
self.addEventListener('activate', ev => {
  ev.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('visor-pagina-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// primero la red (para tener siempre la última versión y config.js), y si no hay señal, lo guardado
self.addEventListener('fetch', ev => {
  const u = new URL(ev.request.url);
  if (ev.request.method !== 'GET' || u.origin !== self.location.origin || u.pathname.indexOf('/__') >= 0) return;
  // «no-cache»: siempre pregunta al servidor si hay una versión nueva (GitHub Pages deja guardar la página 10 minutos)
  ev.respondWith(fetch(ev.request, { cache: 'no-cache' }).then(r => {
    if (r.ok && !u.search) { const copia = r.clone(); caches.open(CACHE).then(c => c.put(ev.request, copia)); }
    return r;
  }).catch(() => caches.match(ev.request, { ignoreSearch: true }).then(r => r || caches.match('index.html'))));
});
