'use strict';
/*
 * Video en vivo hacia la página de seguimiento.
 *
 * - Directo (WebRTC): el celular que filma le manda el canvas (cámara + marcador) a cada
 *   espectador, de celular a celular. La señalización viaja por el canal de Supabase del
 *   partido con el evento 'rtc'. Sin servidor de video: aguanta pocos espectadores
 *   (MAX_ESPECTADORES) y en algunas redes móviles puede no conectar.
 * - YouTube: BL.idYoutube saca el id del video de un link para embeberlo.
 */
window.BL = window.BL || {};
(function (BL) {
  const ICE = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
  const MAX_ESPECTADORES = 6;
  const BITRATE_MAX = 1200000;

  const nuevoId = () => Math.random().toString(36).slice(2, 10);
  const hayWebRTC = () => typeof RTCPeerConnection === 'function';

  // Id de 11 caracteres de un link de YouTube (watch, live, youtu.be, embed, shorts) o null.
  BL.idYoutube = function (txt) {
    let u;
    try { u = new URL(/^https?:\/\//i.test(txt) ? txt : 'https://' + txt); } catch (_) { return null; }
    const h = u.hostname.replace(/^(www|m)\./, '');
    let id = null;
    if (h === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
    else if (h === 'youtube.com' || h === 'youtube-nocookie.com') {
      if (u.pathname === '/watch') id = u.searchParams.get('v');
      else {
        const m = u.pathname.match(/^\/(live|embed|shorts|v)\/([^/?#]+)/);
        if (m) id = m[2];
      }
    }
    return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
  };

  // Aplica candidatos ICE recién cuando la conexión ya tiene la descripción remota.
  function conCola(pc) {
    const cola = [];
    return {
      agregar(c) {
        if (pc.remoteDescription) pc.addIceCandidate(c).catch(() => {});
        else cola.push(c);
      },
      vaciar() { cola.splice(0).forEach(c => pc.addIceCandidate(c).catch(() => {})); }
    };
  }

  /* ---------- Emisor: el celular que filma ---------- */

  const emisor = {
    id: nuevoId(),
    canal: null,
    obtenerStream: null, // () => MediaStream | null (null si no está filmando)
    pcs: new Map(),      // espectador -> { pc, cola }

    iniciar(canal, obtenerStream) {
      this.canal = canal;
      this.obtenerStream = obtenerStream;
    },

    // Avisa que hay video: los espectadores que estén mirando piden conectarse.
    anunciar() {
      if (this.canal && hayWebRTC() && this.obtenerStream && this.obtenerStream()) {
        this.canal.enviar('rtc', { tipo: 'disponible', de: this.id });
      }
    },

    // La fuente cambió (cámara nueva, giro): se cortan las conexiones y se vuelve a anunciar.
    reiniciar() {
      if (this.canal && this.pcs.size) this.canal.enviar('rtc', { tipo: 'fin', de: this.id });
      this.pcs.forEach((_, v) => this.cerrar(v, true));
      this.anunciar();
    },

    cantidad() { return this.pcs.size; },

    manejar(p) {
      if (!p || !hayWebRTC()) return;
      if (p.tipo === 'hola') this.conectar(p.de);
      else if (p.para === this.id) {
        const c = this.pcs.get(p.de);
        if (!c) return;
        if (p.tipo === 'respuesta') c.pc.setRemoteDescription(p.sdp).then(() => c.cola.vaciar()).catch(() => this.cerrar(p.de));
        else if (p.tipo === 'ice') c.cola.agregar(p.cand);
        else if (p.tipo === 'chau') this.cerrar(p.de);
      }
    },

    async conectar(espectador) {
      const stream = this.obtenerStream && this.obtenerStream();
      if (!stream || !this.canal || !espectador) return;
      if (this.pcs.has(espectador)) this.cerrar(espectador, true);
      if (this.pcs.size >= MAX_ESPECTADORES) {
        this.canal.enviar('rtc', { tipo: 'lleno', de: this.id, para: espectador });
        return;
      }
      const pc = new RTCPeerConnection({ iceServers: ICE });
      const c = { pc, cola: conCola(pc) };
      this.pcs.set(espectador, c);
      stream.getTracks().forEach(t => pc.addTrack(t, stream));
      pc.onicecandidate = ev => {
        if (ev.candidate) this.canal.enviar('rtc', { tipo: 'ice', de: this.id, para: espectador, cand: ev.candidate.toJSON() });
      };
      pc.onconnectionstatechange = () => {
        if (['failed', 'closed'].indexOf(pc.connectionState) >= 0) this.cerrar(espectador, true);
      };
      try {
        // Limita la calidad para que el celular pueda mandarle a varios a la vez.
        pc.getSenders().forEach(s => {
          if (!s.track || s.track.kind !== 'video' || !s.getParameters) return;
          const prm = s.getParameters();
          if (!prm.encodings || !prm.encodings.length) prm.encodings = [{}];
          prm.encodings[0].maxBitrate = BITRATE_MAX;
          s.setParameters(prm).catch(() => {});
        });
        await pc.setLocalDescription(await pc.createOffer());
        this.canal.enviar('rtc', { tipo: 'oferta', de: this.id, para: espectador, sdp: pc.localDescription.toJSON() });
      } catch (_) { this.cerrar(espectador, true); }
    },

    cerrar(espectador, sinAviso) {
      const c = this.pcs.get(espectador);
      if (!c) return;
      this.pcs.delete(espectador);
      try { c.pc.close(); } catch (_) { /* ya cerrada */ }
      if (!sinAviso && this.canal) this.canal.enviar('rtc', { tipo: 'fin', de: this.id, para: espectador });
    },

    // Deja de transmitir (se fue de la pantalla o apagó la cámara).
    detener() {
      if (this.canal && this.pcs.size) this.canal.enviar('rtc', { tipo: 'fin', de: this.id });
      this.pcs.forEach((_, v) => this.cerrar(v, true));
      this.canal = null;
      this.obtenerStream = null;
    }
  };

  /* ---------- Espectador: la página de seguimiento ---------- */

  const espectador = {
    id: nuevoId(),
    canal: null,
    video: null,
    alCambiar: null, // (estado) => void; estado: 'esperando' | 'conectando' | 'en_vivo' | 'lleno' | 'fallo' | 'sin_soporte'
    conexion: null,  // { pc, cola, emisor }
    estado: 'esperando',
    reintento: null,

    iniciar(canal, video, alCambiar) {
      this.canal = canal;
      this.video = video;
      this.alCambiar = alCambiar;
      this.poner(hayWebRTC() ? 'esperando' : 'sin_soporte');
    },

    poner(estado) {
      if (this.estado === estado) return;
      this.estado = estado;
      if (this.alCambiar) this.alCambiar(estado);
    },

    // Pide video a cualquier celular que esté filmando.
    hola() {
      if (this.canal && hayWebRTC() && !this.conexion) this.canal.enviar('rtc', { tipo: 'hola', de: this.id });
    },

    manejar(p) {
      if (!p || !hayWebRTC() || !this.canal) return;
      if (p.tipo === 'disponible') {
        if (!this.conexion || this.conexion.emisor !== p.de) { this.cortar(); this.hola(); }
        return;
      }
      if (p.tipo === 'fin' && this.conexion && p.de === this.conexion.emisor && (!p.para || p.para === this.id)) {
        this.cortar();
        this.poner('esperando');
        return;
      }
      if (p.para !== this.id) return;
      if (p.tipo === 'oferta') this.responder(p);
      else if (p.tipo === 'ice' && this.conexion && p.de === this.conexion.emisor) this.conexion.cola.agregar(p.cand);
      else if (p.tipo === 'lleno' && !this.conexion) this.poner('lleno');
    },

    async responder(p) {
      if (this.conexion) this.cortar();
      const pc = new RTCPeerConnection({ iceServers: ICE });
      const c = { pc, cola: conCola(pc), emisor: p.de };
      this.conexion = c;
      this.poner('conectando');
      pc.ontrack = ev => {
        if (this.video && this.video.srcObject !== ev.streams[0]) {
          this.video.srcObject = ev.streams[0];
          this.video.play().catch(() => {});
        }
      };
      pc.onicecandidate = ev => {
        if (ev.candidate) this.canal.enviar('rtc', { tipo: 'ice', de: this.id, para: p.de, cand: ev.candidate.toJSON() });
      };
      pc.onconnectionstatechange = () => {
        if (this.conexion !== c) return;
        const st = pc.connectionState;
        if (st === 'connected') this.poner('en_vivo');
        else if (st === 'failed') {
          this.cortar();
          this.poner('fallo');
          // Reintenta de vez en cuando: a veces la red cambia (wifi ↔ datos).
          clearTimeout(this.reintento);
          this.reintento = setTimeout(() => this.hola(), 15000);
        } else if (st === 'disconnected') this.poner('conectando');
      };
      try {
        await pc.setRemoteDescription(p.sdp);
        c.cola.vaciar();
        await pc.setLocalDescription(await pc.createAnswer());
        this.canal.enviar('rtc', { tipo: 'respuesta', de: this.id, para: p.de, sdp: pc.localDescription.toJSON() });
      } catch (_) {
        this.cortar();
        this.poner('fallo');
      }
    },

    cortar() {
      const c = this.conexion;
      if (!c) return;
      this.conexion = null;
      try { c.pc.close(); } catch (_) { /* ya cerrada */ }
      if (this.video) this.video.srcObject = null;
    },

    cerrar() {
      clearTimeout(this.reintento);
      if (this.conexion && this.canal) this.canal.enviar('rtc', { tipo: 'chau', de: this.id, para: this.conexion.emisor });
      this.cortar();
      this.canal = null;
      this.alCambiar = null;
      this.estado = 'esperando';
    }
  };

  BL.envivo = { emisor, espectador, MAX_ESPECTADORES };
})(window.BL);
