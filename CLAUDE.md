# basquet-live — guía para Claude

App web instalable (PWA) para transmitir/grabar partidos de básquet con marcador sobreimpreso
y estadísticas. Hablá en **español rioplatense**; código, comentarios y textos de la app en español.

## Stack

- HTML + CSS + JavaScript sin build (scripts clásicos que cuelgan de `window.BL`).
- Supabase (proyecto `basquet-live`, id `yeplpoxcssnzpkrjrysx`, región sa-east-1):
  auth con email y contraseña, tablas con RLS, Realtime broadcast para sincronizar celulares.
- supabase-js vendorizado en `js/vendor/supabase.js` (UMD).
- Probar local: `node herramientas/servir.js . 8090` (config `basquet-live` en `.claude/launch.json`).

## Arquitectura

- `js/juego.js`: estado `BL.juego.E`, relojes, acciones y deshacer. No toca el DOM; avisa por
  `BL.juego.hooks.cambio(motivo)`. Los totales por equipo se llevan en el estado; las
  estadísticas por jugador salen de `E.eventos` (`BL.statsJugadores`).
- Roles (`js/app.js`): `local` (un celular, localStorage), `control` (planillero, guarda en
  `partidos.juego` con debounce y transmite `J.vista()` por el canal `partido-CODIGO`),
  `camara`, `tablero` y `ver` (seguidores: leen `partido_publico(codigo)` y escuchan el canal).
- El planillero es la única fuente de verdad. Transmite en cada cambio y cada 1 s con el reloj
  corriendo; los seguidores corrigen el reloj solo si difiere más de 400 ms.
- `js/escenario.js`: canvas + cámara/video + MediaRecorder; se mueve a la pantalla que lo usa.
- `js/envivo.js`: video directo por WebRTC del celular que filma (`camara`) a la página `ver`,
  con señalización por el evento `rtc` del mismo canal; solo STUN, máx. 6 espectadores.
  YouTube: el planillero guarda `partidos.youtube_id` (solo el id de 11 caracteres) y `ver` lo embebe.

## Reglas

- Cambios de esquema: nueva migración en `supabase/migraciones/` y aplicarla al proyecto.
- `partido_publico` y `partido_seguimiento` son públicas a propósito (los avisos del linter por
  SECURITY DEFINER son esperados). `partido_publico` (cámara y tablero) nunca devuelve `eventos`;
  `partido_seguimiento` (página `#/ver/CODIGO`) sí, porque arma la planilla y las jugadas.
  Ninguna devuelve datos de otros partidos ni del dueño.
- Valores interpolados en HTML siempre con `esc()`.
- Al cambiar archivos de la app, correr `node herramientas/version.js`: sube `CACHE` en `sw.js` y el
  `?v=` de css/js en `index.html` (GitHub Pages cachea 10 min y sin eso se mezclan versiones).
- Commits solo cuando el usuario los pide.
