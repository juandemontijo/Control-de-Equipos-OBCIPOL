// Service worker del visor OBCIPOL 3.57.36: guarda la página para abrirla sin señal. Los datos de los equipos no
// pasan por aquí (los guarda visor.js en su propia caché, después de leerlos de OneDrive con la sesión del usuario).
'use strict';
const CACHE = 'visor-pagina-3.57.36';
const PAGINA = ['./', 'index.html', 'visor.js', 'formatos.js', 'ilustraciones.js', 'config.js', 'manifest.webmanifest', 'icono-180.png', 'icono-192.png', 'icono-512.png', 'icono-barra.png', 'icono-pestana-16.png', 'icono-pestana-32.png', 'icono-512-mascara.png', 'logo-obcipol.jpg', 'logo-obcipol-ovalo.png', 'logo-obcipol-lema.png', 'tipos/autohormigonera.svg', 'tipos/buldozer.svg', 'tipos/camabaja.svg', 'tipos/camion.svg', 'tipos/camioneta.svg', 'tipos/cargador.svg', 'tipos/excavadora.svg', 'tipos/generico.svg', 'tipos/motoniveladora.svg', 'tipos/retrocargador.svg', 'tipos/tanque.svg', 'tipos/tractocamion.svg', 'tipos/vibrocompactador.svg', 'tipos/volqueta.svg'];
self.addEventListener('install', ev => { ev.waitUntil(caches.open(CACHE).then(c => c.addAll(PAGINA)).then(() => self.skipWaiting())); });
self.addEventListener('activate', ev => {
  ev.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('visor-pagina-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// primero la red (para tener siempre la última versión y config.js), y si no hay señal, lo guardado.
// El resto de la página que se abrió de la copia (visor.js, etc.) también sale de lo guardado, para no mezclar versiones.
let deCopiaHasta = 0;
self.addEventListener('fetch', ev => {
  const u = new URL(ev.request.url);
  if (ev.request.method !== 'GET' || u.origin !== self.location.origin || u.pathname.indexOf('/__') >= 0) return;
  const guardar = r => { if (r.ok && !u.search) { const copia = r.clone(); caches.open(CACHE).then(c => c.put(ev.request, copia)); } return r; };
  const copia = () => caches.match(ev.request, { ignoreSearch: true }).then(r => r || (ev.request.mode === 'navigate' ? caches.match('index.html') : undefined));
  // «no-cache»: siempre pregunta al servidor si hay una versión nueva (GitHub Pages deja guardar la página 10 minutos)
  const red = fetch(ev.request, { cache: 'no-cache' }).then(guardar);
  if (ev.request.mode !== 'navigate') {
    if (Date.now() < deCopiaHasta) { ev.respondWith(copia().then(r => r || red)); red.catch(() => {}); return; }
    ev.respondWith(red.catch(() => copia().then(r => r || Response.error())));
    return;
  }
  // (3.49.4) al abrir, si hay copia guardada se muestra de una vez (sin esperar nada de la red): el iPhone pasa de la
  // imagen de arranque al logo sin pantalla blanca. La red sigue en segundo plano y deja la versión nueva para la
  // próxima vez. Sin copia (primera vez), se espera la red como siempre.
  ev.respondWith(caches.match(ev.request, { ignoreSearch: true }).then(g => g || caches.match('index.html')).then(g => {
    if (g) { deCopiaHasta = Date.now() + 15000; return g; }
    return red.catch(() => Response.error());
  }));
  ev.waitUntil(red.catch(() => {}));
});
