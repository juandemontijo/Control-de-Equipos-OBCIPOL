'use strict';
/* Formatos de mantenimiento para verlos dentro del visor y del programa (3.44.3): el MM-F-33 con su lista de revisión
   marcada, la sección de la bitácora MM-F-04 con su registro fotográfico, o un PDF. Lo usan visor.js y la ficha de
   «Control de equipos» del programa (mismo archivo). Sin dependencias ni HTML con «onclick». */
(function () {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fecha = f => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(f || ''); return m ? m[3] + '/' + m[2] + '/' + m[1] : (f || ''); };
  const fila = (k, v) => v ? '<tr><th>' + esc(k) + '</th><td>' + esc(v) + '</td></tr>' : '';
  const COLS = ['volqueta', 'camabaja', 'tanque', 'estacas'];

  function mm33(m, v, cat) {
    const hechos = new Set(v.hechos || []);
    let h = '<div class="fmx-cab"><div><b>Control de Mantenimiento Preventivo</b><span>Equipos de transporte</span></div><em>MM-F-33</em></div>' +
      '<table class="fmx-t">' + fila('Fecha', fecha(m.fecha)) + fila('Lugar', m.lugar) + fila('Tipo de vehículo', v.vehiculo) + fila('Placa', v.placa) +
      fila('Kilometraje', v.km) + '</table>';
    if (cat && cat.grupos) {
      h += '<div class="fmx-n">' + hechos.size + ' renglones marcados</div>';
      for (const g of cat.grupos) {
        h += '<div class="fmx-g">' + esc(g.num + '. ' + g.nombre) + '</div>';
        h += (g.items || []).map(it => '<div class="fmx-i' + (hechos.has(it.codigo) ? ' si' : '') + '"><span class="ck" aria-hidden="true">' + (hechos.has(it.codigo) ? '☑' : '☐') +
          '</span><span>' + esc(it.detalle) + (it.accion ? ' <small>– ' + esc(it.accion) + '</small>' : '') + '</span></div>').join('');
      }
      const ap = (cat.aplica || []);
      if (ap.length) {
        h += '<div class="fmx-g">Según aplique' + (v.aplica ? ' · ' + esc(v.aplica) : '') + '</div>';
        h += ap.map(a => { const si = hechos.has(a.codigo); return '<div class="fmx-i' + (si ? ' si' : '') + '"><span class="ck" aria-hidden="true">' + (si ? '☑' : '☐') + '</span><span>' + esc(a.texto) + '</span></div>'; }).join('');
      }
    } else if (hechos.size) {
      h += '<div class="fmx-g">Renglones marcados</div><div class="fmx-p">' + [...hechos].map(esc).join(', ') + '</div>';
    }
    h += '<div class="fmx-g">Filtros y/o repuestos remplazados</div>' + ((v.repuestos || []).length ? '<ul class="fmx-l">' + v.repuestos.map(r => '<li>' + esc(r) + '</li>').join('') + '</ul>' : '<div class="fmx-p vac">Ninguno</div>');
    h += '<div class="fmx-g">Observaciones</div><div class="fmx-p">' + (v.observ ? esc(v.observ) : '<span class="vac">Sin observaciones</span>') + '</div>';
    if (v.proximo) h += '<div class="fmx-g">Próximo mantenimiento</div><div class="fmx-p">' + esc(v.proximo) + '</div>';
    return h;
  }

  function mm04(m, v) {
    let h = '<div class="fmx-cab"><div><b>Bitácora de Mantenimiento</b><span>' + esc(v.equipo || '') + '</span></div><em>MM-F-04</em></div>' +
      '<table class="fmx-t">' + fila('Equipo', v.equipo) + fila('Modelo', v.modelo) + fila('Serie', v.serie) + fila('Fecha', fecha(m.fecha)) + fila('Lugar', m.lugar) +
      fila('Horómetro / km', m.lectura) + fila('Responsable', v.respon) + '</table>';
    h += '<div class="fmx-g">Acciones (mantenimientos, cambios de repuestos, consumo de aceites, otros)</div><div class="fmx-p">' + (v.acciones ? esc(v.acciones) : '<span class="vac">—</span>') + '</div>';
    h += '<div class="fmx-g">Observaciones o pendientes</div><div class="fmx-p">' + (v.observ ? esc(v.observ) : '<span class="vac">—</span>') + '</div>';
    const fotos = v.fotos || [], n = Math.max(v.nFotos || 0, fotos.length);
    if (n || v.desc) {
      h += '<div class="fmx-g">Registro fotográfico · ' + esc(fecha(m.fecha)) + '</div>';
      if (v.desc) h += '<div class="fmx-p">' + esc(v.desc) + '</div>';
      if (n) {
        h += '<div class="fmx-fotos">' + fotos.map((f, i) => '<figure class="fmx-f"><img data-foto="' + esc(f) + '" alt="Foto ' + (i + 1) + '"><figcaption>' + (i + 1) + '</figcaption></figure>').join('') + '</div>';
        if (fotos.length < n) h += '<div class="fmx-p vac">Faltan ' + (n - fotos.length) + ' de ' + n + ' fotos por publicar: aparecen en unos minutos.</div>';
      }
    }
    return h;
  }

  /* html(m, cat, opc): opc.pdf → dirección para ver el PDF; opc.bajar → texto del botón para bajar el original. */
  function html(m, cat, opc) {
    opc = opc || {};
    const v = m.ver || { tipo: m.doc ? (/\.pdf$/i.test(m.docNom || '') ? 'pdf' : 'doc') : '' };
    let h = '<div class="fmx">';
    if (v.tipo === 'mm33') h += mm33(m, v, cat);
    else if (v.tipo === 'mm04') h += mm04(m, v);
    else if (v.tipo === 'pdf') h += opc.pdf ? '<iframe class="fmx-pdf" src="' + esc(opc.pdf) + '" title="' + esc(m.docNom || 'Formato') + '"></iframe>' : '<div class="fmx-p vac">Cargando el PDF…</div>';
    else if (v.tipo === 'hse') h += '<div class="fmx-p vac">Registro fotográfico ' + esc(m.docNom || '') + '.</div>';
    else h += '<div class="fmx-p vac">Este formato (' + esc(m.docNom || 'documento') + ') todavía no se puede ver aquí.</div>';
    if (opc.bajar) h += '<div class="fmx-acc"><button type="button" class="fmx-bajar" data-bajar="1">' + esc(opc.bajar) + '</button></div>';
    return h + '</div>';
  }

  /* titulo del botón de la lista */
  function rotulo(m) {
    return { fecha: fecha(m.fecha), fuente: m.fuente, texto: (m.fuente === 'MM-F-04' ? 'Bitácora de mantenimiento' : m.fuente === 'HSE-F-02' ? 'Registro fotográfico' : 'Mantenimiento preventivo') + (m.lectura ? ' · ' + m.lectura : '') };
  }

  window.FMT = { html, rotulo, fecha };
})();
