'use strict';
/*
 * Pantallas de la app y roles:
 *  - local:   partido rápido en un solo celular (sin cuenta, se guarda en el celular)
 *  - control: planillero con cuenta; guarda en la nube y transmite el estado
 *  - camara:  celular que filma; recibe el estado y lo dibuja sobre el video
 *  - tablero: pantalla de marcador grande (TV, tablet, notebook)
 */
window.BL = window.BL || {};
(function (BL) {
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const J = BL.juego, N = BL.nube, S = BL.escenario;
  const CLAVE_LOCAL = 'basquet-live:estado';
  const CLAVE_LOGOS = 'basquet-live:logos';
  const CLAVE_RESPALDO = 'basquet-live:partido:';
  const CLAVE_VIDEO = 'basquet-live:video-en-control';
  const ACCIONES_CON_JUGADOR = ['p1', 'p2', 'p3', 'falta', 'ast', 'rob', 'reb'];

  const esc = t => String(t == null ? '' : t).replace(/[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function ponerTexto(el, txt) { if (el && el.textContent !== txt) el.textContent = txt; }

  BL.app = {};

  let toastTimer = null;
  BL.aviso = function (msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 4500);
  };

  let usuario = null;
  let vistaActual = null;
  let rol = null;        // 'local' | 'control' | 'camara' | 'tablero' | 'ver' | null
  let partido = null;    // control: { id, codigo, estado } — seguidores: { codigo }
  let canal = null;
  let logosLocal = [null, null];
  let logosPartido = [null, null]; // logos de los equipos del partido en la nube
  let logosTablero = [null, null];
  let ultimoMensaje = 0, estadoCanal = '';

  try { logosLocal = JSON.parse(localStorage.getItem(CLAVE_LOGOS)) || [null, null]; } catch (_) { logosLocal = [null, null]; }

  /* ===================== Pantallas y rutas ===================== */

  function mostrar(nombre) {
    $$('.vista').forEach(v => { v.hidden = v.id !== 'v-' + nombre; });
    document.body.classList.toggle('modo-tablero', nombre === 'tablero');
    document.body.classList.toggle('modo-camara', nombre === 'camara');
    document.body.classList.toggle('modo-juego', nombre === 'juego');
    vistaActual = nombre;
    window.scrollTo(0, 0);
  }

  function requiereSesion() {
    if (usuario) return true;
    BL.aviso('Para esto necesitás entrar con tu cuenta.');
    location.hash = '#/';
    return false;
  }

  async function navegar() {
    salirDeRol();
    // Ningún diálogo queda abierto al cambiar de pantalla (el del video grabado sí, para no perderlo).
    $$('dialog[open]').forEach(d => { if (d.id !== 'dlgVideo') d.close(); });
    const p = location.hash.replace(/^#\/?/, '').split('/');
    switch (p[0]) {
      case '':
        mostrar('inicio'); renderInicio(); break;
      case 'equipos':
        if (requiereSesion()) { mostrar('equipos'); cargarEquipos(); }
        break;
      case 'partidos':
        if (requiereSesion()) { mostrar('partidos'); cargarPartidos(); }
        break;
      case 'nuevo':
        if (requiereSesion()) { mostrar('nuevo'); prepararNuevo(); }
        break;
      case 'juego':
        if (p[1] === 'local') abrirLocal();
        else if (requiereSesion()) abrirControl(p[1]);
        break;
      case 'camara':
      case 'tablero':
        abrirSeguidor(p[1], p[0]);
        break;
      case 'ver':
        abrirVer(p[1]);
        break;
      case 'planilla':
        if (requiereSesion()) abrirPlanilla(p[1]);
        break;
      default:
        location.hash = '#/';
    }
  }

  // Al dejar una pantalla de partido: se para el reloj, se guarda y se corta la conexión.
  function salirDeRol() {
    if (!rol) return;
    if ((rol === 'local' || rol === 'control') && J.E.corriendo) J.toggleReloj();
    if (rol === 'control') {
      clearTimeout(timerGuardar);
      guardarNube();
    }
    if (rol === 'camara' || rol === 'control') { BL.envivo.emisor.detener(); S.alCambiarFuente = null; }
    if (rol === 'ver') BL.envivo.espectador.cerrar();
    if (canal) { canal.cerrar(); canal = null; }
    cerrarVer();
    if (S.montado()) S.desmontar();
    if ($('#dlgJugador').open) cerrarJugador(undefined);
    rol = null;
    partido = null;
    ponerRed('');
    pedirWakeLock();
  }

  /* ===================== Inicio y sesión ===================== */

  function renderInicio() {
    $('#sinNube').hidden = N.disponible;
    $('#formLogin').hidden = !N.disponible || !!usuario;
    $('#menuSesion').hidden = !usuario;
    $('#txtUsuario').textContent = usuario ? usuario.email : '';
  }

  $('#formLogin').addEventListener('submit', async ev => {
    ev.preventDefault();
    const b = $('#btnEntrar');
    b.disabled = true;
    try { await N.entrar($('#lgEmail').value.trim(), $('#lgPass').value); }
    catch (e) { BL.aviso(e.message); }
    b.disabled = false;
  });

  $('#btnRegistrar').addEventListener('click', async () => {
    if (!$('#formLogin').reportValidity()) return;
    const b = $('#btnRegistrar');
    b.disabled = true;
    try {
      const conSesion = await N.registrar($('#lgEmail').value.trim(), $('#lgPass').value);
      if (!conSesion) BL.aviso('Te mandamos un mail para confirmar la cuenta. Confirmala y después tocá Entrar.');
    } catch (e) { BL.aviso(e.message); }
    b.disabled = false;
  });

  $('#btnSalir').addEventListener('click', () => N.salir());

  function unirse(tipo) {
    const cod = $('#inCodigo').value.trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(cod)) { BL.aviso('El código tiene 6 letras o números.'); return; }
    location.hash = '#/' + tipo + '/' + cod;
  }
  $('#btnUnirCamara').addEventListener('click', () => unirse('camara'));
  $('#btnUnirTablero').addEventListener('click', () => unirse('tablero'));
  $('#btnUnirVer').addEventListener('click', () => unirse('ver'));
  $('#inCodigo').addEventListener('input', ev => { ev.target.value = ev.target.value.toUpperCase(); });

  /* ===================== Logos ===================== */

  // Achica la imagen a 256 px para guardarla liviana.
  function procesarLogo(file) {
    return new Promise((resolver, rechazar) => {
      const url = URL.createObjectURL(file);
      const im = new Image();
      im.onload = () => {
        const w0 = im.naturalWidth || 256, h0 = im.naturalHeight || 256;
        const f = Math.min(1, 256 / Math.max(w0, h0));
        const cv = document.createElement('canvas');
        cv.width = Math.max(1, Math.round(w0 * f));
        cv.height = Math.max(1, Math.round(h0 * f));
        cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height);
        URL.revokeObjectURL(url);
        resolver(cv.toDataURL('image/png'));
      };
      im.onerror = () => { URL.revokeObjectURL(url); rechazar(new Error('La imagen no es válida.')); };
      im.src = url;
    });
  }

  function verLogo(img, dataUrl) {
    if (dataUrl) img.src = dataUrl; else img.removeAttribute('src');
  }

  /* ===================== Equipos ===================== */

  let equipos = [];
  let edEquipo = null;

  async function cargarEquipos() {
    const cont = $('#listaEquipos');
    cont.innerHTML = '<p class="nota">Cargando…</p>';
    try { equipos = await N.equipos(); }
    catch (e) { cont.innerHTML = '<p class="nota">' + esc(e.message) + '</p>'; return; }
    if (!equipos.length) {
      cont.innerHTML = '<p class="nota">Todavía no cargaste equipos. Tocá ➕ Equipo.</p>';
      return;
    }
    cont.innerHTML = equipos.map(e =>
      '<button class="item" data-id="' + esc(e.id) + '">' +
      '<span class="franja" style="background:' + esc(e.color) + '"></span>' +
      (e.logo ? '<img src="' + esc(e.logo) + '" alt="">' : '<span class="sin-logo">' + esc(e.corto) + '</span>') +
      '<span class="item-txt"><b>' + esc(e.nombre) + '</b><small>' + esc(e.corto) + ' · ' +
      e.jugadores.filter(j => j.activo).length + ' jugadores</small></span></button>').join('');
  }

  $('#listaEquipos').addEventListener('click', ev => {
    const b = ev.target.closest('.item[data-id]');
    if (b) abrirEditorEquipo(equipos.find(e => e.id === b.dataset.id));
  });
  $('#btnNuevoEquipo').addEventListener('click', () => abrirEditorEquipo(null));

  function abrirEditorEquipo(eq) {
    edEquipo = eq
      ? { id: eq.id, logo: eq.logo, jugadores: eq.jugadores.map(j => Object.assign({}, j)), borrados: [] }
      : { id: null, logo: null, jugadores: [], borrados: [] };
    $('#eqTitulo').textContent = eq ? 'Editar equipo' : 'Nuevo equipo';
    $('#eqNombre').value = eq ? eq.nombre : '';
    $('#eqCorto').value = eq ? eq.corto : '';
    $('#eqColor').value = eq ? eq.color : '#1e6bd6';
    $('#eqBorrar').hidden = !eq;
    verLogo($('#eqLogoPrev'), edEquipo.logo);
    renderPlantel();
    $('#dlgEquipo').showModal();
  }

  function renderPlantel() {
    const filas = edEquipo.jugadores.map((j, k) =>
      '<tr data-k="' + k + '">' +
      '<td><input type="number" min="0" max="99" class="jNum" value="' + (Number.isInteger(j.numero) ? j.numero : '') + '"></td>' +
      '<td><input class="jNom" maxlength="40" value="' + esc(j.nombre) + '"></td>' +
      '<td><input type="checkbox" class="jAct"' + (j.activo !== false ? ' checked' : '') + '></td>' +
      '<td><button type="button" class="jQuitar" title="Quitar">✕</button></td></tr>').join('');
    $('#eqJugadores').innerHTML = filas || '<tr><td colspan="4" class="nota">Sin jugadores.</td></tr>';
  }

  function leerPlantel() {
    $$('#eqJugadores tr[data-k]').forEach(tr => {
      const j = edEquipo.jugadores[Number(tr.dataset.k)];
      j.numero = parseInt($('.jNum', tr).value, 10);
      j.nombre = $('.jNom', tr).value.trim();
      j.activo = $('.jAct', tr).checked;
    });
  }

  $('#eqAgregarJugador').addEventListener('click', () => {
    leerPlantel();
    const usados = edEquipo.jugadores.map(j => j.numero).filter(Number.isInteger);
    let n = 4;
    while (usados.indexOf(n) >= 0 && n < 99) n++;
    edEquipo.jugadores.push({ numero: n, nombre: '', activo: true });
    renderPlantel();
    const ultimos = $$('#eqJugadores .jNom');
    if (ultimos.length) ultimos[ultimos.length - 1].focus();
  });

  $('#eqJugadores').addEventListener('click', ev => {
    const b = ev.target.closest('.jQuitar');
    if (!b) return;
    leerPlantel();
    const k = Number(b.closest('tr').dataset.k);
    const [j] = edEquipo.jugadores.splice(k, 1);
    if (j && j.id) edEquipo.borrados.push(j.id);
    renderPlantel();
  });

  $('#eqLogo').addEventListener('change', async ev => {
    const f = ev.target.files[0];
    ev.target.value = '';
    if (!f) return;
    try { edEquipo.logo = await procesarLogo(f); verLogo($('#eqLogoPrev'), edEquipo.logo); }
    catch (e) { BL.aviso(e.message); }
  });
  $('#eqQuitarLogo').addEventListener('click', () => { edEquipo.logo = null; verLogo($('#eqLogoPrev'), null); });
  $('#eqCancelar').addEventListener('click', () => $('#dlgEquipo').close());

  $('#formEquipo').addEventListener('submit', async ev => {
    ev.preventDefault();
    leerPlantel();
    const malos = edEquipo.jugadores.filter(j => !Number.isInteger(j.numero) || j.numero < 0 || j.numero > 99);
    if (malos.length) { BL.aviso('Cada jugador necesita un número del 0 al 99.'); return; }
    const activos = edEquipo.jugadores.filter(j => j.activo).map(j => j.numero);
    if (new Set(activos).size !== activos.length) { BL.aviso('Hay números repetidos entre los jugadores activos.'); return; }
    const b = $('#eqGuardar');
    b.disabled = true;
    try {
      await N.guardarEquipo({
        id: edEquipo.id,
        nombre: $('#eqNombre').value.trim(),
        corto: $('#eqCorto').value.trim().toUpperCase(),
        color: $('#eqColor').value,
        logo: edEquipo.logo,
        jugadores: edEquipo.jugadores,
        borrados: edEquipo.borrados
      });
      $('#dlgEquipo').close();
      cargarEquipos();
    } catch (e) { BL.aviso(e.message); }
    b.disabled = false;
  });

  $('#eqBorrar').addEventListener('click', async () => {
    if (!edEquipo.id) return;
    if (!confirm('¿Borrar el equipo y su plantel? Los partidos ya jugados se conservan (sin el logo).')) return;
    try {
      await N.borrarEquipo(edEquipo.id);
      $('#dlgEquipo').close();
      cargarEquipos();
    } catch (e) { BL.aviso(e.message); }
  });

  /* ===================== Partidos ===================== */

  function fecha(iso) {
    const d = new Date(iso);
    return d.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' }) + ' ' +
      d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
  }

  async function cargarPartidos() {
    const cont = $('#listaPartidos');
    cont.innerHTML = '<p class="nota">Cargando…</p>';
    let lista;
    try { lista = await N.partidos(); }
    catch (e) { cont.innerHTML = '<p class="nota">' + esc(e.message) + '</p>'; return; }
    if (!lista.length) { cont.innerHTML = '<p class="nota">Todavía no hay partidos.</p>'; return; }
    cont.innerHTML = lista.map(p =>
      '<div class="item partido">' +
      '<span class="item-txt"><b>' + esc(p.local_nombre) + ' ' + p.pts_local + ' – ' + p.pts_visitante + ' ' + esc(p.visitante_nombre) + '</b>' +
      '<small>' + fecha(p.fecha) + (p.lugar ? ' · ' + esc(p.lugar) : '') + ' · código ' + esc(p.codigo) +
      (p.estado === 'en_curso' ? ' · <span class="en-curso">en curso</span>' : ' · finalizado') + '</small></span>' +
      '<span class="item-acc">' +
      '<a class="boton" href="#/juego/' + esc(p.id) + '">' + (p.estado === 'en_curso' ? 'Continuar' : 'Abrir') + '</a>' +
      '<a class="boton" href="#/planilla/' + esc(p.id) + '">Planilla</a>' +
      '<button data-link="' + esc(p.codigo) + '" title="Compartir link de seguimiento">🔗</button>' +
      '<button data-borrar="' + esc(p.id) + '" title="Borrar">🗑</button>' +
      '</span></div>').join('');
  }

  $('#listaPartidos').addEventListener('click', async ev => {
    const l = ev.target.closest('[data-link]');
    if (l) { compartirURL(location.origin + location.pathname + '#/ver/' + l.dataset.link, 'Seguí el partido'); return; }
    const b = ev.target.closest('[data-borrar]');
    if (!b) return;
    if (!confirm('¿Borrar este partido y sus estadísticas? No se puede deshacer.')) return;
    try { await N.borrarPartido(b.dataset.borrar); localStorage.removeItem(CLAVE_RESPALDO + b.dataset.borrar); cargarPartidos(); }
    catch (e) { BL.aviso(e.message); }
  });

  /* ===================== Nuevo partido ===================== */

  async function prepararNuevo() {
    const sl = $('#nvLocal'), sv = $('#nvVisitante');
    sl.innerHTML = sv.innerHTML = '<option>Cargando…</option>';
    try { equipos = await N.equipos(); } catch (e) { BL.aviso(e.message); return; }
    const opciones = equipos.map(e => '<option value="' + esc(e.id) + '">' + esc(e.nombre) + '</option>').join('');
    sl.innerHTML = sv.innerHTML = opciones;
    if (equipos.length > 1) sv.selectedIndex = 1;
    const faltan = equipos.length < 2;
    $('#nvSinEquipos').hidden = !faltan;
    $('#nvCrear').disabled = faltan;
  }

  $('#formNuevo').addEventListener('submit', async ev => {
    ev.preventDefault();
    const eqL = equipos.find(e => e.id === $('#nvLocal').value);
    const eqV = equipos.find(e => e.id === $('#nvVisitante').value);
    if (!eqL || !eqV) return;
    if (eqL.id === eqV.id) { BL.aviso('Elegí dos equipos distintos.'); return; }
    const plantel = e => e.jugadores.filter(j => j.activo).map(j => ({ id: j.id, numero: j.numero, nombre: j.nombre }));
    const num = (id, def) => { const v = parseFloat($(id).value); return isNaN(v) ? def : v; };
    const E = J.estadoNuevo({
      config: {
        periodos: Math.round(num('#nvPeriodos', 4)),
        minPeriodo: num('#nvMin', 10),
        minSupl: num('#nvSupl', 5),
        pedirJugador: $('#nvPedirJugador').checked
      },
      equipos: [
        { nombre: eqL.nombre, corto: eqL.corto, color: eqL.color, jugadores: plantel(eqL) },
        { nombre: eqV.nombre, corto: eqV.corto, color: eqV.color, jugadores: plantel(eqV) }
      ]
    });
    const b = $('#nvCrear');
    b.disabled = true;
    try {
      const r = await N.crearPartido({
        local_id: eqL.id, visitante_id: eqV.id,
        local_nombre: eqL.nombre, visitante_nombre: eqV.nombre,
        lugar: $('#nvLugar').value.trim(), juego: E
      });
      location.hash = '#/juego/' + r.id;
    } catch (e) { BL.aviso(e.message); }
    b.disabled = false;
  });

  /* ===================== Partido: local y control ===================== */

  function guardarLocal() {
    try { localStorage.setItem(CLAVE_LOCAL, JSON.stringify(J.E)); } catch (_) { /* sin espacio */ }
  }

  function abrirLocal() {
    let guardado = null;
    try { guardado = JSON.parse(localStorage.getItem(CLAVE_LOCAL)); } catch (_) { guardado = null; }
    J.cargar(guardado, 'local');
    S.ponerLogos(logosLocal);
    prepararJuego('local');
  }

  async function abrirControl(id) {
    mostrar('juego');
    let p;
    try { p = await N.partido(id); }
    catch (e) { BL.aviso(e.message); location.hash = '#/partidos'; return; }
    // Si en este celular hay una versión más nueva sin subir (se cortó internet), gana esa.
    let juego = p.juego;
    try {
      const resp = JSON.parse(localStorage.getItem(CLAVE_RESPALDO + id));
      if (resp && (resp.rev || 0) > (juego.rev || 0)) juego = resp;
    } catch (_) { /* sin respaldo */ }
    J.cargar(juego, 'control');
    partido = { id: p.id, codigo: p.codigo, estado: p.estado, youtube: p.youtube_id || null };
    try {
      const pub = await N.publico(p.codigo);
      logosPartido = (pub && pub.logos) || [null, null];
    } catch (_) { logosPartido = [null, null]; }
    S.ponerLogos(logosPartido);
    canal = N.canal(p.codigo, {
      pedir: transmitir,
      rtc: pl => { if (rol === 'control') BL.envivo.emisor.manejar(pl); },
      conexion: st => {
        estadoCanal = st;
        if (st === 'SUBSCRIBED') { transmitir(); BL.envivo.emisor.anunciar(); }
      }
    });
    // Si el planillero también filma (🎥 Video → Cámara), transmite el video al seguimiento.
    BL.envivo.emisor.iniciar(canal, S.streamEnVivo);
    S.alCambiarFuente = () => { if (rol === 'control') BL.envivo.emisor.reiniciar(); };
    prepararJuego('control');
    if (juego !== p.juego) guardarNube();
  }

  function prepararJuego(r) {
    rol = r;
    mostrar('juego');
    S.montar($('#slotJuego'), { archivo: true });
    let conVideo = true;
    if (r === 'control') conVideo = localStorage.getItem(CLAVE_VIDEO) === '1';
    ponerVideo(conVideo);
    render();
    pedirWakeLock();
  }

  function ponerVideo(si) {
    if (!si && S.grabando()) { BL.aviso('Detené la grabación antes de ocultar el video.'); return; }
    $('#slotJuego').hidden = !si;
    $('#v-juego .juego').classList.toggle('sin-video', !si);
    $('#btnVerVideo').classList.toggle('activo', si);
    if (rol === 'control') localStorage.setItem(CLAVE_VIDEO, si ? '1' : '0');
  }
  $('#btnVerVideo').addEventListener('click', () => ponerVideo($('#slotJuego').hidden));

  /* ---------- Guardado en la nube y transmisión ---------- */

  let timerGuardar = null, guardando = false, pendiente = false, errorGuardado = false;

  function programarGuardado() {
    if (!partido || !partido.id) return;
    try { localStorage.setItem(CLAVE_RESPALDO + partido.id, JSON.stringify(J.E)); } catch (_) { /* sin espacio */ }
    clearTimeout(timerGuardar);
    timerGuardar = setTimeout(guardarNube, 800);
  }

  async function guardarNube() {
    if (!partido || !partido.id || rol !== 'control') return;
    if (guardando) { pendiente = true; return; }
    guardando = true;
    const id = partido.id;
    const foto = JSON.parse(JSON.stringify(J.E));
    try {
      await N.guardarJuego(id, foto, partido.estado);
      errorGuardado = false;
      if (partido && partido.id === id) ponerRed('☁ Guardado', 'ok');
    } catch (e) {
      errorGuardado = true;
      if (partido && partido.id === id) ponerRed('⚠ Sin conexión: se guarda en el celular y reintenta', 'error');
    }
    guardando = false;
    if (pendiente) { pendiente = false; guardarNube(); }
  }

  function transmitir() {
    if (canal && rol === 'control') canal.enviar('estado', J.vista());
  }

  setInterval(() => { if (rol === 'control' && J.E.corriendo) transmitir(); }, 1000);
  setInterval(() => {
    if (rol === 'control' && (J.E.corriendo || errorGuardado)) guardarNube();
  }, 5000);

  function ponerRed(txt, clase) {
    const el = $('#estadoRed');
    el.hidden = !txt;
    el.textContent = txt || '';
    el.className = 'red ' + (clase || '');
  }

  J.hooks.tiempoBase = S.tiempoBase;
  J.hooks.esVideo = S.esVideo;
  J.hooks.bocina = seg => { if (J.E.config.bocina && rol !== 'camara') S.bocina(seg); };
  J.hooks.cambio = motivo => {
    if (rol === 'local') guardarLocal();
    else if (rol === 'control' && motivo !== 'carga') { programarGuardado(); transmitir(); }
    if (motivo === 'remoto') { ultimoMensaje = Date.now(); if (rol === 'ver') verCambioRemoto(); }
    if (vistaActual === 'juego') render();
    if (motivo === 'reloj' || motivo === 'fin') pedirWakeLock();
  };

  /* ---------- Controles del partido ---------- */

  const BOTONES = [
    ['p1', '+1', 'puntos'], ['p2', '+2', 'puntos'], ['p3', '+3', 'puntos'], ['m1', '−1', 'menos'],
    ['falta', 'Falta', ''], ['ast', 'Asist.', ''], ['rob', 'Robo', ''], ['reb', 'Rebote', ''],
    ['tm', 'T. muerto', '']
  ];

  $$('.equipo').forEach(div => {
    const i = Number(div.dataset.eq);
    div.innerHTML =
      '<div class="cab"><img class="logo" alt=""><span class="nombre"></span>' +
      '<button type="button" class="btn-cambio" data-a="cambio" title="Cambio de jugadores">⇄</button><span class="pts">0</span></div>' +
      '<div class="botones">' +
      BOTONES.map(([a, txt, cls]) =>
        '<button data-a="' + a + '" class="' + cls + '">' + txt +
        (['falta', 'ast', 'rob', 'reb', 'tm'].indexOf(a) >= 0 ? ' <b data-n="' + a + '">0</b>' : '') +
        '</button>').join('') +
      '</div>';
    div.addEventListener('click', ev => {
      const b = ev.target.closest('button[data-a]');
      if (b) accionPedida(i, b.dataset.a);
    });
  });

  async function accionPedida(i, a) {
    if (a === 'cambio') { abrirCambio(i); return; }
    const E = J.E;
    const pedir = E.config.pedirJugador && ACCIONES_CON_JUGADOR.indexOf(a) >= 0 &&
      (rol === 'control' || E.equipos[i].jugadores.length > 0);
    if (!pedir) { J.accionEquipo(i, a, null); return; }
    const jug = await elegirJugador(i, a);
    if (jug === undefined) return; // canceló
    J.accionEquipo(i, a, jug);
  }

  function render() {
    if (!rol || (rol !== 'local' && rol !== 'control')) return;
    const E = J.E;
    E.equipos.forEach((t, i) => {
      const div = $('.equipo[data-eq="' + i + '"]');
      div.style.setProperty('--c', t.color);
      const logo = rol === 'local' ? logosLocal[i] : logosPartido[i];
      const img = $('.logo', div);
      if (logo) { if (img.getAttribute('src') !== logo) img.src = logo; } else img.removeAttribute('src');
      ponerTexto($('.nombre', div), t.nombre);
      ponerTexto($('.pts', div), String(t.pts));
      const fp = t.faltasPer[J.clavePer()] || 0;
      ponerTexto($('[data-n="falta"]', div), fp + '/' + t.faltas);
      $('[data-n="falta"]', div).classList.toggle('bonus', fp >= 5);
      ['ast', 'rob', 'reb', 'tm'].forEach(k => ponerTexto($('[data-n="' + k + '"]', div), String(t[k])));
      $$('.corto' + i).forEach(el => ponerTexto(el, t.corto));
      const bp = $('#btnPos' + i), bf = $('#btnFlecha' + i);
      bp.style.setProperty('--c', t.color);
      bf.style.setProperty('--c', t.color);
      bp.classList.toggle('activo', E.posesion === i);
      bf.classList.toggle('activo', E.flecha === i);
    });
    const br = $('#btnReloj');
    br.textContent = E.corriendo ? '⏸ Parar' : '▶ Iniciar';
    br.classList.toggle('verde', !E.corriendo);
    br.classList.toggle('rojo', E.corriendo);
    $('#btnDeshacer').disabled = !J.puedeDeshacer();
    $('#btnStatsTodos').classList.toggle('activo', !!E.mostrarStats);
    const ctl = rol === 'control';
    $('#jgCodigo').hidden = !ctl;
    if (ctl) $('#jgCodigo').textContent = 'Código ' + partido.codigo;
    $('#btnCompartirCodigo').hidden = !ctl;
    $('#btnFinalizar').hidden = !ctl;
    if (ctl) {
      const fin = partido.estado === 'finalizado';
      $('#btnFinalizar').innerHTML = fin ? '↺<span class="txt"> Reabrir</span>' : '🏁<span class="txt"> Finalizar</span>';
      $('#btnFinalizar').title = fin ? 'Reabrir' : 'Finalizar';
    }
    $('#btnNuevo').hidden = ctl;
    $('#jgVolver').setAttribute('href', ctl ? '#/partidos' : '#/');
    $$('[data-solo-local]').forEach(el => { el.hidden = ctl; });
    S.render();
    actualizarRelojes(true);
  }

  const cacheReloj = {};
  function actualizarRelojes(forzar) {
    const E = J.E;
    const vals = { txtPeriodo: BL.fmt.periodo(E), txtJuego: BL.fmt.juego(E.juegoMs), txtPosesion: BL.fmt.posesion(E.posMs) };
    Object.keys(vals).forEach(id => {
      if (!forzar && cacheReloj[id] === vals[id]) return;
      cacheReloj[id] = vals[id];
      document.getElementById(id).textContent = vals[id];
    });
    $('#txtJuego').classList.toggle('parado', !E.corriendo);
    $('#txtPosesion').classList.toggle('apagado', !J.posesionActiva());
  }

  $('#btnReloj').addEventListener('click', () => { const m = J.toggleReloj(); if (m) BL.aviso(m); });
  $('#btn24').addEventListener('click', () => J.reiniciarPosesion(J.E.config.posesion));
  $('#btn14').addEventListener('click', () => J.reiniciarPosesion(J.E.config.posesionCorta));
  $('#btnAjustar').addEventListener('click', () => {
    const j = prompt('Tiempo de juego (mm:ss, o segundos como 45.3):', BL.fmt.juego(J.E.juegoMs));
    if (j === null) return;
    const ms = BL.fmt.tiempo(j);
    if (ms === null) { BL.aviso('Tiempo inválido.'); return; }
    const p = prompt('Reloj de posesión (segundos):', (J.E.posMs / 1000).toFixed(1));
    J.ajustar(ms, p === null ? null : BL.fmt.tiempo(p));
  });
  $('#btnPeriodo').addEventListener('click', () => {
    const prox = J.E.periodo + 1;
    if (!confirm('¿Pasar a ' + (prox > J.E.config.periodos ? 'el suplementario' : 'el período ' + prox) + '?')) return;
    J.siguientePeriodo();
  });
  [0, 1].forEach(i => {
    $('#btnPos' + i).addEventListener('click', () => J.darPosesion(i));
    $('#btnFlecha' + i).addEventListener('click', () => J.ponerFlecha(i));
  });
  $('#btnStatsTodos').addEventListener('click', () => J.toggleStats());
  $('#btnDeshacer').addEventListener('click', () => { if (!J.deshacer()) BL.aviso('No hay nada para deshacer.'); });

  $('#btnNuevo').addEventListener('click', () => {
    if (S.grabando()) { BL.aviso('Detené la grabación antes de empezar otro partido.'); return; }
    if (!confirm('¿Empezar un partido nuevo? Se ponen en cero puntos, estadísticas y relojes (se mantienen equipos y logos).')) return;
    J.cargar(J.estadoNuevo({ config: J.E.config, equipos: J.E.equipos }), 'local');
    guardarLocal();
    render();
  });

  $('#btnFinalizar').addEventListener('click', async () => {
    if (!partido) return;
    const fin = partido.estado !== 'finalizado';
    if (fin && !confirm('¿Finalizar el partido? Queda en el historial; lo podés reabrir.')) return;
    if (fin && J.E.corriendo) J.toggleReloj();
    partido.estado = fin ? 'finalizado' : 'en_curso';
    clearTimeout(timerGuardar);
    await guardarNube();
    render();
    if (fin) abrirPlanillaActual();
  });

  $('#btnCompartirCodigo').addEventListener('click', () => {
    $('#invCodigo').textContent = partido.codigo;
    $('#invYoutube').value = partido.youtube ? 'https://youtu.be/' + partido.youtube : '';
    ponerTexto($('#invYoutubeEstado'), partido.youtube ? '✓ El seguimiento muestra este video de YouTube.' : '');
    $('#dlgInvitar').showModal();
  });
  function linkRol(tipo) { return location.origin + location.pathname + '#/' + tipo + '/' + partido.codigo; }
  function compartirLink(tipo) {
    const texto = tipo === 'camara' ? 'Filmá el partido con el marcador' : tipo === 'ver' ? 'Seguí el partido en vivo' : 'Marcador en vivo';
    compartirURL(linkRol(tipo), texto);
  }
  // Menú de compartir del celular; si no hay, copia el link.
  async function compartirURL(url, texto) {
    if (navigator.share) { try { await navigator.share({ title: 'Básquet Live', text: texto, url }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
    try { await navigator.clipboard.writeText(url); BL.aviso('Link copiado: ' + url); }
    catch (_) { prompt('Copiá este link:', url); }
  }
  $('#invCamara').addEventListener('click', () => compartirLink('camara'));
  $('#invTablero').addEventListener('click', () => compartirLink('tablero'));
  $('#invVer').addEventListener('click', () => compartirLink('ver'));
  $('#invCerrar').addEventListener('click', () => $('#dlgInvitar').close());

  $('#invYoutubeGuardar').addEventListener('click', async () => {
    const txt = $('#invYoutube').value.trim();
    const id = txt ? BL.idYoutube(txt) : null;
    if (txt && !id) { BL.aviso('Ese link no parece de un video de YouTube. Copiá el link del vivo (por ejemplo youtube.com/live/… o youtu.be/…).'); return; }
    const b = $('#invYoutubeGuardar');
    b.disabled = true;
    try {
      await N.guardarYoutube(partido.id, id);
      partido.youtube = id;
      ponerTexto($('#invYoutubeEstado'), id ? '✓ Listo: el seguimiento muestra este video de YouTube.' : 'Se sacó el video de YouTube.');
    } catch (e) { BL.aviso(e.message); }
    b.disabled = false;
  });

  /* ---------- Elegir jugador ---------- */

  let resolverJugador = null, jsEquipo = 0;

  function elegirJugador(i, a) {
    return new Promise(res => {
      resolverJugador = res;
      jsEquipo = i;
      const t = J.E.equipos[i];
      const st = BL.statsJugadores(J.E);
      $('#jsTitulo').textContent = BL.NOMBRES_ACCION[a] + ' · ' + t.nombre;
      const lista = t.jugadores.slice().sort((x, y) => x.numero - y.numero);
      const cancha = t.enCancha || [];
      const boton = j => {
        const s = st[j.id] || { pts: 0, faltas: 0 };
        return '<button type="button" data-id="' + esc(j.id) + '" style="--c:' + esc(t.color) + '">' +
          '<b>' + j.numero + '</b><small>' + esc(j.nombre) + '</small>' +
          '<i' + (s.faltas >= 5 ? ' class="excluido"' : '') + '>' + s.pts + ' pts · ' + s.faltas + ' F</i></button>';
      };
      // Con el quinteto cargado, primero los que están en cancha y después el banco.
      const enC = lista.filter(j => cancha.indexOf(j.id) >= 0);
      const banco = lista.filter(j => cancha.indexOf(j.id) < 0);
      $('#jsLista').innerHTML = !lista.length ? '<p class="nota">Sin plantel cargado: agregá jugadores abajo.</p>'
        : !enC.length ? lista.map(boton).join('')
        : '<p class="sub">En cancha</p>' + enC.map(boton).join('') +
          (banco.length ? '<p class="sub">Banco</p>' + banco.map(boton).join('') : '');
      $('#jsNumero').value = '';
      $('#jsNombre').value = '';
      $('#dlgJugador').showModal();
    });
  }

  function cerrarJugador(valor) {
    const r = resolverJugador;
    resolverJugador = null;
    if ($('#dlgJugador').open) $('#dlgJugador').close();
    if (r) r(valor);
  }

  $('#jsLista').addEventListener('click', ev => {
    const b = ev.target.closest('button[data-id]');
    if (b) cerrarJugador(b.dataset.id);
  });
  $('#jsSin').addEventListener('click', () => cerrarJugador(null));
  $('#jsCancelar').addEventListener('click', () => cerrarJugador(undefined));
  $('#dlgJugador').addEventListener('close', () => { if (resolverJugador) cerrarJugador(undefined); });
  $('#jsAgregar').addEventListener('click', () => {
    const n = parseInt($('#jsNumero').value, 10);
    if (!Number.isInteger(n) || n < 0 || n > 99) { BL.aviso('Poné un número del 0 al 99.'); return; }
    const t = J.E.equipos[jsEquipo];
    const existe = t.jugadores.find(j => j.numero === n);
    if (existe) { cerrarJugador(existe.id); return; }
    const nuevo = { id: 'l' + J.idNuevo(), numero: n, nombre: $('#jsNombre').value.trim() };
    J.accion(E => { E.equipos[jsEquipo].jugadores.push(nuevo); });
    cerrarJugador(nuevo.id);
  });

  /* ---------- Cambios de jugadores ---------- */

  let cbEquipo = 0, cbSel = [];

  function abrirCambio(i) {
    cbEquipo = i;
    cbSel = (J.E.equipos[i].enCancha || []).slice();
    $('#cbTitulo').textContent = 'Cambio · ' + J.E.equipos[i].nombre;
    $('#cbNumero').value = '';
    $('#cbNombre').value = '';
    renderCambio();
    $('#dlgCambio').showModal();
  }

  function renderCambio() {
    const t = J.E.equipos[cbEquipo];
    const st = BL.statsJugadores(J.E);
    const lista = t.jugadores.slice().sort((x, y) => x.numero - y.numero);
    $('#cbLista').innerHTML = lista.map(j => {
      const s = st[j.id] || { faltas: 0 };
      const dentro = cbSel.indexOf(j.id) >= 0;
      return '<button type="button" data-id="' + esc(j.id) + '" class="' + (dentro ? 'dentro' : '') + '" style="--c:' + esc(t.color) + '">' +
        '<b>' + j.numero + '</b><small>' + esc(j.nombre) + '</small>' +
        '<i' + (s.faltas >= 5 ? ' class="excluido"' : '') + '>' + (dentro ? 'en cancha' : 'banco') + ' · ' + s.faltas + ' F</i></button>';
    }).join('') || '<p class="nota">Sin plantel cargado: agregá jugadores abajo.</p>';
    const n = cbSel.length;
    const nota = $('#cbNota');
    nota.textContent = n + ' en cancha' + (n > 5 ? ': son más de 5' : n < 5 && lista.length >= 5 ? ': faltan ' + (5 - n) : '');
    nota.classList.toggle('alerta', n > 5);
    $('#cbGuardar').disabled = n > 5;
  }

  $('#cbLista').addEventListener('click', ev => {
    const b = ev.target.closest('button[data-id]');
    if (!b) return;
    const id = b.dataset.id, k = cbSel.indexOf(id);
    if (k >= 0) cbSel.splice(k, 1); else cbSel.push(id);
    renderCambio();
  });
  $('#cbAgregar').addEventListener('click', () => {
    const n = parseInt($('#cbNumero').value, 10);
    if (!Number.isInteger(n) || n < 0 || n > 99) { BL.aviso('Poné un número del 0 al 99.'); return; }
    const t = J.E.equipos[cbEquipo];
    let j = t.jugadores.find(x => x.numero === n);
    if (!j) {
      j = { id: 'l' + J.idNuevo(), numero: n, nombre: $('#cbNombre').value.trim() };
      const nuevo = j;
      J.accion(E => { E.equipos[cbEquipo].jugadores.push(nuevo); });
    }
    if (cbSel.indexOf(j.id) < 0 && cbSel.length < 5) cbSel.push(j.id); // si ya hay 5, queda en el banco
    $('#cbNumero').value = '';
    $('#cbNombre').value = '';
    renderCambio();
  });
  $('#cbCancelar').addEventListener('click', () => $('#dlgCambio').close());
  $('#cbGuardar').addEventListener('click', () => {
    if (cbSel.length > 5) return;
    J.cambiarJugadores(cbEquipo, cbSel);
    $('#dlgCambio').close();
  });

  /* ---------- Reglas ---------- */

  let logosTmp = [null, null];

  $('#btnConfig').addEventListener('click', () => {
    const E = J.E, c = E.config;
    logosTmp = logosLocal.slice();
    [0, 1].forEach(i => {
      $('#cfNombre' + i).value = E.equipos[i].nombre;
      $('#cfCorto' + i).value = E.equipos[i].corto;
      $('#cfColor' + i).value = E.equipos[i].color;
      verLogo($('#cfLogoPrev' + i), logosTmp[i]);
    });
    $('#cfPeriodos').value = c.periodos;
    $('#cfMinPeriodo').value = c.minPeriodo;
    $('#cfMinSupl').value = c.minSupl;
    $('#cfPosesion').value = c.posesion;
    $('#cfPosesionCorta').value = c.posesionCorta;
    $('#cfCalidad').value = String(c.calidad);
    $('#cfAuto').checked = c.autoPosesion;
    $('#cfPedirJugador').checked = c.pedirJugador;
    $('#cfBocina').checked = c.bocina;
    $('#dlgConfig').returnValue = '';
    $('#dlgConfig').showModal();
  });

  [0, 1].forEach(i => {
    $('#cfLogo' + i).addEventListener('change', async ev => {
      const f = ev.target.files[0];
      ev.target.value = '';
      if (!f) return;
      try { logosTmp[i] = await procesarLogo(f); verLogo($('#cfLogoPrev' + i), logosTmp[i]); }
      catch (e) { BL.aviso(e.message); }
    });
    $('#cfQuitar' + i).addEventListener('click', () => { logosTmp[i] = null; verLogo($('#cfLogoPrev' + i), null); });
  });

  function num(id, min, max, def) {
    const v = parseFloat(String($(id).value).replace(',', '.'));
    return isNaN(v) ? def : Math.min(max, Math.max(min, v));
  }

  $('#dlgConfig').addEventListener('close', () => {
    if ($('#dlgConfig').returnValue !== 'ok') return;
    J.accion(E => {
      [0, 1].forEach(i => {
        const t = E.equipos[i];
        t.nombre = $('#cfNombre' + i).value.trim() || t.nombre;
        t.corto = ($('#cfCorto' + i).value.trim() || t.corto).toUpperCase();
        t.color = $('#cfColor' + i).value || t.color;
      });
      const c = E.config;
      c.periodos = Math.round(num('#cfPeriodos', 1, 8, c.periodos));
      c.minPeriodo = num('#cfMinPeriodo', 1, 60, c.minPeriodo);
      c.minSupl = num('#cfMinSupl', 1, 20, c.minSupl);
      c.posesion = Math.round(num('#cfPosesion', 5, 60, c.posesion));
      c.posesionCorta = Math.round(num('#cfPosesionCorta', 5, 60, c.posesionCorta));
      c.calidad = parseInt($('#cfCalidad').value, 10) || 720;
      c.autoPosesion = $('#cfAuto').checked;
      c.pedirJugador = $('#cfPedirJugador').checked;
      c.bocina = $('#cfBocina').checked;
    });
    if (rol === 'local') {
      logosLocal = logosTmp.slice();
      try { localStorage.setItem(CLAVE_LOGOS, JSON.stringify(logosLocal)); }
      catch (_) { BL.aviso('No se pudo guardar el logo: el almacenamiento está lleno.'); }
      S.ponerLogos(logosLocal);
      render();
    }
  });

  /* ===================== Seguidores: cámara y marcador ===================== */

  async function abrirSeguidor(codigo, tipo) {
    codigo = String(codigo || '').toUpperCase();
    if (!N.disponible) { BL.aviso('No se pudo conectar con la nube.'); location.hash = '#/'; return; }
    mostrar(tipo);
    let datos;
    try { datos = await N.publico(codigo); }
    catch (e) { BL.aviso(e.message); location.hash = '#/'; return; }
    if (!datos) { BL.aviso('No existe un partido con el código ' + codigo + '.'); location.hash = '#/'; return; }
    rol = tipo;
    partido = { codigo };
    J.cargar(datos.juego, 'seguidor');
    ultimoMensaje = 0;
    estadoCanal = '';
    canal = N.canal(codigo, {
      estado: v => J.aplicarVista(v),
      rtc: p => { if (rol === 'camara') BL.envivo.emisor.manejar(p); },
      conexion: st => {
        estadoCanal = st;
        if (st === 'SUBSCRIBED' && canal) {
          canal.enviar('pedir');
          if (rol === 'camara') BL.envivo.emisor.anunciar();
        }
      }
    });
    if (tipo === 'camara') {
      BL.envivo.emisor.iniciar(canal, S.streamEnVivo);
      S.alCambiarFuente = () => { if (rol === 'camara') BL.envivo.emisor.reiniciar(); };
      $('#camCodigo').textContent = 'Código ' + codigo;
      S.ponerLogos(datos.logos);
      S.montar($('#slotCamara'), { archivo: false });
    } else {
      logosTablero = datos.logos || [null, null];
      $$('#v-tablero .tb-equipo').forEach((el, i) => verLogo($('.tb-logo', el), logosTablero[i]));
    }
    pedirWakeLock();
  }

  function textoConexion() {
    if (estadoCanal !== 'SUBSCRIBED') return estadoCanal ? '⚠ Reconectando…' : 'Conectando…';
    if (!ultimoMensaje) return '⏳ Esperando al planillero';
    if (J.E.corriendo && Date.now() - ultimoMensaje > 5000) return '⚠ Sin noticias del planillero';
    return '● En vivo';
  }

  let cartelTablero = { id: null, desde: 0 };
  function renderTablero() {
    const E = J.E;
    $$('#v-tablero .tb-equipo').forEach((el, i) => {
      const t = E.equipos[i];
      el.style.setProperty('--c', t.color);
      ponerTexto($('.tb-nombre', el), t.nombre);
      ponerTexto($('.tb-pts', el), String(t.pts));
      ponerTexto($('.tb-info', el), 'FALTAS ' + (t.faltasPer[J.clavePer()] || 0) + ' · TM ' + t.tm);
      $('.tb-pos', el).classList.toggle('on', E.posesion === i);
    });
    ponerTexto($('#v-tablero .tb-periodo'), BL.fmt.periodo(E));
    const reloj = $('#v-tablero .tb-reloj');
    ponerTexto(reloj, BL.fmt.juego(E.juegoMs));
    reloj.classList.toggle('parado', !E.corriendo);
    const pos = $('#v-tablero .tb-posesion');
    ponerTexto(pos, BL.fmt.posesion(E.posMs));
    pos.classList.toggle('apagado', !J.posesionActiva());
    $('#v-tablero .fl0').classList.toggle('on', E.flecha === 0);
    $('#v-tablero .fl1').classList.toggle('on', E.flecha === 1);
    ponerTexto($('#tbEstado'), textoConexion());
    const u = E.ultimo, cartel = $('#tbCartel');
    if (u && cartelTablero.id !== u.id) cartelTablero = { id: u.id, desde: performance.now() };
    const visible = u && performance.now() - cartelTablero.desde < 4000;
    cartel.hidden = !visible;
    if (visible) {
      const t = E.equipos[u.eq];
      cartel.style.setProperty('--c', t.color);
      ponerTexto(cartel, (BL.NOMBRES_ACCION[u.tipo] || '') +
        (u.jug ? '  #' + u.jug.numero + (u.jug.nombre ? ' ' + u.jug.nombre : '') : '  ' + t.nombre));
    }
  }

  /* ===================== Seguimiento público (#/ver/CODIGO) ===================== */
  // El marcador se actualiza al instante por el canal (como el tablero). La planilla y las
  // jugadas se vuelven a leer de la base un ratito después de cada cambio y cada 20 s.

  let ver = null; // { codigo, datos, E (completo, con eventos), pestana, timerRelectura, intervalo }
  let verPestana = 'resumen';

  function cerrarVer() {
    if (!ver) return;
    clearTimeout(ver.timerRelectura);
    clearInterval(ver.intervalo);
    ver = null;
    document.title = 'Básquet Live';
    $('#verYoutube').removeAttribute('src');
    $('#verVideoDirecto').srcObject = null;
    $('#verVideoDirecto').muted = true;
    $('#verVideo').hidden = true;
  }

  async function abrirVer(codigo) {
    codigo = String(codigo || '').toUpperCase();
    if (!N.disponible) { BL.aviso('No se pudo conectar con la nube.'); location.hash = '#/'; return; }
    mostrar('ver');
    $('#verCont').innerHTML = '<p class="nota">Cargando…</p>';
    ponerTexto($('#verCodigo'), codigo);
    let datos;
    try { datos = await N.seguimiento(codigo); }
    catch (e) { BL.aviso(e.message); location.hash = '#/'; return; }
    if (!datos) { BL.aviso('No existe un partido con el código ' + codigo + '.'); location.hash = '#/'; return; }
    if (vistaActual !== 'ver') return; // el usuario se fue mientras cargaba
    rol = 'ver';
    partido = { codigo };
    ver = { codigo, datos: null, E: null, timerRelectura: null, intervalo: null, directo: 'esperando', eleccion: null };
    J.cargar(datos.juego, 'seguidor');
    ponerDatosVer(datos);
    $$('#verMarcador .ver-eq').forEach((el, i) => verLogo($('.logo', el), (datos.logos || [])[i]));
    ultimoMensaje = 0;
    estadoCanal = '';
    canal = N.canal(codigo, {
      estado: v => J.aplicarVista(v),
      rtc: p => { if (rol === 'ver') BL.envivo.espectador.manejar(p); },
      conexion: st => {
        estadoCanal = st;
        if (st === 'SUBSCRIBED' && canal) { canal.enviar('pedir'); BL.envivo.espectador.hola(); }
      }
    });
    BL.envivo.espectador.iniciar(canal, $('#verVideoDirecto'), st => { ver && (ver.directo = st); renderVerVideo(); });
    ver.intervalo = setInterval(() => { if (ver && ver.datos.estado !== 'finalizado') releerVer(); }, 20000);
  }

  function ponerDatosVer(datos) {
    ver.datos = datos;
    ver.E = J.normalizar(datos.juego);
    const d = new Date(datos.fecha);
    ponerTexto($('#verInfo'), d.toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' }) + ' · ' +
      d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }) + (datos.lugar ? ' · ' + datos.lugar : ''));
    document.title = ver.E.equipos[0].nombre + ' ' + ver.E.equipos[0].pts + ' – ' + ver.E.equipos[1].pts + ' ' + ver.E.equipos[1].nombre + ' · Básquet Live';
    renderVerContenido();
    renderVerVideo();
  }

  // Video del seguimiento: directo desde el celular que filma y/o YouTube. Si están los dos, se elige.
  function renderVerVideo() {
    if (!ver) return;
    const yt = ver.datos && ver.datos.youtube_id;
    const directo = ver.directo === 'en_vivo' || ver.directo === 'conectando';
    let usar = ver.eleccion;
    if (usar === 'directo' && !directo) usar = null;
    if (usar === 'youtube' && !yt) usar = null;
    if (!usar) usar = directo ? 'directo' : yt ? 'youtube' : null;
    $('#verVideo').hidden = !usar && ver.datos && ver.datos.estado === 'finalizado';
    $('#verVideoSel').hidden = !(directo && yt);
    $$('#verVideoSel button').forEach(b => b.classList.toggle('activo', b.dataset.v === usar));
    $('#verVideoDirecto').hidden = usar !== 'directo';
    $('#verSonido').hidden = usar !== 'directo' || !$('#verVideoDirecto').muted;
    const ifr = $('#verYoutube');
    const src = usar === 'youtube' ? 'https://www.youtube.com/embed/' + encodeURIComponent(yt) + '?autoplay=1&mute=1&playsinline=1&rel=0' : '';
    if (ifr.getAttribute('src') !== src) { if (src) ifr.setAttribute('src', src); else ifr.removeAttribute('src'); }
    ifr.hidden = usar !== 'youtube';
    $('#verVideoCaja').hidden = !usar;
    const msg = { conectando: 'Conectando con el celular que filma…', lleno: 'El video directo está lleno (máximo ' + BL.envivo.MAX_ESPECTADORES + ' personas).' + (yt ? '' : ' Probá más tarde.'), fallo: 'No se pudo conectar el video directo desde esta red. Se reintenta solo.', esperando: '📱 Sin video por ahora: aparece solo cuando alguien filma el partido con la app.', sin_soporte: 'Este navegador no puede mostrar el video directo.' }[ver.directo] || '';
    ponerTexto($('#verVideoEstado'), usar === 'youtube' ? '' : msg);
  }

  $('#verVideoSel').addEventListener('click', ev => {
    const b = ev.target.closest('button[data-v]');
    if (b && ver) { ver.eleccion = b.dataset.v; renderVerVideo(); }
  });
  $('#verSonido').addEventListener('click', () => {
    const v = $('#verVideoDirecto');
    v.muted = false;
    v.play().catch(() => {});
    renderVerVideo();
  });

  async function releerVer() {
    if (!ver) return;
    const cod = ver.codigo;
    try {
      const datos = await N.seguimiento(cod);
      if (datos && ver && ver.codigo === cod) ponerDatosVer(datos);
    } catch (_) { /* se reintenta en la próxima */ }
  }

  function verCambioRemoto() {
    if (!ver) return;
    clearTimeout(ver.timerRelectura);
    ver.timerRelectura = setTimeout(releerVer, 2500); // espera a que el planillero guarde
  }

  function renderVerMarcador() {
    const E = J.E;
    $$('#verMarcador .ver-eq').forEach((el, i) => {
      const t = E.equipos[i];
      el.style.setProperty('--c', t.color);
      ponerTexto($('.nom', el), t.nombre);
      ponerTexto($('.pts', el), String(t.pts));
      ponerTexto($('.info', el), 'Faltas ' + (t.faltasPer[J.clavePer()] || 0) + ' · TM ' + t.tm);
      el.classList.toggle('con-pos', E.posesion === i);
    });
    const fin = ver && ver.datos && ver.datos.estado === 'finalizado';
    ponerTexto($('#verMarcador .per'), fin ? 'FINAL' : BL.fmt.periodo(E));
    const reloj = $('#verMarcador .reloj');
    ponerTexto(reloj, fin ? '' : BL.fmt.juego(E.juegoMs));
    reloj.classList.toggle('parado', !E.corriendo);
    ponerTexto($('#verMarcador .pos'), !fin && J.posesionActiva() ? BL.fmt.posesion(E.posMs) : '');
    const est = $('#verEstado');
    const txt = fin ? 'Finalizado' : textoConexion().replace('el planillero', 'datos');
    ponerTexto(est, txt);
    est.classList.toggle('vivo', !fin && txt === '● En vivo');
  }

  // Resumen: comparación por equipo y tanteo por período.
  function resumenVer(E) {
    const tiros = [{ p1: 0, p2: 0, p3: 0 }, { p1: 0, p2: 0, p3: 0 }];
    const porPer = {};
    E.eventos.forEach(ev => {
      if (tiros[ev.eq][ev.tipo] !== undefined) tiros[ev.eq][ev.tipo]++;
      const v = { p1: 1, p2: 2, p3: 3, m1: -1 }[ev.tipo];
      if (v) { const k = ev.per; porPer[k] = porPer[k] || [0, 0]; porPer[k][ev.eq] += v; }
    });
    const [a, b] = E.equipos;
    const filas = [
      ['Puntos', a.pts, b.pts], ['Libres (TL)', tiros[0].p1, tiros[1].p1], ['Dobles', tiros[0].p2, tiros[1].p2],
      ['Triples', tiros[0].p3, tiros[1].p3], ['Asistencias', a.ast, b.ast], ['Robos', a.rob, b.rob],
      ['Rebotes', a.reb, b.reb], ['Faltas', a.faltas, b.faltas], ['Tiempos muertos', a.tm, b.tm]
    ];
    const barra = (x, y, lado) => {
      const p = x + y ? Math.round(x / (x + y) * 100) : 0;
      return '<span class="cmp-barra ' + lado + '"><i style="width:' + p + '%"></i></span>';
    };
    const comparacion = '<div class="tarjeta cmp" style="--c0:' + esc(a.color) + ';--c1:' + esc(b.color) + '">' +
      '<div class="cmp-cab"><b>' + esc(a.corto || a.nombre) + '</b><span></span><b>' + esc(b.corto || b.nombre) + '</b></div>' +
      filas.map(([n, x, y]) => '<div class="cmp-fila"><em>' + x + '</em><span class="cmp-nom">' + n + '</span><em>' + y + '</em>' +
        barra(x, y, 'izq') + barra(y, x, 'der') + '</div>').join('') + '</div>';
    const pers = Object.keys(porPer).map(Number).sort((x, y) => x - y);
    const nomPer = n => { const p = E.config.periodos; return n > p ? 'TE' + (n - p > 1 ? n - p : '') : n + (p === 4 ? '°C' : p === 2 ? '°T' : '°'); };
    const tanteo = pers.length ? '<div class="tarjeta"><h3>Por período</h3><div class="tabla-scroll"><table class="planilla"><thead><tr><th class="izq">Equipo</th>' +
      pers.map(n => '<th>' + nomPer(n) + '</th>').join('') + '<th>Total</th></tr></thead><tbody>' +
      [0, 1].map(i => '<tr><td class="izq">' + esc(E.equipos[i].nombre) + '</td>' + pers.map(n => '<td>' + porPer[n][i] + '</td>').join('') +
        '<td><b>' + E.equipos[i].pts + '</b></td></tr>').join('') + '</tbody></table></div></div>' : '';
    return comparacion + tanteo;
  }

  // Jugada por jugada, de la más nueva a la más vieja.
  function jugadasVer(E) {
    if (!E.eventos.length) return '<p class="nota">Todavía no hay jugadas.</p>';
    const nombres = {};
    E.equipos.forEach(t => t.jugadores.forEach(j => { nombres[j.id] = '#' + j.numero + (j.nombre ? ' ' + j.nombre : ''); }));
    const lista = ids => (ids || []).map(id => nombres[id] || 'jugador').join(', ');
    const marcador = [0, 0];
    const conTanteo = E.eventos.map(ev => {
      const v = { p1: 1, p2: 2, p3: 3, m1: -1 }[ev.tipo];
      if (v) marcador[ev.eq] += v;
      return { ev, tanteo: v ? marcador[0] + '–' + marcador[1] : '' };
    });
    const nomPer = n => { const p = E.config.periodos; return n > p ? 'TE' : n + (p === 4 ? '°C' : p === 2 ? '°T' : '°'); };
    return '<div class="jugadas">' + conTanteo.reverse().map(({ ev, tanteo }) => {
      const t = E.equipos[ev.eq];
      const puntos = ['p1', 'p2', 'p3'].indexOf(ev.tipo) >= 0;
      return '<div class="jugada' + (puntos ? ' puntos' : '') + '" style="--c:' + esc(t.color) + '">' +
        '<span class="j-t">' + nomPer(ev.per) + ' ' + BL.fmt.juego(ev.ms) + '</span>' +
        '<span class="j-txt"><b>' + esc(BL.NOMBRES_ACCION[ev.tipo] || ev.tipo) + '</b> ' + esc(t.corto || t.nombre) +
        (ev.jug ? ' · ' + esc(nombres[ev.jug] || 'jugador') : '') +
        (ev.tipo === 'cambio' ? (ev.entra && ev.entra.length ? '<br>↑ entra ' + esc(lista(ev.entra)) : '') +
          (ev.sale && ev.sale.length ? '<br>↓ sale ' + esc(lista(ev.sale)) : '') : '') + '</span>' +
        '<span class="j-tanteo">' + tanteo + '</span></div>';
    }).join('') + '</div>';
  }

  function renderVerContenido() {
    if (!ver || !ver.E) return;
    $$('#verPestanas button').forEach(b => b.classList.toggle('activo', b.dataset.p === verPestana));
    const E = ver.E;
    const html = verPestana === 'jugadores' ? planillaHTML(E, true)
      : verPestana === 'jugadas' ? jugadasVer(E) : resumenVer(E);
    $('#verCont').innerHTML = html;
  }

  $('#verPestanas').addEventListener('click', ev => {
    const b = ev.target.closest('button[data-p]');
    if (!b) return;
    verPestana = b.dataset.p;
    renderVerContenido();
  });

  $('#btnVerCompartir').addEventListener('click', () => {
    if (ver) compartirURL(location.origin + location.pathname + '#/ver/' + ver.codigo, 'Seguí el partido en vivo');
  });

  /* ===================== Planilla ===================== */

  const COLS = [['pts', 'PTS'], ['p1', 'TL'], ['p2', '2P'], ['p3', '3P'], ['ast', 'AST'], ['rob', 'ROB'], ['reb', 'REB'], ['faltas', 'FAL']];

  // Filas por jugador + "sin asignar" (lo cargado sin elegir jugador) + total del equipo.
  function filasPlanilla(E, i) {
    const t = E.equipos[i];
    const st = BL.statsJugadores(E);
    const vacio = () => ({ pts: 0, p1: 0, p2: 0, p3: 0, ast: 0, rob: 0, reb: 0, faltas: 0 });
    const filas = t.jugadores.slice().sort((a, b) => a.numero - b.numero)
      .map(j => ({ numero: j.numero, nombre: j.nombre, cancha: (t.enCancha || []).indexOf(j.id) >= 0, s: st[j.id] || vacio() }));
    const ids = new Set(t.jugadores.map(j => j.id));
    E.eventos.forEach(ev => {
      if (ev.eq === i && ev.jug && !ids.has(ev.jug)) {
        ids.add(ev.jug);
        filas.push({ numero: '?', nombre: '(quitado del plantel)', s: st[ev.jug] });
      }
    });
    const suma = vacio();
    filas.forEach(f => COLS.forEach(([k]) => { suma[k] += f.s[k]; }));
    // Libres, dobles y triples del equipo salen de los eventos (con o sin jugador).
    const tiros = { p1: 0, p2: 0, p3: 0 };
    E.eventos.forEach(ev => { if (ev.eq === i && tiros[ev.tipo] !== undefined) tiros[ev.tipo]++; });
    const sin = {
      pts: t.pts - suma.pts, p1: tiros.p1 - suma.p1, p2: tiros.p2 - suma.p2, p3: tiros.p3 - suma.p3,
      ast: t.ast - suma.ast, rob: t.rob - suma.rob, reb: t.reb - suma.reb, faltas: t.faltas - suma.faltas
    };
    const hayResto = COLS.some(([k]) => sin[k] !== 0);
    const total = { pts: t.pts, p1: tiros.p1, p2: tiros.p2, p3: tiros.p3, ast: t.ast, rob: t.rob, reb: t.reb, faltas: t.faltas };
    return { t, filas, sin: hayResto ? sin : null, total };
  }

  function planillaHTML(E, sinCabecera) {
    const cab = sinCabecera ? '' : '<div class="pl-resultado">' + E.equipos.map((t, i) =>
      '<span style="--c:' + esc(t.color) + '"><b>' + esc(t.nombre) + '</b><em>' + t.pts + '</em></span>' + (i === 0 ? '<i>–</i>' : '')).join('') + '</div>';
    return cab + [0, 1].map(i => {
      const { t, filas, sin, total } = filasPlanilla(E, i);
      const celdas = s => COLS.map(([k]) => '<td>' + (s[k] === '' ? '' : s[k]) + '</td>').join('');
      return '<div class="pl-equipo" style="--c:' + esc(t.color) + '">' +
        '<h3>' + esc(t.nombre) + ' <small>· tiempos muertos ' + t.tm + '</small></h3>' +
        '<div class="tabla-scroll"><table class="planilla"><thead><tr><th>N°</th><th class="izq">Jugador</th>' +
        COLS.map(c => '<th>' + c[1] + '</th>').join('') + '</tr></thead><tbody>' +
        filas.map(f => '<tr' + (f.s.faltas >= 5 ? ' class="excluido"' : '') + '><td>' + esc(f.numero) + '</td><td class="izq">' + (f.cancha ? '<span class="en-cancha" title="En cancha">●</span> ' : '') + esc(f.nombre) + '</td>' + celdas(f.s) + '</tr>').join('') +
        (sin ? '<tr class="sin"><td></td><td class="izq">Sin asignar</td>' + celdas(sin) + '</tr>' : '') +
        '</tbody><tfoot><tr><td></td><td class="izq">TOTAL</td>' + celdas(total) + '</tr></tfoot></table></div></div>';
    }).join('');
  }

  function planillaCSV(E, titulo) {
    const sep = ';';
    const lineas = [titulo, ''];
    lineas.push(['Equipo', 'N°', 'Jugador'].concat(COLS.map(c => c[1])).join(sep));
    [0, 1].forEach(i => {
      const { t, filas, sin, total } = filasPlanilla(E, i);
      const fila = (n, nom, s) => [t.nombre, n, nom].concat(COLS.map(([k]) => s[k])).map(v => '"' + String(v).replace(/"/g, '""') + '"').join(sep);
      filas.forEach(f => lineas.push(fila(f.numero, f.nombre, f.s)));
      if (sin) lineas.push(fila('', 'Sin asignar', sin));
      lineas.push(fila('', 'TOTAL', total));
      lineas.push('');
    });
    return '﻿' + lineas.join('\r\n');
  }

  function descargarCSV(E, titulo) {
    const blob = new Blob([planillaCSV(E, titulo)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = titulo.replace(/[^a-z0-9áéíóúñ]+/gi, '-').replace(/^-|-$/g, '') + '.csv';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  let planillaActual = null;

  async function abrirPlanilla(id) {
    mostrar('planilla');
    $('#planillaCont').innerHTML = '<p class="nota">Cargando…</p>';
    let p;
    try { p = await N.partido(id); }
    catch (e) { $('#planillaCont').innerHTML = '<p class="nota">' + esc(e.message) + '</p>'; return; }
    const E = J.normalizar(p.juego);
    const titulo = p.local_nombre + ' vs ' + p.visitante_nombre + ' ' + new Date(p.fecha).toLocaleDateString('es-AR');
    planillaActual = { E, titulo };
    $('#plTitulo').textContent = titulo;
    $('#planillaCont').innerHTML = '<p class="nota">' + fecha(p.fecha) + (p.lugar ? ' · ' + esc(p.lugar) : '') +
      ' · ' + (p.estado === 'finalizado' ? 'Finalizado' : 'En curso') + '</p>' + planillaHTML(E);
  }

  function abrirPlanillaActual() {
    const E = J.E;
    const titulo = E.equipos[0].nombre + ' vs ' + E.equipos[1].nombre + ' ' + new Date().toLocaleDateString('es-AR');
    planillaActual = { E, titulo };
    $('#dpTitulo').textContent = titulo;
    $('#dpCont').innerHTML = planillaHTML(E);
    $('#dlgPlanilla').showModal();
  }

  $('#btnCsv').addEventListener('click', () => { if (planillaActual) descargarCSV(planillaActual.E, planillaActual.titulo); });
  $('#btnPlanilla').addEventListener('click', abrirPlanillaActual);
  $('#dpCsv').addEventListener('click', () => { if (planillaActual) descargarCSV(planillaActual.E, planillaActual.titulo); });
  $('#dpCerrar').addEventListener('click', () => $('#dlgPlanilla').close());

  /* ===================== Pantalla siempre encendida ===================== */

  let wakeLock = null;
  async function pedirWakeLock() {
    const quiero = rol === 'camara' || rol === 'tablero' || J.E.corriendo || S.grabando() || S.fuente() === 'camara';
    try {
      if (quiero && !wakeLock && navigator.wakeLock) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      } else if (!quiero && wakeLock) {
        await wakeLock.release();
        wakeLock = null;
      }
    } catch (_) { /* no soportado */ }
  }
  BL.app.pedirWakeLock = pedirWakeLock;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') pedirWakeLock();
    else if (rol === 'control') { clearTimeout(timerGuardar); guardarNube(); }
  });

  /* ===================== Arranque ===================== */

  document.addEventListener('keydown', ev => {
    if (vistaActual !== 'juego' || ev.target.closest('input, select, textarea, dialog')) return;
    if (ev.code === 'Space') { ev.preventDefault(); $('#btnReloj').click(); }
    else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') { ev.preventDefault(); $('#btnDeshacer').click(); }
  });

  window.addEventListener('beforeunload', ev => {
    if (rol === 'local') guardarLocal();
    if (S.grabando()) { ev.preventDefault(); ev.returnValue = ''; }
  });

  function cuadro() {
    if (rol) J.avanzarReloj();
    if (S.montado()) S.dibujar();
    if (vistaActual === 'juego' && rol) actualizarRelojes(false);
    else if (vistaActual === 'tablero' && rol) renderTablero();
    else if (vistaActual === 'camara' && rol) {
      const n = BL.envivo.emisor.cantidad();
      ponerTexto($('#camEstado'), textoConexion() + (n ? ' · 👁 ' + n + ' mirando' : ''));
    }
    else if (vistaActual === 'ver' && rol) renderVerMarcador();
    requestAnimationFrame(cuadro);
  }
  // El reloj sigue avanzando con la pantalla en segundo plano (requestAnimationFrame se frena).
  setInterval(() => { if (rol) J.avanzarReloj(); }, 200);

  async function iniciar() {
    usuario = await N.usuario().catch(() => null);
    N.alCambiarSesion(u => {
      const antes = usuario ? usuario.id : null;
      usuario = u;
      if (vistaActual === 'inicio') renderInicio();
      if (antes && !u && ['equipos', 'partidos', 'nuevo', 'planilla'].indexOf(vistaActual) >= 0) location.hash = '#/';
      if (!antes && u && vistaActual === 'inicio') BL.aviso('¡Listo! Entraste como ' + u.email);
    });
    window.addEventListener('hashchange', navegar);
    navegar();
    requestAnimationFrame(cuadro);
  }

  iniciar();

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})(window.BL);
