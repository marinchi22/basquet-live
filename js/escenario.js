'use strict';
/*
 * Escenario: la cámara o un video grabado se dibujan en un <canvas>, encima el marcador,
 * y el canvas se graba con MediaRecorder. El mismo escenario se "monta" en la pantalla
 * del partido o en la del celular que filma.
 */
window.BL = window.BL || {};
(function (BL) {
  const $ = s => document.querySelector(s);
  const lienzo = $('#lienzo');
  const ctx = lienzo.getContext('2d');
  const videoCamara = $('#videoCamara');
  const videoArchivo = $('#videoArchivo');
  const elEscenario = $('#escenario');

  let fuente = null; // 'camara' | 'archivo' | null
  let camStream = null, camFrontal = false;
  let urlArchivo = null, audioFuenteArchivo = null, audioDest = null;
  let rec = null, trozos = [], mimeRec = '', urlResultado = null, archivoResultado = null;
  let statsLocal = false, montado = false, arrastrandoBarra = false;
  const CLAVE_FORMATO = 'basquet-live:formato';
  let formato = 'horizontal'; // formato del video con la cámara: 'horizontal' (16:9) o 'vertical' (9:16)
  try { if (localStorage.getItem(CLAVE_FORMATO) === 'vertical') formato = 'vertical'; } catch (_) { /* sin almacenamiento */ }
  let logos = [null, null];

  const S = BL.escenario = {};

  S.fuente = () => fuente;
  S.grabando = () => !!rec && rec.state !== 'inactive';
  S.montado = () => montado;
  S.audioDestino = () => audioDest;
  S.alCambiarFuente = null; // (fuente) => void, lo usa la app para el video en vivo

  // Video para transmitir en vivo: el lienzo (cámara + marcador) y el micrófono. Solo con la cámara.
  let streamVivo = null;
  S.streamEnVivo = function () {
    if (fuente !== 'camara' || !camStream || !lienzo.captureStream) return null;
    if (!streamVivo) streamVivo = lienzo.captureStream(25);
    streamVivo.getAudioTracks().forEach(t => streamVivo.removeTrack(t));
    camStream.getAudioTracks().forEach(t => streamVivo.addTrack(t));
    return streamVivo;
  };

  // En modo archivo el reloj avanza con el tiempo del video.
  S.tiempoBase = () => fuente === 'archivo' ? videoArchivo.currentTime * 1000 : performance.now();
  S.esVideo = () => fuente === 'archivo';

  S.ponerLogos = function (dataUrls) {
    logos = [null, null];
    (dataUrls || []).forEach((u, i) => {
      if (!u || i > 1) return;
      const im = new Image();
      im.onload = () => { logos[i] = im; };
      im.src = u;
    });
  };

  // slot: elemento donde va el escenario. opciones: { archivo: permite abrir video }
  S.montar = function (slot, opciones) {
    opciones = opciones || {};
    slot.appendChild(elEscenario);
    elEscenario.hidden = false;
    $('#lblArchivo').hidden = !opciones.archivo;
    montado = true;
    render();
  };

  S.desmontar = function () {
    if (S.grabando()) detenerGrabacion();
    detenerCamara();
    videoArchivo.pause();
    fuente = null;
    montado = false;
    elEscenario.hidden = true;
    $('#reservaEscenario').appendChild(elEscenario);
    expandir(false);
    BL.juego.reiniciarBase();
  };

  /* ---------- Audio ---------- */

  let actx = null;
  S.audioCtx = function () {
    if (!actx) {
      const C = window.AudioContext || window.webkitAudioContext;
      if (C) actx = new C();
    }
    if (actx && actx.state === 'suspended') actx.resume();
    return actx;
  };
  document.addEventListener('pointerdown', S.audioCtx, { once: true }); // iOS habilita el audio con un toque

  S.bocina = function (seg) {
    const c = S.audioCtx();
    if (!c) return;
    const o = c.createOscillator(), g = c.createGain();
    o.type = 'sawtooth';
    o.frequency.value = 220;
    g.gain.value = 0.2;
    o.connect(g);
    g.connect(c.destination);
    if (audioDest && fuente === 'archivo') g.connect(audioDest);
    o.start();
    o.stop(c.currentTime + seg);
  };

  /* ---------- Fuentes ---------- */

  function cambiarFuente(f) {
    fuente = f;
    BL.juego.reiniciarBase();
    render();
    if (S.alCambiarFuente) S.alCambiarFuente(f);
    BL.app.pedirWakeLock();
  }

  function detenerCamara() {
    if (camStream) camStream.getTracks().forEach(t => t.stop());
    camStream = null;
    videoCamara.srcObject = null;
    if (fuente === 'camara') {
      fuente = null;
      if (S.alCambiarFuente) S.alCambiarFuente(null); // corta el video en vivo
    }
  }

  async function abrirCamara() {
    if (S.grabando()) { BL.aviso('Detené la grabación antes de cambiar la fuente.'); return; }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      BL.aviso('La cámara solo funciona si la app se abre con https (o en localhost).');
      return;
    }
    detenerCamara();
    const alto = BL.juego.E.config.calidad >= 1080 ? 1080 : 720;
    try {
      camStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: camFrontal ? 'user' : 'environment' },
          width: { ideal: Math.round(alto * 16 / 9) }, height: { ideal: alto }, frameRate: { ideal: 30 }
        },
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true }
      });
    } catch (e) {
      BL.aviso('No se pudo abrir la cámara: ' + (e && e.message ? e.message : e));
      return;
    }
    videoArchivo.pause();
    videoCamara.srcObject = camStream;
    try { await videoCamara.play(); } catch (_) { /* se reintenta al dibujar */ }
    cambiarFuente('camara');
  }

  function abrirArchivo(file) {
    if (!file) return;
    if (S.grabando()) { BL.aviso('Detené la grabación antes de cambiar la fuente.'); return; }
    detenerCamara();
    if (urlArchivo) URL.revokeObjectURL(urlArchivo);
    urlArchivo = URL.createObjectURL(file);
    videoArchivo.src = urlArchivo;
    videoArchivo.load();
    prepararAudioArchivo();
    cambiarFuente('archivo');
    BL.aviso('Video cargado. Dale ▶ y manejá el marcador mientras se reproduce; si lo pausás, se pausan el reloj y la grabación.');
  }

  function prepararAudioArchivo() {
    const c = S.audioCtx();
    if (!c || audioFuenteArchivo) return;
    try {
      audioFuenteArchivo = c.createMediaElementSource(videoArchivo);
      audioDest = c.createMediaStreamDestination();
      audioFuenteArchivo.connect(c.destination);
      audioFuenteArchivo.connect(audioDest);
    } catch (_) {
      audioFuenteArchivo = null;
      audioDest = null;
    }
  }

  /* ---------- Dibujo ---------- */

  function videoFuente() {
    return fuente === 'camara' ? videoCamara : fuente === 'archivo' ? videoArchivo : null;
  }

  // Con la cámara el video tiene un formato fijo (horizontal por defecto), sin importar cómo
  // esté el celular. Un video abierto desde archivo conserva su propio formato.
  function ajustarLienzo() {
    if (S.grabando()) return; // durante la grabación el tamaño no puede cambiar
    const max = BL.juego.E.config.calidad >= 1080 ? 1920 : 1280;
    let w = max, h = Math.round(max * 9 / 16);
    if (formato === 'vertical') { const t = w; w = h; h = t; }
    const v = videoFuente();
    if (fuente === 'archivo' && v && v.videoWidth) {
      w = v.videoWidth; h = v.videoHeight;
      const largo = Math.max(w, h);
      if (largo > max) { const f = max / largo; w = Math.round(w * f); h = Math.round(h * f); }
    }
    if (lienzo.width !== w || lienzo.height !== h) { lienzo.width = w; lienzo.height = h; }
  }

  // Aviso (solo en pantalla, no en el video) si el celular no está en la posición del formato.
  function revisarPosicion() {
    const vertical = window.innerHeight > window.innerWidth;
    const mal = fuente === 'camara' && ((formato === 'horizontal' && vertical) || (formato === 'vertical' && !vertical));
    const aviso = $('#avisoGirar');
    if (aviso.hidden === mal) {
      aviso.hidden = !mal;
      aviso.textContent = formato === 'horizontal' ? '📱↻ Girá el celular para filmar horizontal' : '📱↻ Poné el celular vertical';
    }
  }

  S.dibujar = function () {
    if (!montado) return;
    ajustarLienzo();
    const W = lienzo.width, H = lienzo.height;
    const v = videoFuente();
    ctx.fillStyle = '#0b0d12';
    ctx.fillRect(0, 0, W, H);
    if (v && v.readyState >= 2 && v.videoWidth) {
      // Cámara: llena todo el cuadro (recorta lo que sobra). Archivo: se ve entero.
      const f = fuente === 'camara'
        ? Math.max(W / v.videoWidth, H / v.videoHeight)
        : Math.min(W / v.videoWidth, H / v.videoHeight);
      const dw = v.videoWidth * f, dh = v.videoHeight * f;
      ctx.drawImage(v, (W - dw) / 2, (H - dh) / 2, dw, dh);
    } else {
      const s = Math.min(W / 1280, H / 720);
      ctx.fillStyle = '#4b5366';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '600 ' + (30 * s) + 'px Arial, sans-serif';
      ctx.fillText($('#lblArchivo').hidden ? 'Tocá 📷 Cámara para empezar a filmar' : 'Tocá 📷 Cámara para filmar o 🎞 Abrir video para editar', W / 2, H * 0.4);
    }
    const E = BL.juego.E;
    BL.dibujarMarcador(ctx, W, H, E, { logos, stats: statsLocal || E.mostrarStats });
    actualizarReproductor();
    revisarPosicion();
  };

  function actualizarReproductor() {
    if (fuente !== 'archivo' || !videoArchivo.duration) return;
    const txt = BL.fmt.video(videoArchivo.currentTime) + ' / ' + BL.fmt.video(videoArchivo.duration);
    const el = $('#tiempoVideo');
    if (el.textContent !== txt) el.textContent = txt;
    if (!arrastrandoBarra) $('#barraVideo').value = Math.round(videoArchivo.currentTime / videoArchivo.duration * 1000);
    const p = videoArchivo.paused ? '▶' : '⏸';
    if ($('#btnPlay').textContent !== p) $('#btnPlay').textContent = p;
  }

  /* ---------- Grabación ---------- */

  function elegirMime() {
    const opciones = [
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4',
      'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'
    ];
    for (const m of opciones) {
      try { if (MediaRecorder.isTypeSupported(m)) return m; } catch (_) { /* sigue */ }
    }
    return '';
  }

  function iniciarGrabacion() {
    if (!window.MediaRecorder || !lienzo.captureStream) {
      BL.aviso('Este navegador no permite grabar. Usá Chrome en Android o Safari actualizado en iPhone.');
      return;
    }
    if (!fuente) { BL.aviso('Primero abrí la cámara o un video.'); return; }
    const st = lienzo.captureStream(30);
    const pistaVideo = st.getVideoTracks()[0];
    if (fuente === 'camara' && camStream) camStream.getAudioTracks().forEach(t => st.addTrack(t));
    if (fuente === 'archivo' && audioDest) audioDest.stream.getAudioTracks().forEach(t => st.addTrack(t));
    mimeRec = elegirMime();
    const opciones = { videoBitsPerSecond: BL.juego.E.config.calidad >= 1080 ? 8000000 : 4500000 };
    if (mimeRec) opciones.mimeType = mimeRec;
    try {
      rec = new MediaRecorder(st, opciones);
    } catch (e) {
      BL.aviso('No se pudo iniciar la grabación: ' + (e && e.message ? e.message : e));
      rec = null;
      return;
    }
    trozos = [];
    rec.ondataavailable = ev => { if (ev.data && ev.data.size) trozos.push(ev.data); };
    rec.onstop = () => {
      if (pistaVideo) pistaVideo.stop(); // el audio es de la cámara: no se corta
      mostrarResultado();
      render();
    };
    rec.start(1000);
    if (fuente === 'archivo' && videoArchivo.paused) {
      rec.pause();
      BL.aviso('Grabación lista: arranca cuando le des ▶ al video.');
    }
    render();
    BL.app.pedirWakeLock();
  }

  function detenerGrabacion() { if (S.grabando()) rec.stop(); }

  function nombreArchivo(ext) {
    const E = BL.juego.E;
    const limpio = t => String(t || '').replace(/[^a-z0-9]+/gi, '').slice(0, 10) || 'EQ';
    const d = new Date();
    const p = n => (n < 10 ? '0' : '') + n;
    const fecha = d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes());
    return limpio(E.equipos[0].corto) + '-vs-' + limpio(E.equipos[1].corto) + '-' + fecha + '.' + ext;
  }

  function mostrarResultado() {
    const tipo = (mimeRec || (trozos[0] && trozos[0].type) || 'video/webm').split(';')[0];
    const blob = new Blob(trozos, { type: tipo });
    trozos = [];
    if (!blob.size) { BL.aviso('La grabación quedó vacía.'); return; }
    const ext = tipo.indexOf('mp4') >= 0 ? 'mp4' : 'webm';
    const nombre = nombreArchivo(ext);
    if (urlResultado) URL.revokeObjectURL(urlResultado);
    urlResultado = URL.createObjectURL(blob);
    archivoResultado = null;
    try { archivoResultado = new File([blob], nombre, { type: tipo }); } catch (_) { /* Safari viejo */ }
    $('#videoResultado').src = urlResultado;
    const lnk = $('#lnkDescargar');
    lnk.href = urlResultado;
    lnk.download = nombre;
    $('#infoResultado').textContent = nombre + ' — ' + (blob.size / 1048576).toFixed(1) + ' MB.' +
      (ext === 'webm' ? ' (WebM: si tu editor no lo abre, YouTube lo acepta directo.)' : '');
    $('#btnCompartir').hidden = !(archivoResultado && navigator.canShare && navigator.canShare({ files: [archivoResultado] }));
    $('#dlgVideo').showModal();
  }

  /* ---------- Pantalla completa ---------- */

  // Pantalla completa. En Android además traba la orientación según el formato elegido
  // (en iPhone no se puede: hay que girar el celular con la rotación habilitada).
  async function expandir(si) {
    const wrap = $('#lienzoWrap');
    wrap.classList.toggle('expandido', si);
    $('#btnSalirExpandido').hidden = !si;
    $('#flotantes').hidden = !si;
    try {
      if (si) {
        if (wrap.requestFullscreen && !document.fullscreenElement) await wrap.requestFullscreen();
        if (screen.orientation && screen.orientation.lock && fuente !== 'archivo') {
          await screen.orientation.lock(formato === 'vertical' ? 'portrait' : 'landscape');
        }
      } else {
        if (screen.orientation && screen.orientation.unlock) screen.orientation.unlock();
        if (document.fullscreenElement) await document.exitFullscreen();
      }
    } catch (_) { /* sin pantalla completa o sin traba de orientación: queda el modo expandido por CSS */ }
  }
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement && $('#lienzoWrap').classList.contains('expandido')) expandir(false);
  });

  /* ---------- Interfaz ---------- */

  function render() {
    const g = S.grabando();
    ['#btnGrabar', '#btnGrabarFlot'].forEach(id => {
      const bg = $(id);
      bg.textContent = g ? '■ Detener' : '● Grabar';
      bg.classList.toggle('activo', g);
    });
    $('#indRec').hidden = !g;
    $('#btnStatsVideo').classList.toggle('activo', statsLocal);
    $('#btnStatsFlot').classList.toggle('activo', statsLocal);
    $('#reproductor').hidden = fuente !== 'archivo';
    $('#btnGirar').hidden = fuente !== 'camara';
    const bf = $('#btnFormato');
    bf.textContent = formato === 'vertical' ? '↕ Vertical' : '↔ Horizontal';
    bf.hidden = fuente === 'archivo';
    bf.disabled = g;
  }
  S.render = render;

  $('#btnCamara').addEventListener('click', abrirCamara);
  $('#btnGirar').addEventListener('click', () => { camFrontal = !camFrontal; abrirCamara(); });
  $('#inArchivo').addEventListener('change', ev => { abrirArchivo(ev.target.files[0]); ev.target.value = ''; });
  const alternarGrabacion = () => { if (S.grabando()) detenerGrabacion(); else iniciarGrabacion(); };
  const alternarStats = () => { statsLocal = !statsLocal; render(); };
  $('#btnGrabar').addEventListener('click', alternarGrabacion);
  $('#btnGrabarFlot').addEventListener('click', alternarGrabacion);
  $('#btnStatsVideo').addEventListener('click', alternarStats);
  $('#btnStatsFlot').addEventListener('click', alternarStats);
  $('#btnFormato').addEventListener('click', () => {
    if (S.grabando()) return;
    formato = formato === 'vertical' ? 'horizontal' : 'vertical';
    try { localStorage.setItem(CLAVE_FORMATO, formato); } catch (_) { /* sin espacio */ }
    render();
  });
  $('#btnExpandir').addEventListener('click', () => expandir(true));
  $('#btnSalirExpandido').addEventListener('click', () => expandir(false));

  $('#btnPlay').addEventListener('click', () => {
    S.audioCtx();
    if (videoArchivo.paused) videoArchivo.play().catch(e => BL.aviso('No se pudo reproducir: ' + e.message));
    else videoArchivo.pause();
  });
  const barra = $('#barraVideo');
  barra.addEventListener('input', () => {
    arrastrandoBarra = true;
    if (videoArchivo.duration) videoArchivo.currentTime = barra.value / 1000 * videoArchivo.duration;
  });
  barra.addEventListener('change', () => { arrastrandoBarra = false; });
  videoArchivo.addEventListener('play', () => { if (rec && rec.state === 'paused') rec.resume(); });
  videoArchivo.addEventListener('pause', () => { if (rec && rec.state === 'recording' && fuente === 'archivo') rec.pause(); });
  videoArchivo.addEventListener('ended', () => {
    if (S.grabando() && fuente === 'archivo') {
      if (BL.juego.E.corriendo) BL.juego.toggleReloj();
      detenerGrabacion();
    }
  });

  $('#btnCerrarVideo').addEventListener('click', () => { $('#videoResultado').pause(); $('#dlgVideo').close(); });
  $('#btnCompartir').addEventListener('click', () => {
    if (archivoResultado) navigator.share({ files: [archivoResultado], title: archivoResultado.name }).catch(() => {});
  });
})(window.BL);
