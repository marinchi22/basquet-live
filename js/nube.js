'use strict';
/*
 * Acceso a Supabase: cuenta, equipos y planteles, partidos y canal en tiempo real.
 */
window.BL = window.BL || {};
(function (BL) {
  const cfg = window.BL_CONFIG || {};
  const disponible = !!(window.supabase && cfg.supabaseUrl && cfg.supabaseKey);
  const sb = disponible
    ? window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    })
    : null;

  const MENSAJES = [
    [/Invalid login credentials/i, 'Email o contraseña incorrectos.'],
    [/Email not confirmed/i, 'Falta confirmar el email: revisá tu correo (y el spam).'],
    [/already registered/i, 'Ese email ya tiene una cuenta.'],
    [/Password should be at least/i, 'La contraseña tiene que tener al menos 6 caracteres.'],
    [/rate limit/i, 'Demasiados intentos seguidos. Esperá unos minutos.'],
    [/Failed to fetch|NetworkError|Load failed/i, 'Sin conexión a internet.'],
    [/duplicate key/i, 'Ya existe un registro igual.']
  ];
  function traducir(m) {
    m = String(m || 'Error desconocido');
    for (const [re, txt] of MENSAJES) if (re.test(m)) return txt;
    return m;
  }
  function res(r) {
    if (r.error) throw new Error(traducir(r.error.message));
    return r.data;
  }
  function requiere() {
    if (!sb) throw new Error('No se pudo cargar la conexión con la nube.');
  }

  function generarCodigo() {
    const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 caracteres, sin 0/O ni 1/I
    const b = crypto.getRandomValues(new Uint8Array(6));
    return Array.from(b, x => A[x % A.length]).join('');
  }

  BL.nube = {
    disponible,
    traducir,

    async usuario() {
      if (!sb) return null;
      const { data } = await sb.auth.getSession();
      return data && data.session ? data.session.user : null;
    },
    alCambiarSesion(fn) {
      if (sb) sb.auth.onAuthStateChange((_ev, s) => fn(s ? s.user : null));
    },
    async entrar(email, pass) {
      requiere();
      res(await sb.auth.signInWithPassword({ email, password: pass }));
    },
    // Devuelve true si ya quedó con sesión; false si tiene que confirmar el email.
    async registrar(email, pass) {
      requiere();
      const d = res(await sb.auth.signUp({
        email, password: pass,
        options: { emailRedirectTo: location.origin + location.pathname }
      }));
      return !!(d && d.session);
    },
    async salir() { if (sb) await sb.auth.signOut(); },

    /* ---------- Equipos ---------- */

    async equipos() {
      requiere();
      const lista = res(await sb.from('equipos')
        .select('id,nombre,corto,color,logo,jugadores(id,numero,nombre,activo)')
        .order('nombre'));
      lista.forEach(e => e.jugadores.sort((a, b) => a.numero - b.numero));
      return lista;
    },

    // eq: { id?, nombre, corto, color, logo, jugadores: [{ id?, numero, nombre, activo }], borrados: [ids] }
    async guardarEquipo(eq) {
      requiere();
      const fila = { nombre: eq.nombre, corto: eq.corto, color: eq.color, logo: eq.logo || null };
      let id = eq.id;
      if (id) res(await sb.from('equipos').update(fila).eq('id', id));
      else id = res(await sb.from('equipos').insert(fila).select('id').single()).id;
      if (eq.borrados && eq.borrados.length) res(await sb.from('jugadores').delete().in('id', eq.borrados));
      const existentes = eq.jugadores.filter(j => j.id)
        .map(j => ({ id: j.id, equipo_id: id, numero: j.numero, nombre: j.nombre, activo: j.activo }));
      const nuevos = eq.jugadores.filter(j => !j.id)
        .map(j => ({ equipo_id: id, numero: j.numero, nombre: j.nombre, activo: j.activo }));
      if (existentes.length) res(await sb.from('jugadores').upsert(existentes));
      if (nuevos.length) res(await sb.from('jugadores').insert(nuevos));
      return id;
    },

    async borrarEquipo(id) {
      requiere();
      res(await sb.from('equipos').delete().eq('id', id));
    },

    /* ---------- Partidos ---------- */

    async partidos() {
      requiere();
      return res(await sb.from('partidos')
        .select('id,codigo,local_nombre,visitante_nombre,pts_local,pts_visitante,estado,fecha,lugar')
        .order('fecha', { ascending: false })
        .limit(300));
    },

    async partido(id) {
      requiere();
      return res(await sb.from('partidos').select('*').eq('id', id).single());
    },

    // d: { local_id, visitante_id, local_nombre, visitante_nombre, lugar, juego }
    async crearPartido(d) {
      requiere();
      for (let intento = 0; intento < 6; intento++) {
        const r = await sb.from('partidos').insert(Object.assign({ codigo: generarCodigo() }, d)).select('id,codigo').single();
        if (!r.error) return r.data;
        if (r.error.code !== '23505') throw new Error(traducir(r.error.message));
      }
      throw new Error('No se pudo generar un código para el partido.');
    },

    async guardarJuego(id, E, estado) {
      requiere();
      const f = {
        juego: E,
        pts_local: E.equipos[0].pts,
        pts_visitante: E.equipos[1].pts,
        local_nombre: E.equipos[0].nombre,
        visitante_nombre: E.equipos[1].nombre,
        actualizado: new Date().toISOString()
      };
      if (estado) f.estado = estado;
      res(await sb.from('partidos').update(f).eq('id', id));
    },

    // ytId: id de 11 caracteres de un video de YouTube, o null para sacarlo.
    async guardarYoutube(id, ytId) {
      requiere();
      res(await sb.from('partidos').update({ youtube_id: ytId }).eq('id', id));
    },

    async borrarPartido(id) {
      requiere();
      res(await sb.from('partidos').delete().eq('id', id));
    },

    // Lectura sin cuenta por código (cámara y pantalla de marcador).
    async publico(codigo) {
      requiere();
      return res(await sb.rpc('partido_publico', { p_codigo: codigo }));
    },

    // Página pública de seguimiento: incluye eventos, fecha y lugar.
    async seguimiento(codigo) {
      requiere();
      return res(await sb.rpc('partido_seguimiento', { p_codigo: codigo }));
    },

    /* ---------- Tiempo real ---------- */

    // manejadores: { estado(payload), pedir(), rtc(payload), conexion(status) }
    // 'rtc' lleva la señalización del video directo (ofertas, respuestas y candidatos).
    canal(codigo, manejadores) {
      requiere();
      const ch = sb.channel('partido-' + codigo, { config: { broadcast: { self: false, ack: false } } });
      ch.on('broadcast', { event: 'estado' }, m => { if (manejadores.estado) manejadores.estado(m.payload); });
      ch.on('broadcast', { event: 'pedir' }, () => { if (manejadores.pedir) manejadores.pedir(); });
      ch.on('broadcast', { event: 'rtc' }, m => { if (manejadores.rtc) manejadores.rtc(m.payload); });
      ch.subscribe(st => { if (manejadores.conexion) manejadores.conexion(st); });
      return {
        enviar(evento, payload) {
          return ch.send({ type: 'broadcast', event: evento, payload: payload || {} }).catch(() => {});
        },
        cerrar() { sb.removeChannel(ch); }
      };
    }
  };
})(window.BL);
