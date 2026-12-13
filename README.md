# Básquet Live

App web instalable (PWA) para celulares: marcador de básquet con relojes, estadísticas por
equipo y por jugador, video con el marcador sobreimpreso y varios celulares sincronizados.

## Cómo se usa en la cancha

| Celular | Qué hace | Necesita cuenta |
|---|---|---|
| **Planillero** | Maneja relojes, posesión, flecha, puntos y estadísticas por jugador | Sí |
| **Cámara** | Filma y graba el video con el marcador encima, que se actualiza solo | No (entra con el código) |
| **Marcador** | Pantalla grande con el tablero (TV, tablet, notebook) | No (entra con el código) |

1. El planillero entra con su cuenta, carga los equipos (logo y plantel) y crea el partido.
2. Arriba aparece el **código** del partido (6 letras). Con **🔗 Invitar** se comparte el link.
3. En el otro celular: abrir la app → *Unirse a un partido* → código → **📷 Filmar** o **📺 Marcador**.
4. Al terminar, **🏁 Finalizar**: queda en *Partidos* con la planilla (exportable a Excel).

También existe el **Partido rápido**: todo en un solo celular, sin cuenta (sirve para editar
un video ya grabado: el reloj avanza con el video y se pausa con él).

## Funciones

- Reloj de juego (períodos y suplementarios) y de posesión (24/14, se apaga solo), con bocina.
- Puntos, faltas (del período y total), asistencias, robos, rebotes y tiempos muertos.
- Posesión automática opcional: doble/triple → posesión al rival; robo → al que robó;
  rebote defensivo → 24, ofensivo → 14.
- Estadísticas por jugador: en cada acción se elige el número (se puede apagar).
- En el video: logos, puntos, período, tiempo, reloj de posesión, posesión, flecha, faltas,
  tiempos muertos, cartel con la última jugada ("+3 #7 PÉREZ") y tabla de estadísticas a pedido.
- Deshacer cualquier acción. Si se corta internet, el planillero guarda en el celular y reintenta.

## Estructura

```
index.html            pantallas de la app
css/app.css
js/juego.js           estado del partido, relojes y acciones (sin DOM)
js/marcador.js        dibujo del marcador sobre el video
js/escenario.js       cámara, video grabado y grabación
js/nube.js            Supabase: cuenta, equipos, partidos y tiempo real
js/app.js             pantallas, roles y sincronización
js/config.js          URL y clave pública de Supabase
js/vendor/supabase.js supabase-js 2.120.0 (UMD)
supabase/migraciones/ esquema de la base
herramientas/servir.js servidor local para probar
```

## Base de datos (Supabase)

Proyecto `basquet-live` (región São Paulo). Tablas `equipos`, `jugadores` y `partidos` con
RLS: cada usuario ve y modifica solo lo suyo. La función `partido_publico(codigo)` deja leer el
marcador de un partido con su código, sin cuenta. La sincronización en vivo usa canales
*broadcast* de Supabase Realtime (`partido-CODIGO`).

## Probar en la PC

```
node herramientas/servir.js . 8090
```

y abrir http://localhost:8090.

## Publicar para usar en el celular

La cámara del navegador solo funciona con **https**. Lo más simple es GitHub Pages: subir
esta carpeta a un repositorio y activar *Settings → Pages*. Después, en el celular, abrir la
dirección y elegir *Agregar a pantalla principal*.

En Supabase → *Authentication → URL Configuration*, poner esa dirección como *Site URL* para
que el link del mail de confirmación vuelva a la app.
