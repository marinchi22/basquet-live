'use strict';
/*
 * Dibujo del marcador sobre el video (canvas). Diseñado sobre 1280x720 y escalado al tamaño real.
 */
window.BL = window.BL || {};
(function (BL) {
  const FUENTE = 'Arial, Helvetica, sans-serif';
  const DURACION_CARTEL = 4000;
  let cartel = { id: null, desde: 0 };

  function rr(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }

  function texto(c, txt, x, y, maxW, px, peso) {
    let size = px;
    c.font = (peso || '800') + ' ' + size + 'px ' + FUENTE;
    while (c.measureText(txt).width > maxW && size > px * 0.45) {
      size -= Math.max(1, px * 0.04);
      c.font = (peso || '800') + ' ' + size + 'px ' + FUENTE;
    }
    c.fillText(txt, x, y);
  }

  function textoSobre(hex) {
    const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || '');
    if (!m) return '#fff';
    const l = 0.299 * parseInt(m[1], 16) + 0.587 * parseInt(m[2], 16) + 0.114 * parseInt(m[3], 16);
    return l > 165 ? '#111' : '#fff';
  }
  BL.textoSobre = textoSobre;

  function pelota(c, x, y, r) {
    c.save();
    c.fillStyle = '#f07a16';
    c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
    c.strokeStyle = '#3a1a00';
    c.lineWidth = Math.max(1, r * 0.14);
    c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.stroke();
    c.beginPath(); c.moveTo(x - r, y); c.lineTo(x + r, y); c.stroke();
    c.beginPath(); c.moveTo(x, y - r); c.lineTo(x, y + r); c.stroke();
    c.beginPath(); c.arc(x - r * 1.35, y, r * 0.95, -0.75, 0.75); c.stroke();
    c.beginPath(); c.arc(x + r * 1.35, y, r * 0.95, Math.PI - 0.75, Math.PI + 0.75); c.stroke();
    c.restore();
  }

  function triangulo(c, x, y, tam, dir) {
    c.beginPath();
    c.moveTo(x + dir * tam, y);
    c.lineTo(x - dir * tam * 0.6, y - tam * 0.8);
    c.lineTo(x - dir * tam * 0.6, y + tam * 0.8);
    c.closePath();
    c.fill();
  }

  function posesionActiva(E) { return E.posMs <= E.juegoMs; }
  function clavePer(E) { return Math.min(E.periodo, E.config.periodos); }

  // opts: { logos: [Image|null, Image|null], stats: bool }
  BL.dibujarMarcador = function (c, W, H, E, opts) {
    const s = Math.min(W / 1280, H / 720);
    const BW = 1100 * s, BH = 92 * s;
    const x0 = (W - BW) / 2, y0 = H - BH - 24 * s;

    if (opts.stats) dibujarStats(c, W, H, E, s, y0);
    dibujarCartel(c, E, s, x0, y0);

    c.save();
    c.shadowColor = 'rgba(0,0,0,.55)';
    c.shadowBlur = 14 * s;
    rr(c, x0, y0, BW, BH, 12 * s);
    c.fillStyle = 'rgba(12,15,22,.92)';
    c.fill();
    c.shadowBlur = 0;
    c.clip();
    bloqueEquipo(c, E, 0, x0, y0, s, opts.logos[0]);
    bloqueEquipo(c, E, 1, x0 + 700 * s, y0, s, opts.logos[1]);
    centro(c, E, x0 + 400 * s, y0, s);
    c.restore();
  };

  function bloqueEquipo(c, E, i, bx, by, s, img) {
    const t = E.equipos[i], der = i === 1, BW = 400, BH = 92;
    const X = (x, w) => bx + (der ? (BW - x - w) : x) * s; // borde izquierdo de [x, x+w], espejado para el visitante

    c.fillStyle = t.color;
    c.fillRect(X(0, 10), by, 10 * s, BH * s);

    const lx = X(22, 64), ly = by + 14 * s, L = 64 * s;
    if (img && img.width) {
      const f = Math.min(L / img.width, L / img.height);
      const w = img.width * f, h = img.height * f;
      c.drawImage(img, lx + (L - w) / 2, ly + (L - h) / 2, w, h);
    } else {
      c.fillStyle = t.color;
      c.beginPath(); c.arc(lx + L / 2, ly + L / 2, L / 2, 0, Math.PI * 2); c.fill();
      c.fillStyle = textoSobre(t.color);
      c.textAlign = 'center'; c.textBaseline = 'middle';
      texto(c, (t.corto || '?').slice(0, 3), lx + L / 2, ly + L / 2 + 1 * s, L * 0.8, 24 * s);
    }

    c.textBaseline = 'alphabetic';
    c.textAlign = der ? 'right' : 'left';
    const nx = der ? bx + (BW - 98) * s : bx + 98 * s;
    c.fillStyle = '#fff';
    texto(c, (t.nombre || '').toUpperCase(), nx, by + 42 * s, 160 * s, 28 * s);
    const fp = t.faltasPer[clavePer(E)] || 0;
    c.font = '700 ' + (17 * s) + 'px ' + FUENTE;
    c.fillStyle = fp >= 5 ? '#ff6b6b' : '#aab3c5';
    c.fillText('FALTAS ' + fp + '   TM ' + t.tm, nx, by + 72 * s);

    if (E.posesion === i) {
      pelota(c, X(263, 20) + 10 * s, by + 46 * s, 10 * s);
      c.fillStyle = '#ffc21a';
      c.fillRect(X(0, 300), by + (BH - 5) * s, 300 * s, 5 * s);
    }

    const sx = X(300, 100);
    c.fillStyle = t.color;
    c.fillRect(sx, by, 100 * s, BH * s);
    c.fillStyle = textoSobre(t.color);
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    texto(c, String(t.pts), sx + 50 * s, by + 49 * s, 90 * s, 58 * s, '900');
  }

  function centro(c, E, cx, by, s) {
    c.fillStyle = 'rgba(0,0,0,.4)';
    c.fillRect(cx, by, 300 * s, 92 * s);
    c.textBaseline = 'middle';
    c.textAlign = 'center';

    c.fillStyle = '#ffc21a';
    texto(c, BL.fmt.periodo(E), cx + 40 * s, by + 35 * s, 60 * s, 22 * s);

    c.fillStyle = E.corriendo ? '#fff' : '#ffb3b3';
    texto(c, BL.fmt.juego(E.juegoMs), cx + 145 * s, by + 36 * s, 130 * s, 44 * s, '900');

    if (posesionActiva(E)) {
      c.fillStyle = '#8f0f16';
      rr(c, cx + 236 * s, by + 14 * s, 54 * s, 44 * s, 6 * s);
      c.fill();
      c.fillStyle = '#ffc21a';
      texto(c, BL.fmt.posesion(E.posMs), cx + 263 * s, by + 37 * s, 48 * s, 30 * s, '900');
    }

    c.fillStyle = '#8b94a7';
    c.font = '700 ' + (13 * s) + 'px ' + FUENTE;
    c.fillText('FLECHA', cx + 150 * s, by + 75 * s);
    for (let i = 0; i < 2; i++) {
      c.fillStyle = E.flecha === i ? '#ffc21a' : 'rgba(255,255,255,.15)';
      triangulo(c, cx + (i === 0 ? 95 : 205) * s, by + 75 * s, 12 * s, i === 0 ? -1 : 1);
    }
  }

  // Cartel breve arriba del equipo con la última acción ("+3 #7 PÉREZ").
  function dibujarCartel(c, E, s, x0, y0) {
    const u = E.ultimo;
    if (!u) return;
    const ahora = performance.now();
    if (cartel.id !== u.id) cartel = { id: u.id, desde: ahora };
    const edad = ahora - cartel.desde;
    if (edad > DURACION_CARTEL) return;
    const t = E.equipos[u.eq];
    if (!t) return;
    let txt = BL.NOMBRES_ACCION[u.tipo] || '';
    if (u.jug) txt += '   #' + u.jug.numero + (u.jug.nombre ? ' ' + u.jug.nombre.toUpperCase() : '');
    else if (u.tipo !== 'tm') txt += '   ' + (t.nombre || '').toUpperCase();
    const alfa = Math.min(1, edad / 200, (DURACION_CARTEL - edad) / 300);
    const bw = 400 * s, bh = 40 * s;
    const bx = u.eq === 0 ? x0 : x0 + 700 * s;
    const by = y0 - bh - 8 * s;
    c.save();
    c.globalAlpha = Math.max(0, alfa);
    rr(c, bx, by, bw, bh, 8 * s);
    c.fillStyle = t.color;
    c.fill();
    c.fillStyle = textoSobre(t.color);
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    texto(c, txt, bx + bw / 2, by + bh / 2 + 1 * s, bw - 20 * s, 22 * s);
    c.restore();
  }

  function dibujarStats(c, W, H, E, s, yBarra) {
    const filas = [['PUNTOS', 'pts'], ['ASISTENCIAS', 'ast'], ['ROBOS', 'rob'], ['REBOTES', 'reb'], ['FALTAS', 'faltas'], ['T. MUERTOS', 'tm']];
    const bw = 520 * s, fh = 38 * s, bh = (filas.length + 1) * fh + 14 * s;
    const x = (W - bw) / 2, y = Math.max(4 * s, yBarra - 64 * s - bh);
    c.save();
    rr(c, x, y, bw, bh, 12 * s);
    c.fillStyle = 'rgba(12,15,22,.9)';
    c.fill();
    c.textBaseline = 'middle';
    c.textAlign = 'center';
    const colA = x + 90 * s, colB = x + bw - 90 * s, medio = x + bw / 2;
    let fy = y + 7 * s + fh / 2;
    [colA, colB].forEach((cx, i) => {
      c.fillStyle = E.equipos[i].color;
      c.fillRect(cx - 50 * s, fy - 14 * s, 100 * s, 28 * s);
      c.fillStyle = textoSobre(E.equipos[i].color);
      texto(c, E.equipos[i].corto, cx, fy, 92 * s, 20 * s);
    });
    c.fillStyle = '#ffc21a';
    texto(c, 'ESTADÍSTICAS', medio, fy, 200 * s, 18 * s);
    filas.forEach(([nombre, k]) => {
      fy += fh;
      c.fillStyle = 'rgba(255,255,255,.06)';
      c.fillRect(x + 12 * s, fy + fh / 2 - 1 * s, bw - 24 * s, 1 * s);
      c.fillStyle = '#aab3c5';
      texto(c, nombre, medio, fy, 200 * s, 17 * s, '700');
      c.fillStyle = '#fff';
      texto(c, String(E.equipos[0][k]), colA, fy, 90 * s, 26 * s);
      texto(c, String(E.equipos[1][k]), colB, fy, 90 * s, 26 * s);
    });
    c.restore();
  }
})(window.BL);
