// Visor de «Control de equipos» de OBCIPOL (solo lectura).
// Baja de GitHub los archivos cifrados que publica el programa RegistroOBCIPOL (visor_flota.cifrado y
// visor_fotos.cifrado) y los descifra en este equipo con la clave del visor (PBKDF2-SHA256 y AES-256-GCM, WebCrypto).
// La clave no se guarda: se guarda la llave que sale de ella, como llave no exportable del navegador. No escribe nada.
'use strict';
// (3.55.3) la página y visor.js deben ser de la misma versión: si el teléfono o el navegador guardó uno viejo (la copia
// para abrir sin señal), se borra esa copia y se recarga una sola vez. Con versiones mezcladas faltaban el filtro de
// ubicación y el clic en los grupos del mapa.
const VERSION_JS = '3.57.33';
(function () {
  const vi = document.documentElement.dataset.v;
  if (!vi || vi.indexOf('__') >= 0 || VERSION_JS.indexOf('__') >= 0 || vi === VERSION_JS) return;
  try { if (sessionStorage.getItem('recargaVersion') === vi + '|' + VERSION_JS) return; sessionStorage.setItem('recargaVersion', vi + '|' + VERSION_JS); } catch (e) { return; }
  const ir = () => location.reload();
  try { caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('visor-pagina-')).map(k => caches.delete(k)))).then(ir, ir); } catch (e) { ir(); }
})();
const CFG = Object.assign({ repo: '', rama: 'datos-visor', datos: '', api: 'https://api.github.com' }, window.VISOR_CFG || {});
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const V = { datos: null, fotos: {}, fotosVer: '', sem: '', cargando: false, ultimaCarga: 0, llave: null, sal: '' };
const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

// ------------------------------------------------------------------ llave guardada (IndexedDB, no exportable)
function bd() {
  return new Promise((ok, mal) => { const r = indexedDB.open('visor-obcipol', 1); r.onupgradeneeded = () => r.result.createObjectStore('llave'); r.onsuccess = () => ok(r.result); r.onerror = () => mal(r.error); });
}
async function bdLeer() { try { const d = await bd(); return await new Promise(ok => { const r = d.transaction('llave').objectStore('llave').get('l'); r.onsuccess = () => ok(r.result || null); r.onerror = () => ok(null); }); } catch (e) { return null; } }
async function bdGuardar(v) { try { const d = await bd(); await new Promise(ok => { const t = d.transaction('llave', 'readwrite'); if (v) t.objectStore('llave').put(v, 'l'); else t.objectStore('llave').delete('l'); t.oncomplete = ok; t.onerror = ok; }); } catch (e) { /* sin IndexedDB */ } }

async function derivar(clave, sal, it) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(clave), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: sal, iterations: it }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
}
class ClaveMala extends Error {}
async function descifrarBytes(sobre, llave) {
  if (!sobre || !sobre.datos || !sobre.iv) throw new Error('El archivo publicado no tiene el formato del visor.');
  try { return await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64(sobre.iv), additionalData: new TextEncoder().encode('obcipol-visor-v2|' + sobre.tipo) }, llave, b64(sobre.datos)); }
  catch (e) { throw new ClaveMala('La clave no abre los datos.'); }
}
async function descifrar(sobre, llave) {
  const gz = await descifrarBytes(sobre, llave);
  if (sobre.comp !== 'gzip') return gz;
  const flujo = new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'));
  return JSON.parse(await new Response(flujo).text());
}
// foto en alta definición de un equipo (se baja al abrir su ficha y se recuerda mientras el visor está abierto)
const GRANDES = new Map();
const LISTAS = new Map(); // (3.47.4) fotos ya bajadas y decodificadas: se muestran nítidas desde el primer cuadro
async function fotoGrande(archivo) {
  if (GRANDES.has(archivo)) return GRANDES.get(archivo);
  const p = (async () => {
    const sobre = await bajar(archivo);
    const jpg = await descifrarBytes(sobre, V.llave);
    const u = URL.createObjectURL(new Blob([jpg], { type: 'image/jpeg' }));
    try { const im = new Image(); im.src = u; await im.decode(); } catch (e) { /* se decodifica al mostrarla */ }
    LISTAS.set(archivo, u);
    return u;
  })();
  GRANDES.set(archivo, p);
  p.catch(() => GRANDES.delete(archivo));
  return p;
}
// (3.47.4) la foto grande de un equipo se adelanta: al tocar o pasar el mouse por su tarjeta, y en segundo plano para las
// tarjetas que están en pantalla (de a dos, y no con «ahorro de datos»), así al abrir la ficha ya está lista
function precargarFoto(id) {
  const g = V.datos && V.datos.grandes && V.datos.grandes[id];
  if (g && !LISTAS.has(g)) fotoGrande(g).catch(() => {});
}
const COLA_FOTOS = []; let fotosBajando = 0, OBS_P = null;
function seguirCola() {
  while (fotosBajando < 2 && COLA_FOTOS.length) {
    const g = COLA_FOTOS.shift();
    if (LISTAS.has(g) || GRANDES.has(g)) continue;
    fotosBajando++;
    fotoGrande(g).catch(() => {}).finally(() => { fotosBajando--; setTimeout(seguirCola, 120); });
  }
}
function precargarVisibles() {
  const c = navigator.connection;
  if (c && (c.saveData || /(^|-)2g$/.test(c.effectiveType || ''))) return;
  if (!('IntersectionObserver' in window) || !V.datos || !V.datos.grandes) return;
  if (!OBS_P) OBS_P = new IntersectionObserver(ents => ents.forEach(en => {
    if (!en.isIntersecting) return;
    OBS_P.unobserve(en.target);
    const g = V.datos.grandes[en.target.dataset.id];
    if (g && !LISTAS.has(g) && !COLA_FOTOS.includes(g)) { COLA_FOTOS.push(g); seguirCola(); }
  }), { rootMargin: '200px 0px' });
  document.querySelectorAll('#lista [data-id]').forEach(t => OBS_P.observe(t));
}

// commit exacto de la rama de datos: con él se baja la versión publicada y no una copia vieja del servidor de GitHub
// (la dirección por rama la guarda unos minutos). Si la API no responde (límite de consultas), se usa la rama.
let commitDatos = { sha: '', t: 0 };
async function commitActual(forzar) {
  if (!forzar && commitDatos.sha && Date.now() - commitDatos.t < 60000) return commitDatos.sha;
  try {
    const r = await fetch(CFG.api + '/repos/' + CFG.repo + '/commits/' + encodeURIComponent(CFG.rama), { headers: { Accept: 'application/vnd.github.sha' }, cache: 'no-store' });
    if (r.ok) { const s = (await r.text()).trim(); if (/^[0-9a-f]{40}$/.test(s)) { commitDatos = { sha: s, t: Date.now() }; return s; } }
  } catch (e) { if (e instanceof TypeError && !navigator.onLine) throw e; }
  return CFG.rama;
}
async function bajar(nombre, forzar) {
  const ref = await commitActual(forzar);
  const r = await fetch(CFG.datos + ref + '/' + nombre + (ref === CFG.rama ? '?t=' + Date.now() : ''), { cache: ref === CFG.rama ? 'no-store' : 'default' });
  if (r.status === 404) { const e = new Error('Todavía no hay datos publicados. En el programa, active el visor en «Control de equipos» y pulse «Publicar ahora».'); e.sinDatos = true; throw e; }
  if (!r.ok) throw new Error('No se pudieron bajar los datos (' + r.status + ').');
  return r.json();
}

// ------------------------------------------------------------------ copia local (para abrir sin señal)
async function guardarCopia(nombre, obj) {
  try { const c = await caches.open('visor-datos'); await c.put(new Request('./__' + nombre), new Response(JSON.stringify(obj), { headers: { 'Content-Type': 'application/json' } })); } catch (e) { /* sin caché */ }
}
async function leerCopia(nombre) {
  try { const c = await caches.open('visor-datos'); const r = await c.match(new Request('./__' + nombre)); return r ? r.json() : null; } catch (e) { return null; }
}

// ------------------------------------------------------------------ carga de los datos
function mensaje(html, clase) { $('msg').innerHTML = html ? '<div class="aviso ' + (clase || '') + '">' + html + '</div>' : ''; }
async function cargar(manual) {
  if (V.cargando) return;
  V.cargando = true; $('btnAct').classList.add('girando');
  // (3.57.9) la barra de progreso solo con la barra de búsqueda (al bajar por la página); arriba se ve la rueda blanca
  if (manual && document.querySelector('header.top').classList.contains('compacto')) progIni();
  // (3.57.3) sin línea de carga: la espera se ve en el efecto de bajar la página
  try {
    const sobre = await bajar('visor_flota.cifrado', !!manual);
    if (!V.llave || V.sal !== sobre.sal) { V.pendiente = sobre; return pedirClave(V.llave ? 'La clave del visor cambió. Escriba la clave nueva.' : ''); }
    const datos = await descifrar(sobre, V.llave);
    if (!datos || !Array.isArray(datos.equipos)) throw new Error('Los datos publicados no tienen el formato del visor.');
    // las fotos de los equipos: se bajan si cambiaron, o si faltan aunque los datos digan que hay (3.45.3)
    const conFoto = datos.equipos.some(e => e.imagen === 'foto' || (datos.grandes && datos.grandes[e.id]));
    const faltan = conFoto && !Object.keys(V.fotos || {}).length;
    if ((datos.fotos && datos.fotos !== V.fotosVer) || faltan) {
      for (const forzar of [false, true]) { // si falla con el commit exacto, se intenta con la rama
        try {
          const sf = await bajar('visor_fotos.cifrado', forzar);
          const f = await descifrar(sf, V.llave);
          if (f && typeof f === 'object') { V.fotos = f; V.fotosVer = datos.fotos || ''; guardarCopia('fotos', sf); guardarCopia('fotosVer', { v: V.fotosVer }); }
          break;
        } catch (e) { if (e instanceof ClaveMala) break; /* sin fotos: queda la foto grande o el dibujo */ }
      }
    }
    if (!datos.fotos && !conFoto) { V.fotos = {}; V.fotosVer = ''; }
    // actualización automática (3.46.7): si cambió algo, se repinta solo, también la ficha abierta
    const firma = x => JSON.stringify(Object.assign({}, x, { generado: 0 }));
    const cambio = !!V.datos && firma(V.datos) !== firma(datos);
    const eqAntes = V.datos && FICHA_ID ? JSON.stringify(V.datos.equipos.find(x => x.id === FICHA_ID) || null) : '';
    V.datos = datos; V.ultimaCarga = Date.now(); V.reintentoClave = false;
    guardarCopia('datos', sobre);
    mensaje('');
    mostrarDatos();
    if (eqAntes) refrescarFicha(eqAntes);
    if (manual) aviso('Datos actualizados');
    else if (cambio) aviso('Datos actualizados automáticamente');
    nuevaVersion(datos);
  } catch (e) {
    if (e instanceof ClaveMala) {
      // antes de olvidar la clave, se vuelve a intentar con los datos recién bajados (pudo ser una falla pasajera)
      if (!V.reintentoClave) { V.reintentoClave = true; V.cargando = false; return cargar(true); }
      V.llave = null; await bdGuardar(null); return pedirClave('La clave guardada ya no abre los datos (¿se cambió en el programa?). Escriba la clave del visor.');
    }
    if (e instanceof TypeError) { // sin conexión
      if (!V.datos) await recuperarCopia();
      mensaje(V.datos ? 'Sin conexión: se muestran los últimos datos guardados en este equipo.' : 'Sin conexión a Internet.', 'av');
      if (!V.datos && !V.llave) pedirClave();
    } else { if (!V.datos && !V.llave) pedirClave(); mensaje(esc(e.message), e.sinDatos ? 'av' : 'err'); }
  } finally {
    V.cargando = false; $('btnAct').classList.remove('girando'); progFin();
    // la luz se ve al menos una pasada completa aunque los datos lleguen enseguida
  }
}
// la ficha abierta se vuelve a pintar con los datos nuevos, en el mismo punto (no si hay un archivo abierto encima)
function refrescarFicha(antes) {
  const dlg = $('ficha');
  if (!dlg || !dlg.open || VER || !FICHA_ID) return;
  const e = V.datos.equipos.find(x => x.id === FICHA_ID);
  if (!e) { cerrarVentana(dlg); return; }
  if (JSON.stringify(e) === antes) return;
  const c = $('fCuerpo'), y = c.scrollTop;
  abrirFicha(FICHA_ID);
  c.scrollTop = y;
}
// el programa subió un visor nuevo: la página se recarga sola una vez (ya no hay que cerrarla y abrirla) (3.46.7)
function nuevaVersion(d) {
  if (!d || !d.programa || !CFG.programa || d.programa === CFG.programa) return;
  const k = 'visor-recarga-' + d.programa;
  try { if (sessionStorage.getItem(k)) return; } catch (e) { return; }
  if (($('ficha') && $('ficha').open) || ($('formato') && $('formato').open)) return; // se espera a que cierre la ventana
  try { sessionStorage.setItem(k, '1'); } catch (e) { return; }
  aviso('Hay una versión nueva del visor: cargándola…');
  setTimeout(() => location.reload(), 900);
}
async function recuperarCopia() {
  if (!V.llave) return;
  try {
    const sd = await leerCopia('datos'), sf = await leerCopia('fotos'), fv = await leerCopia('fotosVer');
    if (sf && fv) { V.fotos = await descifrar(sf, V.llave); V.fotosVer = fv.v; }
    if (sd) { const d = await descifrar(sd, V.llave); if (d && Array.isArray(d.equipos)) { V.datos = d; mostrarDatos(); } }
  } catch (e) { /* copia vieja o de otra clave */ }
}
let avisoT = 0;
function aviso(t) { $('sub').textContent = t; clearTimeout(avisoT); avisoT = setTimeout(pintarSub, 2500); }


// ------------------------------------------------------------------ (3.49.2) entrada con el logo y su aro de luz
// Al abrir, #arranque (igual a la imagen de arranque del iPhone) late una vez y el logo sube hasta su lugar en el visor
// cuando los datos ya están en pantalla.  Después de la clave, el logo de la tarjeta se queda y se acomoda igual.
const ARR = { t0: 0, vuelo: null };   // (3.49.6) desde que se abre la página, no desde que llega visor.js
const sinMovimiento = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
function vueloDesdeArranque() {
  const el = document.getElementById('arranque');
  return el ? { el, ov: el.querySelector('.arr-ov'), min: ARR.t0 + 1000, fondo: true } : null;
}
// aterriza el logo en el del visor (si los datos se ven) o se desvanece (si se pide la clave)
async function aterrizar(modo) {
  const v = ARR.vuelo || (ARR.vuelo = vueloDesdeArranque());
  if (!v || v.saliendo) return;
  v.saliendo = true;
  const espera = v.min - performance.now();
  if (espera > 0 && !sinMovimiento()) await new Promise(r => setTimeout(r, espera));
  const quitar = () => { v.el.remove(); document.querySelectorAll('.llega').forEach(x => x.classList.remove('llega')); document.querySelectorAll('.sinLema').forEach(x => x.classList.remove('sinLema')); if (ARR.vuelo === v) ARR.vuelo = null; };
  const tOv = document.querySelector('.logoMovil .aroLogo'), tLe = document.querySelector('.logoMovil img.lema');
  if (sinMovimiento()) { quitar(); return; }
  if (modo !== 'datos' || !tOv || !tLe || !tOv.getBoundingClientRect().width) {
    v.el.style.transition = 'opacity .45s ease'; v.el.style.opacity = '0'; setTimeout(quitar, 480); return;
  }
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  tOv.classList.add('llega'); tLe.classList.add('sinLema');   // (3.49.8) el lema aparece al final
  const ir = (el, t) => {
    const a = el.getBoundingClientRect(), b = t.getBoundingClientRect();
    const dx = (b.left + b.width / 2) - (a.left + a.width / 2), dy = (b.top + b.height / 2) - (a.top + a.height / 2), s = b.width / (el.offsetWidth || a.width);   // ancho sin la escala del «recoge»
    const t0 = getComputedStyle(el).transform === 'none' ? 'none' : getComputedStyle(el).transform;
    const an = el.animate([{ transform: t0 }, { transform: 'translate(' + dx + 'px,' + dy + 'px) scale(' + s + ')' }],
      { duration: 750, easing: 'cubic-bezier(.6,0,.25,1)', fill: 'forwards' });
    // (3.57.30) en el iPhone, la primera vez que se abre la aplicación, el margen de arriba (debajo de la isla) llega
    // tarde y la página baja unos píxeles cuando el logo ya va volando: el logo llegaba más arriba, encima de la barra,
    // y luego saltaba a su sitio. Ahora el destino se vuelve a medir en cada cuadro y el vuelo lo sigue.
    let ux = (b.left + b.width / 2) - dx, uy = (b.top + b.height / 2) - dy, ult = b.top + ',' + b.left + ',' + b.width;
    const seguir = () => {
      if (an.playState === 'finished' || an.playState === 'idle') return;
      const q = t.getBoundingClientRect(), k = q.top + ',' + q.left + ',' + q.width;
      if (k !== ult && q.width) {
        ult = k; const nx = (q.left + q.width / 2) - ux, ny = (q.top + q.height / 2) - uy, ns = q.width / (el.offsetWidth || a.width);
        try { an.effect.setKeyframes([{ transform: t0 }, { transform: 'translate(' + nx + 'px,' + ny + 'px) scale(' + ns + ')' }]); } catch (e) { /* navegador viejo */ }
      }
      requestAnimationFrame(seguir);
    };
    requestAnimationFrame(seguir);
    return an;
  };
  // (3.57.28) en el iPhone, la primera vez que se abre, la animación podía quedarse detenida (la página aún no estaba
  // a la vista) y el logo quedaba encima de la barra: se espera a que la página se vea y a que el logo y el lema
  // estén cargados antes de medir, y si la animación no termina a tiempo se termina a la fuerza
  const listo = el => !el || el.complete !== false ? Promise.resolve() : new Promise(ok => { el.addEventListener('load', ok, { once: true }); el.addEventListener('error', ok, { once: true }); });
  const visible = () => document.visibilityState !== 'hidden' ? Promise.resolve() : new Promise(ok => { const f = () => { if (document.visibilityState !== 'hidden') { document.removeEventListener('visibilitychange', f); ok(); } }; document.addEventListener('visibilitychange', f); });
  await Promise.race([Promise.all([visible(), listo(tOv.querySelector('img')), listo(tLe), document.fonts ? document.fonts.ready : null]), new Promise(ok => setTimeout(ok, 1500))]);
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  ARR.volando = true;
  const anim = ir(v.ov, tOv);   // mide el destino antes de que el visor empiece a acercarse
  const vuelo = Promise.race([anim.finished, new Promise(ok => setTimeout(ok, 1300))]).then(() => { try { anim.finish(); } catch (e) { /* ya terminó */ } });
  if (v.fondo) { v.el.classList.add('sale'); const vd = $('vDatos'); vd.classList.remove('zoomEntra'); void vd.offsetWidth; vd.classList.add('zoomEntra'); }
  await vuelo.catch(() => {});
  ARR.volando = false;
  if (v.fondo) {   // (3.51.2) el logo ya llegó: la entrada desenfocada termina de desvanecerse sin tapar el logo del visor
    document.querySelectorAll('.llega').forEach(x => x.classList.remove('llega')); v.ov.style.visibility = 'hidden';
    await new Promise(r => setTimeout(r, 600));
  }
  quitar();
  if (ARR.repintar) { ARR.repintar = false; requestAnimationFrame(pintar); }
}
// después de la clave: el logo de la tarjeta (con el aro que se enciende) se queda en su sitio mientras la tarjeta se va
function vueloDesdeClave() {
  const img = document.querySelector('#vEntrada img.logoGrande');
  if (!img || sinMovimiento()) return;
  const r = img.getBoundingClientRect(); if (!r.width) return;
  const el = document.createElement('div'); el.className = 'vuelo'; el.setAttribute('aria-hidden', 'true');
  el.innerHTML = '<div class="arr-ov"><span class="arr-aro"></span><img src="logo-obcipol-ovalo.png" alt=""></div>';
  document.body.appendChild(el);
  const ov = el.querySelector('.arr-ov');
  Object.assign(ov.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px' });
  // (3.49.8) el lema de la tarjeta se desvanece con ella; el del visor aparece cuando el logo llega
  $('vEntrada').classList.add('saliendo');
  const lema = document.querySelector('.logoMovil img.lema'); if (lema) lema.classList.add('sinLema');
  ARR.vuelo = { el, ov, min: performance.now() + 300, fondo: false, img };
}
function vueloCancelar() {
  const v = ARR.vuelo; if (!v || v.fondo) return;
  v.el.remove(); if (v.img) v.img.style.visibility = ''; $('vEntrada').classList.remove('saliendo'); document.querySelectorAll('.sinLema').forEach(x => x.classList.remove('sinLema')); ARR.vuelo = null;
}
// nunca se queda esperando; (3.57.28) y si el vuelo quedó a medias, se quita la entrada a la fuerza
function arranqueForzar() {
  const el = document.getElementById('arranque'); if (!el) return;
  if (!ARR.vuelo || !ARR.vuelo.saliendo) { aterrizar('nada'); return; }
  el.remove(); ARR.vuelo = null; ARR.volando = false;
  document.querySelectorAll('.llega').forEach(x => x.classList.remove('llega')); document.querySelectorAll('.sinLema').forEach(x => x.classList.remove('sinLema'));
}
setTimeout(arranqueForzar, 9000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && document.getElementById('arranque') && performance.now() > 6000) setTimeout(arranqueForzar, 2500); });
// ------------------------------------------------------------------ pantallas
function pedirClave(txt) {
  $('vDatos').classList.add('oculto'); $('btnAct').classList.add('oculto'); $('btnMenu').classList.add('oculto'); $('btnVista').classList.add('oculto');
  $('vEntrada').classList.remove('oculto'); $('vEntrada').classList.remove('saliendo');
  if (document.getElementById('arranque')) aterrizar('clave');
  $('entradaTxt').textContent = txt || '';   // sin texto la primera vez; solo explica cuando la clave cambió o se olvidó
  $('entradaTxt').hidden = !txt;
  $('claveErr').textContent = '';
  setTimeout(() => $('clave').focus(), 50);
}
async function entrarConClave(ev) {
  if (ev) ev.preventDefault();
  const clave = $('clave').value.normalize('NFC');
  if (!clave) return;
  const b = $('btnEntrar'); b.disabled = true; b.textContent = 'Abriendo…'; $('claveErr').textContent = '';
  try {
    const sobre = await bajar('visor_flota.cifrado', true);
    const llave = await derivar(clave, b64(sobre.sal), sobre.it || 600000);
    await descifrar(sobre, llave);   // comprueba la clave
    V.llave = llave; V.sal = sobre.sal; V.pendiente = null; V.fotosVer = '';
    await bdGuardar({ llave, sal: sobre.sal });
    $('clave').value = '';
    vueloDesdeClave();
    await cargar();
  } catch (e) {
    vueloCancelar();
    $('claveErr').textContent = e instanceof ClaveMala ? 'Clave incorrecta.' : (e instanceof TypeError ? 'Sin conexión a Internet.' : e.message);
  } finally { b.disabled = false; b.textContent = 'Abrir'; }
}
async function olvidarClave() {
  V.llave = null; V.sal = ''; V.datos = null; V.fotos = {}; V.fotosVer = '';
  await bdGuardar(null);
  try { await caches.delete('visor-datos'); } catch (e) { /* sin caché */ }
  pedirClave('Se olvidó la clave en este equipo. Para volver a ver los equipos, escríbala de nuevo.');
}
function mostrarDatos() {
  $('vEntrada').classList.add('oculto'); $('vDatos').classList.remove('oculto');
  $('btnAct').classList.remove('oculto'); $('btnMenu').classList.remove('oculto');
  pintarSub(); pintar();
  $('btnVista').classList.remove('oculto');
  if (ARR.vuelo && !ARR.vuelo.fondo) $('vDatos').classList.add('entrando');
  if (ARR.vuelo || document.getElementById('arranque')) aterrizar('datos');
}
// fotos en alta definición puestas en lugar de la miniatura: se bajan y descifran cuando se acercan a la pantalla
let OBS_G = null;
function cargarGrandes(raiz) {
  const imgs = (raiz || document).querySelectorAll('img[data-grande]:not([src])');
  if (!imgs.length) return;
  const poner = img => { const n = img.dataset.grande; img.removeAttribute('data-grande'); fotoGrande(n).then(u => { img.src = u; }).catch(() => { img.setAttribute('data-grande', n); }); };
  if (!('IntersectionObserver' in window)) { imgs.forEach(poner); return; }
  if (!OBS_G) OBS_G = new IntersectionObserver(ents => ents.forEach(en => { if (en.isIntersecting) { OBS_G.unobserve(en.target); poner(en.target); } }), { rootMargin: '400px 0px' });
  imgs.forEach(img => OBS_G.observe(img));
}
const fmtN = n => n == null ? '' : Number(n).toLocaleString('es-CO', { maximumFractionDigits: 0 });
const fmtFH = s => { if (!s) return ''; const d = new Date(s); return isNaN(d) ? s : d.toLocaleString('es-CO', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); };
const fmtF = s => { if (!s) return ''; const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s); return m ? m[3] + '/' + m[2] + '/' + m[1] : s; };
// horas que tiene una ubicación, contadas desde su fecha (la tarea de la nube la cambia sin recalcular «horas»)
function horasDe(ub) {
  const t = ub && ub.fecha ? Date.parse(ub.fecha) : NaN;
  if (!isNaN(t)) return Math.max(0, (Date.now() - t) / 3600000);
  return ub ? ub.horas : null;
}
function hace(horas) {
  if (horas == null) return '';
  if (horas < 1) return 'hace ' + Math.max(1, Math.round(horas * 60)) + ' min';
  if (horas < 48) return 'hace ' + Math.round(horas) + ' h';
  return 'hace ' + Math.round(horas / 24) + ' días';
}
function cuando(iso) {
  const g = new Date(iso), hoy = new Date();
  if (isNaN(g)) return '';
  const hora = g.toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' });
  return (g.toDateString() === hoy.toDateString() ? 'hoy' : g.toLocaleDateString('es-CO', { day: 'numeric', month: 'short' })) + ', ' + hora;
}
function pintarSub() {
  const d = V.datos; if (!d) return;
  const gps = d.gpsNube && Date.parse(d.gpsNube) > Date.parse(d.generado);
  const c = cuando(gps ? d.gpsNube : d.generado);
  let t = 'Última lectura: ' + c + (gps ? ' (GPS)' : '');
  const min = (Date.now() - new Date(d.generado)) / 60000;
  if (min > Math.max(30, (d.cadaMin || 5) * 4) && !gps) t += ' · el programa no ha publicado desde entonces';
  // en la barra compacta solo se ve la hora («hoy, 4:30 p. m.»)
  $('sub').innerHTML = '<span class="sl">' + esc(t.slice(0, 'Última lectura: '.length)) + '</span>' + esc(c) + '<span class="sl">' + esc(t.slice('Última lectura: '.length + c.length)) + '</span>';
  $('sub').setAttribute('aria-label', t);
  $('sub').title = 'Datos del programa: ' + cuando(d.generado) + (d.gpsNube ? ' · GPS en la nube: ' + cuando(d.gpsNube) : '');
}
const SEM_TXT = { rojo: 'Rojo', amarillo: 'Amarillo', verde: 'Verde', gris: 'Sin datos' };
function pintarResumen() {
  const r = V.datos.resumen || {}, oc = V.datos.ocultar || [];
  $('res').innerHTML =
    '<div class="tarj"><h3>Operativos</h3><div class="n">' + fmtN(r.operativos) + '</div><div class="md" style="color:var(--gris);font-size:12.5px;margin-top:4px">de ' + fmtN(r.total) + ' equipos</div></div>' +
    (oc.includes('estadoMto') ? '' : '<div class="tarj"><h3>Mantenimiento</h3><div class="chips"><span class="chip"><i class="pt rojo"></i>' + fmtN(r.mtoRojo) + '</span><span class="chip"><i class="pt amarillo"></i>' + fmtN(r.mtoAmarillo) + '</span><span class="chip"><i class="pt verde"></i>' + fmtN(r.mtoVerde) + '</span></div></div>') +
    (oc.includes('documentos') ? '' : '<div class="tarj"><h3>Documentos</h3><div class="chips"><span class="chip"><i class="pt rojo"></i>' + fmtN(r.docRojo) + '</span><span class="chip"><i class="pt amarillo"></i>' + fmtN(r.docAmarillo) + '</span><span class="chip"><i class="pt verde"></i>' + fmtN(r.docVerde) + '</span></div></div>');
  $('fSem').innerHTML = [['', 'Todos'], ['rojo', 'Rojo'], ['amarillo', 'Amarillo'], ['verde', 'Verde'], ['gris', 'Sin datos']]
    .map(([v, t]) => '<button class="chip' + (V.sem === v ? ' on' : '') + '" data-sem="' + v + '">' + (v ? '<i class="pt ' + v + '"></i>' : '') + t + '</button>').join('');
}
const SIT_TXT = { operativo: 'Operativo', inoperativo: 'Inoperativo', vendido: 'Vendido' };
function textoMto(e) {
  // (3.46.0) solo lo que tiene registro: sin lectura, sin programa o sin control no se muestra nada
  const u = e.unidad === 'h' ? 'h' : 'km';
  if (e.situacion !== 'operativo' || !e.unidad || e.mtoMotivo) return '';
  if (e.faltan != null) return e.faltan < 0 ? 'Mantenimiento pasado por ' + fmtN(-e.faltan) + ' ' + u : e.faltan === 0 ? 'Le toca el mantenimiento ahora' : 'Faltan ' + fmtN(e.faltan) + ' ' + u + ' para el mantenimiento';
  return '';
}
function textoDocs(e) {
  const ds = (e.docs || []).filter(d => d.dias != null).sort((a, b) => a.dias - b.dias);
  if (!ds.length) return ''; // (3.46.0) documentos sin fecha: no se muestran
  const d = ds[0];
  return d.nombre + (d.dias < 0 ? ' vencido hace ' + (-d.dias) + ' días' : d.dias === 0 ? ' vence hoy' : ' vence en ' + d.dias + ' días');
}
function imagenEq(e) {
  const fs = V.fotos || {};
  if (fs[e.id]) return '<img src="' + esc(fs[e.id]) + '" alt="" loading="lazy" decoding="async">';
  // sin la miniatura, la foto en alta definición del equipo (se baja al aparecer en pantalla)
  const g = V.datos && V.datos.grandes && V.datos.grandes[e.id];
  if (g) return '<img data-grande="' + esc(g) + '" alt="" decoding="async">';
  let id = 'generico';
  try { id = flIlusId(e); } catch (x) { /* dibujo genérico */ }
  return flImgIlus(id);
}
function textoBusqueda(e) { return norm([e.placa, e.tipo, e.marca, e.modelo, e.serie, e.registro, e.alias, e.base, e.anio].join(' ')); }
// tipo de equipo para clasificar: la misma clave para «Excavadora», «EXCAVADORA » o «excavadora»
function tipoClave(e) { return norm(e.tipo || ''); }
const PLURAL_ESP = { BULLDOZER: 'BULLDOZERS', MINICARGADOR: 'MINICARGADORES', TRACTOCAMION: 'TRACTOCAMIONES' };
function plural(t) {
  if (PLURAL_ESP[norm(t)]) return PLURAL_ESP[norm(t)];
  const una = w => {
    if (/[AEIOUÁÉÍÓÚ]$/.test(w)) return w + 'S';
    if (/Z$/.test(w)) return w.slice(0, -1) + 'CES';
    if (/[SX]$/.test(w)) return w;
    return w.replace(/Á([NS])$/, 'A$1').replace(/É([NS])$/, 'E$1').replace(/Í([NS])$/, 'I$1').replace(/Ó([NS])$/, 'O$1').replace(/Ú([NS])$/, 'U$1') + 'ES';
  };
  // «BRAZO HIDRÁULICO» → «BRAZOS HIDRÁULICOS»; «CAMIÓN GRÚA» → «CAMIONES GRÚA»; nada después de «DE», «PARA» o «CON»
  const p = String(t).trim().replace(/\s+/g, ' ').toUpperCase().split(' ');
  for (let i = 0; i < p.length; i++) {
    if (/^(DE|DEL|PARA|CON|EN|Y)$/.test(p[i])) break;
    if (i > 0 && /^(GRUA|GRÚA|CISTERNA|TANQUE|PLUMA|TALLER|BOMBA)$/.test(p[i])) continue;
    p[i] = una(p[i]);
  }
  return p.join(' ');
}
// la lista de tipos, con cuántos hay según los otros filtros
function pintarTipos() {
  const cat = $('fCat').value, sit = $('fSit').value, cuenta = {}, nombre = {};
  for (const e of V.datos.equipos) {
    const k = tipoClave(e); if (!k) continue;
    nombre[k] = nombre[k] || e.tipo;
    if ((!cat || e.categoria === cat) && (!sit || e.situacion === sit)) cuenta[k] = (cuenta[k] || 0) + 1;
  }
  const ks = Object.keys(cuenta).sort((a, b) => plural(nombre[a]).localeCompare(plural(nombre[b]), 'es'));
  if (V.tipo && !cuenta[V.tipo]) V.tipo = '';
  $('fTipo').innerHTML = '<option value="">Todos los tipos</option>' + ks.map(k => '<option value="' + esc(k) + '"' + (k === V.tipo ? ' selected' : '') + '>' + esc(plural(nombre[k])) + ' (' + cuenta[k] + ')</option>').join('');
  // (3.46.1) la lista propia: el dibujo del tipo con cuántos hay dentro de él
  let total = 0; ks.forEach(k => { total += cuenta[k]; });
  // (3.47.6) el ícono de cada tipo es un dibujo 3D a color (tipos/*.svg); los dibujos sin ícono propio toman el más cercano
  const ilus = k => {
    const de = V.datos.equipos.filter(x => tipoClave(x) === k);
    let id = 'generico'; try { id = flIlusId(de[0]); } catch (x) { /* genérico */ }
    id = ICONO_3D[id] || (ICONOS_3D.includes(id) ? id : 'generico');
    return '<img class="tsel-f tsel-3d" alt="" decoding="async" src="tipos/' + id + '.svg">';
  };
  const op = (k, txt, ico, n) => '<button type="button" class="tsel-o" role="option" data-tipo="' + esc(k) + '" aria-selected="' + (k === (V.tipo || '')) + '">' +
    '<span class="tsel-i' + (k ? '' : ' todos') + '">' + ico + '<span class="tsel-n">' + n + '</span></span><span class="tx">' + esc(txt) + '</span></button>';
  $('fTipoMenu').innerHTML = op('', 'Todos los tipos', '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="3.5" width="7" height="7" rx="2"/><rect x="13.5" y="3.5" width="7" height="7" rx="2"/><rect x="3.5" y="13.5" width="7" height="7" rx="2"/><rect x="13.5" y="13.5" width="7" height="7" rx="2"/></svg>', total) +
    ks.map(k => op(k, plural(nombre[k]), ilus(k), cuenta[k])).join('');
  $('fTipoTxt').textContent = V.tipo ? plural(nombre[V.tipo]) : 'Todos los tipos';
}
// recorta el lienzo al dibujo (quita el borde vacío de la foto) para que el equipo llene el recuadro
function recortarContorno(cv, cx) {
  const W = cv.width, H = cv.height, p = cx.getImageData(0, 0, W, H).data;
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (p[(y * W + x) * 4 + 3] > 40) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return cv.toDataURL('image/png');
  const m = 3; x0 = Math.max(0, x0 - m); y0 = Math.max(0, y0 - m); x1 = Math.min(W - 1, x1 + m); y1 = Math.min(H - 1, y1 + m);
  const c2 = document.createElement('canvas'); c2.width = x1 - x0 + 1; c2.height = y1 - y0 + 1;
  c2.getContext('2d').drawImage(cv, x0, y0, c2.width, c2.height, 0, 0, c2.width, c2.height);
  return c2.toDataURL('image/png');
}
/* el contorno de la foto real, en gris con transparencia: desde la 3.46.7 solo la línea exterior, vacía por dentro */
const CONTORNOS = new Map();
const ICONO_PREF = [['PERSONAL', /\bBYD\b/i]];
// (3.47.6) íconos 3D del menú de tipos y equivalencias de los dibujos que no tienen uno propio
const ICONOS_3D = ['autohormigonera', 'buldozer', 'camabaja', 'camion', 'camioneta', 'cargador', 'excavadora', 'generico', 'motoniveladora', 'retrocargador', 'tanque', 'tractocamion', 'vibrocompactador', 'volqueta'];
const ICONO_3D = { carrotanque: 'tanque', carrotaller: 'camion', suv: 'camioneta', automovil: 'camioneta', volco: 'volqueta' };
/* (3.46.7) solo el contorno exterior del equipo, vacío por dentro: el fondo es lo que se alcanza desde el borde de la
   foto sin cruzar el equipo; lo demás es la silueta, y se dibuja solo su borde.
   p: RGBA (Uint8ClampedArray) W×H sobre blanco. Devuelve un alfa (Uint8Array) con la línea, o null. */
function siluetaContorno(p, W, H, tol, bordeMax, soloMascara) {
  tol = tol || 20; bordeMax = bordeMax || 0.14;
  const N = W * H, g = new Float32Array(N), b = new Float32Array(N), m = new Float32Array(N);
  for (let i = 0; i < N; i++) g[i] = 0.299 * p[i * 4] + 0.587 * p[i * 4 + 1] + 0.114 * p[i * 4 + 2];
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { let s = 0; for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) s += g[(y + j) * W + x + k]; b[y * W + x] = s / 9; }
  const mx = [];
  for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) {
    const i = y * W + x;
    const gx = b[i - W + 1] + 2 * b[i + 1] + b[i + W + 1] - b[i - W - 1] - 2 * b[i - 1] - b[i + W - 1];
    const gy = b[i + W - 1] + 2 * b[i + W] + b[i + W + 1] - b[i - W - 1] - 2 * b[i - W] - b[i - W + 1];
    m[i] = Math.hypot(gx, gy); if (m[i] > 0) mx.push(m[i]);
  }
  mx.sort((a, c) => a - c);
  const ref = mx.length ? mx[Math.floor(mx.length * 0.995)] || 1 : 1;
  // color del fondo: mediana del borde de la foto
  const bord = [[], [], []];
  for (let x = 0; x < W; x++) for (const y of [0, H - 1]) for (let c = 0; c < 3; c++) bord[c].push(p[(y * W + x) * 4 + c]);
  for (let y = 0; y < H; y++) for (const x of [0, W - 1]) for (let c = 0; c < 3; c++) bord[c].push(p[(y * W + x) * 4 + c]);
  const fondo = bord.map(l => l.sort((a, c) => a - c)[l.length >> 1]);
  // «pared»: lo que no es del color del fondo o tiene un borde; se engruesa un píxel para tapar rendijas del contorno
  const pared = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const dr = p[i * 4] - fondo[0], dg = p[i * 4 + 1] - fondo[1], db = p[i * 4 + 2] - fondo[2];
    pared[i] = dr * dr + dg * dg + db * db >= tol * tol || m[i] >= ref * bordeMax ? 1 : 0;
  }
  const muro = new Uint8Array(N);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let v = 0;
    for (let j = -1; j <= 1 && !v; j++) for (let k = -1; k <= 1; k++) { const yy = y + j, xx = x + k; if (yy >= 0 && yy < H && xx >= 0 && xx < W && pared[yy * W + xx]) { v = 1; break; } }
    muro[y * W + x] = v;
  }
  const pareceFondo = i => !muro[i];
  // el fondo es lo que se alcanza desde el borde sin cruzar el equipo
  const fuera = new Uint8Array(N), cola = new Int32Array(N); let a = 0, z = 0;
  const meter = i => { if (!fuera[i] && pareceFondo(i)) { fuera[i] = 1; cola[z++] = i; } };
  for (let x = 0; x < W; x++) { meter(x); meter((H - 1) * W + x); }
  for (let y = 0; y < H; y++) { meter(y * W); meter(y * W + W - 1); }
  while (a < z) {
    const i = cola[a++], x = i % W;
    if (x > 0) meter(i - 1); if (x < W - 1) meter(i + 1); if (i >= W) meter(i - W); if (i < N - W) meter(i + W);
  }
  let f = new Uint8Array(N); for (let i = 0; i < N; i++) f[i] = fuera[i] ? 0 : 1;
  const crecer = (s, val) => { // val 1: dilata, 0: erosiona (3×3)
    const o = new Uint8Array(N);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let r = val ? 0 : 1;
      for (let j = -1; j <= 1 && r !== val; j++) for (let k = -1; k <= 1; k++) {
        const yy = y + j, xx = x + k, v = (yy < 0 || yy >= H || xx < 0 || xx >= W) ? 0 : s[yy * W + xx];
        if (v === val) { r = val; break; }
      }
      o[y * W + x] = r;
    }
    return o;
  };
  f = crecer(crecer(f, 1), 0); // cierra rendijas
  // suaviza el borde (mayoría en 5×5), para que la línea no quede en escalones
  for (let r = 0; r < 2; r++) {
    const o = new Uint8Array(N);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let s = 0, n = 0;
      for (let j = -2; j <= 2; j++) for (let k = -2; k <= 2; k++) { const yy = y + j, xx = x + k; if (yy >= 0 && yy < H && xx >= 0 && xx < W) { s += f[yy * W + xx]; n++; } }
      o[y * W + x] = s * 2 > n ? 1 : 0;
    }
    f = o;
  }
  // solo las piezas grandes (quita polvo y sombras sueltas)
  const et = new Int32Array(N).fill(-1), tam = [];
  for (let s = 0; s < N; s++) {
    if (!f[s] || et[s] >= 0) continue;
    const id = tam.length; let n = 0; a = 0; z = 0; cola[z++] = s; et[s] = id;
    while (a < z) {
      const i = cola[a++], x = i % W; n++;
      for (const v of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W]) if (v >= 0 && v < N && f[v] && et[v] < 0) { et[v] = id; cola[z++] = v; }
    }
    tam.push(n);
  }
  const mayor = Math.max(0, ...tam);
  let area = 0;
  for (let i = 0; i < N; i++) { f[i] = f[i] && tam[et[i]] >= Math.max(25, mayor * 0.04) ? 1 : 0; area += f[i]; }
  if (area < N * 0.02 || area > N * 0.9) return null; // no se distingue el equipo del fondo
  if (soloMascara) return { f, m, ref };
  // la línea: el borde de la silueta, de unos pocos píxeles
  let x0 = W, x1 = 0; for (let i = 0; i < N; i++) if (f[i]) { const x = i % W; if (x < x0) x0 = x; if (x > x1) x1 = x; }
  const grueso = Math.max(2, Math.round((x1 - x0 + 1) / 50));
  let dentro = f; for (let k = 0; k < grueso; k++) dentro = crecer(dentro, 0);
  const al = new Uint8Array(N);
  for (let i = 0; i < N; i++) if (f[i] && !dentro[i]) al[i] = 235;
  return al;
}
/* (3.47.1) ícono minimalista: la silueta real del equipo (separada del fondo de su foto), rellena de un solo gris, con
   el borde suavizado. p: RGBA W×H sobre blanco (se cambia en el mismo arreglo). false si no se separa del fondo. */
function siluetaSolida(p, W, H) {
  const k = siluetaContorno(p, W, H, 20, 0.14, true) || siluetaContorno(p, W, H, 34, 0.22, true);
  if (!k) return false;
  const f = k.f;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let s = 0, n = 0; // promedio 3×3: borde sin escalones
    for (let j = -1; j <= 1; j++) for (let q = -1; q <= 1; q++) {
      const yy = y + j, xx = x + q; if (yy < 0 || yy >= H || xx < 0 || xx >= W) continue;
      s += f[yy * W + xx]; n++;
    }
    const i = (y * W + x) * 4;
    p[i] = 60; p[i + 1] = 64; p[i + 2] = 67; p[i + 3] = Math.round(255 * s / n);
  }
  return true;
}
function contorno(url, clave) {
  clave = clave || url;
  if (CONTORNOS.has(clave)) return Promise.resolve(CONTORNOS.get(clave));
  return new Promise((ok, mal) => {
    const im = new Image();
    im.onload = () => {
      try {
        const W = 240, H = Math.max(1, Math.round(W * im.naturalHeight / im.naturalWidth));
        const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
        const cx = cv.getContext('2d', { willReadFrequently: true });
        cx.fillStyle = '#fff'; cx.fillRect(0, 0, W, H); cx.drawImage(im, 0, 0, W, H);
        const d = cx.getImageData(0, 0, W, H), p = d.data;
        // (3.47.1) silueta sólida gris del equipo; si la foto tiene un fondo que no se separa, queda la miniatura en gris
        if (!siluetaSolida(p, W, H)) throw new Error('sin fondo limpio');
        cx.putImageData(d, 0, 0);
        const r = recortarContorno(cv, cx); CONTORNOS.set(clave, r); ok(r);
      } catch (e) { mal(e); }
    };
    im.onerror = mal; im.src = url;
  });
}
function menuTipos(abrir) {
  const m = $('fTipoMenu'), b = $('fTipoBtn');
  if (abrir == null) abrir = m.classList.contains('oculto');
  m.classList.toggle('oculto', !abrir);
  b.setAttribute('aria-expanded', abrir ? 'true' : 'false');
  if (abrir) { const s = m.querySelector('[aria-selected=true]') || m.querySelector('.tsel-o'); if (s) { s.focus({ preventScroll: true }); s.scrollIntoView({ block: 'nearest' }); } }
}
// (3.51.0) operación: los días con uso registrado por el GPS (km de transporte u horas de maquinaria)
function rangoOper(k) {
  const hoy = hoyCO();
  if (k === 'hoy') return [hoy, hoy];
  if (k === 'semana') return [menosDias(hoy, 6), hoy];
  if (k === 'mes') return [hoy.slice(0, 8) + '01', hoy];
  return null;
}
function usoEn(e, r) {
  let s = 0, d = 0;
  (e.uso || []).forEach(x => { if (x && x.f >= r[0] && x.f <= r[1] && !x.x && x.v > 0) { s += x.v; d++; } });
  return { s, d };
}
// (3.57.27) ubicación de un equipo como ciudad y departamento, para el filtro de ubicación: se agrupan las mismas ciudades
// aunque vengan escritas distinto (GPS de WideTech «COL - BARRANCABERMEJA (SAN) - …», ADMINSAT/Google «687037
// Barrancabermeja, Colombia», Caterpillar «Cl. 37 # 64-29, Barrancabermeja, Santander, Colombia» o lo escrito en el libro)
const DEP_COD = { AMA: 'Amazonas', ANT: 'Antioquia', ARA: 'Arauca', ATL: 'Atlántico', BOL: 'Bolívar', BOY: 'Boyacá', CAL: 'Caldas', CAQ: 'Caquetá', CAS: 'Casanare', CAU: 'Cauca', CES: 'Cesar', CHO: 'Chocó', COR: 'Córdoba', CUN: 'Cundinamarca', DC: 'Bogotá D.C.', GUA: 'Guainía', GUV: 'Guaviare', HUI: 'Huila', LAG: 'La Guajira', GUJ: 'La Guajira', MAG: 'Magdalena', MET: 'Meta', NAR: 'Nariño', NSA: 'Norte de Santander', NDS: 'Norte de Santander', PUT: 'Putumayo', QUI: 'Quindío', RIS: 'Risaralda', SAP: 'San Andrés y Providencia', SAN: 'Santander', SUC: 'Sucre', TOL: 'Tolima', VAC: 'Valle del Cauca', VAL: 'Valle del Cauca', VAU: 'Vaupés', VID: 'Vichada' };
// los dos primeros dígitos del código postal son los del departamento (DANE)
const DEP_POSTAL = { '05': 'Antioquia', '08': 'Atlántico', '11': 'Bogotá D.C.', '13': 'Bolívar', '15': 'Boyacá', '17': 'Caldas', '18': 'Caquetá', '19': 'Cauca', '20': 'Cesar', '23': 'Córdoba', '25': 'Cundinamarca', '27': 'Chocó', '41': 'Huila', '44': 'La Guajira', '47': 'Magdalena', '50': 'Meta', '52': 'Nariño', '54': 'Norte de Santander', '63': 'Quindío', '66': 'Risaralda', '68': 'Santander', '70': 'Sucre', '73': 'Tolima', '76': 'Valle del Cauca', '81': 'Arauca', '85': 'Casanare', '86': 'Putumayo', '88': 'San Andrés y Providencia', '91': 'Amazonas', '94': 'Guainía', '95': 'Guaviare', '97': 'Vaupés', '99': 'Vichada' };
const DEP_NOMBRES = [...new Set(Object.values(DEP_COD))].concat(['Valle', 'Guajira', 'Bogotá', 'San Andrés']);
// ciudades frecuentes: nombre con tildes y su departamento (cuando el texto no lo trae)
const CIUDADES = { barrancabermeja: ['Barrancabermeja', 'Santander'], bucaramanga: ['Bucaramanga', 'Santander'], 'puerto wilches': ['Puerto Wilches', 'Santander'], 'sabana de torres': ['Sabana de Torres', 'Santander'], 'san vicente de chucuri': ['San Vicente de Chucurí', 'Santander'], giron: ['Girón', 'Santander'], floridablanca: ['Floridablanca', 'Santander'], piedecuesta: ['Piedecuesta', 'Santander'], cimitarra: ['Cimitarra', 'Santander'], 'puerto parra': ['Puerto Parra', 'Santander'], 'el carmen de chucuri': ['El Carmen de Chucurí', 'Santander'],
  cicuco: ['Cicuco', 'Bolívar'], cartagena: ['Cartagena', 'Bolívar'], mompox: ['Mompox', 'Bolívar'], 'santa rosa del sur': ['Santa Rosa del Sur', 'Bolívar'], 'san pablo': ['San Pablo', 'Bolívar'], cantagallo: ['Cantagallo', 'Bolívar'], magangue: ['Magangué', 'Bolívar'],
  tierralta: ['Tierralta', 'Córdoba'], monteria: ['Montería', 'Córdoba'], riohacha: ['Riohacha', 'La Guajira'], maicao: ['Maicao', 'La Guajira'], sincelejo: ['Sincelejo', 'Sucre'], corozal: ['Corozal', 'Sucre'],
  bogota: ['Bogotá', 'Bogotá D.C.'], 'bogota dc': ['Bogotá', 'Bogotá D.C.'], gachala: ['Gachalá', 'Cundinamarca'], choconta: ['Chocontá', 'Cundinamarca'], mosquera: ['Mosquera', 'Cundinamarca'], funza: ['Funza', 'Cundinamarca'], soacha: ['Soacha', 'Cundinamarca'], cota: ['Cota', 'Cundinamarca'],
  medellin: ['Medellín', 'Antioquia'], yondo: ['Yondó', 'Antioquia'], 'puerto berrio': ['Puerto Berrío', 'Antioquia'], 'puerto nare': ['Puerto Nare', 'Antioquia'], 'puerto triunfo': ['Puerto Triunfo', 'Antioquia'], remedios: ['Remedios', 'Antioquia'], segovia: ['Segovia', 'Antioquia'],
  aguachica: ['Aguachica', 'Cesar'], 'san alberto': ['San Alberto', 'Cesar'], valledupar: ['Valledupar', 'Cesar'], 'san martin': ['San Martín', 'Cesar'], gamarra: ['Gamarra', 'Cesar'],
  cucuta: ['Cúcuta', 'Norte de Santander'], ocana: ['Ocaña', 'Norte de Santander'], barranquilla: ['Barranquilla', 'Atlántico'], 'santa marta': ['Santa Marta', 'Magdalena'], cali: ['Cali', 'Valle del Cauca'], buenaventura: ['Buenaventura', 'Valle del Cauca'],
  ibague: ['Ibagué', 'Tolima'], mariquita: ['Mariquita', 'Tolima'], honda: ['Honda', 'Tolima'], victoria: ['Victoria', 'Caldas'], 'la dorada': ['La Dorada', 'Caldas'], manizales: ['Manizales', 'Caldas'],
  villavicencio: ['Villavicencio', 'Meta'], 'puerto gaitan': ['Puerto Gaitán', 'Meta'], yopal: ['Yopal', 'Casanare'], aguazul: ['Aguazul', 'Casanare'], neiva: ['Neiva', 'Huila'], tunja: ['Tunja', 'Boyacá'], 'puerto boyaca': ['Puerto Boyacá', 'Boyacá'], sogamoso: ['Sogamoso', 'Boyacá'], duitama: ['Duitama', 'Boyacá'],
  pereira: ['Pereira', 'Risaralda'], armenia: ['Armenia', 'Quindío'], pasto: ['Pasto', 'Nariño'], popayan: ['Popayán', 'Cauca'], quibdo: ['Quibdó', 'Chocó'], arauca: ['Arauca', 'Arauca'], mocoa: ['Mocoa', 'Putumayo'], florencia: ['Florencia', 'Caquetá'],
  providencia: ['Providencia', 'San Andrés y Providencia'], claremont: ['Providencia', 'San Andrés y Providencia'], 'san andres': ['San Andrés', 'San Andrés y Providencia'] };
const PAISES = { peru: 'Perú', venezuela: 'Venezuela', ecuador: 'Ecuador', panama: 'Panamá', mexico: 'México', chile: 'Chile', brasil: 'Brasil' };
const sinTilde = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const tituloLugar = s => s.toLowerCase().replace(/(^|[\s(-])\S/g, c => c.toUpperCase()).replace(/\b(De|Del|La|Las|Los|Y|El)\b/g, (w, _, i) => i ? w.toLowerCase() : w);
function depNombre(s) { const n = sinTilde(s); if (!n) return ''; const d = DEP_NOMBRES.find(x => sinTilde(x) === n); return d ? (DEP_COD[Object.keys(DEP_COD).find(k => sinTilde(DEP_COD[k]).startsWith(sinTilde(d)))] || d) : ''; }
// ciudad: con tildes si es conocida; el departamento, el que trae el texto o el de la tabla
function ciudadDep(c, d) {
  c = String(c || '').replace(/^\s*cruce\s+/i, '').trim(); let k = sinTilde(c), t = CIUDADES[k];
  if (!t) { const w = k.split(' '); for (let i = 1; i < w.length && !t; i++) t = CIUDADES[w.slice(i).join(' ')]; }   // «Claremont Providencia»
  if (!c) return null;
  return { c: t ? t[0] : tituloLugar(c), d: d || (t ? t[1] : '') };
}
const LUGAR_MEMO = new Map();
function lugarInfo(e) {
  const t0 = String((e && e.ubic && e.ubic.texto) || (e && e.ubicManual) || '');
  if (LUGAR_MEMO.has(t0)) return LUGAR_MEMO.get(t0);
  const r = lugarLeer(t0); if (LUGAR_MEMO.size > 2000) LUGAR_MEMO.clear(); LUGAR_MEMO.set(t0, r); return r;
}
function lugarLeer(t0) {
  let t = t0.split(/\r?\n|\|/)[0].replace(/\bFecha GPS.*$/i, '').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  let m = t.match(/^COL\s*-\s*(.+?)\s*\(\s*([A-Za-z]{2,3})\s*\)/i);   // WideTech: «COL - CIUDAD (DEP) - …»
  if (m) return ciudadDep(m[1], DEP_COD[m[2].toUpperCase()] || '');
  m = t.match(/^COL\s+(.+)$/i);   // la misma, sin guiones ni paréntesis: «COL BARRANCABERMEJA SAN LOS LAURELES …»
  if (m) { const w = m[1].split(' '); const i = w.findIndex((x, j) => j > 0 && DEP_COD[x.toUpperCase()]); if (i > 0) return ciudadDep(w.slice(0, i).join(' '), DEP_COD[w[i].toUpperCase()]); }
  let s = t.replace(/[,\s]*\bcolombia\s*$/i, '').trim();
  const pais = PAISES[sinTilde(s).split(' ').pop()] && sinTilde(s).split(' ').length <= 2 ? PAISES[sinTilde(s).split(' ').pop()] : '';
  if (pais) return { o: pais, g: 'Fuera de Colombia' };
  let dep = '';
  m = s.match(/\b(\d{6})\s+([^,\d][^,]*)/);   // código postal: «687037 Barrancabermeja», «680003 Bucaramanga»
  if (m) { dep = DEP_POSTAL[m[1].slice(0, 2)] || ''; s = m[2]; }
  else if (s.indexOf(',') >= 0) {   // «Cl. 37 # 64-29, Barrancabermeja, Santander»
    const p = s.split(',').map(x => x.trim()).filter(Boolean);
    const dl = depNombre(p[p.length - 1]); if (dl && p.length > 1) { dep = dl; p.pop(); }
    s = p.length ? p[p.length - 1] : ''; if (/\d/.test(s) && p.length > 1) s = p[p.length - 2];
  }
  // el departamento escrito al final: «Gachala - Cundinamarca», «Claremont - Providencia San Andres y Providencia»
  const n = sinTilde(s);
  const fin = DEP_NOMBRES.map(x => sinTilde(x)).sort((a, b) => b.length - a.length).find(x => n === x || n.endsWith(' ' + x));
  if (fin && !(n === fin && CIUDADES[n])) {
    const dl = depNombre(fin) || DEP_NOMBRES.find(x => sinTilde(x) === fin); dep = dep || dl;
    const resto = s.slice(0, s.length - fin.length).replace(/[\s-]+$/, '').trim();
    const piezas = resto.split(/\s+-\s+/).filter(Boolean); s = piezas.length ? piezas[piezas.length - 1] : '';
    if (!s) return dep ? { c: '', d: dep } : null;
  } else if (/\s+-\s+/.test(s)) { const p = s.split(/\s+-\s+/); const dl = depNombre(p[p.length - 1]); if (dl) { dep = dep || dl; p.pop(); } s = p[p.length - 1]; }
  if (/\d/.test(s) && !CIUDADES[sinTilde(s)]) s = s.replace(/^[^,]*?\d[\d\s#.-]*\s+/, '');
  const r = ciudadDep(s, dep);
  if (r && !r.d && !CIUDADES[sinTilde(s)] && !m) return { o: s === s.toUpperCase() ? tituloLugar(s) : s.charAt(0).toUpperCase() + s.slice(1), g: 'Otros' };   // «VENDIDA», «Instalado en …»
  return r;
}
const SIN_UBI = '~sin';
// la ciudad (o el lugar) de un equipo, para mostrar
function lugarDe(e) { const i = lugarInfo(e); return !i ? '' : i.c || i.d || i.o || ''; }
// clave del filtro: «c:departamento|ciudad», «o:lugar» o «~sin»; «d:departamento» elige todo el departamento
const claveLugar = e => { const i = lugarInfo(e); if (!i) return SIN_UBI; return i.o ? 'o:' + sinTilde(i.o) : 'c:' + sinTilde(i.d) + '|' + sinTilde(i.c); };
const enLugar = (e, ubi) => { const k = claveLugar(e); return ubi.startsWith('d:') ? k.startsWith('c:' + ubi.slice(2) + '|') : k === ubi; };
function pintarUbicaciones() {
  const sel = $('fUbi'); if (!sel) return;
  const cat = $('fCat').value, sit = $('fSit').value, G = {}, otros = {};   // G[depto] = {n, nombre, ciudades: {clave: {n, nombre}}}
  let nSin = 0;
  for (const e of V.datos.equipos) {
    if ((cat && e.categoria !== cat) || (sit && e.situacion !== sit)) continue;
    const i = lugarInfo(e);
    if (!i) { nSin++; continue; }
    if (i.o) { const g = otros[i.g] = otros[i.g] || {}, k = 'o:' + sinTilde(i.o); g[k] = g[k] || { n: 0, nombre: i.o }; g[k].n++; continue; }
    const dk = sinTilde(i.d), d = G[dk] = G[dk] || { n: 0, nombre: i.d || 'Sin departamento', c: {} }, k = 'c:' + dk + '|' + sinTilde(i.c);
    d.n++; d.c[k] = d.c[k] || { n: 0, nombre: i.c ? i.c + (i.d && i.c !== 'Bogotá' ? ', ' + i.d : '') : 'Todo ' + i.d }; d.c[k].n++;
  }
  const orden = o => Object.keys(o).sort((a, b) => (o[b].n - o[a].n) || o[a].nombre.localeCompare(o[b].nombre));
  const op = (v, t, n) => '<option value="' + esc(v) + '">' + esc(t) + ' (' + n + ')</option>', ks = [];
  let h = '<option value="">Todas las ubicaciones</option>';
  for (const dk of orden(G)) {
    const d = G[dk], cs = orden(d.c);
    h += '<optgroup label="' + esc(d.nombre) + '">';
    if (cs.length > 1 && dk) { h += op('d:' + dk, 'Todo ' + d.nombre, d.n); ks.push('d:' + dk); }
    cs.forEach(k => { h += op(k, d.c[k].nombre, d.c[k].n); ks.push(k); });
    h += '</optgroup>';
  }
  for (const g of ['Fuera de Colombia', 'Otros']) if (otros[g]) { h += '<optgroup label="' + g + '">' + orden(otros[g]).map(k => { ks.push(k); return op(k, otros[g][k].nombre, otros[g][k].n); }).join('') + '</optgroup>'; }
  if (nSin) { h += op(SIN_UBI, 'Sin ubicación', nSin); ks.push(SIN_UBI); }
  const v = sel.value;
  if (sel.dataset.h !== h) { sel.innerHTML = h; sel.dataset.h = h; sel.value = ks.includes(v) ? v : ''; }
}
function filtrados() {
  const q = norm($('q').value), cat = $('fCat').value, sit = $('fSit').value, tipo = V.tipo || '', r = rangoOper($('fOper').value), ubi = ($('fUbi') || {}).value || '';
  return V.datos.equipos.filter(e => (!cat || e.categoria === cat) && (!sit || e.situacion === sit) && (!tipo || tipoClave(e) === tipo) && (!V.sem || e.semaforo === V.sem) && (!q || textoBusqueda(e).indexOf(q) >= 0) && (!r || usoEn(e, r).s > 0) && (!ubi || enLugar(e, ubi)));
}
const OPER_TXT = { hoy: 'Operaron hoy', semana: 'Operaron en los últimos 7 días', mes: 'Operaron este mes' };
function pintarConsol(l) {
  const k = $('fOper').value, r = rangoOper(k), box = $('consol');
  if (!r) { box.classList.add('oculto'); box.innerHTML = ''; return; }
  let km = 0, h = 0, nkm = 0, nh = 0;
  const filas = l.map(e => ({ e, u: usoEn(e, r), un: e.unidad === 'h' ? 'h' : 'km' })).sort((a, b) => a.un.localeCompare(b.un) || b.u.s - a.u.s);
  filas.forEach(f => { if (f.un === 'h') { h += f.u.s; nh++; } else { km += f.u.s; nkm++; } });
  const fechas = r[0] === r[1] ? fmtF(r[0]) : fmtF(r[0]) + ' a ' + fmtF(r[1]);
  box.innerHTML = '<h3>Consolidado · ' + esc(OPER_TXT[k]) + ' <span style="color:var(--gris);font-weight:500">(' + esc(fechas) + ')</span></h3>' +
    '<div class="tot"><span>' + filas.length + (filas.length === 1 ? ' equipo' : ' equipos') + '</span>' +
    (nkm ? '<span>' + fmtD(km) + ' km · ' + nkm + ' de transporte</span>' : '') + (nh ? '<span>' + fmtD(h) + ' h · ' + nh + ' de maquinaria</span>' : '') + '</div>' +
    (filas.length ? '<table><thead><tr><th>Equipo</th><th class="n">Recorrido / horas</th><th class="n">Días</th><th class="n">Odómetro / horómetro</th></tr></thead><tbody>' +
      filas.map(f => '<tr data-id="' + esc(f.e.id) + '"><td><b>' + esc(f.e.placa) + '</b><br><span style="color:var(--gris);font-size:12px">' + esc(f.e.tipo || '') + '</span></td>' +
        '<td class="n">' + fmtD(f.u.s) + ' ' + f.un + '</td><td class="n">' + f.u.d + '</td><td class="n">' + (f.e.lectura != null ? fmtN(f.e.lectura) + ' ' + f.un : '—') + '</td></tr>').join('') +
      '</tbody></table>' : '') +
    '<div class="nota">Según el uso diario que reporta el GPS de cada equipo.</div>';
  box.classList.remove('oculto');
}
const RANGO = { rojo: 0, amarillo: 1, gris: 2, verde: 3 };
function pintar() {
  if (!V.datos) return;
  // (3.50.0) mientras el logo vuela no se rearma la lista (eso trababa la animación): se repinta al llegar
  if (ARR.volando && $('lista').childElementCount) { ARR.repintar = true; return; }
  pintarResumen();
  pintarTipos();
  pintarUbicaciones();
  const l = filtrados().sort((a, b) => (RANGO[a.semaforo] ?? 4) - (RANGO[b.semaforo] ?? 4) || String(a.placa).localeCompare(String(b.placa)));
  $('cuantos').textContent = l.length + (l.length === 1 ? ' equipo' : ' equipos');
  pintarConsol(l);
  V.listaFiltrada = l;
  if (vistaMapa()) mapaMarcar(l);
  const html = l.length ? l.map(e => {
    const ub = e.ubic ? esc(e.ubic.texto) + (horasDe(e.ubic) != null ? ' · ' + hace(horasDe(e.ubic)) : '') : '';
    const dt = textoDocs(e);
    return '<button class="eq' + (e.situacion !== 'operativo' ? ' fuera' : '') + '" data-id="' + esc(e.id) + '">' +
      '<div class="img">' + imagenEq(e) + '</div><div style="min-width:0">' +
      '<div class="pl"><i class="pt ' + esc(e.semaforo) + '" title="' + esc(SEM_TXT[e.semaforo] || '') + '"></i>' + esc(e.placa) + '</div>' +
      '<div class="md">' + esc([e.tipo, [e.marca, e.modelo].filter(Boolean).join(' '), e.anio].filter(Boolean).join(' · ')) + (e.situacion !== 'operativo' ? ' · <b>' + esc(SIT_TXT[e.situacion] || e.situacion) + '</b>' : '') + '</div>' +
      (e.mtoOculto || !textoMto(e) ? '' : '<div class="ln"><i class="pt ' + esc(e.mto) + '"></i><span>' + esc(textoMto(e)) + '</span></div>') +
      (dt ? '<div class="ln"><i class="pt ' + esc(e.docEstado) + '"></i><span>' + esc(dt) + '</span></div>' : '') +
      (e.grua && e.situacion === 'operativo' && e.grua.faltan != null ? '<div class="ln"><i class="pt ' + esc(e.grua.estado) + '"></i><span>' + esc(textoGrua(e.grua)) + '</span></div>' : '') +
      (ub ? '<div class="ub">📍 ' + ub + '</div>' : '') + '</div></button>';
  }).join('') : '<div class="vacio">Ningún equipo coincide con la búsqueda.</div>';
  // (3.50.0) si la lista no cambió no se vuelve a armar: antes cada actualización (copia guardada, red, GPS) la rehacía
  // y las fotos parpadeaban al volver a cargarse
  if (html === V.listaHtml && $('lista').childElementCount) return;
  V.listaHtml = html;
  $('lista').innerHTML = html;
  cargarGrandes($('lista'));
  // (3.47.4) después de pintar, sin estorbar: las fotos grandes de lo que está en pantalla
  (window.requestIdleCallback || (f => setTimeout(f, 600)))(precargarVisibles);
}
/* (3.53.0) vista por mapa o por lista: mapa propio (sin bibliotecas) con los teselas de OpenStreetMap; agrupa los
   equipos cercanos («9 equipos») y al tocar uno abre su ficha. Usa los mismos filtros y la búsqueda de la lista. */
const MAPA = { z: 7, cx: 0, cy: 0, w: 0, h: 0, teselas: new Map(), puntos: [], sin: 0, listo: false, ajustado: false, raf: 0, esc: 1, ox: 0, oy: 0 };
const TES = 256, ZMIN = 3, ZMAX = 17;
// (3.57.9) el mapa es solo de Google, con la clave del programa: calles, satélite e híbrido salen de la Map Tiles API
// (100.000 mosaicos gratis al mes), las rutas por carretera de la Routes API y el buscador de lugares de la Places API.
// Cada estilo tiene su sesión (se pide una vez y dura unas dos semanas). Sin clave no hay mosaicos: el mapa lo explica y
// los equipos se siguen abriendo en la ventana gratuita de Google Maps. La página no manda «Referer» por defecto: cada
// petición lo manda con su propia política, que es lo que Google revisa para la restricción por sitio de la clave.
const SES_G = {
  calles: { mapType: 'roadmap' },
  satelite: { mapType: 'satellite' },
  hibrido: { mapType: 'satellite', layerTypes: ['layerRoadmap'] }
};
const ESTILOS = { calles: { nom: 'Calles' }, satelite: { nom: 'Satélite' }, hibrido: { nom: 'Híbrido' } };
const kG = () => encodeURIComponent(CFG.google || '');
const capaG = e => ({ ts: 256, url: (z, x, y) => MAPA.gses[e] ? 'https://tile.googleapis.com/v1/2dtiles/' + z + '/' + x + '/' + y + '?session=' + encodeURIComponent(MAPA.gses[e]) + '&key=' + kG() : '' });
MAPA.estilo = (() => { try { const e = localStorage.getItem('mapaEstilo'); return ESTILOS[e] ? e : 'calles'; } catch (e) { return 'calles'; } })();
MAPA.fallas = 0; MAPA.oks = 0; MAPA.gses = {}; MAPA.gpid = {}; MAPA.atrG = '';
const fuente = () => CFG.google ? { id: 'google', capas: [capaG(MAPA.estilo)] } : null;
function mapaLimpiarTeselas() { MAPA.teselas.forEach(img => img.remove()); MAPA.teselas.clear(); MAPA.fallas = 0; MAPA.oks = 0; }
function mapaFallaTesela() {
  // (3.57.9) si la sesión venció o Google rechaza los mosaicos, se pide una sesión nueva una vez
  if (!CFG.google || MAPA.oks > 2 || ++MAPA.fallas !== 4) return;
  MAPA.reint = MAPA.reint || {};
  if (MAPA.reint[MAPA.estilo]) { mapaAviso('Google Maps no entregó el mapa. Revise la conexión y, en Google Cloud, que la clave tenga activada la «Map Tiles API» y que el sitio del visor esté permitido.'); return; }
  MAPA.reint[MAPA.estilo] = 1;   // solo una vez por estilo: si sigue fallando, se avisa
  console.warn('Google Maps no entregó los mosaicos: se pide una sesión nueva');
  delete MAPA.gses[MAPA.estilo]; try { localStorage.removeItem('gSes_' + MAPA.estilo); } catch (e) { /* */ }
  mapaLimpiarTeselas(); mapaSesionGoogle(true);
}
function mapaEstilo(e) {
  if (!ESTILOS[e] || e === MAPA.estilo) return;
  MAPA.estilo = e;
  try { localStorage.setItem('mapaEstilo', e); } catch (x) { /* */ }
  mapaLimpiarTeselas(); mapaProv(); mapaSesionGoogle(); mapaDibujar();
}
// sesión de Google Maps del estilo que se ve
async function mapaSesionGoogle(otraVez) {
  const e = MAPA.estilo;
  if (!CFG.google || MAPA.gses[e] || MAPA.gpid[e]) return;
  try {
    const g = JSON.parse(localStorage.getItem('gSes_' + e) || 'null');
    if (!otraVez && g && g.k === CFG.google.slice(-6) && g.v > Date.now() / 1000 + 3600) { MAPA.gses[e] = g.s; mapaDibujar(); return; }
  } catch (x) { /* sin almacenamiento */ }
  MAPA.gpid[e] = true;
  try {
    const r = await fetch('https://tile.googleapis.com/v1/createSession?key=' + kG(), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, referrerPolicy: 'strict-origin-when-cross-origin',
      body: JSON.stringify(Object.assign({ language: 'es-419', region: 'CO', scale: 'scaleFactor2x', highDpi: true }, SES_G[e]))
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.session) throw new Error((j.error && j.error.message) || ('HTTP ' + r.status));
    MAPA.gses[e] = j.session; mapaAviso('');
    try { localStorage.setItem('gSes_' + e, JSON.stringify({ s: j.session, v: +j.expiry || 0, k: CFG.google.slice(-6) })); } catch (x) { /* */ }
  } catch (x) {
    console.warn('Google Maps no respondió (' + x.message + ')');
    mapaAviso('Google Maps no entregó el mapa. Revise en Google Cloud que la clave tenga activada la «Map Tiles API» y que el sitio del visor esté permitido.');
  } finally { MAPA.gpid[e] = false; }
  mapaDibujar();
}
// aviso fijo en medio del mapa (sin clave o si Google no responde)
function mapaAviso(t) {
  const m = $('mapa'); if (!m) return; let d = m.querySelector('.mSinMapa');
  if (!t) { if (d) d.remove(); return; }
  if (!d) { d = document.createElement('div'); d.className = 'mSinMapa'; m.querySelector('.mTes').after(d); }
  d.textContent = t;
}
// (3.57.9) el texto de los derechos del mapa lo da Google según la zona que se ve
function mapaAtribucion(x0, y0, z) {
  const e = MAPA.estilo, ses = MAPA.gses[e]; if (!ses) return;
  const n = TES * 2 ** z, lon = x => x / n * 360 - 180, lat = y => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) * 180 / Math.PI;
  const q = 'zoom=' + z + '&north=' + lat(y0).toFixed(5) + '&south=' + lat(y0 + MAPA.h).toFixed(5) + '&west=' + lon(x0).toFixed(5) + '&east=' + lon(x0 + MAPA.w).toFixed(5);
  if (q + e === MAPA.atrQ) return; MAPA.atrQ = q + e;
  clearTimeout(MAPA.atrT);
  MAPA.atrT = setTimeout(async () => {
    try {
      const r = await fetch('https://tile.googleapis.com/tile/v1/viewport?session=' + encodeURIComponent(ses) + '&key=' + kG() + '&' + q, { referrerPolicy: 'strict-origin-when-cross-origin' });
      const j = await r.json(); if (j && j.copyright != null) { MAPA.atrG = j.copyright; mapaProv(); }
    } catch (x) { /* se deja el texto anterior */ }
  }, 500);
}
function mapaProv() {
  const p = fuente(), m = $('mapa'), a = m.querySelector('.mAtr');
  a.textContent = p ? 'Google' + (MAPA.atrG ? ' · ' + MAPA.atrG : ' · Datos del mapa ©' + new Date().getFullYear() + ' Google') : 'Google Maps';
  m.dataset.prov = p ? p.id : 'ninguno'; m.dataset.estilo = MAPA.estilo;
  m.classList.toggle('sat', MAPA.estilo !== 'calles');
  m.querySelectorAll('.mEst button').forEach(b => b.classList.toggle('on', b.dataset.est === MAPA.estilo));
  if (!p) mapaAviso('Para ver el mapa de Google con calles, satélite, rutas y buscador, escriba la clave de Google Maps en el programa (Visor › Clave de Google Maps). Mientras tanto, toque un equipo para verlo en Google Maps.');
}
const mx = (lon, z) => (lon + 180) / 360 * TES * 2 ** z;
const my = (lat, z) => { const s = Math.sin(lat * Math.PI / 180); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * TES * 2 ** z; };
function vistaMapa() { return document.documentElement.classList.contains('vMapa'); }
function ponerVista(mapa, sinGuardar) {
  document.documentElement.classList.toggle('vMapa', !!mapa);
  if (!mapa) { quitarFoco(); if (MAPA.reg) reglaActivar(false); }
  const b = $('btnVista');
  b.innerHTML = mapa
    ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="3.5" y="4" width="17" height="16" rx="2"/><path d="M3.5 9.3h17M3.5 14.6h17M9.2 4v16"/></svg><span>Ver lista</span>'
    : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M3 6.5l5.5-2.5 7 2.5L21 4v13.5L15.5 20l-7-2.5L3 20z"/><path d="M8.5 4v13.5M15.5 6.5V20"/></svg><span>Ver mapa</span>';
  b.setAttribute('aria-pressed', mapa ? 'true' : 'false');
  if (!sinGuardar) try { localStorage.setItem('vistaVisor', mapa ? 'mapa' : 'lista'); } catch (e) { /* sin almacenamiento */ }
  if (mapa) {
    mapaIniciar(); mapaMarcar(V.listaFiltrada || []);
    const m = $('mapa'); if ($('vDatos').classList.contains('oculto')) return;
    const top = m.getBoundingClientRect().top + scrollY - (document.querySelector('header.top').getBoundingClientRect().bottom || 0) - 10;
    if (Math.abs(scrollY - top) > 4) scrollTo({ top: Math.max(0, top), behavior: sinGuardar ? 'auto' : 'smooth' });
    // la barra de arriba cambia de alto al bajar (sale el buscador): se corrige al terminar
    setTimeout(() => { if (!vistaMapa()) return; const d = m.getBoundingClientRect().top - document.querySelector('header.top').getBoundingClientRect().bottom - 10; if (Math.abs(d) > 4) scrollBy({ top: d, behavior: 'smooth' }); }, 650);
  }
}
function mapaIniciar() {
  if (MAPA.listo) { mapaMedir(); return; }
  MAPA.listo = true;
  const m = $('mapa'), cap = m.querySelector('.mTes');
  mapaMedir();
  new ResizeObserver(() => { if (vistaMapa()) { mapaMedir(); if (!MAPA.ajustado) mapaAjustar(); mapaDibujar(); } }).observe(m);
  const ptr = new Map(); let ini = null, mov = false, ultToque = 0;
  const dist = () => { const [a, b] = [...ptr.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  const medio = () => { const l = [...ptr.values()]; return { x: l.reduce((s, p) => s + p.x, 0) / l.length, y: l.reduce((s, p) => s + p.y, 0) / l.length }; };
  const rel = ev => { const r = m.getBoundingClientRect(); return { x: ev.clientX - r.left, y: ev.clientY - r.top }; };
  m.addEventListener('pointerdown', ev => {
    if (ev.target.closest('.mCtl,.mPop,.mAtr,.mRegBar,.mRutaBar,.mBus,.mEst')) return;
    clearTimeout(MAPA.largo); const pl = rel(ev); MAPA.largo = setTimeout(() => { if (!mov && ptr.size === 1 && !MAPA.reg) { m.dataset.mov = '1'; setTimeout(() => delete m.dataset.mov, 400); puntoInfo(pl); } }, 650);
    // (3.55.2) sin capturar el puntero todavía: con el ratón, la captura hacía que el clic llegara al mapa y no a la
    // marca («37 equipos» no abría su lista en el computador); se captura solo cuando empieza a arrastrar
    ptr.set(ev.pointerId, rel(ev));
    const c = medio(); ini = { cx: MAPA.cx, cy: MAPA.cy, x: c.x, y: c.y, d: ptr.size > 1 ? dist() : 0 }; mov = false;
    if (ptr.size > 1) MAPA.esc = 1;
  });
  m.addEventListener('pointermove', ev => {
    if (!ptr.has(ev.pointerId) || !ini) return;
    ptr.set(ev.pointerId, rel(ev));
    const c = medio(), dx = c.x - ini.x, dy = c.y - ini.y;
    if (!mov && Math.hypot(dx, dy) < 5 && ptr.size < 2) return;
    if (!mov) { clearTimeout(MAPA.largo); try { m.setPointerCapture(ev.pointerId); } catch (e) { /* */ } }
    mov = true; mapaPopCerrar();
    MAPA.cx = ini.cx - dx; MAPA.cy = ini.cy - dy;
    if (ptr.size > 1 && ini.d) { MAPA.esc = Math.max(.25, Math.min(4, dist() / ini.d)); MAPA.ox = c.x; MAPA.oy = c.y; }
    mapaPedir();
  });
  const fin = ev => {
    clearTimeout(MAPA.largo);
    if (!ptr.has(ev.pointerId)) return;
    const p = ptr.get(ev.pointerId); ptr.delete(ev.pointerId);
    if (MAPA.esc !== 1 && ptr.size < 2) {
      const dz = Math.round(Math.log2(MAPA.esc)); const o = { x: MAPA.ox, y: MAPA.oy }; MAPA.esc = 1;
      if (dz) mapaZoom(dz, o); else mapaPedir();
    }
    if (ptr.size) { const c = medio(); ini = { cx: MAPA.cx, cy: MAPA.cy, x: c.x, y: c.y, d: 0 }; return; }
    ini = null;
    if (!mov && ev.type === 'pointerup' && ev.pointerType !== 'mouse') {
      const t = Date.now(); if (t - ultToque < 320 && !ev.target.closest('.mPin')) { mapaZoom(1, p); ultToque = 0; } else ultToque = t;
    }
    if (mov) { m.dataset.mov = '1'; setTimeout(() => delete m.dataset.mov, 30); }
  };
  m.addEventListener('pointerup', fin); m.addEventListener('pointercancel', fin);
  m.querySelector('.mBus form').addEventListener('submit', ev => { ev.preventDefault(); buscarLugar($('busL').value); });
  m.addEventListener('contextmenu', ev => { if (ev.target.closest('.mCtl,.mPop,.mRegBar,.mRutaBar,.mBus,.mEst')) return; ev.preventDefault(); puntoInfo(rel(ev)); });
  m.addEventListener('dblclick', ev => { if (!ev.target.closest('.mPin,.mCtl,.mPop')) { ev.preventDefault(); mapaZoom(1, rel(ev)); } });
  let rueda = 0, ruedaT = 0;
  m.addEventListener('wheel', ev => {
    ev.preventDefault(); rueda += ev.deltaY;
    if (Math.abs(rueda) > 60 && Date.now() - ruedaT > 220) { ruedaT = Date.now(); mapaZoom(rueda < 0 ? 1 : -1, rel(ev)); rueda = 0; }
  }, { passive: false });
  m.addEventListener('click', ev => {
    if (m.dataset.mov) return;
    const z = ev.target.closest('[data-zoom]'); if (z) { mapaZoom(+z.dataset.zoom); return; }
    if (ev.target.closest('[data-centrar]')) { MAPA.ajustado = false; mapaAjustar(); mapaDibujar(); return; }
    if (ev.target.closest('.mpX')) { mapaPopCerrar(); quitarFoco(); return; }
    const g = ev.target.closest('.mpG'); if (g && (g.dataset.gid || g.dataset.gids)) { if (g.dataset.gid) verGoogle(g.dataset.gid); else sitioGoogle(g.dataset.gids.split(',')); return; }
    if (ev.target.closest('[data-google]')) { zonaGoogle(); return; }
    if (ev.target.closest('[data-yo]')) { const b = ev.target.closest('[data-yo]'); b.disabled = true; miUbicacion().then(y => { MAPA.z = Math.max(MAPA.z, 15); const n = TES * 2 ** MAPA.z; MAPA.cx = mx(y.lon, MAPA.z); MAPA.cy = my(y.lat, MAPA.z); mapaDibujar(); }, e => avisoMapa(e.message)).finally(() => { b.disabled = false; }); return; }
    if (ev.target.closest('[data-regla]')) { reglaActivar(!MAPA.reg); return; }
    const est = ev.target.closest('[data-est]'); if (est) { mapaEstilo(est.dataset.est); $('mapa').querySelector('.mEst').hidden = true; return; }
    if (ev.target.closest('[data-capas]')) { const e = $('mapa').querySelector('.mEst'); e.hidden = !e.hidden; return; }
    if (ev.target.closest('[data-buscar]')) { const b = $('mapa').querySelector('.mBus'); b.hidden = !b.hidden; document.documentElement.classList.toggle('busOn', !b.hidden); if (!b.hidden) $('busL').focus(); return; }
    if (ev.target.closest('[data-busfin]')) { $('mapa').querySelector('.mBus').hidden = true; document.documentElement.classList.remove('busOn'); $('busR').innerHTML = ''; MAPA.marca = null; mapaDibujar(); return; }
    const bu = ev.target.closest('[data-bus]'); if (bu) { lugarElegido(MAPA.bus[+bu.dataset.bus]); return; }
    if (ev.target.closest('.mBus')) return;
    const pr = ev.target.closest('[data-pruta]'); if (pr) { const [la, lo] = pr.dataset.pruta.split(',').map(Number); rutaTrazar([null, { lat: la, lon: lo }], 'Desde su ubicación hasta ' + (pr.dataset.ptit === 'Este punto' ? 'este punto' : pr.dataset.ptit), { lat: la, lon: lo, z: 17, pin: true, tit: pr.dataset.ptit, ubi: '' }); return; }
    const re = ev.target.closest('[data-ruta]'); if (re) { rutaEquipo(re.dataset.ruta); return; }
    if (ev.target.closest('[data-rutafin]')) { rutaQuitar(); return; }
    const dsd = ev.target.closest('[data-desde]'); if (dsd) { rutaDesdeElegir(dsd.dataset.desde); return; }
    const al = ev.target.closest('[data-alt]'); if (al) { rutaElegir(+al.dataset.alt); return; }
    if (ev.target.closest('[data-rutagoo]')) { const r = MAPA.ruta; if (r) { const o = r.paradas[0], f = r.paradas[r.paradas.length - 1]; abrirGoogle(Object.assign({ z: 15, pin: true, tit: r.tit, ubi: '' }, r.dest || {}, { lat: f.lat, lon: f.lon, desde: { lat: o.lat, lon: o.lon } })); } return; }
    if (ev.target.closest('[data-regcar]')) { const l = (MAPA.reg || []).slice(); if (l.length < 2) { $('regTot').textContent = 'Marque al menos dos puntos'; return; } reglaActivar(false); rutaTrazar(l, 'Recorrido medido (' + (l.length - 1) + (l.length > 2 ? ' tramos)' : ' tramo)')); return; }
    if (ev.target.closest('.mRutaBar')) return;
    if (ev.target.closest('[data-regdes]')) { if (MAPA.reg) { MAPA.reg.pop(); reglaPintar(); } return; }
    if (ev.target.closest('[data-regfin]')) { reglaActivar(false); return; }
    const pc = ev.target.closest('[data-pmed]'); if (pc) { const [la, lo] = pc.dataset.pmed.split(',').map(Number); mapaPopCerrar(); reglaActivar(true); MAPA.reg.push({ lat: la, lon: lo }); reglaPintar(); return; }
    const pg = ev.target.closest('[data-pgoo]'); if (pg) { const [la, lo] = pg.dataset.pgoo.split(',').map(Number); abrirGoogle({ lat: la, lon: lo, z: 17, pin: true, tit: 'Este punto en Google Maps', ubi: '' }); return; }
    const pcp = ev.target.closest('[data-pcop]'); if (pcp) { copiarTexto(pcp.dataset.pcop, pcp); return; }
    if (MAPA.eligeDesde && !ev.target.closest('.mPop,.mRegBar,.mRutaBar')) {   // (3.57.17) el punto de salida de la ruta
      const pn = ev.target.closest('.mPin[data-id]'), q = pn && MAPA.puntos.find(x => x.id === pn.dataset.id), ll = q ? { lat: q.lat, lon: q.lon } : aLatLon(rel(ev));
      MAPA.eligeDesde = false; try { localStorage.setItem('rutaDesde', 'p:' + ll.lat.toFixed(6) + ',' + ll.lon.toFixed(6)); } catch (x) { /* */ }
      const p = MAPA.rutaPedido; if (p) rutaTrazar([null].concat(p.dest), p.tit, p.destGoogle); return;
    }
    if (MAPA.reg && !ev.target.closest('.mPop,.mRegBar')) {   // midiendo: cada toque agrega un punto (un equipo, su ubicación)
      const pn = ev.target.closest('.mPin[data-id]'), q = pn && MAPA.puntos.find(x => x.id === pn.dataset.id);
      MAPA.reg.push(q ? { lat: q.lat, lon: q.lon, et: q.placa } : aLatLon(rel(ev))); reglaPintar(); return;
    }
    const pop = ev.target.closest('.mPop [data-id]'); if (pop) { abrirFicha(pop.dataset.id); return; }
    const pin = ev.target.closest('.mPin'); if (pin) { mapaPin(pin); return; }
    if (!ev.target.closest('.mPop')) { mapaPopCerrar(); quitarFoco(); }
  });
  cap.addEventListener('load', ev => { if (ev.target.tagName === 'IMG') { ev.target.classList.add('ok'); MAPA.oks++; } }, true);
  mapaProv(); mapaSesionGoogle();
}
function mapaMedir() { const m = $('mapa'); MAPA.w = m.clientWidth; MAPA.h = m.clientHeight; }
function mapaPedir() { if (!MAPA.raf) MAPA.raf = requestAnimationFrame(() => { MAPA.raf = 0; mapaDibujar(); }); }
function mapaZoom(dz, o) {
  const z = Math.max(ZMIN, Math.min(ZMAX, MAPA.z + dz)); if (z === MAPA.z) return;
  o = o || { x: MAPA.w / 2, y: MAPA.h / 2 };
  const f = 2 ** (z - MAPA.z), wx = MAPA.cx + o.x - MAPA.w / 2, wy = MAPA.cy + o.y - MAPA.h / 2;
  MAPA.cx = wx * f - (o.x - MAPA.w / 2); MAPA.cy = wy * f - (o.y - MAPA.h / 2); MAPA.z = z;
  mapaPopCerrar(); mapaDibujar();
}
function mapaAjustar() {
  const p = MAPA.puntos;
  if (!MAPA.w) return;
  MAPA.ajustado = true;
  if (!p.length) { MAPA.z = 7; MAPA.cx = mx(-73.85, 7); MAPA.cy = my(7.06, 7); return; }
  let z = 13;
  for (; z > ZMIN; z--) {
    const xs = p.map(q => mx(q.lon, z)), ys = p.map(q => my(q.lat, z));
    if (Math.max(...xs) - Math.min(...xs) <= MAPA.w - 90 && Math.max(...ys) - Math.min(...ys) <= MAPA.h - 150) break;
  }
  const xs = p.map(q => mx(q.lon, z)), ys = p.map(q => my(q.lat, z));
  MAPA.z = z; MAPA.cx = (Math.max(...xs) + Math.min(...xs)) / 2; MAPA.cy = (Math.max(...ys) + Math.min(...ys)) / 2 + 12;
  MAPA.ajustado = true;
}
function mapaMarcar(l) {
  if (!MAPA.listo) return;
  mapaMedir();
  const p = [], ids = new Set();
  let sin = 0;
  if (MAPA.foco && !l.some(e => e.id === MAPA.foco)) { const f = (V.datos.equipos || []).find(e => e.id === MAPA.foco); if (f) l = l.concat([f]); }
  l.forEach(e => { const u = e.ubic; if (u && u.lat != null && u.lon != null && isFinite(u.lat) && isFinite(u.lon) && (u.lat || u.lon)) { p.push({ id: e.id, placa: e.placa, sem: e.semaforo, lat: +u.lat, lon: +u.lon, tipo: e.tipo || '', h: horasDe(u) }); ids.add(e.id); } else sin++; });
  const antes = MAPA.puntos.map(q => q.id).join();
  MAPA.puntos = p; MAPA.sin = sin;
  if (!MAPA.ajustado || antes !== p.map(q => q.id).join()) mapaAjustar();
  $('mapaCuenta').innerHTML = '<b>' + p.length + (p.length === 1 ? ' equipo' : ' equipos') + '</b>' + (sin ? '<span> · ' + sin + ' sin ubicación GPS</span>' : '');
  mapaPopCerrar(); mapaDibujar();
}
function mapaDibujar() {
  if (!MAPA.listo || !vistaMapa() || !MAPA.w) return;
  const m = $('mapa'), cap = m.querySelector('.mTes'), z = MAPA.z, W = MAPA.w, H = MAPA.h;
  const x0 = MAPA.cx - W / 2, y0 = MAPA.cy - H / 2;
  // con el pellizco en curso, las teselas se escalan alrededor de los dedos hasta que se suelta
  cap.style.transform = MAPA.esc !== 1 ? 'translate(' + MAPA.ox + 'px,' + MAPA.oy + 'px) scale(' + MAPA.esc + ') translate(' + (-MAPA.ox) + 'px,' + (-MAPA.oy) + 'px)' : '';
  const vivas = new Set(), fu = fuente();
  if (fu) mapaAtribucion(x0, y0, z);
  (fu ? fu.capas : []).forEach((c, ci) => {
    // (teselas de 512 px: cubren lo mismo que las de 256 un nivel más arriba; se piden en z-1 y se ponen al doble)
    const zt = c.ts === 512 ? z - 1 : z, S = c.ts === 512 ? TES * 2 : TES, nt = 2 ** zt;
    if (!c.url(zt, 0, 0)) return;   // Google: todavía sin sesión
    const tx0 = Math.floor(x0 / S), tx1 = Math.floor((x0 + W) / S), ty0 = Math.max(0, Math.floor(y0 / S)), ty1 = Math.min(nt - 1, Math.floor((y0 + H) / S));
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) {
      const k = 'g' + MAPA.estilo + ci + '/' + zt + '/' + tx + '/' + ty; vivas.add(k);
      let img = MAPA.teselas.get(k);
      if (!img) {
        img = document.createElement('img'); img.alt = ''; img.draggable = false; img.decoding = 'async';
        img.referrerPolicy = 'strict-origin-when-cross-origin';
        img.onerror = mapaFallaTesela;
        if (S !== TES) { img.style.width = S + 'px'; img.style.height = S + 'px'; }
        img.style.zIndex = ci;
        img.src = c.url(zt, ((tx % nt) + nt) % nt, ty);
        MAPA.teselas.set(k, img); cap.appendChild(img);
      }
      img.style.transform = 'translate3d(' + Math.round(tx * S - x0) + 'px,' + Math.round(ty * S - y0) + 'px,0)';
    }
  });
  MAPA.teselas.forEach((img, k) => { if (!vivas.has(k)) { img.remove(); MAPA.teselas.delete(k); } });
  // (3.53.1) equipos: se agrupan los que taparían su etiqueta con la de otro (se mide el ancho de cada etiqueta), y se
  // repite hasta que ninguna etiqueta se monte sobre otra; así, con muchos equipos en un mismo sitio, sale una sola marca
  const todos = MAPA.puntos.map(q => ({ q, x: mx(q.lon, z) - x0, y: my(q.lat, z) - y0 }));
  const foco = todos.find(p => p.q.id === MAPA.foco);   // (3.56.1) el equipo de «Ver en el mapa»: aparte y encima
  const pts = todos.filter(p => p !== foco);
  const ancho = g => g.l.length > 1 ? 34 + 9 * String(g.l.length).length + 60 : 40 + 8.6 * String(g.l[0].q.placa).length;
  let grupos = pts.map(p => ({ x: p.x, y: p.y, l: [p] }));
  for (let cambio = true, vueltas = 0; cambio && vueltas <= pts.length; vueltas++) {
    cambio = false;
    for (let i = 0; i < grupos.length && !cambio; i++) for (let j = i + 1; j < grupos.length; j++) {
      const a = grupos[i], b = grupos[j];
      if (Math.abs(a.x - b.x) < (ancho(a) + ancho(b)) / 2 + 6 && Math.abs(a.y - b.y) < 40) {
        a.l = a.l.concat(b.l); a.x = a.l.reduce((s, p) => s + p.x, 0) / a.l.length; a.y = a.l.reduce((s, p) => s + p.y, 0) / a.l.length;
        grupos.splice(j, 1); cambio = true; break;
      }
    }
  }
  grupos.sort((a, b) => a.y - b.y);   // las de abajo quedan encima
  const pinH = grupos.map(g => {
    const vis = g.x > -80 && g.x < W + 80 && g.y > -40 && g.y < H + 60; if (!vis) return '';
    const st = 'transform:translate3d(' + Math.round(g.x) + 'px,' + Math.round(g.y) + 'px,0)';
    if (g.l.length === 1) { const q = g.l[0].q; return '<button type="button" class="mPin" data-id="' + esc(q.id) + '" style="' + st + '" aria-label="' + esc(q.placa + (q.tipo ? ', ' + q.tipo : '')) + '"><span><i class="pt ' + esc(q.sem) + '"></i>' + esc(q.placa) + '</span></button>'; }
    return '<button type="button" class="mPin grupo" data-ids="' + esc(g.l.map(p => p.q.id).join(',')) + '" style="' + st + '"><span>' + g.l.length + ' equipos</span></button>';
  }).join('') + (foco ? '<button type="button" class="mPin foco" data-id="' + esc(foco.q.id) + '" style="transform:translate3d(' + Math.round(foco.x) + 'px,' + Math.round(foco.y) + 'px,0)" aria-label="' + esc(foco.q.placa) + '"><b class="onda"></b><span><i class="pt ' + esc(foco.q.sem) + '"></i>' + esc(foco.q.placa) + '</span></button>' : '');
  const capa = m.querySelector('.mPins');
  if (capa.dataset.h !== pinH) { capa.innerHTML = pinH; capa.dataset.h = pinH; }
  capa.style.transform = cap.style.transform;
  dibujarRegla(x0, y0, z);
}
function mapaPin(pin) {
  if (pin.dataset.id) { abrirFicha(pin.dataset.id); return; }
  const ids = pin.dataset.ids.split(','), l = MAPA.puntos.filter(q => ids.includes(q.id));
  const z = MAPA.z, xs = l.map(q => mx(q.lon, z)), ys = l.map(q => my(q.lat, z));
  const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  // si ni con el mapa lo más cerca posible se separarían (están en el mismo patio o edificio), se muestra la lista
  const sep = span * 2 ** (ZMAX - MAPA.z) > 140 + 6 * l.length;
  if (sep && MAPA.z < ZMAX) {
    let dz = 1; while (MAPA.z + dz < ZMAX && span * 2 ** dz < Math.min(MAPA.w, MAPA.h) * .55) dz++;
    MAPA.cx = (Math.max(...xs) + Math.min(...xs)) / 2; MAPA.cy = (Math.max(...ys) + Math.min(...ys)) / 2;
    mapaZoom(dz); return;
  }
  // en el mismo sitio (por ejemplo, la base): lista para escoger
  const sem = { rojo: 0, amarillo: 1, gris: 2, verde: 3 };
  l.sort((a, b) => (sem[a.sem] ?? 4) - (sem[b.sem] ?? 4) || String(a.placa).localeCompare(String(b.placa)));
  const pop = $('mapa').querySelector('.mPop');
  const cu = k => l.filter(q => q.sem === k).length;
  pop.innerHTML = '<b>' + l.length + ' equipos en este sitio<span class="mpRes">' + ['rojo', 'amarillo', 'verde', 'gris'].filter(k => cu(k)).map(k => '<i class="pt ' + k + '"></i>' + cu(k)).join(' ') + '</span><button type="button" class="mpX" aria-label="Cerrar">×</button></b><div class="mpL">' + l.map(q => '<button type="button" data-id="' + esc(q.id) + '"><i class="pt ' + esc(q.sem) + '"></i><span>' + esc(q.placa) + '</span><small>' + esc(q.tipo) + '</small></button>').join('') + '</div>';
  // (3.57.10) con la clave, el mapa ya es de Google: «Ver este sitio en Google Maps» solo queda sin clave
  if (!CFG.google) pop.insertAdjacentHTML('beforeend', '<button type="button" class="mpG" data-gids="' + esc(ids.join(',')) + '">Ver este sitio en Google Maps</button>');
  pop.hidden = false; pop.querySelector('.mpL').scrollTop = 0;
}
// (3.56.2) «Ver en el mapa» abre el mapa de Google del equipo dentro del visor (la inserción gratuita de Google Maps, que
// no pide clave ni cobra), con mapa o satélite. «Ver con los demás equipos» pasa al mapa de la flota (verEnMapa).
let GM_ID = '', GM = null;
// (3.56.4) distancia en línea recta (fórmula del haversine) y formato en km o m
function distKm(a, b) {
  const R = 6371.0088, r = x => x * Math.PI / 180, dl = r(b.lat - a.lat), dn = r(b.lon - a.lon);
  const h = Math.sin(dl / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dn / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
function fmtKm(d) { return d < 1 ? Math.round(d * 1000) + ' m' : (d < 10 ? d.toFixed(2) : d < 100 ? d.toFixed(1) : Math.round(d)).toString().replace('.', ',') + ' km'; }
// la ubicación de quien mira (la pide el navegador una vez; nada se guarda ni se envía)
function miUbicacion() {
  return new Promise((ok, mal) => {
    if (MAPA.yo && Date.now() - MAPA.yo.t < 120000) return ok(MAPA.yo);
    if (!navigator.geolocation) return mal(new Error('Este navegador no da la ubicación'));
    navigator.geolocation.getCurrentPosition(p => { MAPA.yo = { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, t: Date.now() }; mapaDibujar(); ok(MAPA.yo); },
      e => mal(new Error(e.code === 1 ? 'No dio permiso para usar su ubicación' : 'No se pudo saber su ubicación')), { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
  });
}
function urlGoogle(g, t) {
  // (3.56.4) coordenadas con la coma tal cual: con «%2C» Google las tomaba como texto («No se ha podido cargar la
  // información del sitio») y no acercaba el mapa
  const c = g.lat.toFixed(6) + ',' + g.lon.toFixed(6);
  if (g.desde) return 'https://maps.google.com/maps?saddr=' + g.desde.lat.toFixed(6) + ',' + g.desde.lon.toFixed(6) + '&daddr=' + c + '&t=' + (t || 'm') + '&hl=es&output=embed';
  return 'https://maps.google.com/maps?' + (g.pin ? 'q=' + c + '&ll=' + c : 'll=' + c) + '&z=' + g.z + '&t=' + (t || 'm') + '&hl=es&output=embed';
}
// abre la ventana del mapa de Google dentro del visor: un equipo (con su punto) o una zona (sin marcas)
function abrirGoogle(g) {
  GM = g; GM_ID = g.id || '';
  const d = $('gmapa');
  $('gmTit').textContent = g.tit;
  $('gmUbi').textContent = g.ubi || '';
  pintarPieGoogle();
  $('gmFlota').hidden = !g.id;
  d.querySelectorAll('.gmTipo button').forEach(b => b.classList.toggle('on', b.dataset.t === 'm'));
  $('gmF').src = urlGoogle(g, 'm');
  const abrir = () => abrirVentana(d);
  if ($('ficha').open) cerrarVentana($('ficha'), abrir); else abrir();
}
function pintarPieGoogle() {
  const g = GM; if (!g) return;
  const yo = MAPA.yo, d = yo ? distKm(yo, g) : null;
  $('gmCoord').innerHTML = '<span>' + g.lat.toFixed(6) + ', ' + g.lon.toFixed(6) + '</span>' + (d != null ? ' · a ' + fmtKm(d) + ' en línea recta de usted' : '');
  $('gmRuta').textContent = g.desde ? 'Ver el sitio' : 'Cómo llegar desde aquí';
}
function verGoogle(id) {
  const e = (V.datos.equipos || []).find(x => x.id === id), u = e && e.ubic;
  if (!u || u.lat == null || u.lon == null) return;
  abrirGoogle({ id, lat: +u.lat, lon: +u.lon, z: 17, pin: true, tit: e.placa + (e.tipo ? ' · ' + e.tipo : ''),
    ubi: (u.texto || '') + (u.fecha ? ' · ' + String(u.fecha).slice(0, 16).replace('T', ' ') : '') });
}
// (3.56.3) la zona que se está viendo en el mapa de la flota, en Google (botón «G» junto al + y el −)
function zonaGoogle() {
  const z = MAPA.z, n = TES * 2 ** z;
  const lon = MAPA.cx / n * 360 - 180, lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * MAPA.cy / n))) * 180 / Math.PI;
  abrirGoogle({ lat, lon, z: Math.max(3, Math.min(20, z)), pin: false, tit: 'Esta zona en Google Maps', ubi: 'Las placas de los equipos solo se ven en el mapa de la flota.' });
}
// (3.56.3) el sitio de un grupo de equipos («32 equipos»), en Google
function sitioGoogle(ids) {
  const l = MAPA.puntos.filter(q => ids.includes(q.id)); if (!l.length) return;
  const lat = l.reduce((a, q) => a + q.lat, 0) / l.length, lon = l.reduce((a, q) => a + q.lon, 0) / l.length;
  const lg = [...new Set(l.map(q => { const e = V.datos.equipos.find(x => x.id === q.id); return e ? lugarDe(e) : ''; }).filter(Boolean))];
  abrirGoogle({ lat, lon, z: 17, pin: true, tit: l.length + ' equipos en este sitio', ubi: lg.slice(0, 2).join(' · ') });
}
function abrirFichaYMapa(id) { verEnMapa(id); }
function verEnMapa(id) {
  const e = (V.datos.equipos || []).find(x => x.id === id), u = e && e.ubic;
  if (!u || u.lat == null || u.lon == null) return;
  cerrarVentana($('ficha'), () => {
    MAPA.foco = id;
    ponerVista(true);
    mapaMedir();
    MAPA.z = 16; MAPA.cx = mx(+u.lon, 16); MAPA.cy = my(+u.lat, 16) + 20; MAPA.ajustado = true;
    mapaMarcar(V.listaFiltrada || []);
    MAPA.z = 16; MAPA.cx = mx(+u.lon, 16); MAPA.cy = my(+u.lat, 16) + 20; mapaDibujar();
    const pop = $('mapa').querySelector('.mPop');
    pop.innerHTML = '<b><i class="pt ' + esc(e.semaforo) + '"></i>' + esc(e.placa) + '<span class="mpRes">' + esc(e.tipo || '') + '</span><button type="button" class="mpX" aria-label="Cerrar">×</button></b>' +
      '<div class="mpL"><p class="mpU">' + esc(u.texto || '') + (u.fecha ? ' · ' + esc(String(u.fecha).slice(0, 16).replace('T', ' ')) : '') + '</p><button type="button" data-id="' + esc(e.id) + '"><span>Ver la ficha del equipo</span></button></div><button type="button" class="mpG" data-ruta="' + esc(e.id) + '">Cómo llegar</button>' + (CFG.google ? '' : '<button type="button" class="mpG" data-gid="' + esc(e.id) + '">Ver en Google Maps</button>');
    pop.hidden = false;
  });
}
// (3.56.4) medir distancias en el mapa de la flota, como «Medir distancia» de Google Maps
function aLatLon(p) {
  const n = TES * 2 ** MAPA.z, x = MAPA.cx - MAPA.w / 2 + p.x, y = MAPA.cy - MAPA.h / 2 + p.y;
  return { lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) * 180 / Math.PI, lon: x / n * 360 - 180 };
}
function reglaActivar(si) {
  MAPA.reg = si ? (MAPA.reg || []) : null;
  if (!si) MAPA.reg = null;
  document.documentElement.classList.toggle('regla', !!si);
  const b = $('mapa').querySelector('[data-regla]'); if (b) b.classList.toggle('on', !!si);
  $('mapa').querySelector('.mRegBar').hidden = !si;
  if (si) mapaPopCerrar();
  reglaPintar();
}
function reglaTotal(l) { let d = 0; for (let i = 1; i < l.length; i++) d += distKm(l[i - 1], l[i]); return d; }
function reglaPintar() {
  const l = MAPA.reg || [];
  const t = $('regTot'); if (t) t.textContent = l.length < 2 ? (l.length ? 'Toque el siguiente punto' : 'Toque el mapa para empezar a medir') : 'Distancia total: ' + fmtKm(reglaTotal(l)) + (l.length > 2 ? ' (' + (l.length - 1) + ' tramos)' : '');
  mapaDibujar();
}
function avisoMapa(txt) { const p = $('mapa').querySelector('.mPop'); p.innerHTML = '<b>' + esc(txt) + '<button type="button" class="mpX" aria-label="Cerrar">×</button></b>'; p.hidden = false; }
function copiarTexto(t, b) {
  const ok = () => { if (b) { const v = b.textContent; b.textContent = 'Copiado'; setTimeout(() => { b.textContent = v; }, 1400); } };
  try { navigator.clipboard.writeText(t).then(ok, () => {}); } catch (e) { /* sin portapapeles */ }
}
// clic derecho o pulsación larga: las coordenadas de ese punto, la distancia a usted y qué hacer con él
function puntoInfo(p) { puntoInfoLL(aLatLon(p), 'Este punto'); }
function puntoInfoLL(g, tit) {
  const c = g.lat.toFixed(6) + ',' + g.lon.toFixed(6), d = MAPA.yo ? distKm(MAPA.yo, g) : null;
  const pop = $('mapa').querySelector('.mPop');
  pop.innerHTML = '<b>' + esc(tit) + '<button type="button" class="mpX" aria-label="Cerrar">×</button></b><div class="mpL"><p class="mpU"><strong>' + c.replace(',', ', ') + '</strong>' + (d != null ? '<br>A ' + fmtKm(d) + ' en línea recta de usted' : '') + '</p></div>' +
    '<button type="button" class="mpG" data-pruta="' + c + '" data-ptit="' + esc(tit) + '">Cómo llegar aquí</button><button type="button" class="mpG" data-pcop="' + c + '">Copiar coordenadas</button><button type="button" class="mpG" data-pmed="' + c + '">Medir distancia desde aquí</button>' + (CFG.google ? '' : '<button type="button" class="mpG" data-pgoo="' + c + '">Ver en Google Maps</button>');
  pop.hidden = false;
}
// líneas de la medición y el punto azul de «Mi ubicación», sobre el mapa
function dibujarRegla(x0, y0, z) {
  const sv = $('mapa').querySelector('.mReg'); if (!sv) return;
  const P = q => [mx(q.lon, z) - x0, my(q.lat, z) - y0];
  let h = '';
  if (MAPA.yo) { const [x, y] = P(MAPA.yo), r = Math.max(8, Math.min(160, MAPA.yo.acc / (156543.03 * Math.cos(MAPA.yo.lat * Math.PI / 180) / 2 ** z))); h += '<circle class="yoA" cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="' + r.toFixed(1) + '"/><circle class="yo" cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="7"/>'; }
  if (MAPA.marca) { const [x, y] = P(MAPA.marca); h += '<path class="mk" transform="translate(' + x.toFixed(1) + ',' + y.toFixed(1) + ')" d="M0 0C-3-7-10-11-10-18a10 10 0 0 1 20 0c0 7-7 11-10 18z"/><circle class="mkC" cx="' + x.toFixed(1) + '" cy="' + (y - 18).toFixed(1) + '" r="3.6"/>'; }
  if (MAPA.ruta) {   // (3.57.0) ruta por carretera: se dibuja sin los puntos que caerían a menos de 2 px uno de otro
    const linea = l => { let a = null; const pp = []; l.forEach(q => { const p = P(q); if (!a || Math.abs(p[0] - a[0]) + Math.abs(p[1] - a[1]) > 2) { pp.push(p); a = p; } }); return pp.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' '); };
    // (3.57.14) las alternativas van en gris, debajo, y se pueden tocar para escogerlas
    (MAPA.ruta.alts || []).forEach((x, i) => { if (i === MAPA.ruta.sel) return; const t = linea(x.pts); h += '<polyline class="rtB alt" points="' + t + '"/><polyline class="rtAlt" data-alt="' + i + '" points="' + t + '"/>'; });
    const t = linea(MAPA.ruta.pts);
    h += '<polyline class="rtB" points="' + t + '"/><polyline class="rt" points="' + t + '"/>';
    const f = P(MAPA.ruta.pts[MAPA.ruta.pts.length - 1]), o = P(MAPA.ruta.pts[0]);
    h += '<circle class="rtO" cx="' + o[0].toFixed(1) + '" cy="' + o[1].toFixed(1) + '" r="6"/><circle class="rtF" cx="' + f[0].toFixed(1) + '" cy="' + f[1].toFixed(1) + '" r="7"/>';
  }
  const l = MAPA.reg || [];
  if (l.length) {
    const pts = l.map(P);
    if (pts.length > 1) h += '<polyline class="ln" points="' + pts.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ') + '"/>';
    let acum = 0;
    pts.forEach((p, i) => {
      if (i) acum += distKm(l[i - 1], l[i]);
      h += '<circle class="pv" cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="6"/>';
      if (i) h += '<text class="et" x="' + (p[0] + 10).toFixed(1) + '" y="' + (p[1] - 10).toFixed(1) + '">' + esc(fmtKm(acum)) + '</text>';
    });
  }
  sv.innerHTML = h;
}
// (3.57.9) rutas por carretera (Routes API) y buscador de lugares (Places API) de Google, con la clave del programa
function fmtMin(m) { m = Math.round(m); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : ''); }
async function googlePost(u, campos, cuerpo, que) {
  const r = await fetch(u, { method: 'POST', cache: 'no-store', referrerPolicy: 'strict-origin-when-cross-origin',
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': CFG.google, 'X-Goog-FieldMask': campos }, body: JSON.stringify(cuerpo) });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j) {
    const est = j && j.error && j.error.status;
    throw new Error(r.status === 403 || est === 'PERMISSION_DENIED' ? 'Google no aceptó la clave para ' + que + ': revise en Google Cloud que la clave tenga activada la «' + (que === 'las rutas' ? 'Routes API' : 'Places API (New)') + '» y que el sitio del visor esté permitido.'
      : ((j && j.error && j.error.message) || ('Google no respondió (HTTP ' + r.status + ')')));
  }
  return j;
}
// polilínea codificada de Google → [{lat, lon}]
function polyDecod(t) {
  const out = []; let i = 0, lat = 0, lon = 0;
  while (i < t.length) {
    for (const k of [0, 1]) { let b, sh = 0, r = 0; do { b = t.charCodeAt(i++) - 63; r |= (b & 31) << sh; sh += 5; } while (b >= 32); const d = r & 1 ? ~(r >> 1) : r >> 1; if (k) lon += d; else lat += d; }
    out.push({ lat: lat / 1e5, lon: lon / 1e5 });
  }
  return out;
}
// (3.57.14) con dos paradas pide también rutas alternativas (cada una con su tiempo, distancia y vía principal)
async function rutaGoogle(paradas, sinAlt) {
  const ll = p => ({ location: { latLng: { latitude: +(+p.lat).toFixed(6), longitude: +(+p.lon).toFixed(6) } } });
  const alt = paradas.length === 2 && !sinAlt;
  const j = await googlePost('https://routes.googleapis.com/directions/v2:computeRoutes',
    'routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline,routes.description,routes.routeLabels',
    Object.assign({ origin: ll(paradas[0]), destination: ll(paradas[paradas.length - 1]), intermediates: paradas.slice(1, -1).map(ll),
      travelMode: 'DRIVE', languageCode: 'es-419', regionCode: 'CO', units: 'METRIC' }, alt ? { computeAlternativeRoutes: true } : {}), 'las rutas');
  const rutas = (j.routes || []).filter(f => f.polyline && f.polyline.encodedPolyline).slice(0, 3).map(f => {
    return { pts: polyDecod(f.polyline.encodedPolyline), km: (+f.distanceMeters || 0) / 1000, min: (parseFloat(f.duration) || 0) / 60, desc: f.description || '', etq: f.routeLabels || [] };
  });
  if (!rutas.length) throw new Error('No se encontró una ruta por carretera entre esos puntos.');
  return Object.assign({}, rutas[0], { alts: rutas, sel: 0 });
}
function mapaVerPuntos(l) {
  let z = ZMAX;
  for (; z > ZMIN; z--) {
    const xs = l.map(q => mx(q.lon, z)), ys = l.map(q => my(q.lat, z));
    if (Math.max(...xs) - Math.min(...xs) <= MAPA.w - 100 && Math.max(...ys) - Math.min(...ys) <= MAPA.h - 200) break;
  }
  const xs = l.map(q => mx(q.lon, z)), ys = l.map(q => my(q.lat, z));
  MAPA.z = z; MAPA.cx = (Math.max(...xs) + Math.min(...xs)) / 2; MAPA.cy = (Math.max(...ys) + Math.min(...ys)) / 2 - 30; MAPA.ajustado = true;
}
function rutaBarra(txt, orig) {
  const b = $('mapa').querySelector('.mRutaBar'); b.hidden = false;
  const ul = b.querySelector('.mAlt'), de = b.querySelector('.mDesde');
  const o = txt ? orig : (MAPA.ruta && MAPA.ruta.origen); de.hidden = !(o && MAPA.rutaPedido) || txt === 'Calculando la ruta…'; if (!de.hidden) de.innerHTML = rutaDesdeHtml(o);
  if (txt) { b.querySelector('b').textContent = txt; b.querySelector('span').textContent = ''; ul.innerHTML = ''; return; }
  const r = MAPA.ruta, A = r.alts || [r], rapida = A.reduce((m, x, i) => x.min < A[m].min ? i : m, 0);
  b.querySelector('b').textContent = A.length > 1 ? A.length + ' rutas por carretera' : fmtKm(r.km) + ' · ' + fmtMin(r.min) + ' por carretera';
  b.querySelector('span').textContent = r.tit + (r.linea != null ? ' · en línea recta ' + fmtKm(r.linea) : '');
  // (3.57.14) cada ruta con su tiempo, distancia y vía principal; se escoge tocándola aquí o sobre el mapa
  ul.innerHTML = A.map((x, i) => '<li><button type="button" data-alt="' + i + '" class="' + (i === r.sel ? 'on' : '') + '" aria-pressed="' + (i === r.sel) + '"><b>' + esc(fmtMin(x.min)) + '</b><span>' + esc(fmtKm(x.km)) + (x.desc ? ' · por ' + esc(x.desc) : '') + '</span>'
    + (A.length > 1 ? (i === rapida ? '<em>Más rápida</em>' : '<em class="mas">+' + esc(fmtMin(x.min - A[rapida].min)) + '</em>') : '') + '</button></li>').join('');
}
function rutaElegir(i) {
  const r = MAPA.ruta; if (!r || !r.alts || !r.alts[i] || i === r.sel) return;
  Object.assign(r, r.alts[i], { sel: i }); rutaBarra(); mapaDibujar();
}
function rutaQuitar() { MAPA.ruta = null; MAPA.rutaPedido = null; MAPA.eligeDesde = false; $('mapa').querySelector('.mRutaBar').hidden = true; mapaDibujar(); }
// paradas: [{lat, lon}, …]; si la primera es null se usa la ubicación de quien mira el visor
// (3.57.17) de dónde sale una ruta, sin pedir el permiso de ubicación: la base (donde están más equipos), su
// ubicación solo si ya dio el permiso antes o la escoge, o un punto que toque en el mapa. Se recuerda la elección.
function rutaDesdeModo() { try { return localStorage.getItem('rutaDesde') || 'auto'; } catch (e) { return 'auto'; } }
function permisoUbic() {
  try { return navigator.permissions && navigator.permissions.query ? navigator.permissions.query({ name: 'geolocation' }).then(r => r.state, () => 'prompt') : Promise.resolve('prompt'); }
  catch (e) { return Promise.resolve('prompt'); }
}
function baseFlota() {
  const l = (V.datos && V.datos.equipos || []).filter(e => e.ubic && e.ubic.lat != null).map(e => ({ lat: +e.ubic.lat, lon: +e.ubic.lon }));
  if (!l.length) return null;
  let mejor = null;
  l.forEach(a => { const c = l.filter(b => distKm(a, b) <= .5); if (!mejor || c.length > mejor.length) mejor = c; });
  const lat = mejor.reduce((s, q) => s + q.lat, 0) / mejor.length, lon = mejor.reduce((s, q) => s + q.lon, 0) / mejor.length;
  return { lat, lon, nom: 'la base', modo: 'base', n: mejor.length };
}
async function rutaOrigen() {
  const m = rutaDesdeModo();
  if (m.startsWith('p:')) { const [la, lo] = m.slice(2).split(',').map(Number); if (isFinite(la) && isFinite(lo)) return { lat: la, lon: lo, nom: 'el punto que escogió', modo: 'punto' }; }
  if (m === 'yo' || (m === 'auto' && MAPA.yo && Date.now() - MAPA.yo.t < 120000) || (m === 'auto' && await permisoUbic() === 'granted')) {
    try { const y = await miUbicacion(); return { lat: y.lat, lon: y.lon, nom: 'su ubicación', modo: 'yo' }; }
    catch (e) { if (m === 'yo') { try { localStorage.setItem('rutaDesde', 'base'); } catch (x) { /* */ } } }
  }
  const b = baseFlota(); if (b) return b;
  throw new Error('No hay equipos con ubicación para usar como punto de salida: toque «Un punto del mapa».');
}
function rutaDesdeHtml(o) {
  const b = (k, t) => '<button type="button" data-desde="' + k + '" class="' + (o && o.modo === k ? 'on' : '') + '">' + t + '</button>';
  return '<span>Desde:</span>' + b('base', 'La base') + b('yo', 'Mi ubicación') + b('punto', MAPA.eligeDesde ? 'Toque el mapa…' : 'Un punto del mapa');
}
async function rutaDesdeElegir(k) {
  if (k === 'punto') { MAPA.eligeDesde = true; const d = $('mapa').querySelector('.mDesde'); d.innerHTML = rutaDesdeHtml({ modo: 'punto' }); avisoMapa('Toque en el mapa el punto de donde sale la ruta'); return; }
  MAPA.eligeDesde = false;
  try { localStorage.setItem('rutaDesde', k); } catch (e) { /* */ }
  const p = MAPA.rutaPedido; if (p) rutaTrazar([null].concat(p.dest), p.tit, p.destGoogle);
}
// paradas: [{lat, lon}, …]; si la primera es null, sale de rutaOrigen()
async function rutaTrazar(paradas, tit, destGoogle) {
  mapaPopCerrar();
  const conOrigen = !paradas[0];
  MAPA.rutaPedido = conOrigen ? { dest: paradas.slice(1), tit, destGoogle } : null;
  const titulo = o => o ? tit.replace(/^Desde su ubicación/, 'Desde ' + o.nom) : tit;
  if (!CFG.google) {   // sin clave de Google: la ruta se ve en la ventana gratuita de Google Maps, dentro del visor
    if (paradas.length === 2 && destGoogle) {
      try { const y = paradas[0] || await rutaOrigen(); abrirGoogle(Object.assign({}, destGoogle, { desde: { lat: y.lat, lon: y.lon } })); } catch (e) { avisoMapa(e.message); }
      return;
    }
    avisoMapa('Para trazar rutas por carretera en este mapa, escriba la clave de Google Maps en el programa (Visor › Clave de Google Maps).'); return;
  }
  rutaBarra('Calculando la ruta…');
  let o = null;
  try {
    if (conOrigen) { o = await rutaOrigen(); paradas = [{ lat: o.lat, lon: o.lon }].concat(paradas.slice(1));
      if (o.modo === 'base' && distKm(o, paradas[paradas.length - 1]) < .5) { rutaBarra('El destino está en la base: escoja abajo de dónde sale la ruta.', o); return; } }
    const r = await rutaGoogle(paradas);
    let linea = 0; for (let i = 1; i < paradas.length; i++) linea += distKm(paradas[i - 1], paradas[i]);
    MAPA.ruta = Object.assign(r, { tit: titulo(o), linea, paradas, dest: destGoogle || null, origen: o });
    mapaVerPuntos(r.pts); rutaBarra(); mapaDibujar();
  } catch (e) { rutaBarra(e.message, o || (conOrigen ? {} : null)); }
}
function rutaEquipo(id) {
  const e = (V.datos.equipos || []).find(x => x.id === id), u = e && e.ubic;
  if (!u || u.lat == null) return;
  const g = { id, lat: +u.lat, lon: +u.lon, z: 17, pin: true, tit: e.placa + (e.tipo ? ' · ' + e.tipo : ''), ubi: u.texto || '' };
  rutaTrazar([null, { lat: +u.lat, lon: +u.lon }], 'Desde su ubicación hasta ' + e.placa, g);
}
async function buscarLugar(q) {
  const ul = $('busR'); q = q.trim(); if (!q) return;
  if (!CFG.google) { ul.innerHTML = '<li class="nada">Para buscar direcciones y lugares, escriba la clave de Google Maps en el programa (Visor › Clave de Google Maps). Las placas y equipos se buscan en la barra de arriba.</li>'; return; }
  ul.innerHTML = '<li class="nada">Buscando…</li>';
  const n = TES * 2 ** MAPA.z, lon = MAPA.cx / n * 360 - 180, lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * MAPA.cy / n))) * 180 / Math.PI;
  try {
    const j = await googlePost('https://places.googleapis.com/v1/places:searchText', 'places.displayName,places.formattedAddress,places.location,places.viewport',
      { textQuery: q, languageCode: 'es', regionCode: 'CO', pageSize: 6, locationBias: { circle: { center: { latitude: +lat.toFixed(5), longitude: +lon.toFixed(5) }, radius: 50000 } } }, 'el buscador');
    MAPA.bus = (j.places || []).filter(c => c.location).slice(0, 6);
    ul.innerHTML = MAPA.bus.length ? MAPA.bus.map((c, i) => '<li><button type="button" data-bus="' + i + '"><b>' + esc((c.displayName && c.displayName.text) || c.formattedAddress || '') + '</b><span>' + esc(c.formattedAddress || '') + '</span></button></li>').join('') : '<li class="nada">No se encontró ese lugar.</li>';
  } catch (e) { ul.innerHTML = '<li class="nada">' + esc(e.message) + '</li>'; }
}
function lugarElegido(c) {
  const g = { lat: c.location.latitude, lon: c.location.longitude }, v = c.viewport;
  $('busR').innerHTML = '';
  if (v && v.low && v.high && Math.abs(v.high.longitude - v.low.longitude) > 0.002) mapaVerPuntos([{ lat: v.low.latitude, lon: v.low.longitude }, { lat: v.high.latitude, lon: v.high.longitude }]);
  else { MAPA.z = 16; MAPA.cx = mx(g.lon, 16); MAPA.cy = my(g.lat, 16); }
  MAPA.marca = g; mapaDibujar();
  puntoInfoLL(g, (c.displayName && c.displayName.text) || c.formattedAddress);
}
function quitarFoco() { if (MAPA.foco) { MAPA.foco = ''; if (MAPA.listo) mapaDibujar(); } }
function mapaPopCerrar() { const p = $('mapa') && $('mapa').querySelector('.mPop'); if (p && !p.hidden) p.hidden = true; }
/* uso diario (3.44.0): horas trabajadas (pesada) o km recorridos (transporte) por día, según el GPS */
const fmtD = n => n == null ? '—' : Number(n).toLocaleString('es-CO', { maximumFractionDigits: 1 });
const hoyCO = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
function diaCorto(f) {
  const d = new Date(f + 'T12:00:00');
  const t = d.toLocaleDateString('es-CO', { weekday: 'short', day: 'numeric', month: 'short' }).replace(/\./g, '').replace(/ de /g, ' ');
  return t.charAt(0).toUpperCase() + t.slice(1);
}
function menosDias(f, n) { const d = new Date(f + 'T12:00:00'); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10); }
function usoHtml(e) {
  const l = (e.uso || []).filter(d => d && d.f);
  // (3.46.0) lo que no tiene registro no se muestra: sin ningún día trabajado, no hay sección
  if (!l.some(d => !d.x && d.v > 0)) return '';
  const u = e.unidad === 'h' ? 'h' : 'km', hoy = hoyCO();
  const val = d => d.x ? null : d.v;
  const desde = n => l.filter(d => d.f >= menosDias(hoy, n - 1) && d.f <= hoy && !d.x);
  const sum = a => a.reduce((s, d) => s + (d.v || 0), 0);
  const dHoy = l.find(d => d.f === hoy), s7 = desde(7), s30 = desde(30);
  const prom = s30.length ? sum(s30) / s30.length : null;
  const ult = l.slice().reverse();
  const max = Math.max(1, ...ult.slice(0, 60).map(d => val(d) || 0));
  const fila2 = d => '<div class="r' + (d.x ? ' dud' : '') + '"><span class="d">' + esc(diaCorto(d.f)) + '</span><span class="bar"><i style="width:' +
    (d.x ? 0 : Math.max(val(d) > 0 ? 2 : 0, Math.round(100 * val(d) / max))) + '%"></i></span><span class="v">' +
    (d.x ? '<span title="El contador del GPS dio un salto que no es creíble: este día no se cuenta">—</span>' : esc(fmtD(d.v) + ' ' + u)) + '</span></div>';
  return '<div class="sec">' + (u === 'h' ? 'Horas trabajadas por día' : 'Kilómetros recorridos por día') + '</div>' +
    '<div class="uso-res"><div class="uso-c"><span>Hoy</span><b>' + (dHoy && !dHoy.x ? esc(fmtD(dHoy.v) + ' ' + u) : '—') + '</b></div>' +
    '<div class="uso-c"><span>Últimos 7 días</span><b>' + esc(fmtD(sum(s7)) + ' ' + u) + '</b></div>' +
    '<div class="uso-c"><span>Promedio por día</span><b>' + (prom == null ? '—' : esc(fmtD(prom) + ' ' + u)) + '</b><small>30 días</small></div></div>' +
    '<div class="uso-l" id="usoLista">' + ult.map((d, i) => i < 14 ? fila2(d) : fila2(d).replace('<div class="r', '<div hidden class="r')).join('') + '</div>' +
    (ult.length > 14 ? '<button type="button" class="uso-mas">Ver los ' + ult.length + ' días registrados</button>' : '') +
    (l.length < 2 ? '<div class="uso-nota"><b>El registro empezó ' + esc(fmtF(l[0].f)) + '.</b> Cada día se anota la primera y la última lectura del GPS; el valor de un día se completa cuando el equipo trabaja y el GPS reporta.</div>' : '') +
    '<div class="uso-nota">Según ' + (u === 'h' ? 'el horómetro' : 'el odómetro') + ' del GPS: última lectura del día menos la del cierre del día anterior. Se guardan ' + '120 días.</div>';
}
/* (3.49.1) datos de Caterpillar VisionLink en la ficha: combustible, DEF, motor, uso de la semana, consumo y fallas */
function catFichaHtml(e) {
  const c = e.cat; if (!c) return '';
  const E = s => String(s == null ? '' : s).replace(/[&<>"']/g, x => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[x]));
  const N = (n, d) => Number(n).toLocaleString('es-CO', { maximumFractionDigits: d == null ? 1 : d });
  const H = f => { if (!f) return '—'; const t = new Date(f); return isNaN(t) ? '—' : t.toLocaleString('es-CO', { timeZone: 'America/Bogota', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).replace(/\./g, ''); };
  const D = f => { const t = new Date(f + 'T12:00:00'); const s = t.toLocaleDateString('es-CO', { weekday: 'short', day: 'numeric' }).replace(/\./g, ''); return s.charAt(0).toUpperCase() + s.slice(1); };
  const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
  const medidor = (p, txt, col) => '<div class="cat-m"><svg viewBox="0 0 120 70" aria-hidden="true"><path d="M10 62a50 50 0 0 1 100 0" class="cat-arco"/>' +
    (p == null ? '' : '<path d="M10 62a50 50 0 0 1 100 0" class="cat-arco v" style="stroke:' + col + ';stroke-dasharray:' + (157 * Math.max(0, Math.min(100, p)) / 100).toFixed(1) + ' 999"/>') +
    '<text x="60" y="58" text-anchor="middle">' + (p == null ? '—' : N(p, 0) + ' %') + '</text></svg><b>' + txt + '</b></div>';
  // días: horas del día = último contador del día menos el cierre del día anterior
  const ds = (c.dias || []).slice().sort((a, b) => a.f < b.f ? -1 : 1), dias = [];
  for (let i = 0; i < ds.length; i++) {
    const a = ds[i], p = i ? ds[i - 1] : null, b = (x0, x1, px) => Math.max(0, x1 - (px != null && px > 0 && px <= x1 ? px : x0));
    dias.push({ f: a.f, h: b(a.h0 || 0, a.h1 || 0, p && p.h1), r: b(a.r0 || 0, a.r1 || 0, p && p.r1), c: b(a.c0 || 0, a.c1 || 0, p && p.c1) });
  }
  const sem = []; for (let k = 6; k >= 0; k--) { const t = new Date(hoy + 'T12:00:00'); t.setDate(t.getDate() - k); const f = t.toISOString().slice(0, 10); sem.push(dias.find(d => d.f === f) || { f, h: 0, r: 0, c: 0 }); }
  const th = sem.reduce((s, d) => s + d.h, 0), tr = sem.reduce((s, d) => s + Math.min(d.r, d.h), 0), tc = sem.reduce((s, d) => s + d.c, 0);
  const mx = Math.max(0.1, ...sem.map(d => d.h));
  let h = '<div class="sec cat-tit">Caterpillar VisionLink</div><div class="cat">';
  h += '<div class="cat-top"><span>' + E(c.serie || '') + (c.modelo ? ' · ' + E(c.modelo) : '') + '</span><span>Último reporte: <b>' + E(H(c.fecha)) + '</b>' +
    (c.motor != null ? ' · motor <b class="' + (c.motor ? 'cat-on' : '') + '">' + (c.motor ? 'encendido' : 'apagado') + '</b>' : '') + '</span></div>';
  if (c.comb != null || c.def != null || c.c24 != null || tc > 0) {
    h += '<div class="cat-caja"><div class="cat-meds">' + medidor(c.comb, "Combustible", '#f2c94c') + medidor(c.def, 'DEF', '#3b82f6') + '</div><div class="cat-cons">' +
      (tc > 0 ? '<div><b>' + N(tc, 0) + ' L</b><span>Combustible, últimos 7 días</span></div>' : (c.c24 != null ? '<div><b>' + N(c.c24, 0) + ' L</b><span>Combustible, últimas 24 h</span></div>' : '')) +
      (tc > 0 && th > 0 ? '<div><b>' + N(tc / th) + ' L/h</b><span>Consumo por hora</span></div>' : '') + '</div></div>' +
      (c.combF ? '<div class="cat-nota">Nivel de combustible del ' + E(H(c.combF)) + '.</div>' : '');
  }
  if (dias.length) {
    h += '<div class="cat-caja"><div class="cat-uso"><b>' + N(th) + ' h</b> en 7 días' + (th > 0 ? ' · <i class="cat-pt r"></i>' + N(100 * tr / th, 0) + ' % ralentí · <i class="cat-pt t"></i>' + N(100 * (th - tr) / th, 0) + ' % trabajo' : '') + '</div><div class="cat-bars">' +
      sem.map(d => { const t = Math.max(0, d.h - Math.min(d.r, d.h)), r = Math.min(d.r, d.h); return '<div class="cat-b"><small>' + (d.h > 0 ? N(d.h) : '0') + '</small><span><i class="r" style="height:' + (100 * r / mx).toFixed(1) + '%"></i><i class="t" style="height:' + (100 * t / mx).toFixed(1) + '%"></i></span><em>' + E(D(d.f)) + '</em></div>'; }).join('') +
      '</div></div>';
  }
  const fa = c.fallas || [];
  h += '<div class="cat-caja"><div class="cat-uso"><b>Códigos de falla</b> · últimos 7 días</div>' + (fa.length ? fa.map(f => '<div class="cat-falla ' + (/high|alta|3/i.test(f.s || '') ? 'g' : /medium|media|2/i.test(f.s || '') ? 'm' : 'b') + '"><b>' + E(f.c || '') + '</b> ' + E(f.d || '') + '<small>' + E(H(f.f)) + (f.s ? ' · ' + E(f.s) : '') + '</small></div>').join('') : '<div class="cat-nota">Sin códigos de falla reportados.</div>') + '</div>';
  return h + '<div class="cat-nota">Datos de la máquina (Product Link) leídos de Caterpillar VisionLink.</div></div>';
}
/* mantenimientos ejecutados (3.44.0): MM-F-33 y secciones de la bitácora MM-F-04, con el documento para abrirlo */
const MIME = { docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pdf: 'application/pdf' };
const DOCS = new Map();
function docBlob(archivo, nombre) {
  const ext = ((nombre || '').split('.').pop() || '').toLowerCase();
  if (!DOCS.has(archivo)) {
    const p = (async () => { const blob = new Blob([await descifrarBytes(await bajar(archivo), V.llave)], { type: MIME[ext] || 'application/octet-stream' }); return { blob, url: URL.createObjectURL(blob) }; })();
    DOCS.set(archivo, p); p.catch(() => DOCS.delete(archivo));
  }
  return DOCS.get(archivo);
}
async function abrirDoc(boton) {
  const archivo = boton.dataset.doc, nombre = boton.dataset.nom || 'documento';
  const txt = boton.textContent; boton.disabled = true; boton.textContent = 'Abriendo…';
  try {
    const { url } = await docBlob(archivo, nombre);
    const a = document.createElement('a'); a.href = url; a.download = nombre; a.rel = 'noopener';
    document.body.appendChild(a); a.click(); a.remove();
  } catch (err) {
    let m = boton.parentNode.querySelector('.hm-err');
    if (!m) { m = document.createElement('div'); m.className = 'hm-err'; boton.insertAdjacentElement('afterend', m); }
    m.textContent = 'No se pudo abrir el documento: ' + (err && err.message || err);
  }
  boton.disabled = false; boton.textContent = txt;
}
/* mantenimientos ejecutados (3.45.1): mosaicos compactos; al tocar uno, el formato se abre en otra ventana de la
   misma página (encima de la ficha). No se descarga nada. */
const ICO_HM = {
  mm33: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="3.5" width="14" height="17" rx="2"/><path d="M8.5 8.5l1.2 1.2 2.3-2.3M13.5 8.5H16M8.5 13l1.2 1.2 2.3-2.3M13.5 13H16M8.5 17.2h7.5"/></svg>',
  mm04: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3.5h10.5a2 2 0 0 1 2 2V20.5H8a2 2 0 0 1-2-2z"/><path d="M6 18.5a2 2 0 0 1 2-2h10.5"/><path d="M14.4 7.2a2.2 2.2 0 0 0-2.9 2.8l-2.3 2.3.9.9 2.3-2.3a2.2 2.2 0 0 0 2.8-2.9l-1.2 1.2-1-.3-.3-1z"/></svg>',
  pdf: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M7 3.5h7l4.5 4.5v12.5H7z"/><path d="M14 3.5V8h4.5"/><path d="M9.3 16.8v-3.6h1.1a1.1 1.1 0 0 1 0 2.2H9.3M13.2 16.8v-3.6h.8a1.8 1.8 0 0 1 0 3.6zM16.6 13.2h-1.4v3.6M15.2 15h1.2"/></svg>',
  hse: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8.5a2 2 0 0 1 2-2h2l1.4-2h5.2l1.4 2h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><circle cx="12" cy="12.8" r="3.3"/></svg>',
};
function histHtml(e) {
  const l = e.histMto || [];
  if (!l.length) return ''; // (3.46.0) sin mantenimientos registrados, la sección no aparece
  // (3.51.8) la bitácora MM-F-04 es un solo archivo con una sección por mantenimiento: una sola tarjeta (la más
  // reciente) que dice cuántos registros tiene, en vez de una tarjeta por sección que abrían el mismo PDF
  const nBit = l.filter(m => m.fuente === 'MM-F-04').length;
  let bitYa = false;
  return '<div class="sec" id="secHist">Mantenimientos ejecutados</div><div class="hm-g">' + l.map((m, i) => {
    const t = m.fuente === 'HSE-F-02' ? 'hse' : m.ver && m.ver.tipo === 'pdf' ? 'pdf' : (m.fuente === 'MM-F-33' ? 'mm33' : 'mm04');
    if (m.fuente === 'MM-F-04') { if (bitYa) return ''; bitYa = true; }
    const sub = m.fuente === 'MM-F-04' && nBit > 1 ? 'MM-F-04 · ' + nBit + ' registros' : m.fuente;
    return '<button type="button" class="hm-tile ' + t + '" data-ver="' + i + '" aria-label="' + esc(FMT.rotulo(m).texto + ' del ' + FMT.fecha(m.fecha) + (sub !== m.fuente ? ', ' + nBit + ' registros' : '')) + '">' +
      '<span class="ico">' + ICO_HM[t] + '</span><b>' + esc(FMT.fecha(m.fecha)) + '</b><small>' + esc(sub) + '</small></button>';
  }).join('') + '</div>';
}
// ---- certificados y grúa (3.46.0)
const ICO_CERT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l7 3v5.5c0 4.3-3 7.6-7 9.5-4-1.9-7-5.2-7-9.5V6z"/><path d="M8.8 12.2l2.2 2.2 4.4-4.6"/></svg>';
function textoGrua(g) {
  if (g.faltan == null) return 'Grúa: sin lectura del horómetro';
  return 'Grúa: ' + (g.faltan < 0 ? 'mantenimiento pasado por ' + fmtN(-g.faltan) + ' h' : g.faltan === 0 ? 'le toca el mantenimiento' : 'faltan ' + fmtN(g.faltan) + ' h para el mantenimiento') + (g.prox != null ? ' de ' + fmtN(g.prox) + ' h' : '');
}
function diasHasta(f) { const t = Date.parse(f + 'T00:00:00'); if (isNaN(t)) return null; const h = new Date(); h.setHours(0, 0, 0, 0); return Math.round((t - h) / 864e5); }
function estadoVence(f) {
  const n = diasHasta(f); if (n == null) return 'gris';
  const u = (V.datos && V.datos.umbrales) || {};
  return n < (u.docRojo ?? 7) ? 'rojo' : n < (u.docAmarillo ?? 30) ? 'amarillo' : 'verde';
}
function textoVence(f) {
  const n = diasHasta(f); if (n == null) return 'sin fecha de vencimiento';
  return 'vence ' + fmtF(f) + ' · ' + (n < 0 ? 'vencido hace ' + (-n) + ' días' : n === 0 ? 'hoy' : 'faltan ' + n + ' días');
}
function gruaHtml(e) {
  const g = e.grua; if (!g || (g.lectura == null && g.ult == null && g.prox == null && !g.doc)) return '';
  let h = '<div class="sec">Grúa (brazo hidráulico) · mantenimiento</div><table class="dt">' +
    (g.faltan != null ? fila('Estado', '<i class="pt ' + esc(g.estado) + '"></i> ' + esc(textoGrua(g))) : '') +
    fila('Horómetro de la grúa', g.lectura != null ? esc(fmtN(g.lectura) + ' h') + (g.lecturaFecha ? ' · ' + esc(fmtF(g.lecturaFecha)) : '') + (g.lecturaVieja ? ' <b>(lectura vieja)</b>' : '') : '') +
    fila('Último mantenimiento', g.ult != null ? esc(fmtN(g.ult) + ' h') + (g.ultFecha ? ' · ' + esc(fmtF(g.ultFecha)) : '') : '') +
    fila('Próximo mantenimiento', g.prox != null ? esc(fmtN(g.prox) + ' h') : '') + '</table>';
  if (g.nota) h += '<div class="uso-nota">' + esc(g.nota) + '</div>';
  if (g.doc) h += '<div class="hm-g"><button type="button" class="hm-tile pdf" data-gdoc="1" aria-label="Informe del último mantenimiento de la grúa"><span class="ico">' + ICO_HM.pdf + '</span><b>' + esc(fmtF(g.ultFecha) || 'Informe') + '</b><small>Informe</small></button></div>';
  return h;
}
function certsHtml(e) {
  // (3.46.0) solo los certificados con algo registrado (una fecha o un PDF)
  const l = (e.certs || []).map((c, ci) => Object.assign({}, c, { ci, docs: (c.docs || []).map((d, di) => Object.assign({ di }, d)).filter(d => d.vence || d.emitido || d.doc) })).filter(c => c.docs.length);
  if (!l.length) return '';
  return '<div class="sec" id="secCert">Certificados</div>' + l.map((c, ci) => {
    const est = c.vence ? estadoVence(c.vence) : 'gris';
    return '<div class="ct"><div class="ct-h"><i class="pt ' + est + '"></i><b>' + esc(c.nombre) + '</b><small>' + esc(c.vence ? textoVence(c.vence) : 'sin fecha de vencimiento') + '</small></div>' +
      '<div class="ct-g">' + c.docs.map((d, di) => {
        const ed = d.vence ? estadoVence(d.vence) : 'gris';
        return '<button type="button" class="ct-d' + (d.doc ? '' : ' sin') + '"' + (d.doc ? ' data-cert="' + c.ci + '.' + d.di + '"' : ' disabled') + '>' +
          '<span class="ico">' + ICO_CERT + '</span><span class="tx"><b>' + esc(d.nombre) + '</b><small>' + esc([d.entidad, d.numero].filter(Boolean).join(' · ')) + '</small>' +
          '<span class="vc ' + ed + '">' + esc(d.vence ? textoVence(d.vence) : (d.emitido ? 'emitido ' + fmtF(d.emitido) + ' · sin vencimiento' : 'sin fecha')) + '</span></span></button>';
      }).join('') + '</div></div>';
  }).join('');
}
async function verArchivo(titulo, doc, nom, desde) {
  VER = { archivo: doc };
  $('vTit').textContent = titulo;
  const c = $('vCuerpo'); c.scrollTop = 0;
  abrirVentana($('formato'), desde);
  try { await verPDF(c, doc, nom, ''); }
  catch (err) { if (VER && VER.archivo === doc) c.innerHTML = '<div class="pdfv-aviso">No se pudo mostrar el archivo (' + esc(err && err.message || String(err)) + ').</div>'; }
}
let VER = null, FICHA_ID = ''; // formato abierto: {e, m}
/* el archivo mismo (PDF; los de Word y Excel ya vienen pasados a PDF desde el programa), página por página, como la
   vista previa del correo. pdf.js va en la carpeta pdfjs/ del visor (licencia Apache 2.0). */
let PDFJS = null;
function cargarPdfJs() {
  if (!PDFJS) {
    PDFJS = import('./pdfjs/pdf.min.js').then(m => { m.GlobalWorkerOptions.workerSrc = './pdfjs/pdf.worker.min.js'; return m; });
    PDFJS.catch(() => { PDFJS = null; });
  }
  return PDFJS;
}
async function verPDF(c, archivo, nombre, buscarFecha) {
  c.innerHTML = '<div class="pdfv"><div class="pdfv-bar"><span class="pdfv-n">Abriendo ' + esc(nombre || 'el archivo') + '…</span><span class="pdfv-z"><button type="button" data-zoom="-1" aria-label="Alejar">−</button><button type="button" data-zoom="1" aria-label="Acercar">+</button></span></div><div class="pdfv-p"><div class="pdfv-h pdfv-esp" style="aspect-ratio:8.5/11"></div></div></div>';
  const [pdfjs, d] = await Promise.all([cargarPdfJs(), docBlob(archivo, nombre)]);
  const datos = new Uint8Array(await d.blob.arrayBuffer());
  const doc = await pdfjs.getDocument({ data: datos, isEvalSupported: false, wasmUrl: './pdfjs/wasm/', useSystemFonts: true }).promise;
  if (!c.isConnected) return;
  const cont = c.querySelector('.pdfv-p');
  c.querySelector('.pdfv-n').textContent = (nombre ? nombre + ' · ' : '') + doc.numPages + (doc.numPages === 1 ? ' página' : ' páginas');
  // (3.45.6) las hojas se ponen de una vez con el tamaño de la primera página; cada una se carga al acercarse a la vista
  const p1 = await doc.getPage(1), v1 = p1.getViewport({ scale: 1 });
  cont.replaceChildren();
  const hojas = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const h = document.createElement('div');
    h.className = 'pdfv-h'; h.style.aspectRatio = v1.width + ' / ' + v1.height; h.dataset.n = n;
    cont.appendChild(h);
    hojas.push({ n, h, pg: n === 1 ? p1 : null, gen: -1, pintando: false });
  }
  let zoom = 1, gen = 0;
  // nitidez: se dibuja con los píxeles reales de la pantalla (hasta 3×) por el zoom, sin pasar de ~12 millones de píxeles
  const pintar = async x => {
    if (x.gen === gen || x.pintando) return;
    x.pintando = true;
    const g = gen;
    try {
      if (!x.pg) x.pg = await doc.getPage(x.n);
      const vp = x.pg.getViewport({ scale: 1 });
      if (x.n > 1) x.h.style.aspectRatio = vp.width + ' / ' + vp.height;
      const ancho = x.h.clientWidth || cont.clientWidth || 360;
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      let e = (ancho * dpr) / vp.width;
      e = Math.min(e, Math.sqrt(12e6 / (vp.width * vp.height)));
      const v = x.pg.getViewport({ scale: e });
      const cv = document.createElement('canvas');
      cv.width = Math.floor(v.width); cv.height = Math.floor(v.height);
      await x.pg.render({ canvasContext: cv.getContext('2d', { alpha: false }), viewport: v }).promise;
      const viejo = x.h.querySelector('canvas');
      x.h.replaceChildren(cv);
      if (viejo) { viejo.width = 0; viejo.height = 0; } // libera la memoria (Safari tiene un límite)
      x.gen = g;
    } catch (err) { /* se vuelve a intentar al volver a la vista */ }
    x.pintando = false;
    if (x.gen !== gen && x.visible) pintar(x);
  };
  const obs = new IntersectionObserver(ents => ents.forEach(en => {
    const x = hojas.find(y => y.h === en.target); if (!x) return;
    x.visible = en.isIntersecting;
    if (en.isIntersecting) pintar(x);
  }), { root: c, rootMargin: '500px 0px' });
  hojas.forEach(x => obs.observe(x.h));
  // acercar: botones, doble toque y pellizco con dos dedos (la hoja se vuelve a dibujar nítida al soltar)
  const aplicarZoom = (z, cx, cy) => {
    z = Math.max(1, Math.min(4, z));
    if (Math.abs(z - zoom) < 0.01) { cont.style.transform = ''; return; }
    const r = c.getBoundingClientRect();
    const px = (cx == null ? r.width / 2 : cx - r.left), py = (cy == null ? r.height / 2 : cy - r.top);
    const fx = (c.scrollLeft + px) / zoom, fy = (c.scrollTop + py) / zoom;
    const altoAntes = cont.scrollHeight / zoom;
    cont.style.transform = '';
    cont.style.width = (z * 100) + '%';
    const k = cont.scrollHeight / altoAntes; // cuánto creció de verdad
    c.scrollLeft = fx * z - px; c.scrollTop = fy * k - py;
    zoom = z; gen++;
    hojas.forEach(x => { if (x.visible) pintar(x); });
  };
  c.querySelector('.pdfv-z').addEventListener('click', ev => {
    const b = ev.target.closest('[data-zoom]'); if (!b) return;
    aplicarZoom(zoom * (+b.dataset.zoom > 0 ? 1.5 : 1 / 1.5));
  });
  let toque = 0;
  cont.addEventListener('click', ev => {
    const t = Date.now();
    if (t - toque < 320) { aplicarZoom(zoom > 1.2 ? 1 : 2.2, ev.clientX, ev.clientY); toque = 0; } else toque = t;
  });
  let pellizco = null;
  const dos = t => ({ d: Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY), x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 });
  cont.addEventListener('touchstart', ev => {
    if (ev.touches.length !== 2) return;
    const m = dos(ev.touches); pellizco = { d0: m.d, m, f: 1 };
    const r = cont.getBoundingClientRect(); cont.style.transformOrigin = (m.x - r.left) + 'px ' + (m.y - r.top) + 'px';
  }, { passive: true });
  cont.addEventListener('touchmove', ev => {
    if (!pellizco || ev.touches.length !== 2) return;
    ev.preventDefault();
    pellizco.f = Math.max(1 / zoom, Math.min(4 / zoom, dos(ev.touches).d / pellizco.d0));
    cont.style.transform = 'scale(' + pellizco.f + ')';
  }, { passive: false });
  const soltar = ev => { if (pellizco && ev.touches.length < 2) { const p = pellizco; pellizco = null; aplicarZoom(zoom * p.f, p.m.x, p.m.y); } };
  cont.addEventListener('touchend', soltar); cont.addEventListener('touchcancel', soltar);
  // al girar el teléfono o cambiar el tamaño de la ventana, se vuelve a dibujar con la nueva medida
  let tRs = 0;
  const rs = () => { if (!c.isConnected || !c.contains(cont)) { window.removeEventListener('resize', rs); return; } clearTimeout(tRs); tRs = setTimeout(() => { gen++; hojas.forEach(x => { if (x.visible) pintar(x); }); }, 250); };
  window.addEventListener('resize', rs);
  // en el iPhone, que el pellizco no agrande toda la página (lo maneja el visor)
  c.addEventListener('gesturestart', ev => ev.preventDefault());
  // en la bitácora completa, ir a la página de la fecha del mantenimiento
  if (buscarFecha) {
    const [a, m2, dd] = buscarFecha.split('-');
    const fs = [dd + '/' + m2 + '/' + a, (+dd) + '/' + (+m2) + '/' + a];
    for (const x of hojas) {
      try {
        if (!x.pg) x.pg = await doc.getPage(x.n);
        const t = (await x.pg.getTextContent()).items.map(it => it.str).join(' ');
        if (fs.some(f => t.includes(f))) { if (VER && c.isConnected && x.n > 1) c.scrollTop = Math.max(0, x.h.offsetTop - 56); break; }
      } catch (e) { break; }
    }
  }
  return doc.numPages;
}
async function verMto(e, i) {
  const m = (e.histMto || [])[i]; if (!m) return;
  VER = { e, m };
  const tipo = m.ver && m.ver.tipo;
  const nBit = (e.histMto || []).filter(x => x.fuente === 'MM-F-04').length;
  $('vTit').textContent = (m.fuente === 'MM-F-04' ? 'Bitácora MM-F-04' + (nBit > 1 ? ' · ' + nBit + ' registros' : '') : m.fuente === 'HSE-F-02' ? 'Registro fotográfico' : 'MM-F-33') + ' · ' + FMT.fecha(m.fecha);
  const c = $('vCuerpo');
  c.scrollTop = 0;
  const d = $('formato');
  abrirVentana(d, document.querySelector('#fCuerpo .hm-tile[data-ver="' + i + '"]'));
  const pdf = tipo === 'mm04' ? (e.bitacora && e.bitacora.doc ? { doc: e.bitacora.doc, nom: (e.bitacora.docNom || 'bitacora').replace(/\.\w+$/, '') + '.pdf' } : null)
    : (m.doc ? { doc: m.doc, nom: (m.docNom || 'formato').replace(/\.\w+$/, '') + '.pdf' } : null);
  const resumen = aviso => {
    c.innerHTML = (aviso ? '<div class="pdfv-aviso">' + esc(aviso) + '</div>' : '') + FMT.html(m, V.datos.mm33, {});
    c.querySelectorAll('img[data-foto]').forEach(img => fotoGrande(img.dataset.foto).then(u => { img.src = u; }).catch(() => { img.alt = 'No se pudo cargar la foto'; }));
  };
  if (!pdf) {
    resumen(tipo === 'pdf' || tipo === 'doc' || tipo === 'hse' ? 'El archivo todavía no está publicado: el programa lo está pasando a PDF o subiendo. Vuelva a mirar en unos minutos.' : 'El archivo original se está preparando en el computador de la oficina; mientras tanto, este es su contenido.');
    return;
  }
  try { await verPDF(c, pdf.doc, pdf.nom, ''); }   // (3.51.8) la bitácora completa, desde el principio
  catch (err) { if (VER && VER.m === m) resumen('No se pudo mostrar el archivo (' + (err && err.message || err) + '); este es su contenido.'); }
}
function cerrarFormato() { VER = null; cerrarVentana($('formato')); }
/* ventanas como en el iPhone: en el teléfono suben desde abajo como una hoja y la página de atrás se achica un poco;
   en el computador crecen desde la tarjeta del equipo tocada y vuelven a ella al cerrarse (3.45.6) */
const MOVIL = () => window.matchMedia('(max-width:700px)').matches;
const SIN_MOV = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
function abrirVentana(d, desde) {
  if (d.open) return;
  d.classList.remove('saliendo');
  d.classList.toggle('hoja', MOVIL());
  if (d.showModal) d.showModal(); else d.setAttribute('open', '');
  if (!MOVIL() && desde) {
    const r = d.getBoundingClientRect(), c = desde.getBoundingClientRect();
    d.style.transformOrigin = Math.round(c.left + c.width / 2 - r.left) + 'px ' + Math.round(c.top + c.height / 2 - r.top) + 'px';
  } else d.style.transformOrigin = '';
  if (MOVIL() && d.id === 'ficha') document.body.style.transformOrigin = '50% ' + Math.round((window.scrollY || 0) + window.innerHeight / 2) + 'px'; // se achica alrededor de lo que se ve
  if (MOVIL() && d.id === 'ficha') document.documentElement.style.setProperty('--yAtras', Math.round(window.scrollY || 0) + 'px');   // (3.51.3) la barra fija se encoge con la página
  document.documentElement.classList.toggle('atras', MOVIL() && d.id === 'ficha');
}
function cerrarVentana(d, luego) {
  if (!d.open) { if (luego) luego(); return; }
  const fin = () => {
    if (!d.classList.contains('saliendo')) return;
    d.classList.remove('saliendo');
    if (d.close) d.close(); else d.removeAttribute('open');
    if (luego) luego();
  };
  if (d.id === 'ficha') document.documentElement.classList.remove('atras');
  if (SIN_MOV()) { d.classList.add('saliendo'); fin(); return; }
  d.classList.add('saliendo');
  d.addEventListener('animationend', function f(ev) { if (ev.target === d) { d.removeEventListener('animationend', f); fin(); } });
  setTimeout(fin, 600); // por si el navegador no avisa el fin de la animación
}
function fila(k, v) { return v === '' || v == null ? '' : '<tr><td>' + esc(k) + '</td><td>' + v + '</td></tr>'; }
function abrirFicha(id) {
  const e = V.datos.equipos.find(x => x.id === id); if (!e) return;
  const u = e.unidad === 'h' ? 'h' : 'km';
  $('fTit').textContent = e.placa; FICHA_ID = e.id;
  let h = '<div class="img">' + imagenEq(e) + '</div>';
  h += '<table class="dt">' + fila('Tipo', esc(e.tipo)) + fila('Marca y modelo', esc([e.marca, e.modelo].filter(Boolean).join(' '))) + fila('Año', esc(e.anio)) +
    fila('Serie', esc(e.serie)) + fila('Registro', esc(e.registro)) + fila('Base', esc(e.base)) + fila('Situación', esc(SIT_TXT[e.situacion] || e.situacion)) + '</table>';
  const filasMto = (e.mtoOculto || !textoMto(e) ? '' : fila('Estado', '<i class="pt ' + esc(e.mto) + '"></i> ' + esc(textoMto(e)))) +
    fila('Lectura', e.lectura != null ? esc(fmtN(e.lectura) + ' ' + u) + (e.lecturaFecha ? ' · ' + esc(fmtF(e.lecturaFecha)) : '') + (e.lecturaGps ? (e.lecturaFuente === 'caterpillar' ? ' · Caterpillar' : ' · GPS') : '') + (e.lecturaVieja ? ' <b>(lectura vieja)</b>' : '') : '') +
    fila('Último mantenimiento', e.ultMto != null ? esc(fmtN(e.ultMto) + ' ' + u) + (e.ultMtoFecha ? ' · ' + esc(fmtF(e.ultMtoFecha)) : '') : '') +
    fila('Próximo mantenimiento', e.proxMto != null ? esc(fmtN(e.proxMto) + ' ' + u) + (e.proxCalculado ? ' (calculado)' : '') : '') +
    fila('Fecha estimada', esc(fmtF(e.estimadoFecha))) + fila('Último PM', esc(e.ultPm)) + fila('Próximo PM', esc(e.proxPm));
  if (filasMto) h += '<div class="sec">Mantenimiento</div><table class="dt">' + filasMto + '</table>';
  if (e.situacion === 'operativo') h += gruaHtml(e);
  if (e.revisar) h += '<div class="aviso av" style="margin-top:8px">' + esc(e.revisar) + '</div>';
  h += usoHtml(e);
  h += catFichaHtml(e);
  h += histHtml(e);
  const docsF = (e.docs || []).filter(d => d.vence); // (3.46.0) solo los que tienen fecha
  if (docsF.length) {
    h += '<div class="sec">Documentos</div><table class="dt">' + docsF.map(d => fila(d.nombre, '<i class="pt ' + esc(d.estado) + '"></i> ' + (d.vence ? esc(fmtF(d.vence)) : 'sin fecha') +
      (d.dias != null ? ' · ' + (d.dias < 0 ? 'vencido hace ' + (-d.dias) + ' días' : 'faltan ' + d.dias + ' días') : ''))).join('') + '</table>';
  }
  h += certsHtml(e);
  if (e.ubic || e.ubicManual) {
    const ub = e.ubic || {};
    h += '<div class="sec">Ubicación</div><table class="dt">' + fila('Lugar', esc(ub.texto || e.ubicManual)) +
      fila('Reportada', esc(fmtFH(ub.fecha)) + (horasDe(ub) != null ? ' (' + esc(hace(horasDe(ub))) + ')' : '')) +
      fila('Fuente', esc({ api: 'GPS (consulta directa)', hoja: 'GPS (hoja del libro)', libro: 'Libro de control', manual: 'Escrita a mano' }[ub.fuente] || ub.fuente || '')) +
      fila('Velocidad', ub.velocidad != null ? esc(fmtN(ub.velocidad) + ' km/h') : '') +
      fila('Encendido', ub.ignicion != null ? (ub.ignicion ? 'Encendido' : 'Apagado') : '') +
      fila('Odómetro GPS', ub.odometro != null && !(e.lecturaGps && e.unidad === 'km') ? esc(fmtN(ub.odometro) + ' km') : '') +
      fila('Horómetro GPS', ub.horometro != null && !(e.lecturaGps && e.unidad === 'h') ? esc(fmtN(ub.horometro) + ' h') : '') +
      fila('Último evento', esc(ub.evento)) + '</table>';
    // (3.56.1) «Ver en el mapa» abre el mapa del propio visor, centrado en el equipo (ya no lleva a Google Maps)
    if (ub.lat != null && ub.lon != null) h += '<div class="fMapaB"><button type="button" class="mapa" data-vermapa="' + esc(e.id) + '">Ver en el mapa</button><button type="button" class="mapa" data-llegar="' + esc(e.id) + '">Cómo llegar</button></div>';
  }
  if (e.notas) h += '<div class="sec">Notas</div><div style="white-space:pre-wrap">' + esc(e.notas) + '</div>';
  $('fCuerpo').innerHTML = h;
  $('fCuerpo').scrollTop = 0;
  cargarGrandes($('fCuerpo'));
  const grande = V.datos.grandes && V.datos.grandes[e.id];
  if (grande) {
    // (3.47.4) nunca borrosa: si ya está bajada se pone de una; si no, la miniatura queda invisible (guarda el tamaño)
    // mientras llega la foto nítida, y entra con un fundido; si la foto grande falla, se ve la miniatura
    const img = $('fCuerpo').querySelector('.img img');
    if (img && LISTAS.has(grande)) { img.src = LISTAS.get(grande); img.alt = 'Foto de ' + e.placa; img.removeAttribute('loading'); }
    else {
      if (img) { img.classList.add('esperando'); img.alt = 'Cargando la foto…'; img.parentNode.classList.add('cargando'); }
      fotoGrande(grande).then(u => { const i = $('fCuerpo').querySelector('.img img'); if (i && $('fTit').textContent === e.placa) { i.src = u; i.alt = 'Foto de ' + e.placa; i.classList.remove('esperando'); i.parentNode.classList.remove('cargando'); } })
        .catch(() => { const i = $('fCuerpo').querySelector('.img img'); if (i) { i.classList.remove('esperando'); i.parentNode.classList.remove('cargando'); } });
    }
  }
  const dlg = $('ficha');
  if (dlg.open) return; // ya abierta (al volver de un formato)
  abrirVentana(dlg, document.querySelector('#lista [data-id="' + CSS.escape(id) + '"]'));
  // (3.45.6) se adelanta la carga del lector de PDF para que el formato abra rápido
  setTimeout(() => { if (e.histMto && e.histMto.length) cargarPdfJs(); }, 700);
}

// ------------------------------------------------------------------ (3.57.4) título de la barra con máquina de escribir
// Al desplazar la lista hacia arriba, «Control de equipos» se borra de derecha a izquierda y la línea de lectura se
// desvanece: queda solo el logo. Al volver arriba del todo, el título se escribe letra por letra con un cursor y después
// aparece la línea de lectura.
const TIT = { t: 0, txt: 'Control de equipos' };
function tituloEscribir(mostrar) {
  const b = document.querySelector('header.top .tit b'), h = document.querySelector('header.top'); if (!b || !h) return;
  let tx = b.querySelector('.tx');
  if (!tx) { b.innerHTML = '<span class="tx"></span><span class="car" aria-hidden="true"></span>'; tx = b.querySelector('.tx'); tx.textContent = TIT.txt; b.setAttribute('aria-label', TIT.txt); }
  clearInterval(TIT.t);
  const quieto = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!mostrar) {
    h.classList.add('sinTit'); h.classList.remove('esc');
    if (quieto) { tx.textContent = ''; return; }
    let n = tx.textContent.length;
    TIT.t = setInterval(() => { n = Math.max(0, n - 2); tx.textContent = TIT.txt.slice(0, n); if (!n) clearInterval(TIT.t); }, 16);
  } else {
    if (quieto) { tx.textContent = TIT.txt; h.classList.remove('sinTit', 'esc'); return; }
    let n = tx.textContent.length; h.classList.add('esc'); h.classList.remove('sinTit');
    TIT.t = setInterval(() => { n++; tx.textContent = TIT.txt.slice(0, n); if (n >= TIT.txt.length) { clearInterval(TIT.t); setTimeout(() => { if (tx.textContent === TIT.txt) h.classList.remove('esc'); }, 450); } }, 38);
  }
}

// ------------------------------------------------------------------ (3.57.8) barra de progreso bajo la barra
// Avanza mientras se actualiza (con el gesto o con el botón), sin llegar al final hasta que terminan los datos.
const PG = { t0: 0, raf: 0, on: false };
function progIni() {
  const p = $('prog'); if (!p || PG.on) return; const f = p.firstElementChild;
  PG.on = true; PG.t0 = performance.now(); cancelAnimationFrame(PG.raf); clearTimeout(PG.fin);
  f.style.transition = 'none'; f.style.width = '0%'; p.classList.add('si');
  const paso = t => { if (!PG.on) return; const k = (t - PG.t0) / 1000; f.style.width = (90 * (1 - Math.exp(-k * 1.15))).toFixed(2) + '%'; PG.raf = requestAnimationFrame(paso); };
  PG.raf = requestAnimationFrame(paso);
}
function progFin() {
  const p = $('prog'); if (!p || !PG.on) return; const f = p.firstElementChild;
  PG.on = false; cancelAnimationFrame(PG.raf);
  f.style.transition = 'width .35s ease'; f.style.width = '100%';
  PG.fin = setTimeout(() => { p.classList.remove('si'); PG.fin = setTimeout(() => { f.style.transition = 'none'; f.style.width = '0%'; }, 380); }, 380);
}

// ------------------------------------------------------------------ (3.57.1) arrastrar hacia abajo para actualizar
// Solo con la página arriba del todo. (3.57.8, opción O2) la página baja con resistencia y su borde de arriba se curva
// como goma; en el rojo aparece la rueda de carga de iOS en blanco. Al soltar pasado el punto se queda abierta con la
// rueda girando, la barra de progreso y ondas de radar que salen del logo de la barra hacia toda la página.
const PR = { activo: false, r: 0 };
// (3.57.27) solo en pantallas táctiles: en el computador se actualiza con el botón o con el del navegador
const pantallaTactil = () => { try { return matchMedia('(any-pointer: coarse)').matches || (navigator.maxTouchPoints || 0) > 0; } catch (e) { return false; } };
// (3.57.28) en pantallas táctiles no se muestra el botón de actualizar (se baja la página con el dedo): html.tactil
const marcarTactil = () => document.documentElement.classList.toggle('tactil', pantallaTactil());
marcarTactil();
try { matchMedia('(any-pointer: coarse)').addEventListener('change', marcarTactil); } catch (e) { /* navegador viejo */ }
addEventListener('touchstart', () => { if (!document.documentElement.classList.contains('tactil')) document.documentElement.classList.add('tactil'); }, { passive: true, once: true });
function prSup() { const d = document.createElement('div'); d.style.cssText = 'position:fixed;top:0;height:0;padding-top:env(safe-area-inset-top,0px);visibility:hidden'; document.body.appendChild(d); const v = d.offsetHeight || parseFloat(getComputedStyle(d).paddingTop) || 0; d.remove(); return v; }
function iniciarTirar() {
  const capa = document.createElement('div'); capa.id = 'pRef'; capa.setAttribute('aria-hidden', 'true');
  capa.innerHTML = '<div class="pSp">' + Array.from({ length: 12 }, (_, i) => '<b style="transform:rotate(' + i * 30 + 'deg);animation-delay:' + (i / 12 - 1).toFixed(3) + 's"></b>').join('') + '</div><div class="pTxt"></div>';
  // ondas en dos capas al compás: en el rojo (encima de su fondo) y dentro de la página (detrás del contenido)
  const radR = document.createElement('div'); radR.className = 'pRad'; radR.innerHTML = '<b></b><b></b><b></b>';
  capa.insertBefore(radR, capa.querySelector('.pTxt'));
  const ondB = document.createElement('div'); ondB.id = 'pOndasB'; ondB.setAttribute('aria-hidden', 'true');
  const radB = document.createElement('div'); radB.className = 'pRad'; radB.innerHTML = '<b></b><b></b><b></b>'; ondB.append(radB);
  document.documentElement.append(ondB);   // (3.57.11) una sola capa de ondas sobre el fondo de la ventana, detrás de la página
  document.documentElement.append(capa);
  // (3.57.27) T1: la rueda aparece en el sitio del logo, en la capa de los destellos (sin recorte)
  const fxCapa = document.createElement('div'); fxCapa.id = 'pFx'; fxCapa.setAttribute('aria-hidden', 'true'); document.documentElement.append(fxCapa);
  fxCapa.append(capa.querySelector('.pSp'));
  const ease = k => 1 - Math.pow(1 - k, 3), eio = k => k < .5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
  const cl = v => Math.max(0, Math.min(1, v));
  let sup = 0, UMB = 82, MAX = 165, aMax = 60, W = 0, onda = null, y0 = null, x0 = 0, tira = false, raf = 0, cargando = false, amp = 0;
  // (3.57.9) el borde de goma; mientras se actualiza ondula como una ola de mar (amp de 0 a 1)
  const borde = (x, a, t) => { const u = W ? x / W : 0; let y = a * ((1 - u) * (1 - u) + u * u - 1.8 * u * (1 - u));
    if (amp > 0) y += amp * 6 * Math.sin(2 * Math.PI * x / 150 - t * 3.2) * (.4 + .6 * Math.sin(Math.PI * u)); return y; };
  const res = d => MAX * (1 - Math.exp(-d / 95));
  const txt = capa.querySelector('.pTxt'), sp = fxCapa.querySelector('.pSp'), rayas = [...sp.children];
  // centro del logo de la barra (con la página bajada); la rueda y las ondas salen de ahí
  const logoCentro = () => { const lg = document.querySelector('header.top>.logoV'), q = lg && lg.getBoundingClientRect();
    return q && q.width ? { x: q.left + q.width / 2, y: q.top + q.height / 2 } : { x: W / 2, y: sup + 48 }; };
  const pintar = r => {
    PR.r = r; const k = cl(r / UMB), a = Math.min(aMax, r * .42), s = 1 - .03 * k, x0c = W / 2 * (1 - s), x1c = W - x0c;
    const b = document.body;
    const t = performance.now() / 1000, P = [], paso = Math.max(10, W / 60);
    for (let x = 0; x <= W + .1; x += paso) P.push([Math.min(x, W), borde(Math.min(x, W), a, t)]);
    if (r > 0) {
      b.style.transform = 'translate3d(0,' + r.toFixed(1) + 'px,0) scale(' + s.toFixed(4) + ',1)';
      // el borde de arriba se curva: las esquinas se quedan atrás y el centro sigue al dedo
      b.style.clipPath = 'path("M' + P.map(p => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' L') + ' L' + W.toFixed(1) + ' 99999 L0 99999 Z")';
    } else { b.style.transform = ''; b.style.clipPath = ''; }
    // el rojo llena justo el hueco, con la misma curva (en la página angostada)
    const Q = P.map(p => [W / 2 + (p[0] - W / 2) * s, r + 1 + p[1]]), h = Math.max(r + a + 1, ...Q.map(q => q[1])) + 1;
    capa.style.height = Math.max(0, h).toFixed(1) + 'px';
    capa.style.clipPath = r > 0 ? 'path("M0 0 L' + W.toFixed(1) + ' 0 L' + W.toFixed(1) + ' ' + h.toFixed(1) + ' ' + Q.slice().reverse().map(q => 'L' + q[0].toFixed(1) + ' ' + q[1].toFixed(1)).join(' ') + ' L0 ' + h.toFixed(1) + ' Z")' : '';
    // rueda de carga en el centro del hueco: las rayitas aparecen una por una al arrastrar
    const cy = Math.max(sup + 24, sup + (r - sup) / 2 + 2);
    // (3.57.12) la rueda solo aparece cuando el logo se teletransporta (al soltar); mientras se arrastra no se ve
    const lgR = logoCentro();
    sp.style.left = lgR.x.toFixed(1) + 'px'; sp.style.top = lgR.y.toFixed(1) + 'px'; sp.style.opacity = PR.tele ? 1 : 0;
    sp.style.transform = 'scale(.74)';   // del tamaño del logo
    if (!cargando) rayas.forEach((x, i) => { x.style.opacity = k * 12 > i ? 1 : 0; });
    txt.style.top = (cy - 8) + 'px'; txt.textContent = !cargando && !PR.tele && r >= UMB ? 'Suelte para actualizar' : '';
    txt.style.opacity = txt.textContent && cy + 10 < r ? 1 : 0;
    // las ondas siguen al logo de la barra (en la página, que se angosta): la capa del rojo se deforma igual
    // (3.57.12) las ondas salen de la rueda, arriba al centro, y la siguen mientras la página sube
    if (onda) { const c = logoCentro(); radB.style.transform = radR.style.transform = 'translate(' + c.x.toFixed(1) + 'px,' + c.y.toFixed(1) + 'px)'; }
  };
  const correr = (ms, fn) => new Promise(ok => { const t0 = performance.now(); cancelAnimationFrame(raf);
    const paso = t => { const k = Math.min(1, (t - t0) / ms); fn(k); if (k < 1) raf = requestAnimationFrame(paso); else ok(); }; raf = requestAnimationFrame(paso); });
  function empezar() {
    sup = prSup(); W = document.documentElement.clientWidth || innerWidth;
    // (3.57.27) la página baja solo un poco (unos 40 px) y el logo se convierte en la rueda en su sitio
    UMB = 36; MAX = 56;
    // (3.57.9) la curva (y la ola) nunca cortan el logo ni los botones de la barra: se mide la curva justo en sus bordes
    const f = x => { const u = Math.max(0, Math.min(1, x / W)); return (1 - u) * (1 - u) + u * u - 1.8 * u * (1 - u); };
    let tope = 70; amp = 0;
    document.querySelectorAll('header.top>.logoV,header.top>#btnAct,header.top>#btnMenu').forEach(el => { const q = el.getBoundingClientRect(); if (!q.width) return;
      [q.left, q.right].forEach(x => { const k = f(x); if (k > .05) tope = Math.min(tope, (q.top - 10) / k); }); });
    aMax = Math.max(8, Math.min(70, tope));
    document.body.style.transformOrigin = '50% 0';
    PR.activo = true; document.documentElement.classList.add('pTira');
    tituloEscribir(false);   // (3.57.6) al bajar la página para actualizar se borran «Control de equipos» y la línea de lectura
  }
  async function volver(ms) {
    const r0 = PR.r;
    await correr(ms, k => pintar(r0 * (1 - eio(k))));
    pintar(0); capa.style.height = '0px'; capa.style.clipPath = ''; document.body.style.transformOrigin = ''; txt.textContent = '';
    requestAnimationFrame(() => { document.documentElement.classList.remove('pTira'); PR.activo = false; if (!document.querySelector('header.top').classList.contains('compacto')) tituloEscribir(true); });   // y al terminar se escriben de nuevo
  }
  // (3.57.12) teletransportación C4: destello con onda de choque en el logo de la barra y en la rueda de arriba
  const fx = fxCapa;
  const sinMov = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const destello = (x, y, ida, ms, fuerza) => {
    const f = document.createElement('i'), c = document.createElement('b'); f.className = 'pFlash'; c.className = 'pChoque';
    [f, c].forEach(e => { e.style.left = x.toFixed(1) + 'px'; e.style.top = y.toFixed(1) + 'px'; fx.append(e); });
    const o = { duration: ms, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' };
    const a1 = f.animate(ida ? [{ transform: 'scale(.2)', opacity: 0 }, { transform: 'scale(1.1)', opacity: 1, offset: .45 }, { transform: 'scale(.1)', opacity: 0 }]
      : [{ transform: 'scale(.1)', opacity: 0 }, { transform: 'scale(1.4)', opacity: 1, offset: .4 }, { transform: 'scale(2)', opacity: 0 }], o).finished;
    if (fuerza) { f.style.filter = 'opacity(' + fuerza + ')'; c.style.filter = 'opacity(' + fuerza + ')'; }
    const a2 = c.animate([{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(' + (ida ? 6 : 8) + ')', opacity: 0 }], Object.assign({}, o, { duration: ms * 1.4 })).finished;
    return Promise.all([a1, a2]).then(() => { f.remove(); c.remove(); });
  };
  let gen = 0;
  // (3.57.27, opción T1) el logo estalla en un destello blanco en su sitio y del mismo destello sale la rueda girando;
  // la onda de choque da paso a las ondas de radar. Al terminar, la rueda se apaga y el logo vuelve con un destello suave.
  async function teleporte(ida, rapido) {
    const g = ++gen, vivo = () => g === gen;   // si llega otro (por ejemplo, al tocar la pantalla), este se detiene
    const lg = document.querySelector('header.top>.logoV'), L = logoCentro();
    const ms = rapido || sinMov() ? 0 : 320, h = document.documentElement;
    if (ida) {
      const d = ms ? destello(L.x, L.y, false, ms) : null;
      if (ms) await new Promise(ok => setTimeout(ok, ms * .35));   // en lo más brillante del destello
      if (!vivo()) return;
      h.classList.add('pTele');   // el logo desaparece en el destello
      PR.tele = true; pintar(PR.r); sp.classList.add('aparece');
      if (ms) sp.animate([{ opacity: 0, transform: 'scale(.3)' }, { opacity: 1, transform: 'scale(.74)' }], { duration: ms * .6, easing: 'cubic-bezier(.22,.61,.36,1)' });
      if (d && ms) await new Promise(ok => setTimeout(ok, ms * .25));
      sp.classList.remove('aparece');
    } else {
      if (ms) await sp.animate([{ opacity: 1, transform: 'scale(.74)' }, { opacity: 0, transform: 'scale(.4)' }], { duration: 240, easing: 'ease-out' }).finished;
      sp.classList.remove('aparece'); PR.tele = false; pintar(PR.r);
      h.classList.remove('pTele');   // el logo vuelve a su sitio
      if (ms) { destello(L.x, L.y, false, 300, .55);
        if (lg) lg.animate([{ opacity: 0, transform: 'scale(.6)' }, { opacity: 1, transform: 'scale(1)' }], { duration: 320, easing: 'cubic-bezier(.22,.61,.36,1)' }); }
    }
  }
  async function soltar() {
    if ((PR.r >= UMB || PR.sinBajar) && !V.cargando) {
      // (3.57.28) desde el botón en el computador la página no baja: solo el destello, la rueda y las ondas
      const hold = PR.sinBajar ? 0 : 40, r1 = PR.r;
      if (!PR.sinBajar) await correr(160, k => pintar(r1 + (hold - r1) * eio(k)));
      // (3.57.12, opción C4) el logo destella con una onda de choque y desaparece; arriba otro destello deja la rueda
      // (3.57.4) si se toca la pantalla o se desplaza mientras se actualiza, el efecto se recoge enseguida
      let corta = null; const cortado = new Promise(ok => { corta = ok; }); PR.cortar = corta;
      await Promise.race([teleporte(true), cortado]);
      cargando = true; capa.classList.add('carga'); fxCapa.classList.add('carga'); rayas.forEach(x => { x.style.opacity = ''; }); pintar(PR.r);
      // el borde ondula como una ola mientras se actualiza
      const tA = performance.now(); let vivo = true;
      void tA;
      // (3.57.13) sin ola en el borde: redibujaba toda la página en cada cuadro y quitaba fluidez
      // ondas de radar desde el centro del logo de la barra, de óvalo a círculo, hasta cubrir toda la página
      const { x: cx, y: cy } = logoCentro();
      onda = { x: cx, y: cy };   // (3.57.27) desde la rueda, en el sitio del logo
      const D = Math.min(3200, 2 * Math.hypot(Math.max(cx, W - cx), Math.max(cy, innerHeight - cy)) + 40);
      [radR, radB].forEach(x => { x.style.setProperty('--D', D.toFixed(0) + 'px'); x.classList.remove('on', 'saliendo'); });
      pintar(PR.r); ondB.classList.add('on'); void radB.offsetWidth;
      radR.classList.add('on'); radB.classList.add('on');   // el mismo cuadro: las dos capas van al compás
      const t0 = Date.now(); PR.cargas = (PR.cargas || 0) + 1;
      const carga = cargar(true).catch(() => { /* cargar ya avisa */ });
      const rapido = await Promise.race([carga.then(() => new Promise(ok => setTimeout(ok, Math.max(0, 700 - (Date.now() - t0))   /* (3.57.13) todo el efecto dura unos 2,5 s si los datos llegan a tiempo */))).then(() => false), cortado.then(() => true)]);
      PR.cortar = null;
      vivo = false;
      radR.classList.add('saliendo'); radB.classList.add('saliendo');   // se apagan suave mientras la página sube
      setTimeout(() => { [radR, radB].forEach(x => x.classList.remove('on', 'saliendo')); ondB.classList.remove('on'); onda = null; }, rapido ? 300 : 650);
      // al terminar, la rueda destella y el logo vuelve a su sitio con su destello
      await teleporte(false, rapido);
      cargando = false; capa.classList.remove('carga'); fxCapa.classList.remove('carga');
      await volver(rapido ? 340 : 450);
    } else await volver(360);
  }
  const cortar = () => { if (PR.cortar) PR.cortar(); };
  addEventListener('wheel', cortar, { passive: true }); addEventListener('keydown', cortar);
  document.addEventListener('touchstart', ev => { if (PR.activo) cortar(); }, { passive: true, capture: true });
  // mientras el efecto está puesto la página no se desplaza (se movería la barra con ella)
  document.addEventListener('touchmove', ev => { if (PR.activo && !tira && ev.cancelable) ev.preventDefault(); }, { passive: false });
  const puede = ev => pantallaTactil() && !PR.activo && !V.cargando && V.datos && window.scrollY <= 0 && ev.touches.length === 1 && !document.querySelector('dialog[open]')
    && !ev.target.closest('#mapa,input,select,textarea,[data-sin-tirar]');
  document.addEventListener('touchstart', ev => { y0 = puede(ev) ? ev.touches[0].clientY : null; x0 = y0 == null ? 0 : ev.touches[0].clientX; tira = false; }, { passive: true });
  document.addEventListener('touchmove', ev => {
    if (y0 == null) return;
    const t = ev.touches[0], dy = t.clientY - y0, dx = t.clientX - x0;
    if (!tira) {
      if (dy < 8) { if (dy < -4 || Math.abs(dx) > 10) y0 = null; return; }
      if (Math.abs(dx) > dy || window.scrollY > 0) { y0 = null; return; }
      tira = true; y0 += 8; empezar();
    }
    ev.preventDefault();
    pintar(res(Math.max(0, t.clientY - y0)));
  }, { passive: false });
  const fin = () => { if (y0 != null && tira) { tira = false; soltar(); } y0 = null; };
  document.addEventListener('touchend', fin); document.addEventListener('touchcancel', fin);
  // (3.57.27) en el computador no se arrastra la página con el ratón: se actualiza con el botón o el del navegador
  // (3.57.9) el botón de actualizar, con la página arriba, hace el mismo efecto que bajarla con el dedo
  PR.auto = async sinBajar => {
    if (PR.activo || V.cargando || !V.datos) return false;
    if (sinBajar) { empezar(); PR.sinBajar = true; pintar(0); try { await soltar(); } finally { PR.sinBajar = false; } return true; }
    empezar(); const fin = UMB + 14;
    await correr(360, k => pintar(fin * ease(k)));
    await soltar(); return true;
  };
}

// ------------------------------------------------------------------ menú y eventos
function enlazar() {
  iniciarTirar();
  $('formClave').addEventListener('submit', entrarConClave);
  $('btnAct').onclick = () => {
    const h = document.querySelector('header.top');
    // (3.57.28) en el computador, con la página arriba: el logo se vuelve la rueda y salen las ondas, sin bajar la página
    if (window.scrollY <= 0 && !h.classList.contains('compacto') && !document.documentElement.classList.contains('vMapa') && V.llave && PR.auto) PR.auto(!pantallaTactil()).then(si => { if (!si) cargar(true); }); else cargar(true);
  };
  // botones de la ficha (sin onclick en el HTML: la política de seguridad del visor no los permite)
  // (3.45.6) al empezar a tocar un mosaico se adelanta la bajada del archivo
  // la foto del equipo se achica y se desvanece a medida que se baja dentro de la ficha (3.46.0)
  let cuadroF = 0;
  const fotoFicha = () => {
    cuadroF = 0;
    const c = $('fCuerpo'), im = c.querySelector(':scope > .img');
    if (!im || !im.offsetHeight) return;
    const p = Math.min(1, Math.max(0, c.scrollTop / (im.offsetHeight * 0.95)));
    const k = p * p * (3 - 2 * p);
    im.style.transform = 'scale(' + (1 - 0.3 * k).toFixed(3) + ')'; // se encoge hacia su borde de abajo: no se monta sobre el texto (3.46.5)
    im.style.opacity = (1 - k).toFixed(3);
  };
  $('fCuerpo').addEventListener('scroll', () => { if (!cuadroF) cuadroF = requestAnimationFrame(fotoFicha); }, { passive: true });
  $('fCuerpo').addEventListener('pointerdown', ev => {
    const ce = ev.target.closest('[data-cert]');
    if (ce) { const e = V.datos.equipos.find(x => x.id === FICHA_ID), [ci, di] = ce.dataset.cert.split('.').map(Number), d = e && e.certs && e.certs[ci] && e.certs[ci].docs[di]; if (d && d.doc) { cargarPdfJs(); docBlob(d.doc, 'x.pdf').catch(() => {}); } return; }
    const b = ev.target.closest('[data-ver]'); if (!b) return;
    const e = V.datos.equipos.find(x => x.id === FICHA_ID), m = e && (e.histMto || [])[+b.dataset.ver]; if (!m) return;
    const doc = m.ver && m.ver.tipo === 'mm04' ? e.bitacora && e.bitacora.doc : m.doc;
    if (doc) { cargarPdfJs(); docBlob(doc, 'x.pdf').catch(() => {}); }
  });
  $('fCuerpo').addEventListener('click', ev => {
    // (3.57.10) con la clave, «Ver en el mapa» va directo al mapa de Google del visor, centrado en el equipo; sin clave, a la ventana de Google Maps
    const vm = ev.target.closest('[data-vermapa]'); if (vm) { if (CFG.google) verEnMapa(vm.dataset.vermapa); else verGoogle(vm.dataset.vermapa); return; }
    const ll = ev.target.closest('[data-llegar]'); if (ll) { const id = ll.dataset.llegar; if (!CFG.google) { rutaEquipo(id); return; } cerrarVentana($('ficha'), () => { ponerVista(true); mapaMedir(); rutaEquipo(id); }); return; }
    const ce = ev.target.closest('[data-cert]');
    if (ce) {
      const e = V.datos.equipos.find(x => x.id === FICHA_ID); if (!e) return;
      const [ci, di] = ce.dataset.cert.split('.').map(Number), c = (e.certs || [])[ci], d = c && c.docs[di];
      if (d && d.doc) verArchivo(d.nombre, d.doc, (d.nombre || 'certificado') + '.pdf', ce);
      return;
    }
    const gd = ev.target.closest('[data-gdoc]');
    if (gd) { const e = V.datos.equipos.find(x => x.id === FICHA_ID); if (e && e.grua && e.grua.doc) verArchivo('Mantenimiento de la grúa', e.grua.doc, 'informe.pdf', gd); return; }
    const vv = ev.target.closest('[data-ver]');
    if (vv) { const e = V.datos.equipos.find(x => x.id === FICHA_ID); if (e) verMto(e, +vv.dataset.ver); return; }
    const d = ev.target.closest('[data-doc]');
    if (d) { abrirDoc(d); return; }
    const m = ev.target.closest('.uso-mas');
    if (m) { m.parentNode.querySelectorAll('.uso-l .r[hidden]').forEach(x => x.hidden = false); m.remove(); return; }
    const t = ev.target.closest('.hm-tog');
    if (t) { const s = t.closest('.hm').querySelector('.hm-mas'); s.hidden = !s.hidden; t.textContent = s.hidden ? 'Ver todo' : 'Ver menos'; }
  });
  $('btnMenu').onclick = ev => { ev.stopPropagation(); $('menu').classList.toggle('oculto'); };
  document.addEventListener('click', ev => { if (!$('menu').contains(ev.target)) $('menu').classList.add('oculto'); });
  $('mOlvidar').onclick = () => { $('menu').classList.add('oculto'); olvidarClave(); };
  $('q').addEventListener('input', pintar);
  $('btnVista').onclick = () => ponerVista(!vistaMapa());
  $('gmCerrar').onclick = () => cerrarVentana($('gmapa'), () => { $('gmF').src = 'about:blank'; });
  $('gmapa').addEventListener('click', ev => {
    const t = ev.target.closest('.gmTipo button');
    if (t) { if (!GM) return; $('gmapa').querySelectorAll('.gmTipo button').forEach(b => b.classList.toggle('on', b === t)); $('gmF').src = urlGoogle(GM, t.dataset.t); return; }
    if (ev.target === $('gmapa')) $('gmCerrar').onclick();
  });
  $('gmCopiar').onclick = () => { if (GM) copiarTexto(GM.lat.toFixed(6) + ',' + GM.lon.toFixed(6), $('gmCopiar')); };
  $('gmRuta').onclick = () => {
    if (!GM) return;
    if (GM.desde) { delete GM.desde; $('gmF').src = urlGoogle(GM, 'm'); pintarPieGoogle(); return; }
    $('gmRuta').disabled = true;
    miUbicacion().then(y => { GM.desde = { lat: y.lat, lon: y.lon }; $('gmF').src = urlGoogle(GM, 'm'); pintarPieGoogle(); },
      e => { $('gmCoord').textContent = e.message; }).finally(() => { $('gmRuta').disabled = false; });
  };
  $('gmFlota').onclick = () => { const id = GM_ID; cerrarVentana($('gmapa'), () => { $('gmF').src = 'about:blank'; abrirFichaYMapa(id); }); };
  // (3.55.1) se quitó el modo oscuro: se olvida la elección guardada
  try { localStorage.removeItem('temaVisor'); } catch (e) { /* sin almacenamiento */ }
  { let v = ''; try { v = localStorage.getItem('vistaVisor') || ''; } catch (e) { /* */ } ponerVista(v === 'mapa', true); }
  $('fCat').onchange = pintar; $('fSit').onchange = pintar; $('fOper').onchange = pintar; $('fUbi').onchange = pintar;
  $('consol').onclick = ev => { const tr = ev.target.closest('tr[data-id]'); if (tr) { const b = document.querySelector('#lista .eq[data-id="' + CSS.escape(tr.dataset.id) + '"]'); if (b) b.click(); } };
  $('fTipo').onchange = () => { V.tipo = $('fTipo').value; pintar(); };
  $('fTipoBtn').onclick = ev => { ev.stopPropagation(); menuTipos(); };
  $('fTipoMenu').addEventListener('click', ev => {
    const o = ev.target.closest('[data-tipo]'); if (!o) return;
    ev.stopPropagation();
    V.tipo = o.dataset.tipo; $('fTipo').value = V.tipo; menuTipos(false); pintar(); $('fTipoBtn').focus();
  });
  $('fTipoMenu').addEventListener('keydown', ev => {
    const l = [...$('fTipoMenu').querySelectorAll('.tsel-o')], i = l.indexOf(document.activeElement);
    if (ev.key === 'ArrowDown') { ev.preventDefault(); (l[i + 1] || l[0]).focus(); }
    else if (ev.key === 'ArrowUp') { ev.preventDefault(); (l[i - 1] || l[l.length - 1]).focus(); }
    else if (ev.key === 'Escape') { menuTipos(false); $('fTipoBtn').focus(); }
  });
  document.addEventListener('click', ev => { if (!$('fTipoMenu').classList.contains('oculto') && !ev.target.closest('.tsel')) menuTipos(false); });
  $('fSem').addEventListener('click', ev => { const b = ev.target.closest('[data-sem]'); if (!b) return; V.sem = b.dataset.sem; pintar(); });
  $('lista').addEventListener('click', ev => { const b = ev.target.closest('[data-id]'); if (b) abrirFicha(b.dataset.id); });
  const adelantar = ev => { const b = ev.target.closest && ev.target.closest('[data-id]'); if (b) precargarFoto(b.dataset.id); };
  $('lista').addEventListener('pointerdown', adelantar, { passive: true });
  $('lista').addEventListener('pointerover', adelantar, { passive: true });
  $('lista').addEventListener('focusin', adelantar);
  $('fCerrar').onclick = () => { if ($('formato').open) { VER = null; cerrarVentana($('formato'), () => cerrarVentana($('ficha'))); } else cerrarVentana($('ficha')); };
  $('vCerrar').onclick = cerrarFormato;
  $('formato').addEventListener('click', ev => { if (ev.target === $('formato')) cerrarFormato(); });
  // la tecla Esc también cierra con la animación
  $('formato').addEventListener('cancel', ev => { ev.preventDefault(); cerrarFormato(); });
  $('ficha').addEventListener('cancel', ev => { ev.preventDefault(); $('fCerrar').onclick(); });
  $('ficha').addEventListener('click', ev => { if (ev.target === $('ficha')) $('fCerrar').onclick(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && V.datos && Date.now() - V.ultimaCarga > 60000) cargar(); });
  setInterval(() => { if (document.visibilityState === 'visible' && V.datos) cargar(); }, 120000);
  setInterval(pintarSub, 60000);
}

async function arrancar() {
  document.documentElement.classList.add('vListo');
  enlazar();
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(r => r.update()).catch(() => {});
  if (!CFG.datos) { pedirClave(); mensaje('El visor no está configurado: falta la dirección de los datos en config.js.', 'err'); return; }
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { /* el navegador decide */ }
  // la barra de arriba se vuelve vidrio esmerilado al bajar
  const barra = document.querySelector('header.top');
  // y al pasar el buscador, se compacta en un renglón y el buscador queda fijo dentro de ella (como las apps de domicilios)
  const q = $('q'), q2 = $('q2'), hq = barra.querySelector('.hq');
  let compacto = false, cuadro = 0;
  // (3.47.8) el logo sigue al desplazamiento con un suavizado (se acerca poco a poco a donde debe estar), así la
  // transición es fluida y lenta aunque el dedo dé saltos; con «reducir movimiento» va directo
  let logoMeta = 0, logoAct = 0, logoCuadro = 0, logoT = 0;
  const sinMov = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const pintarLogo = v => {
    const logo = document.querySelector('.logoMovil'); if (!logo) return;
    const e = v * v * (3 - 2 * v);                       // suave al empezar y al terminar
    const o = Math.min(1, Math.max(0, (v - 0.15) / 0.85)); // la opacidad empieza a bajar un poco después
    logo.style.transform = 'translateY(' + (e * 28).toFixed(1) + 'px) scale(' + (1 - 0.2 * e).toFixed(4) + ')';
    logo.style.opacity = (1 - o * o * (3 - 2 * o)).toFixed(3);
  };
  const pasoLogo = t => {
    const dt = logoT ? Math.min(64, t - logoT) : 16; logoT = t;
    logoAct = sinMov ? logoMeta : logoAct + (logoMeta - logoAct) * (1 - Math.exp(-dt / 140));
    if (Math.abs(logoMeta - logoAct) < 0.002) logoAct = logoMeta;
    pintarLogo(logoAct);
    logoCuadro = logoAct === logoMeta ? 0 : requestAnimationFrame(pasoLogo);
  };
  // (3.57.25) efecto «genio suave» (C1): con la barra compacta, cada cuadro de equipo que llega a ella se estrecha un poco
  // hacia arriba y se desvanece despacio al entrar. El efecto empieza 170 px antes de la barra y cada cuadro sigue su meta
  // con un suavizado (~90 ms), así el movimiento es continuo aunque el dedo dé saltos. Primero se leen las posiciones
  // (offsetTop no cambia con transform) y luego se escribe, para no forzar el diseño en cada cuadro.
  const ZONA_G = 170, conGenio = new Map();   // cuadro → avance actual (0 lejos … 1 dentro de la barra)
  let genioActivo = false, genioCuadro = 0, genioT = 0;
  const topAbs = el => { let t = 0; for (let n = el; n; n = n.offsetParent) t += n.offsetTop; return t; };
  const ss = (a, b, x) => { x = Math.min(1, Math.max(0, (x - a) / (b - a))); return x * x * (3 - 2 * x); };
  const genioLimpiar = el => { el.style.transform = el.style.clipPath = el.style.opacity = el.style.transformOrigin = ''; conGenio.delete(el); };
  const genioPaso = t => {
    genioCuadro = 0;
    const dt = genioT ? Math.min(50, t - genioT) : 16; genioT = t;
    const y = window.scrollY || document.documentElement.scrollTop, fondoB = barra.getBoundingClientRect().bottom, metas = new Map();
    if (genioActivo && !sinMov) document.querySelectorAll('#lista .eq').forEach(el => {
      const top = topAbs(el) - y;
      if (top > fondoB + ZONA_G + 40 || top + el.offsetHeight < -40) return;
      metas.set(el, Math.min(1, Math.max(0, (fondoB + ZONA_G - top) / ZONA_G)));
    });
    metas.forEach((m, el) => { if (!conGenio.has(el)) conGenio.set(el, m); });
    let mueve = false;
    conGenio.forEach((act, el) => {
      const meta = metas.has(el) ? metas.get(el) : 0;
      let p = act + (meta - act) * (1 - Math.exp(-dt / 90));
      if (Math.abs(meta - p) < 0.002) p = meta; else mueve = true;
      if (p <= 0 && meta <= 0) { genioLimpiar(el); return; }
      conGenio.set(el, p);
      const e = p * p * (3 - 2 * p), k = 0.55;
      el.style.transformOrigin = '50% 0';
      el.style.transform = 'translateY(' + (-10 * k * e).toFixed(2) + 'px) scale(' + (1 - .18 * k * e).toFixed(4) + ',' + (1 - .08 * k * e).toFixed(4) + ')';
      el.style.clipPath = 'polygon(' + (7 * k * e).toFixed(2) + '% 0,' + (100 - 7 * k * e).toFixed(2) + '% 0,100% 100%,0 100%)';
      el.style.opacity = (1 - ss(.25, 1, p)).toFixed(3);
    });
    if (mueve) genioCuadro = requestAnimationFrame(genioPaso); else genioT = 0;
  };
  const genio = activo => { genioActivo = activo; if (!genioCuadro) genioCuadro = requestAnimationFrame(genioPaso); };
  const vidrio = () => {
    cuadro = 0;
    const y = window.scrollY || document.documentElement.scrollTop;
    barra.classList.toggle('vidrio', y > 6);
    let c = false;
    if (!$('vDatos').classList.contains('oculto')) {
      // el borde de abajo del buscador de la página, medido sin la barra (con margen para que no titile)
      const fondoQ = q.getBoundingClientRect().bottom + y;
      const alto = barra.offsetHeight;   // (3.57.7) la barra ya no cambia de alto: el punto de cambio no se mueve
      c = compacto ? y > fondoQ - alto - 40 : y > fondoQ - alto;
    }
    if (document.activeElement === q2) c = true; // mientras se escribe arriba, no se esconde
    // el logo de OBCIPOL se achica y se desvanece a medida que se baja; (3.47.8) en un recorrido más largo y suavizado
    const logo = document.querySelector('.logoMovil');
    if (logo && logo.offsetHeight) {
      logoMeta = Math.min(1, Math.max(0, y / (logo.offsetHeight * 1.6)));
      logo.classList.toggle('fuera', y > 4);   // (3.51.3) la luz del aro solo corre con el logo a la vista
      if (!logoCuadro) { logoT = 0; logoCuadro = requestAnimationFrame(pasoLogo); }
    }
    // el buscador de la página se desvanece al acercarse a la barra, mientras aparece el de arriba
    if (!$('vDatos').classList.contains('oculto')) {
      const d = q.getBoundingClientRect().top - barra.getBoundingClientRect().bottom;
      q.style.opacity = c ? '0' : Math.min(1, Math.max(0.15, d / 70)).toFixed(2);
    }
    genio(c);
    if (c !== compacto) {
      compacto = c;
      barra.classList.toggle('compacto', c);
      $('btnArriba').tabIndex = c ? 0 : -1;
      tituloEscribir(!c);   // (3.57.4) al bajar se borra el título y queda solo el logo; al volver arriba se escribe
      hq.setAttribute('aria-hidden', c ? 'false' : 'true');
      q2.tabIndex = c ? 0 : -1;
      if (c) q2.value = q.value;
      else if (document.activeElement === q2) q2.blur();
    }
  };
  // (3.51.3) mientras se desplaza la página no corre ninguna animación de adorno: así cada cuadro solo mueve la lista
  let quietoT = 0;
  const raiz = document.documentElement;
  window.addEventListener('scroll', () => {
    if (!cuadro) cuadro = requestAnimationFrame(vidrio);
    if (!quietoT) raiz.classList.add('desplazando'); else clearTimeout(quietoT);
    quietoT = setTimeout(() => { quietoT = 0; raiz.classList.remove('desplazando'); }, 250);
  }, { passive: true });
  // (3.51.3) el espacio reservado mide lo que la barra en su forma normal (no mientras está compacta o cambiando)
  const esp = document.querySelector('.barraEsp');
  let espT = 0;
  const medirEsp = () => { if (esp && !compacto && !barra.classList.contains('compacto')) esp.style.height = barra.offsetHeight + 'px'; };
  window.addEventListener('resize', () => { clearTimeout(espT); espT = setTimeout(medirEsp, 750); }, { passive: true });
  if (window.ResizeObserver) new ResizeObserver(() => { clearTimeout(espT); espT = setTimeout(medirEsp, 750); }).observe(barra);
  window.addEventListener('resize', vidrio, { passive: true });
  vidrio();
  medirEsp();
  // (3.57.5) la flecha de la cápsula sube al principio de la página, suave
  $('btnArriba').addEventListener('click', () => { if (document.activeElement === q2) q2.blur(); window.scrollTo({ top: 0, behavior: sinMov ? 'auto' : 'smooth' }); });
  // los dos buscadores son el mismo
  q2.addEventListener('input', () => { q.value = q2.value; pintar(); });
  q.addEventListener('input', () => { q2.value = q.value; });
  q2.addEventListener('blur', () => setTimeout(vidrio, 0));
  q2.addEventListener('keydown', ev => { if (ev.key === 'Enter') q2.blur(); });
  const g = await bdLeer();
  if (g && g.llave) { V.llave = g.llave; V.sal = g.sal; await recuperarCopia(); }
  if (!V.llave) pedirClave();
  cargar();
}
/*LOGO-ANIM-INICIO*/
/* (3.57.22) logo animado de la barra (visor y programa): «radar con choque de luz» sobre el logo de OBCIPOL. El óvalo
   tiene la geometría del logo corporativo (su banda es gruesa a los lados y delgada arriba y abajo) y un relleno rojo
   parejo (R2), limpio, sin líneas, con bordes blancos finos. Dentro del borde interno, zoom infinito: anillos blancos
   sobre tonos grises nacen en el ojo y crecen (cada uno 1,6 veces el anterior) hasta tocar el borde interno; en ese
   instante los bordes se encienden y del borde externo sale una línea blanca, sobre los rojos del logo, que se abre
   hasta volverse círculo y se desvanece, como un radar. Lo fijo se calcula una vez; cada cuadro solo combina. Se
   detiene cuando no se ve (pausa(): true), con la página en segundo plano y con «Reducir movimiento» (cuadro fijo). */
function logoAnimado(caja, lado, pausa, op) {
  // (3.57.29) opciones L6 + V7 elegidas: afuera, fondo rojo con las ondas blancas que salen del borde externo del óvalo y
  // se abren hasta el borde del círculo, que tiene un aro blanco fino; adentro, fondo blanco con líneas rojas finas que
  // nacen como un círculo muy cerca del centro, junto a un ojo rojo pequeño, y se abren hasta el borde interno ya
  // convertidas en óvalo (crecen a la par en ancho y alto, así que quieto quedan a la misma distancia)
  op = op || { rojas: 1, n: 3, grosor: .1, ojo: 'punto', r0: .045, puntoR: .6, l6: 1, choqueIn: .4 };
  // (antes, 3.57.24) opción O3: interior blanco con ondas de agua concéntricas (sin deformarse) que nacen claras con una
  // gota en el ojo y se oscurecen al crecer; cada onda es una ola (frente empinado, espuma en la cresta) con luz desde
  // arriba a la izquierda y reflejos de piscina muy suaves
  op = op || { a: [255, 255, 255], b: [255, 255, 255], linea: [70, 72, 78], sombra: 0, luz: 0, choqueIn: .4, brillo: 0, grosor: .12, degr: 1, agua2: 1, reflejo: 1, gota: 1, caust: .1, cuerpo: 1.7, asim: 1, espuma: 1, vol: 1 };
  if (!caja || caja.querySelector('canvas.logoAnim')) return;
  const cv = document.createElement('canvas'), ctx = cv.getContext && cv.getContext('2d'); if (!ctx) return;
  const S = Math.round(lado * Math.min(3, window.devicePixelRatio || 1)); cv.width = cv.height = S; cv.className = 'logoAnim';
  cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;border-radius:50%';
  const AO = .935, BO = .375, AI = AO * 424.5 / 629.5, BI = BO * 220.5 / 242.5, PER = 2.6, NOUT = 4, G = .2, LN16 = Math.log(1.6);
  const ss = (a, b, x) => { x = Math.min(1, Math.max(0, (x - a) / (b - a))); return x * x * (3 - 2 * x); };
  const fr = x => x - Math.floor(x);
  const mix = (a, b, f) => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
  const C1 = [253, 228, 220], C2 = [247, 164, 143], C3 = [238, 106, 70], C4 = [224, 48, 10], C5 = [184, 35, 10], R1 = [214, 40, 8], R2 = [230, 56, 14];
  const fondoL6 = y => mix([196, 34, 8], [238, 82, 44], ss(-.95, .95, y));
  const fondo = y => op.l6 ? fondoL6(y) : y > .62 ? mix(C2, C1, ss(.62, .95, y)) : y > .25 ? mix(C3, C2, ss(.25, .62, y)) : y > -.25 ? mix(C4, C3, ss(-.25, .25, y)) : mix(C5, C4, ss(-.85, -.25, y));
  const campo = (x, y) => { x = Math.abs(x); y = Math.abs(y); if (x * x + y * y >= 1) return 1;
    let lo = 0, hi = 1; for (let k = 0; k < 14; k++) { const t = (lo + hi) / 2, a = AO + (1 - AO) * t, b = BO + (1 - BO) * t; if ((x / a) ** 2 + (y / b) ** 2 > 1) lo = t; else hi = t; } return (lo + hi) / 2; };
  const R0 = op.r0 || .07, aF = f => R0 + f * (AI - R0), bF = f => R0 + f * (BI - R0);
  const famF = (x, y) => { x = Math.abs(x); y = Math.abs(y); if (x * x + y * y <= R0 * R0) return Math.sqrt(x * x + y * y) / R0 - 1;
    let lo = 0, hi = 1.2; for (let k = 0; k < 18; k++) { const t = (lo + hi) / 2; if ((x / aF(t)) ** 2 + (y / bF(t)) ** 2 > 1) lo = t; else hi = t; } return (lo + hi) / 2; };
  const FI = new Float32Array(S * S), DFI = new Float32Array(S * S);
  const n = S * S, px = 2 / S, Z = new Uint8Array(n), F = new Float32Array(n), DF = new Float32Array(n), BASE = new Float32Array(n * 3), AL = new Uint8Array(n), ARO = new Float32Array(n), BI_ = new Float32Array(n), BO_ = new Float32Array(n), YY = new Float32Array(n), TH = new Float32Array(n), EI = new Float32Array(n), XX = new Float32Array(n);
  for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
    const k = j * S + i, x = (i + .5) / S * 2 - 1, y = -((j + .5) / S * 2 - 1), r = Math.sqrt(x * x + y * y);
    if (r > 1) continue; AL[k] = Math.round(255 * ss(1, .97, r)); YY[k] = y;
    if (op.l6) ARO[k] = ss(.95 - px, .95 + px, r);   // aro blanco fino en el borde del círculo
    const ei = Math.sqrt((x / AI) ** 2 + (y / BI) ** 2), eo = Math.sqrt((x / AO) ** 2 + (y / BO) ** 2);
    const gi = Math.hypot(x / (AI * AI), y / (BI * BI)) / Math.max(ei, 1e-6), go = Math.hypot(x / (AO * AO), y / (BO * BO)) / Math.max(eo, 1e-6);
    const di = (ei - 1) / gi, dO = (eo - 1) / go; BI_[k] = di; BO_[k] = dO;   // distancia (en pantalla) a cada borde
    let col;
    if (eo >= .999) { Z[k] = 0; col = fondo(y); const f = campo(x, y); F[k] = f; DF[k] = Math.max(Math.abs(campo(x + px, y) - f), Math.abs(campo(x, y + px) - f)) + 1e-5; }
    else if (ei >= 1) { Z[k] = 1; col = mix(R1, R2, ss(.25, -.3, y)); }
    else { Z[k] = 2; if (op.rojas) { const f = famF(x, y); FI[k] = f; DFI[k] = Math.max(Math.abs(famF(x + px, y) - f), Math.abs(famF(x, y + px) - f)) + 1e-5; } TH[k] = Math.atan2(y / BI, x / AI); EI[k] = ei; XX[k] = x; F[k] = Math.log(Math.max(ei, 1e-4)) / LN16; DF[k] = px / Math.max(ei * Math.min(AI, BI), 1e-4) / LN16; col = [0, 0, 0]; }
    const b = Math.max(1 - ss(.007, .007 + px * 1.1, Math.abs(di)), 1 - ss(.009, .009 + px * 1.1, Math.abs(dO)));
    col = mix(col, [255, 255, 255], b);
    BASE[k * 3] = col[0]; BASE[k * 3 + 1] = col[1]; BASE[k * 3 + 2] = col[2];
  }
  const img = ctx.createImageData(S, S), D = img.data;
  const L0 = f => ss(0, .3, f) * (1 - ss(.8, 1, f));
  const dibujar = (t, fijo) => {
    const P = (t + (op && op.ritmo ? op.ritmo * Math.sin(t / PER * 6.2832) * PER / 6.2832 : 0)) / PER, ch = fijo ? 0 : Math.exp(-fr(P - .5) * 7), pu = .5 + .5 * Math.sin(t * 2.4);
    for (let k = 0; k < n; k++) { const q = k * 4; if (!AL[k]) { D[q + 3] = 0; continue; }
      let r = BASE[k * 3], g = BASE[k * 3 + 1], b = BASE[k * 3 + 2];
      if (Z[k] === 0) {   // afuera: rojo y blanco
        const f = F[k], wr = f * NOUT - P, w = wr - Math.floor(wr), du = DF[k] * NOUT, cov = Math.min(1, Math.max(0, (G - Math.abs(w - .5)) / du + .5)), res = ss(.6, .25, du);
        const L = (cov * res + Math.min(1, 2 * G) * (1 - res)) * ss(0, .04, f) * (op.l6 ? 1 - ss(.9, 1, f) * .5 : 1 - ss(.7, 1, f)), dd = w - .5;
        const es = dd < 0 && dd > -.5 ? Math.pow(1 + dd / .5, 3) * .35 * (1 - f) * res : 0;
        r += (255 - r) * es; g += (236 - g) * es; b += (220 - b) * es;
        r += (255 - r) * L; g += (255 - g) * L; b += (255 - b) * L;
      } else if (Z[k] === 2 && op.rojas) {   // adentro: líneas rojas que nacen como círculo en el ojo y llegan al borde interno siendo óvalo
        const f = FI[k], N = op.n || 3, Pi = fijo ? .5 : P, wr = f * N - Pi, w = wr - Math.floor(wr), du = DFI[k] * N, gr = (op.grosor || .1) * (op.engrosa ? .5 + f : 1);
        let L = f < 0 ? 0 : Math.min(1, Math.max(0, (gr - Math.abs(w - .5)) / du + .5)) * (fijo ? 1 : ss(0, .12, f) * (1 - ss(.94, 1, f) * .5));
        r = 255; g = 255; b = 255;
        if (op.halo && !fijo) { const hz = Math.exp(-Math.pow((w - .5) / .18, 2)) * .12 * L0(f); r -= hz * 20; g -= hz * 120; b -= hz * 150; }
        const pr = op.puntoR || .55, ojo = op.ojo === 'punto' ? 1 - ss(pr - 1 - px / R0, pr - 1 + px / R0, f) : op.ojo === 'aro' ? Math.min(1, Math.max(0, (gr * 1.2 - Math.abs(f)) / (DFI[k] * N) + .5)) : 0;
        L = Math.max(L, ojo, op.ojo === 'aro' && fijo ? 0 : 0);
        if (op.ojoBrillo && f < .25) { const gb = Math.exp(-Math.pow((f + 1) / .9, 2)) * op.ojoBrillo * (fijo ? .8 : .7 + .3 * Math.sin(t * 2.4)); r -= gb * 30; g -= gb * 170; b -= gb * 200; }
        const lc = op.colorF ? [238 - 44 * f, 82 - 48 * f, 40 - 32 * f] : [224, 48, 10];
        r += (lc[0] - r) * L; g += (lc[1] - g) * L; b += (lc[2] - b) * L;
        const bb = 1 - ss(.007, .007 + px * 1.1, Math.abs(BI_[k])); r += (255 - r) * bb; g += (255 - g) * bb; b += (255 - b) * bb;
      } else if (Z[k] === 2) {   // adentro: grises y blancos, zoom infinito
        let z = F[k];
        if (op.liq) { const ei0 = EI[k], th = TH[k], x0 = XX[k], y0 = YY[k];
          // el líquido: los anillos ondulan (borde con olas que giran) y el contenido se mece de lado a lado
          let ep = ei0 * (1 + op.liq * (.07 * Math.sin(th * 3 + t * 1.7) + .045 * Math.sin(th * 5 - t * 2.3)) * ss(.05, .5, ei0) * ss(1, .8, ei0));
          if (op.mece) { const dx = op.mece * Math.sin(t * 1.25) * (1 - ei0 * ei0), dy = op.mece * .4 * Math.sin(t * 1.25 + 1.2) * (1 - ei0 * ei0); ep = Math.sqrt(((x0 - dx) / AI) ** 2 + ((y0 - dy) / BI) ** 2) * (ep / Math.max(ei0, 1e-4)); }
          z = Math.log(Math.max(ep, 1e-4)) / LN16; }
        const wr = z - P, w = wr - Math.floor(wr), ei = Math.pow(1.6, z), par = (Math.floor(wr) & 1), cA = par ? op.a : op.b, sh = op.sombra * ss(.3, -.3, YY[k]);
        r = cA[0] - sh; g = cA[1] - sh; b = cA[2] - sh;
        if (op.brillo) { const bx = fr(t / 5) * 3 - 1.5, br = Math.exp(-Math.pow((YY[k] * .5 + (k % S) / S * 2 - 1 - bx) / .25, 2)) * op.brillo; r += (255 - r) * br; g += (255 - g) * br; b += (255 - b) * br; }
        if (op.barrido) { let d = Math.atan2(YY[k], XX[k]) - t * 1.6; d = Math.atan2(Math.sin(d), Math.cos(d)); const bm = (d < 0 ? Math.exp(d / .9) : Math.exp(-d / .06)) * .16 * ss(.05, .3, ei); r -= bm * 60; g -= bm * 58; b -= bm * 52; }
        if (op.sombra3d) { const ws = w - .07, Ls = Math.min(1, Math.max(0, ((op.grosor || .13) - Math.abs(ws - .5)) / DF[k] + .5)) * ss(.04, .16, ei) * .22; r -= Ls * 90; g -= Ls * 90; b -= Ls * 86; }
        const Lr = op.agua2 ? 0 : Math.min(1, Math.max(0, ((op.grosor || .13) - Math.abs(w - .5)) / DF[k] + .5)) * ss(.04, .16, ei);
        let cl = op.linea;
        if (op.agua2) {   // perfil de ola: cuerpo (sombra), cresta con luz y, si se pide, frente empinado y espuma
          const dg = ss(.1, .95, ei), fondoV = ss(.04, .16, ei), cuerpo = op.cuerpo || 1;
          let u = w - .5;   // -0,5..0,5 alrededor de la cresta
          if (op.asim) u = u < 0 ? u * 1.7 : u * .7;   // frente (hacia afuera) empinado, espalda suave
          const perfil = Math.pow(Math.max(0, Math.cos(Math.max(-.5, Math.min(.5, u + .07)) * 6.2832)), 1.6);
          const luzLado = op.vol ? .5 + .5 * Math.sin(TH[k] + .8) : 1;   // luz desde arriba a la izquierda
          const osc = (40 + 70 * dg) * perfil * fondoV * cuerpo * (op.vol ? 1.3 - .6 * luzLado : 1);
          r -= osc; g -= osc * .99; b -= osc * .96;
          if (op.reflejo) { const hl = Math.pow(Math.max(0, Math.cos(Math.max(-.5, Math.min(.5, u - .1)) * 6.2832)), op.asim ? 14 : 8) * (.7 + .3 * cuerpo) * fondoV * (op.vol ? .4 + .6 * luzLado : 1); r += (255 - r) * hl; g += (255 - g) * hl; b += (255 - b) * hl; }
          if (op.espuma) { const es = Math.exp(-Math.pow((u + .02) / .025, 2)) * .5 * fondoV * ss(.2, .6, ei); r += (255 - r) * es; g += (255 - g) * es; b += (255 - b) * es; }
        }
        if (op.degr) cl = [cl[0] + (205 - cl[0]) * (1 - ss(.1, .95, ei)), cl[1] + (207 - cl[1]) * (1 - ss(.1, .95, ei)), cl[2] + (212 - cl[2]) * (1 - ss(.1, .95, ei))];
        if (op.rojo) { const f2 = ss(.55, .98, ei); cl = [cl[0] + (224 - cl[0]) * f2, cl[1] + (48 - cl[1]) * f2, cl[2] + (10 - cl[2]) * f2]; }
        r += (cl[0] - r) * Lr; g += (cl[1] - g) * Lr; b += (cl[2] - b) * Lr;
        if (op.agua) { const sh2 = Math.cos(w * 6.2832) * op.agua; r -= sh2 * 14; g -= sh2 * 13; b -= sh2 * 12; }
        if (op.mecebr) { const x0 = XX[k], y0 = YY[k], cx = .35 * Math.sin(t * 1.25), br = Math.exp(-Math.pow((x0 - cx) / .18, 2) - Math.pow((y0 - .12 - .04 * Math.sin(t * 1.25 + 1)) / .09, 2)) * op.mecebr; r += (255 - r) * br; g += (253 - g) * br; b += (250 - b) * br; }
        if (op.caust) { const x0 = XX[k], y0 = YY[k], cz = Math.pow(Math.abs(Math.sin(x0 * 9 + t * 1.1) + Math.sin(y0 * 17 - t * 1.4) + Math.sin((x0 + y0) * 7 + t * .8)) / 3, 3) * op.caust; r += (255 - r) * cz; g += (252 - g) * cz; b += (246 - b) * cz; }
        if (op.gota) { const ph = (P % 1 + 1) % 1, gg = Math.exp(-ph * 9) * (1 - ss(.0, .12, ei)) * .5; r -= gg * 60; g -= gg * 58; b -= gg * 52; }
        if (op.pupila) { const pp = 1 - ss(.06 + .015 * pu, .085 + .015 * pu, ei); r += (60 - r) * pp; g += (62 - g) * pp; b += (68 - b) * pp; }
        const m = op.pupila ? 0 : Math.max(1 - ss(.07, .15 + .02 * pu, ei) * 1, Math.exp(-ei * ei / .05) * op.luz) * (op.luzOjo == null ? 1 : 1); r += (255 - r) * m; g += (252 - g) * m; b += (250 - b) * m;
        const bb = 1 - ss(.007, .007 + px * 1.1, Math.abs(BI_[k])); r += (255 - r) * bb; g += (255 - g) * bb; b += (255 - b) * bb;
      }
      // el choque: los bordes del óvalo se encienden cuando llega el anillo
      const gl = Math.min(1, Math.exp(-Math.pow(BI_[k] / .03, 2)) * ch * op.choqueIn + Math.exp(-Math.pow(BO_[k] / .03, 2)) * ch * .5);
      r += (255 - r) * gl; g += (236 - g) * gl; b += (215 - b) * gl;
      if (ARO[k]) { r += (255 - r) * ARO[k]; g += (255 - g) * ARO[k]; b += (255 - b) * ARO[k]; }
      D[q] = r; D[q + 1] = g; D[q + 2] = b; D[q + 3] = AL[k]; }
    ctx.putImageData(img, 0, 0); };
  caja.classList.add('ondas'); caja.appendChild(cv);
  const quieto = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  let t = 0, ult = 0;
  dibujar(1.04, true);
  if (quieto || op.fijo) return;
  const paso = now => { requestAnimationFrame(paso);
    if (document.hidden || (pausa && pausa())) { ult = now; return; }
    const dt = now - ult; if (dt < 32) return; t += Math.min(.1, dt / 1000); ult = now; dibujar(t + 1.04, false); };
  requestAnimationFrame(paso);
}
/*LOGO-ANIM-FIN*/
function logoOndas() {
  const h = document.querySelector('header.top'), de = document.documentElement;
  logoAnimado(document.querySelector('header.top>.logoV'), 46, () => h.classList.contains('compacto') || de.classList.contains('desplazando') || de.classList.contains('pTele'));
}

arrancar();
try { logoOndas(); } catch (e) { }
