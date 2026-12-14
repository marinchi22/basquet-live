'use strict';
/*
 * Estado del partido, relojes y acciones. No toca el DOM: avisa los cambios por BL.juego.hooks.
 * Modos: 'local' (un solo celular), 'control' (planillero con cuenta) y 'seguidor'
 * (cámara o pantalla de marcador que reciben el estado del planillero).
 */
window.BL = window.BL || {};
(function (BL) {
  const CONFIG_BASE = {
    periodos: 4, minPeriodo: 10, minSupl: 5, posesion: 24, posesionCorta: 14,
    autoPosesion: true, bocina: true, calidad: 720, pedirJugador: true
  };

  function equipoNuevo(nombre, corto, color, jugadores) {
    return {
      nombre, corto, color, jugadores: jugadores || [],
      enCancha: [],       // ids de los jugadores en cancha (vacío: todavía no se cargó el quinteto)
      pts: 0, faltas: 0, faltasPer: {}, ast: 0, rob: 0, reb: 0, tm: 0
    };
  }

  // base: { config, equipos: [{ nombre, corto, color, jugadores }] } (opcional)
  function estadoNuevo(base) {
    const config = Object.assign({}, CONFIG_BASE, base && base.config);
    const equipos = base && base.equipos
      ? base.equipos.map(e => equipoNuevo(e.nombre, e.corto, e.color, e.jugadores))
      : [equipoNuevo('LOCAL', 'LOC', '#1e6bd6'), equipoNuevo('VISITANTE', 'VIS', '#d6311e')];
    return {
      version: 2, config, equipos, periodo: 1,
      juegoMs: config.minPeriodo * 60000,
      posMs: config.posesion * 1000,
      corriendo: false,
      posesion: null,     // índice del equipo con la pelota
      flecha: null,       // índice del equipo al que apunta la flecha de posesión alterna
      mostrarStats: false,
      eventos: [],        // { id, eq, jug, tipo, per, ms, t } — base de las estadísticas por jugador
      ultimo: null,       // último evento para el cartel del video
      rev: 0              // número de versión: sube con cada cambio
    };
  }

  // Completa campos faltantes (estados guardados por versiones anteriores).
  function normalizar(e) {
    const n = estadoNuevo(null);
    if (!e || !Array.isArray(e.equipos) || e.equipos.length !== 2) return n;
    const r = Object.assign(n, e);
    r.config = Object.assign({}, CONFIG_BASE, e.config);
    r.equipos = e.equipos.map(q => Object.assign(equipoNuevo('', '', '#777777'), q, {
      faltasPer: q.faltasPer || {}, jugadores: q.jugadores || [],
      enCancha: Array.isArray(q.enCancha) ? q.enCancha : []
    }));
    r.eventos = Array.isArray(e.eventos) ? e.eventos : [];
    return r;
  }

  function idNuevo() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  const J = BL.juego = {
    E: estadoNuevo(null),
    modo: 'local',
    historial: [],
    hooks: {
      cambio() {},            // (motivo) 'accion' | 'reloj' | 'fin' | 'carga'
      bocina() {},            // (segundos)
      tiempoBase() { return performance.now(); }
    },
    CONFIG_BASE, estadoNuevo, normalizar, idNuevo
  };

  let ultimoT = null;

  function avisar(motivo) { J.hooks.cambio(motivo); }

  J.cargar = function (estado, modo) {
    J.E = normalizar(estado);
    J.E.corriendo = modo === 'seguidor' ? J.E.corriendo : false;
    J.modo = modo;
    J.historial = [];
    ultimoT = null;
    avisar('carga');
  };

  J.reiniciarBase = function () { ultimoT = null; };

  /* ---------- Deshacer ---------- */

  // Guarda una foto del estado antes de la acción. Si la acción no toca los relojes,
  // al deshacer los relojes siguen donde están.
  J.accion = function (fn, conReloj) {
    J.historial.push({ foto: JSON.stringify(J.E), reloj: !!conReloj });
    if (J.historial.length > 300) J.historial.shift();
    fn(J.E);
    J.E.rev++;
    avisar('accion');
  };

  J.puedeDeshacer = function () { return J.historial.length > 0; };

  J.deshacer = function () {
    const h = J.historial.pop();
    if (!h) return false;
    const prev = JSON.parse(h.foto);
    if (!h.reloj) {
      prev.juegoMs = J.E.juegoMs;
      prev.posMs = J.E.posMs;
      prev.corriendo = J.E.corriendo;
    }
    prev.rev = J.E.rev + 1;
    prev.ultimo = null;
    J.E = prev;
    avisar('accion');
    return true;
  };

  /* ---------- Relojes ---------- */

  J.posesionActiva = function () { return J.E.posMs <= J.E.juegoMs; };
  J.clavePer = function () { return Math.min(J.E.periodo, J.E.config.periodos); };

  J.avanzarReloj = function () {
    const ahora = J.hooks.tiempoBase();
    const E = J.E;
    if (ultimoT !== null && E.corriendo) {
      let dt = ahora - ultimoT;
      if (dt < 0 || dt > 60000) dt = 0;
      if (J.hooks.esVideo && J.hooks.esVideo() && dt > 1000) dt = 0; // saltos de la barra del video
      if (dt > 0) {
        const posActiva = J.posesionActiva();
        E.juegoMs = Math.max(0, E.juegoMs - dt);
        E.posMs = Math.max(0, E.posMs - dt);
        if (E.juegoMs === 0) {
          E.corriendo = false; J.hooks.bocina(1.6); avisar('fin');
        } else if (posActiva && E.posMs === 0) {
          E.corriendo = false; J.hooks.bocina(1); avisar('fin');
        }
      }
    }
    ultimoT = ahora;
  };

  J.toggleReloj = function () {
    const E = J.E;
    if (!E.corriendo) {
      if (E.juegoMs <= 0) return 'Terminó el período: pasá al siguiente.';
      if (E.posMs <= 0) E.posMs = E.config.posesion * 1000;
      ultimoT = J.hooks.tiempoBase();
    }
    E.corriendo = !E.corriendo;
    E.rev++;
    avisar('reloj');
    return null;
  };

  J.reiniciarPosesion = function (seg) {
    J.E.posMs = seg * 1000;
    J.E.rev++;
    avisar('reloj');
  };

  J.siguientePeriodo = function () {
    J.accion(E => {
      E.periodo++;
      const supl = E.periodo > E.config.periodos;
      E.juegoMs = (supl ? E.config.minSupl : E.config.minPeriodo) * 60000;
      E.posMs = E.config.posesion * 1000;
      E.corriendo = false;
    }, true);
  };

  J.ajustar = function (ms, pms) {
    J.accion(E => {
      E.juegoMs = Math.max(0, ms);
      if (pms !== null && pms !== undefined) E.posMs = Math.max(0, pms);
    }, true);
  };

  /* ---------- Posesión y flecha ---------- */

  function darPosesion(E, i, ms) { E.posesion = i; if (ms != null) E.posMs = ms; }

  J.darPosesion = function (i) { J.accion(E => darPosesion(E, i, E.config.posesion * 1000)); };
  J.ponerFlecha = function (i) { J.accion(E => { E.flecha = i; }); };
  J.toggleStats = function () { J.accion(E => { E.mostrarStats = !E.mostrarStats; }); };

  /* ---------- Acciones de equipo ---------- */

  J.jugador = function (i, id) {
    return (J.E.equipos[i].jugadores || []).find(j => j.id === id) || null;
  };

  // a: p1 p2 p3 m1 falta ast rob reb tm — jugId opcional
  J.accionEquipo = function (i, a, jugId) {
    J.accion(E => {
      const cfg = E.config, P = cfg.posesion * 1000;
      const t = E.equipos[i];
      switch (a) {
        case 'p1': t.pts += 1; break;
        case 'p2':
        case 'p3':
          t.pts += a === 'p2' ? 2 : 3;
          if (cfg.autoPosesion) darPosesion(E, 1 - i, P);
          break;
        case 'm1': t.pts = Math.max(0, t.pts - 1); break;
        case 'falta': {
          t.faltas++;
          const k = J.clavePer();
          t.faltasPer[k] = (t.faltasPer[k] || 0) + 1;
          break;
        }
        case 'ast': t.ast++; break;
        case 'rob':
          t.rob++;
          if (cfg.autoPosesion) darPosesion(E, i, P);
          break;
        case 'reb':
          t.reb++;
          if (cfg.autoPosesion) {
            if (E.posesion === i) E.posMs = Math.max(E.posMs, cfg.posesionCorta * 1000); // ofensivo
            else darPosesion(E, i, P); // defensivo
          }
          break;
        case 'tm':
          t.tm++;
          E.corriendo = false;
          break;
      }
      const ev = { id: idNuevo(), eq: i, jug: jugId || null, tipo: a, per: E.periodo, ms: Math.round(E.juegoMs), t: Date.now() };
      E.eventos.push(ev);
      const j = jugId ? J.jugador(i, jugId) : null;
      E.ultimo = a === 'm1' ? null : { id: ev.id, eq: i, tipo: a, jug: j ? { numero: j.numero, nombre: j.nombre } : null };
    });
  };

  // Cambio de jugadores: enCancha es la lista completa de los que quedan en cancha.
  // Guarda un evento 'cambio' con los que entran y los que salen (no suma estadísticas).
  J.cambiarJugadores = function (i, enCancha) {
    J.accion(E => {
      const t = E.equipos[i];
      const antes = t.enCancha || [];
      const entra = enCancha.filter(id => antes.indexOf(id) < 0);
      const sale = antes.filter(id => enCancha.indexOf(id) < 0);
      t.enCancha = enCancha.slice();
      if (!entra.length && !sale.length) return;
      E.eventos.push({ id: idNuevo(), eq: i, jug: null, tipo: 'cambio', entra, sale, per: E.periodo, ms: Math.round(E.juegoMs), t: Date.now() });
      E.ultimo = null;
    });
  };

  /* ---------- Sincronización ---------- */

  // Lo que se transmite a la cámara y al marcador: todo menos los eventos y los planteles.
  J.vista = function () {
    const E = J.E;
    const v = Object.assign({}, E, { eventos: undefined });
    v.equipos = E.equipos.map(t => Object.assign({}, t, { jugadores: undefined }));
    delete v.eventos;
    v.equipos.forEach(t => { delete t.jugadores; delete t.enCancha; });
    return v;
  };

  J.aplicarVista = function (v) {
    if (!v || !v.equipos) return;
    const E = J.E;
    const n = normalizar(v);
    // Evita saltitos del reloj por la demora de la red: si la diferencia es chica, sigue el reloj local.
    if (E.corriendo && n.corriendo) {
      if (Math.abs(E.juegoMs - n.juegoMs) < 400) n.juegoMs = E.juegoMs;
      if (Math.abs(E.posMs - n.posMs) < 400) n.posMs = E.posMs;
    }
    J.E = n;
    ultimoT = J.hooks.tiempoBase();
    avisar('remoto');
  };

  /* ---------- Estadísticas por jugador ---------- */

  BL.statsJugadores = function (E) {
    const r = {};
    E.eventos.forEach(ev => {
      if (!ev.jug) return;
      const s = r[ev.jug] || (r[ev.jug] = { pts: 0, p1: 0, p2: 0, p3: 0, ast: 0, rob: 0, reb: 0, faltas: 0 });
      switch (ev.tipo) {
        case 'p1': s.pts += 1; s.p1++; break;
        case 'p2': s.pts += 2; s.p2++; break;
        case 'p3': s.pts += 3; s.p3++; break;
        case 'm1': s.pts -= 1; break;
        case 'ast': s.ast++; break;
        case 'rob': s.rob++; break;
        case 'reb': s.reb++; break;
        case 'falta': s.faltas++; break;
      }
    });
    return r;
  };

  /* ---------- Formatos ---------- */

  BL.fmt = {
    juego(ms) {
      if (ms >= 60000) {
        const total = Math.ceil(ms / 1000);
        const m = Math.floor(total / 60), s = total % 60;
        return m + ':' + (s < 10 ? '0' : '') + s;
      }
      return (Math.floor(ms / 100) / 10).toFixed(1);
    },
    posesion(ms) {
      if (ms >= 5000) return String(Math.ceil(ms / 1000));
      return (Math.floor(ms / 100) / 10).toFixed(1);
    },
    periodo(E) {
      const n = E.periodo, p = E.config.periodos;
      if (n > p) return 'TE' + (n - p > 1 ? (n - p) : '');
      return n + (p === 4 ? '°C' : p === 2 ? '°T' : '°');
    },
    video(seg) {
      seg = Math.floor(seg || 0);
      const h = Math.floor(seg / 3600), m = Math.floor(seg / 60) % 60, s = seg % 60;
      return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (s < 10 ? '0' : '') + s;
    },
    tiempo(t) {
      t = String(t).trim().replace(',', '.');
      const m = t.match(/^(\d+):(\d{1,2}(?:\.\d+)?)$/);
      if (m) return (parseInt(m[1], 10) * 60 + parseFloat(m[2])) * 1000;
      if (/^\d+(\.\d+)?$/.test(t)) return parseFloat(t) * 1000;
      return null;
    }
  };

  BL.NOMBRES_ACCION = {
    p1: '+1', p2: '+2', p3: '+3', m1: '−1', falta: 'FALTA', ast: 'ASISTENCIA',
    rob: 'ROBO', reb: 'REBOTE', tm: 'TIEMPO MUERTO', cambio: 'CAMBIO'
  };
})(window.BL);
