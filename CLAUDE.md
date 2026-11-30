# Spec: app de tareas para la barra de menú de macOS

App nativa de macOS que vive en la barra de menú. Un clic en el icono abre un panel
translúcido para capturar, organizar y completar tareas. Sin Dock, sin ventana principal,
sin cuenta de usuario. Todo local: la única red que toca es la del actualizador (§11).

Stack: **Tauri v2 + React + TypeScript + Vite**. SQLite local.

Este documento es la fuente de verdad. Si algo no está aquí, pregunta antes de inventarlo.

---

## 1. Alcance de la v1

Dentro:

- Tareas con título, notas opcionales, fecha opcional, prioridad, proyecto y subtareas.
- Proyectos con color.
- Vistas: Hoy, Próximas, Todas, Completadas, y una vista por proyecto.
- Búsqueda difusa.
- Reordenar con drag & drop.
- Notificaciones nativas para tareas con hora.
- Arranque al iniciar sesión.
- Exportar e importar JSON. El export sin vuelta no es un respaldo, es un archivo: lo que
  hace que los datos sean del usuario es poder devolverlos.
- Tareas recurrentes (§12). Entraron después de la v1, y no por capricho: sin ellas lo que se
  repite se escribe a mano cada vez, que es justo lo que una lista tendría que ahorrar.
- La carpeta de un proyecto y el botón que la abre en el editor (§13).
- El esquema `riel://`, para escribir una tarea desde otra app sin abrir el panel (§14).
- La agenda del día: los eventos del Calendario de hoy, encima de la lista de Hoy (§15).
- El vínculo con los Recordatorios de Apple, para las listas que se elijan (§16).
- Las sesiones de Claude Code que quedan abiertas, y lo que ocupan (§17).
- La captura rápida: una ventana que se abre con un atajo global, con menú de comandos y la
  lista de Hoy (§18).
- El horizonte de la lista: lo que cae muy adelante se pliega al final en vez de estorbar (§19).
- Desinstalar: quitar lo que la papelera no se lleva, empezando por el arranque (§20).
- Mover de día sin abrir el detalle, y traer de golpe lo vencido a hoy (§21).

Fuera de la v1, no lo construyas:

- Sincronización, cuentas, nube. El vínculo de §16 no es una excepción: no hay servidor, no hay
  cuenta y no sale nada de esta Mac — habla con otra app del sistema por su base local, igual
  que §15 habla con el Calendario.
- Subtareas anidadas más allá de un nivel.
- Atajo global de teclado **para el panel**. El de §18 abre la captura rápida, que es otra
  ventana y otra cosa: entra escribiendo una tarea y se va sola. Un atajo que sacara el panel
  entero delante de lo que se esté haciendo es lo que el icono de la barra ya hace, con la
  diferencia de que ahí hay que haber decidido mirarlo.
- Adjuntos, etiquetas, colaboración.

---

## 2. Modelo de datos

SQLite vía `tauri-plugin-sql`, en el directorio de datos de la app.

```sql
CREATE TABLE projects (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  color       TEXT NOT NULL,          -- hex "#RRGGBB"
  position    REAL NOT NULL,
  created_at  TEXT NOT NULL
);

CREATE TABLE tasks (
  id           TEXT PRIMARY KEY,
  title        TEXT NOT NULL,
  notes        TEXT,
  project_id   TEXT REFERENCES projects(id) ON DELETE SET NULL,
  parent_id    TEXT REFERENCES tasks(id)    ON DELETE CASCADE,
  due_at       TEXT,                  -- ISO 8601 local
  has_time     INTEGER NOT NULL DEFAULT 0,
  priority     INTEGER NOT NULL DEFAULT 0,  -- 0 baja, 1 media, 2 alta
  completed_at TEXT,
  position     REAL NOT NULL,
  created_at   TEXT NOT NULL
);

CREATE INDEX idx_tasks_due       ON tasks(due_at)       WHERE completed_at IS NULL;
CREATE INDEX idx_tasks_project   ON tasks(project_id)   WHERE completed_at IS NULL;
CREATE INDEX idx_tasks_parent    ON tasks(parent_id);
```

Reglas:

- **Un solo nivel de subtareas.** Una tarea con `parent_id` no puede tener hijas. Valida
  en la capa de datos, no solo en la UI.
- `has_time = 0` significa que `due_at` representa solo el día; ignora la hora al mostrar.
- `position` es float para permitir reordenar insertando entre dos valores sin reescribir
  la lista completa. Insertar siempre en el mismo hueco parte la distancia por dos cada vez, y
  un `double` se queda sin dígitos entre dos vecinos después de unos cincuenta arrastres al
  mismo sitio: cuando el hueco baja de `1e-6`, renumera la lista entera en pasos de 1024 y
  vuelve a insertar. Es la única escritura de la app que toca muchas filas, y pasa casi nunca.
- Completar una tarea padre completa sus subtareas. Completar todas las subtareas **no**
  completa la padre automáticamente.
- Borrar un proyecto deja sus tareas sin proyecto, no las borra. Confírmalo con el usuario
  en un diálogo antes de ejecutar.

---

## 3. Dirección de diseño

### 3.1 El principio que gobierna todo

**La app no tiene color de acento propio: usa el del sistema.** El que el usuario eligió en
Ajustes del Sistema → Apariencia, y no uno inventado por nosotros. En la vista de un proyecto
sigue mandando el proyecto — sus casillas, anillos de foco, selección y botón primario usan su
color — y en Hoy, Próximas, Todas y Completadas el acento es el del sistema, con el color de
proyecto solo en el punto de cada fila.

Las cuatro listas del sistema llevan además un color de nombre —el disco de su mosaico y el
título de su encabezado (§3.4)— y ninguno es un hex nuevo. Hoy lleva el acento del sistema: es
la lista que se mira casi siempre, y la que tiene que verse primero es la del color que la
persona eligió para su Mac. Las otras tres salen de la paleta de proyectos, elegidas por lo que
dicen y no por adorno: Ladrillo para Próximas, como el calendario; Grafito para Todas, que es
el montón entero; Jade para Completadas, que es lo hecho. Es color de rótulo y no de control:
las casillas, el anillo y los botones de esas vistas siguen con el acento del sistema, y los
botones de texto del encabezado también — en Próximas, el rojo de su título diría «vencido»
sobre un botón que no lo es.

El azul de `#007AFF` ya no está prohibido, pero tampoco se escribe: si el acento sale azul es
porque el usuario lo puso azul. **Ningún hex de acento va escrito en el código.** Lo lee Rust de
`NSColor.controlAccentColor` y lo publica como `--system-accent-light` / `--system-accent-dark`;
el CSS elige entre los dos con la media query, igual que los colores de proyecto con su pareja
claro/oscuro. Resolverlo desde JavaScript al cambiar el modo es lo que hace parpadear el cambio,
y eso sigue prohibido (criterio 5).

`--ink-accent`, el grafito neutro, deja de ser el acento por defecto pero no desaparece: es el
respaldo cuando no se puede leer el del sistema, es lo que se usa donde el acento no viene a
cuento —el punto de versión nueva del `⚙︎` (§11)— y es a donde cae el anillo de foco cuando el
color de un proyecto no llega a 3:1 (§5). También es a lo que cae el acento entero mientras la
ventana no es la clave: macOS desatura los controles de acento de una ventana inactiva, y el
panel refleja ese estado con `data-window` (§4).

### 3.2 Color

El vidrio real lo pinta el sistema, no nosotros. Por eso casi toda la paleta son capas con
alfa sobre la vibrancy — nada de paneles opacos encima, eso mata el efecto. Define tokens
en `:root` y sobreescríbelos en `@media (prefers-color-scheme: dark)`.

```
                         claro                dark
--ink-primary            #1C1C1E ／ 92%       #FFFFFF ／ 92%
--ink-secondary          #1C1C1E ／ 68%       #FFFFFF ／ 68%
--ink-tertiary           #1C1C1E ／ 42%       #FFFFFF ／ 44%
--ink-accent             #3A3A3C              #E8E8EA
--layer-hover            #000000 ／ 5%        #FFFFFF ／ 7%
--layer-selected         #000000 ／ 9%        #FFFFFF ／ 12%
--layer-pressed          #000000 ／ 13%       #FFFFFF ／ 17%
--hairline               #000000 ／ 10%       #FFFFFF ／ 12%
--field-bg               #FFFFFF ／ 55%       #000000 ／ 22%
--card-bg                #FFFFFF ／ 52%       #FFFFFF ／ 7%
--card-hover             #FFFFFF ／ 72%       #FFFFFF ／ 11%
--veil                   #F6F6F8 ／ 34%       #141416 ／ 42%
--danger                 #C4483C              #E8695C
```

`--ink-secondary` está al 68% y no al 55% de la 1.0: es la tinta de las notas y los datos a
11px, y por debajo de eso no llegaba a 4.5:1 contra el vidrio. `--ink-tertiary` no se usa para
texto que haya que leer: es de bordes de casilla y marcas.

`--card-bg` es lo que agrupa sobre el vidrio: los mosaicos y la lista de proyectos de la
pantalla de listas (§3.4), con el arco de 10px de un grupo de Ajustes del Sistema. Una veladura
más clara que el vidrio en claro y un velo blanco en oscuro, que es como el sistema dibuja sus
grupos — no un panel opaco.

`--veil` es la veladura de lectura, de borde a borde y en las dos ventanas, y solo con el vidrio
nuevo. `NSGlassEffectView` es casi claro: deja leer lo que haya detrás —el escritorio en el
panel, la ventana que se estaba usando en la captura— a través de la lista, y con un fondo de
pantalla con algo de textura los renglones costaban de leer. Fue la primera queja que abrió el
rediseño de la 1.0. Es lo que hace Spotlight: más materia donde hay renglones. Sigue siendo una
capa con alfa, así que el vidrio se sigue viendo como vidrio; el `Popover` heredado ya trae la
suya y no la necesita, y con «Reducir transparencia» manda el sólido de §3.9.

Los 8 colores curados de proyecto. Cada uno lleva par claro/dark; sobre vidrio oscuro las
versiones claras se apagan, así que se aclaran ligeramente.

```
Cobalto    #3B6FE0  →  #6C97F0
Turquesa   #1D9E9E  →  #3FBEBE
Jade       #2E9E5B  →  #4FBE7C
Ámbar      #C98A16  →  #E0A93A
Ladrillo   #C4483C  →  #E06B5F
Carmín     #D2467E  →  #EA6E9D
Violeta    #7C5CE0  →  #9E85EE
Grafito    #6B7280  →  #98A0AC
```

El selector de color del proyecto muestra estos 8 como discos, más un botón `+` al final
que abre un campo de hex manual (`#RRGGBB`, valida el formato y rechaza lo que no parsee).
Si el hex manual tiene un contraste menor a 3:1 contra `--ink-primary` en cualquiera de los
dos modos, muéstralo igual pero avisa en línea: "Este color va a costar leerse en modo
oscuro." No lo bloquees — es su decisión.

### 3.3 Tipografía

Una sola familia, la del sistema —`-apple-system, BlinkMacSystemFont`—, en dos roles. En una
app que debe pasar por nativa, cualquier otra cosa la delata.

- **Interfaz**: la letra tal cual.
- **Datos**: la misma letra con `font-variant-numeric: tabular-nums`, para fechas, horas y
  contadores. Las cifras tabulares son lo que importa: las fechas quedan alineadas en columna y
  la lista no baila cuando cambia un número. El token sigue llamándose `--font-data` y todo lo
  que en este documento dice «la fuente de datos» es esto.

Hasta la 0.9 los datos iban en `ui-monospace`, y los encabezados de grupo en versalitas mono.
Eso le daba a la lista un aire de terminal que ninguna app del sistema tiene: Recordatorios,
Calendario y el Finder escriben sus fechas con la misma letra que sus títulos y nombran sus
grupos en minúsculas y negrita. El carácter de herramienta lo siguen dando las columnas que no
se mueven, que es lo que las cifras tabulares conservan; el mono solo añadía el disfraz.

Escala, ceñida a propósito:

```
título de lista      24px / peso 700 / tracking -0.022em → color de la lista (§3.4)
título en el detalle 15px / 1.3 / peso 600 / tracking -0.01em
título de fila       13px / 1.35 / peso 400
notas y metadatos    11px / 1.4  / peso 400  → --ink-secondary
fecha y hora         11px datos  / peso 500  / tracking 0.02em
encabezado de grupo  11px / peso 600 / sentence case → --ink-secondary
nombre de proyecto   13px / peso 500
```

Los encabezados de grupo —Agenda y Tareas en Hoy, «Más adelante», los resultados de una
búsqueda, el disco de las sesiones, los grupos de Ajustes y del menú de comandos— van como los
grupos de una barra lateral del sistema: en la letra de la interfaz, en negrita y sin
versalitas. Un tono por debajo del título de lista, que es quien dice dónde se está.

### 3.4 Layout

Panel de **440 × 580**, no redimensionable, esquinas de 12px. Sin columnas: lo que se ve tiene
el ancho entero.

```
┌──────────────────────────────────────────────┐
│ (☀ Hoy 5 │ ▦ 7 │ ≡ 23 │ ✓)  ( ⌕ Buscar ) >_ ⚙︎ │  48px
│ (● Infra 3) (▣ Riel 12) (● Casa 4) (+)       │  34px
├──────────────────────────────────────────────┤
│  Hoy                                      5  │
│  domingo 29 de noviembre       Pasar a hoy   │
│  ┌ 10:00 ────┐ ┌ 13:00 ────┐ ┌ 16:30 ────┐   │
│  │ Revisión  │ │ Comida    │ │ Demo      │   │
│  └───────────┘ └───────────┘ └───────────┘   │
│  ○ !! Renovar el dominio       Hoy Mañana ⋯  │
│       vie 27  ● Infra                        │
│  ○ Mandar la factura                         │
├──────────────────────────────────────────────┤
│  (+) Nueva tarea para hoy                    │  44px
└──────────────────────────────────────────────┘
```

**La navegación está siempre arriba, y lo que se abre es ya una lista.** La 1.0 abría en una
pantalla de listas —cuatro mosaicos y los proyectos en un grupo, como Recordatorios— que
contestaba «qué hay» de un vistazo pero cobraba un clic por cada lectura: abrir el panel, elegir
una lista, y solo entonces ver una tarea. En una ventana que se abre decenas de veces al día,
ese clic es el más repetido de la app y no decide nada. La 1.1 sube esas mismas cuentas a la
barra y deja el cuerpo entero para las tareas: el panel abre en Hoy.

- **La barra, 48px**: las cuatro listas del sistema como un segmentado —la pista de las
  preferencias de §8, con la elegida levantada—, la búsqueda, las sesiones de Claude (§17.6) y
  el `⚙︎`. La lista elegida enseña glifo, nombre y cifra; las demás, glifo y cifra. Es lo que
  deja sitio para que la búsqueda siga siendo un campo —una píldora de 28px con el anillo de
  acento al enfocarla, como un `NSSearchField`— y no un icono. Completadas no lleva cifra: es un
  archivo que solo crece, y un número que sube cada vez que se cumple algo se leería como algo
  pendiente; en la barra se llama «Hechas», que es lo que cabe. La cifra de Hoy va en `--danger`
  cuando hay algo de días anteriores: es lo único de la barra que pide hacer algo.
- **La tira de proyectos, debajo**: una ficha por proyecto con su logo —o un punto de su color si
  no tiene (§22)—, su nombre y lo pendiente. Un proyecto sin pendientes no enseña un cero: lo
  que se lee de una fila de números es cuál pesa. La elegida se pinta del color de su proyecto,
  que es el acento del panel mientras se está dentro (§3.1). Con más proyectos de los que caben
  la tira se desplaza a lo ancho, y la elegida se trae sola a la vista. Al final, un `+` crea
  uno. Es el riel de la 0.9 tumbado: aquel era una columna de 44px que cobraba su ancho a todos
  los títulos y reconocía los proyectos solo por un color; a lo ancho cuesta menos de una fila y
  cada proyecto se lee por su nombre.

Un clic en una ficha entra; un doble clic edita el proyecto; el clic derecho abre su menú
—Editar proyecto, Mover antes, Mover después— desde el puntero. ←→ recorre las fichas, que son
una sola parada del tabulador como cualquier segmentado.

**Dentro de una lista, el encabezado dice dónde se está**, y por eso es lo más grande del panel:
el nombre a 24px y en peso 700 en el color de la lista, y lo pendiente al otro extremo en el
mismo color y al mismo tamaño, porque es la otra mitad de la respuesta. Sin flecha de vuelta:
las listas están siempre arriba. El título arranca en la columna de las casillas. Con el riel, eso lo decía un
disco de 22px marcado entre otros siete, y el nombre de la lista era un rótulo de 10px en
versalitas que se leía como un adorno.

Debajo del nombre va el renglón de lo que es de la lista y no de una tarea: el día escrito entero
en Hoy, la carpeta de un proyecto (§13), y al otro extremo las acciones en texto —«Pasar a hoy»
(§21), «Abrir en {editor}» (§13), «Editar»— en el acento y sin caja, como el «Borrar» de un grupo
del Centro de notificaciones. En texto y no en glifos sueltos, porque son acciones que se leen
antes de pulsarlas. Completadas no lleva cifra, por lo mismo que su mosaico. Mientras la lista se
lee, el encabezado ya está, con el nombre y sin la cifra: que llegara tarde haría saltar la
pantalla entera al terminar de leer en vez de solo la lista.

El pie es el campo de captura, y dice antes de escribir a dónde va a caer lo que se escriba:
«Nueva tarea para hoy» en Hoy y en Todas, «Nueva tarea en Infra, para hoy» dentro de un
proyecto; con la fecha de omisión en «Sin fecha» (§6), «Nueva tarea» a secas y «Nueva tarea en
Infra». Lo que una tarea hereda de la vista
(§6) no se veía en ninguna parte hasta después de escribirla. Delante, un disco del acento con
la cruz calada, como el «Nuevo recordatorio» del sistema: es la única mancha de color del pie, y
dice dónde se agrega sin tener que leerlo. La búsqueda de arriba es una píldora de 28px sobre
la pista de un segmentado, con el anillo de acento al enfocarla, como un `NSSearchField`; sin
hairline debajo de la barra, porque la píldora ya separa y una regla más partía el vidrio en dos
franjas.

Los iconos son de Hugeicons (`@hugeicons/core-free-icons`, MIT) y se importan siempre desde
`src/ui/icons.tsx`, nunca del paquete: el juego es una decisión de diseño, y cambiarlo tiene
que ser un archivo. Ahí también se fija el grosor del trazo, que se mide en píxeles ya
dibujados y no en unidades de la rejilla de 24, para que un icono de 11px y uno de 15px
pesen lo mismo. El glifo de cada lista del sistema es el mismo en su mosaico, en Ajustes y en
la captura: enseñar otro obligaría a aprender dos vocabularios para una sola lista de cuatro.

### 3.5 La fila de tarea

```
○  !! Revisar el PR de autenticación, que lleva          ⋯
      dos días esperando
      Falta el middleware y los tests de la sesión
      mié 12  ↻  ● Infra
   ○ dejar comentarios
```

**El título se enseña entero**, en tantos renglones como haga falta, y debajo van las notas y un
renglón con los datos. Hasta la 0.9 los datos iban a la derecha del título y le disputaban el
ancho, y lo que perdía era el título: una tarea cortada a media frase obliga a abrirla para
saber cuál era, y quien escribe títulos largos los escribe en todas. Debajo, el título tiene la
fila entera y los datos se leen en el orden en que se preguntan. Es la fila de Recordatorios.

- Checkbox: círculo de 17px, borde `--ink-tertiary` de 1.5px. Al hover, el borde toma el
  color del proyecto de esa tarea.
- Título: 13px. Una palabra sin espacios —una URL pegada— se parte antes de salirse del panel.
- Prioridad: **dentro del título y delante**, escrita como se escribe en la captura: **alta** es
  `!!` en el color del proyecto, **media** es `!` en `--ink-tertiary`, un punto más de peso que
  el título para que se lea como marca y no como puntuación. **Baja no muestra nada.** Esto es
  intencional — es lo que evita que la lista se vuelva un semáforo. Va delante y no al lado de
  la fecha porque es lo primero que hay que saber de la tarea, antes que cuándo: con el título
  en dos renglones, al final quedaba a media fila y no se leía con ninguno de los dos.
- Notas: debajo del título, en `--ink-secondary`, hasta dos renglones. Lo bastante para saber
  de qué van sin que una nota larga se coma la lista; enteras están en el detalle.
- El renglón de datos, a 11px: la fecha, el `↻` si vuelve (§12) y el proyecto —su punto de 6px
  **y su nombre**—. En una vista mixta un disco de 6px dice que hay un proyecto pero no cuál.
  Dentro de un proyecto el proyecto sobra, ocúltalo. Sin ninguno de los tres el renglón no
  existe.
- Fecha: en la fuente de datos. Vencida → `--danger`. Hoy → `--ink-primary`. Futura →
  `--ink-secondary`. Formato corto en español: `mié 12`, `14:30` si es hoy con hora, `12 ago`
  si es de otro mes. **Completada → `--ink-tertiary`, aunque la fecha haya pasado.** El rojo
  dice «esto hay que hacerlo ya», y sobre algo que ya se hizo es una alarma que no lleva a
  ninguna parte: en Completadas dejaba la vista entera en rojo, que es donde menos falta hace.
- Entre dos tareas, una hairline que arranca donde arranca el título. Con los títulos enteros es
  lo que dice dónde acaba una y empieza la siguiente: sin ella, dos tareas de tres renglones
  seguidas se leen como un párrafo. Junto a la fila iluminada la línea sobra.
- Subtareas: colgando bajo el título de su madre y no bajo su casilla —la sangría dice de quién
  son—, título a 12px, casilla de 15px, sin proyecto ni fecha propia. Del mismo tamaño las dos
  casillas competirían por ser la tarea.
- Hover: fondo `--layer-hover`, radio 6px, y aparece un `⋯` a la derecha para el menú de la
  fila. Antes del hover no hay nada: la fila en reposo es solo texto.
- **No hay manija de arrastre: se arrastra desde el texto.** `useReorder` distingue el arrastre
  del clic por los 3px que separan uno de otro, y un clic sin arrastre abre el detalle. Así el
  único hueco propio a la derecha es el del `⋯`, que mide lo que mide el botón, y el título
  nunca pasa por debajo de él.

**«Compacto», en las preferencias (§8), es la vuelta a una línea** para quien prefiera ver más
filas que más texto: título y notas a un renglón con elipsis, y los datos se quedan, que son
cortos. Entero es lo de fábrica, y la preferencia se guarda con una clave nueva a propósito: la
de antes guardaba «una línea» para casi todo el mundo —era lo de omisión, y elegirla una vez la
dejaba escrita— y heredarla dejaría la queja exactamente donde estaba.

### 3.6 Completar una tarea

Este es el gesto que más se repite en la app, así que es donde vale gastar el detalle:

1. La casilla se llena con el color del proyecto y dibuja la palomita en 180ms.
2. El tachado del título se traza de izquierda a derecha en 220ms, no un `text-decoration`
   que aparece de golpe. Es un degradado de 1px cuyo ancho se anima, con
   `box-decoration-break: clone` para que se repita en cada trozo de renglón: con el título
   entero (§3.5) una tarea ocupa tres líneas, y un `clip-path` sobre la caja tacharía las tres
   a la vez de lado a lado en vez de seguir al texto.
3. La fila baja a 45% de opacidad.
4. A los 3 segundos colapsa su altura en 200ms y sale de la lista.
5. Durante esos 3 segundos, un clic en la casilla lo revierte todo. El deshacer tiene que
   sentirse instantáneo.

Todo esto respeta `prefers-reduced-motion: reduce`: sin trazado, sin colapso animado, la
fila simplemente desaparece tras los 3 segundos.

### 3.7 Estados vacíos

Un estado vacío es una invitación a actuar, no un dibujo. Sin ilustraciones, sin frases
motivacionales.

- Hoy sin nada: "Nada para hoy." + "Agregar tarea" como botón de texto.
- Proyecto vacío: "Este proyecto está vacío."
- Búsqueda sin resultados: "Sin resultados para «renovar»."
- Primer arranque: una sola línea en el campo de captura con el placeholder "¿Qué hay que
  hacer?" y el foco puesto ahí.

### 3.8 Copy

Sentence case en todo. Verbos en infinitivo para acciones ("Agregar tarea", "Eliminar
proyecto"). El nombre de una acción no cambia entre el botón y su resultado. Los errores
dicen qué pasó y qué hacer, sin disculparse.

### 3.9 Ajustes del sistema que se obedecen

Cuatro media queries, y ninguna es opcional. macOS tiene las tres primeras en Accesibilidad, y
una app que presume de nativa las respeta sin que haya que pedírselo.

- `prefers-reduced-transparency: reduce` → **el vidrio se sustituye por un sólido**. El material
  lo pinta el sistema por debajo del webview y desde CSS no hay forma de apagarlo, así que lo que
  se hace es taparlo: un fondo opaco de borde a borde en `#root`, con el mismo radio que publica
  Rust para que no asome por fuera del arco. Las veladuras de encima siguen valiendo tal cual —
  un 5% de negro se lee igual sobre un gris fijo que sobre el vidrio.
- `prefers-reduced-motion: reduce` → sin transiciones (criterio 7).
- `prefers-color-scheme` → claro y oscuro, sin colores escritos a mano.
- Ventana inactiva → el acento cae al grafito (§4).

### 3.10 Nada que delate una webview

Un panel de la barra de menú que se comporta como una página se cae de nativo en un solo gesto.
Lo que se apaga, y por qué:

- **El menú contextual del navegador.** Aparece con el gesto más común de macOS y nombra cosas
  que aquí no existen. Se apaga en todas partes menos sobre un campo, donde WKWebView da el menú
  de texto del sistema —cortar, copiar, pegar, ortografía— y ese sí se espera. El menú del `⋯`
  de una fila es lo que sustituye al de la lista (§3.5). Sobre un proyecto de la pantalla de
  listas el clic derecho sí abre algo: el menú de su `⋯`, desde el puntero (§3.4), que es lo que
  se espera de un renglón de una barra lateral del sistema.
- **La selección de texto fuera de los campos.** `user-select: none` en `body`, con la excepción
  de `input` y `textarea` — sin ella no se puede seleccionar con el ratón lo que uno acaba de
  escribir en la búsqueda. El cursor va con ello: la viga solo donde se escribe.
- **El rebote elástico de la página.** Al llegar al final, el vidrio se despega del borde y por
  debajo asoma el escritorio. Se apaga el del documento, no el de las listas: dentro de un
  `NSScrollView` macOS sí rebota, y quitarlo también ahí sería menos nativo y no más.
- **El arrastre de imágenes y el outline azul por defecto.** El anillo de foco es el de §5.

### 3.11 Un dato con forma

Una lista de tareas no tiene nada que graficar —una tarea está hecha o no lo está— pero el
apartado de las sesiones (§17) sí: son cuatro cifras por fila que solo sirven comparadas, y una
columna de números se compara leyéndolos de uno en uno. Ahí, y solo ahí, una magnitud se
dibuja además de escribirse.

La regla, entera, para que esto no crezca hacia un panel de gráficas:

- **Un solo primitivo, la barra.** Pista con alfa —la misma `--hairline` de todo lo demás— y lo
  lleno encima. Nada de anillos, agujas, áreas ni ejes: son formas que piden leer una escala, y
  aquí no hay ninguna escala que enseñar.
- **Un solo color, y es el acento.** `--accent-app`, el que un proyecto no sobreescribe (§3.1),
  porque nada de lo que se mide es de un proyecto. Sin gradientes y sin sombras. Cuando una barra
  tiene partes, se separan por densidad del mismo acento y no por otro color: inventar una paleta
  de categorías sería escribir hexes de acento, que es justo lo que el criterio 9 prohíbe.
- **La barra nunca es el dato.** Siempre lleva su cifra al lado, en la fuente de datos y contra el
  mismo borde en todas las filas. La barra compara de un vistazo; la cifra dice cuánto. Por eso va
  `aria-hidden`: anunciar las dos es leer el dato dos veces.
- **Y no se llena con una animación.** El valor solo cambia al releer, así que la transición no
  acompañaría al gesto de nadie — sería movimiento porque sí, que es lo que el criterio 7 apaga
  aunque no se lo pidan.
- **Ninguna barra se dibuja contra un tope inventado.** Si no hay un denominador que se pueda
  saber, la vara es el mayor de los que hay en pantalla y la comparación es entre ellos; si ni
  siquiera hay dos, no hay barra (§17.4).

---

## 4. Comportamiento de la ventana

- Un clic en el icono de la barra abre o cierra el panel, posicionado bajo el icono con
  `tauri-plugin-positioner` (`TrayCenter`).
- El panel se oculta al perder el foco (`WindowEvent::Focused(false)`), **excepto** si hay
  un diálogo modal abierto o el selector de fecha desplegado.
- `decorations: false`, `transparent: true`, `shadow: true`, `alwaysOnTop: true`,
  `resizable: false`, `skipTaskbar: true`.
- Vibrancy con `window-vibrancy`: material `NSVisualEffectMaterial::Popover`, estado
  `FollowsWindowActiveState`, con radio de 12. **No uses `backdrop-filter` de CSS como
  sustituto** — se nota de inmediato que no es vidrio del sistema. Sí lo usan las superficies
  que viven *dentro* del webview, que no tienen otra: un menú, el popover de Ajustes. No las
  confundas — `backdrop-filter` no difumina el escritorio, solo lo que queda detrás dentro de
  la webview. Y **un solo nivel de blur**: lo que flota sobre el vidrio lleva su material, y
  sus renglones van sólidos o transparentes pero nunca con blur propio.
- **Ventana inactiva.** `FollowsWindowActiveState` desatura el material heredado por su cuenta,
  pero no alcanza a lo que pintamos nosotros —el interruptor, el anillo de foco, el cursor, la
  selección— ni a `NSGlassEffectView`, que no tiene estado de ventana. Rust pone
  `data-window="inactivo"` en la raíz y el acento cae al grafito neutro (§3.1). Los puntos de
  proyecto se quedan: son contenido y no controles, y macOS tampoco despinta el contenido de una
  ventana inactiva. Casi nunca se ve, porque perder el foco oculta el panel — se ve mientras hay
  un modal o el selector de fecha delante, que es cuando el panel sigue en pantalla sin ser la
  ventana que manda.
- `app.set_activation_policy(ActivationPolicy::Accessory)` en `setup`, y `LSUIElement: true`
  en el `Info.plist`, para que no aparezca en el Dock ni en el conmutador de apps.
- Escape cierra el panel. Si hay búsqueda activa, el primer Escape la limpia y el segundo cierra.
- Cerrar el panel no es salir de la app, y sin Dock ni ⌘Tab tampoco hay menú de aplicación ni
  ⌘Q: **«Salir de Riel» va en Ajustes**, o pararla obliga a ir al Monitor de Actividad. Es un
  comando propio en Rust y no `tauri-plugin-process` — el plugin trae permisos que no hacen
  falta para un botón. Antes de salir, `cleanup_before_exit`, o el glifo se queda en la barra.
- Mientras haya un panel del sistema abierto por la app —elegir dónde guardar el export, elegir
  qué archivo importar— el panel no se oculta aunque pierda el foco. Una ventana del sistema se
  lo lleva por definición, y sin la excepción el panel se cerraría por debajo justo mientras se
  contesta lo que él mismo preguntó.

### Cómo entra y cómo sale

Un panel que aparece de un fotograma al siguiente se lee como uno que se enciende, y uno que se
apaga de golpe como uno que se ha caído. Ningún popover de la barra hace eso. Las reglas:

- **Las ventanas entran y salen con un fundido de AppKit**, 120 ms de entrada y 160 de salida
  —aparecer es inmediato porque alguien lo espera; desaparecer puede tomarse su tiempo—, sobre
  el `alphaValue` de la ventana entera. No en CSS: el vidrio lo pinta el sistema por debajo de
  la página, y un fundido del webview dejaría el material entero en pantalla con el texto
  llegando detrás. Lo lleva `fundido.rs`, y se puede interrumpir: volver a abrir a media salida
  arranca la entrada desde la opacidad en la que iba, y la salida a medias ya no esconde nada.
  Abierta «de intención» no es lo mismo que visible, y un clic en el icono a media salida es
  una apertura, no un segundo cierre. Y cada ventana lleva su propio último gesto: con uno solo para las dos,
  cerrar la captura con ⌘O abría el panel a media salida, la salida de la captura creía que la
  habían vuelto a abrir y la dejaba en pantalla con opacidad cero — invisible, «visible» para
  AppKit, y el atajo cerrándola en cada pulsación sin abrirla nunca.
- **Es opacidad y no movimiento**, así que «Reducir movimiento» no lo apaga: un fundido es lo
  que macOS deja cuando esa casilla está puesta (criterio 7).
- **El área de contenido funde al cambiar de capa** —de vista, a un proyecto, a una hoja—, 140
  ms de opacidad. Sin desplazamiento: las vistas son hermanas y no hay un «adentro» hacia el
  que deslizarse.
- **Lo que llega a una lista entra con un fundido**, y solo lo que llega después de cargarla.
  Pintar la lista entera entrando cada vez que se abre una vista es movimiento porque sí; una
  fila nueva entrando dice qué cambió.
- **Los menús y el popover de Ajustes llevan su material**: fondo con alfa y
  `backdrop-filter` encima del vidrio, que es el único nivel de blur que se permite (arriba).
  El popover crece desde el `⚙︎` —escala de 0.96 a 1 y opacidad, 150 ms, con el origen en la
  esquina del botón— porque sale de ahí; los menús solo funden, porque salen del puntero. Con
  «Reducir transparencia» los dos caen a `--menu-solid`, y con «Reducir movimiento» el popover
  solo funde.
- **Pulsar se ve al bajar el botón y no al soltarlo.** Lo que se pulsa toma `--layer-pressed`,
  un tono más que el hover, mientras está abajo; la casilla además se encoge un 12%. Es la
  respuesta que tiene cualquier control de AppKit, y sin ella un clic no se nota hasta que su
  efecto llega.

### Icono de la barra

Imagen *template* monocroma (`.icon_as_template(true)`), 22×22 @2x, para que se adapte sola
a la barra clara y oscura y al modo de contraste alto. Dos estados:

- **Contorno**: sin nada vencido.
- **Relleno**: hay al menos una tarea vencida.

Sin badge numérico. El cambio de peso del glifo es suficiente y no ensucia la barra.

---

## 5. Teclado

No es una app keyboard-first, pero lo básico tiene que estar:

```
↑ ↓          moverse entre tareas
Espacio      completar / descompletar la tarea enfocada
⏎            editar el título en línea
⌘⏎           guardar y crear otra debajo
⌘F           enfocar la búsqueda
⌘N           enfocar el campo de nueva tarea
⌘1..4        Hoy / Próximas / Todas / Completadas
⌘5           las sesiones de Claude (§17)
⌘[  ·  ⌘0    volver a la lista con la que abre el panel
Esc          limpiar búsqueda, luego cerrar
⌘Z           deshacer la última acción destructiva
```

Volver a la pantalla de listas (§3.4) es ⌘[, que es la flecha de atrás en todo macOS, y ⌘0, que
es el «ir al principio» de los números. **Escape no vuelve**: es la tecla de cerrar el panel, y
si antes pasara por la pantalla de listas cerrar desde una lista costaría dos pulsaciones. En la
pantalla de listas, ↑↓ recorre los proyectos y ⌘N enfoca el pie, que ahí también está.

Y en cualquier campo de captura, el del pie y el de la ventana de §18:

```
/            abrir el menú de comandos
@  ·  #      abrir el menú de proyectos
↑ ↓          moverse por el menú abierto
⏎  ·  ⇥      aceptar lo señalado
Esc          cerrar el menú, luego limpiar el campo, luego cerrar
```

Anillo de foco visible siempre: 2px del color de acento en contexto, con 2px de offset.
Nunca `outline: none` sin reemplazo.

Con una salvedad, porque la 3.2 deja elegir un hex manual que cueste leerse: si el color del
proyecto no llega a 3:1 contra el fondo del modo, el anillo —y solo el anillo— cae a
`--ink-accent`. Avisar y no bloquear vale para las casillas y los puntos; no puede valer para
lo único que dice dónde está el teclado.

`⌘F` busca en el título, en las notas y en el nombre del proyecto, sobre todo lo que hay
—pendiente y completado, tareas y subtareas— sin importar la vista en la que se esté. Buscar es
la salida de emergencia de «sé que la escribí y no sé dónde la puse», y una búsqueda que solo
mira la vista actual no sirve para eso. Lo que no casa por el título vale menos que lo que sí:
encontrar algo porque la palabra salía en un párrafo es una coincidencia peor.

---

## 6. Captura de tareas

El campo inferior acepta texto plano y lo parsea al vuelo, mostrando los tokens detectados
como chips debajo del campo antes de confirmar:

- `hoy`, `mañana`, `lun`…`dom`, `12 ago`, `14:30` → fecha y hora
- `sin fecha` → ninguna, aunque la vista o la fecha de omisión fueran a poner una
- `#proyecto` y `@proyecto` → asigna proyecto (autocompletado al escribir la marca)
- `!` / `!!` → prioridad media / alta
- `cada día`, `cada 3 semanas`, `cada martes` → la regla de §12

Ejemplo: `Renovar dominio mañana 10:00 #infra !!` crea la tarea con todo asignado y deja el
título limpio en "Renovar dominio". Si el parseo se equivoca, un clic en el chip lo quita y
el texto vuelve al título.

**Sin fecha escrita, la tarea nace para hoy.** Hasta la 1.1 solo la ponía la lista de Hoy; en
Todas, en un proyecto, en la captura rápida y por `riel://` la tarea nacía sin ninguna —«lo que
el texto no diga, no lo pone nadie»—. La regla era limpia y perdía tareas: el panel abre en Hoy,
una tarea sin fecha solo sale en Todas y en su proyecto, así que lo apuntado con ⌥Espacio o
dentro de un proyecto dejaba de verse justo después de escribirlo. Lo que se apunta sin decir
cuándo casi siempre es para ahora. Tres cosas la mantienen honesta:

- **Se dice antes de guardar.** El pie del panel lo lleva en el propio campo —«Nueva tarea para
  hoy», «Nueva tarea en Infra, para hoy»— y la captura rápida lo enseña como un chip tácito
  `hoy`, solo con el filete y sin fondo, en cuanto hay título: una fecha que nadie escribió no
  puede aparecer por sorpresa en la fila ya guardada.
- **Tiene salida.** `sin fecha` es un chip de día como los demás: pisa la fecha de omisión y la
  de la vista, compite con otra fecha escrita por orden de llegada, y pulsar el chip tácito lo
  escribe. Son dos palabras porque `sin` suelto es medio título. Con una hora o una regla al
  lado no manda: las dos necesitan un día (§12).
- **Es una preferencia.** «Tareas nuevas: Hoy / Sin fecha» en Ajustes (§8), con Hoy de omisión.
  «Sin fecha» es la regla de antes, para quien usa la lista como cajón de ideas y no quiere que
  amanezcan vencidas. Va en `localStorage`, que comparten el panel y la ventana de captura.

Próximas sigue poniendo mañana, por lo de siempre: sin fecha posterior a hoy no la enseñaría. Y
una subtarea no hereda nada: su fecha es la de su tarea.

Usa `chrono-node` o equivalente en español, o escribe el parser a mano — es un dominio
acotado y un parser propio de ~80 líneas es más predecible que una librería que adivina.

**El `@` vale lo mismo que el `#`, y ninguno sustituye al otro.** El `#` es el que estaba y el
que va escrito en los atajos que ya existen: cambiarlo rompería en silencio un
`riel://nueva?texto=…#infra` guardado hace meses, que es justo lo que §14 promete que no pasa.
El `@` está porque es lo que la gente intenta primero — fuera de aquí es la marca de «esto va a
alguien o a algún sitio»— y porque es el que escribe el menú de comandos de §18, que es donde
se aprende. Una marca pegada a una palabra sigue siendo parte de ella, y eso es lo que deja en
paz a `diego@gmail.com`.

Y **una barra abre el menú de comandos** (§18). Lo que ese menú hace es escribir esta misma
gramática y no una segunda: cada renglón enseña a su derecha el literal que va a insertar, así
que quien pulse «Alta» veinte veces acaba escribiendo `!!` sin abrir nada. Es el mismo
argumento por el que §14 se niega a que `riel://` tenga un parámetro por campo.

---

## 7. Notificaciones

`tauri-plugin-notification`. Solo para tareas con `has_time = 1`, a la hora exacta. Pide
permiso la primera vez que el usuario le pone hora a una tarea, no en el primer arranque.
Si se deniega, muestra una nota discreta en Ajustes con un enlace a Preferencias del Sistema.

Programa las notificaciones al arrancar la app y cada vez que cambie una fecha. No dejes un
`setTimeout` por tarea corriendo indefinidamente — recalcula sobre una ventana de 24h.

Los avisos los da la app, no el sistema: con Riel cerrada no llega ninguno, y las horas que
pasaron mientras tanto no se disparan al volver a abrirla — un aluvión de notificaciones de
ayer al arrancar es peor que no haberlas tenido. Sacarlos del proceso pediría un agente propio
en `launchd` o `UNUserNotificationCenter` con la app registrada, que es una app de fondo dentro
de otra: fuera de la v1, y no un descuido. Por eso el arranque al iniciar sesión (§8) es lo que
hace que las notificaciones funcionen de verdad.

---

## 8. Ajustes

**Desde la 1.1 Ajustes es una sola hoja en el área de contenido**, que el `⚙︎` abre y cierra, con
sus grupos en tarjetas como Ajustes del Sistema: General (arranque, atajo, vista al abrir, icono
de la barra), Conexiones (Calendario, Recordatorios y sus notas de permiso), Listas (texto,
fecha de las tareas nuevas —§6—, horizonte, editor, retención), Datos y la app. Lo que sigue en esta sección describe las dos
superficies que tuvo hasta la 1.0 —un popover con lo que se pulsa de paso y una hoja con lo que
se decide mirando— y se conserva porque las reglas de cada control siguen valiendo: el
interruptor, el segmentado, el atajo que se graba, la confirmación de la retención. Lo que ya no
vale es la partición. La frontera entre las dos había que aprendérsela —el arranque estaba en
una y el atajo en la otra— y el popover era un menú: una columna de renglones de texto sin nada
que dijera cuál era un interruptor, cuál abría algo y cuál salía de la app. En la hoja, cada
renglón enseña a su derecha qué clase de cosa es: un interruptor, un segmentado, un `›` o nada.
Importar, las listas de Recordatorios y desinstalar siguen teniendo su propia hoja.

Lo que había: un popover pequeño desde el `⚙︎`, no una ventana aparte:

- Los tres de sí o no: abrir al iniciar sesión (`tauri-plugin-autostart`), los eventos del
  Calendario (§15) y el vínculo con Recordatorios (§16).
- Dos renglones que llevan a su hoja: las listas que se vinculan (§16.6) y las preferencias.
- Exportar e importar JSON, y un enlace a los datos en Finder.
- La versión, el renglón de la actualización cuando hay una (§11) y salir de Riel (§4).

Y en la hoja de preferencias, que ocupa el área de contenido: el atajo global que abre la
captura rápida (§18), vista al abrir, texto de las tareas, hasta dónde llega la lista (§19),
icono de la barra, con qué editor se abre una carpeta (§13) y retención de completadas.

«Pequeño» es una restricción y no un adjetivo: el popover cuelga de un panel de 440 × 580 y no
tiene dónde desbordarse, así que se sujeta contra los dos bordes y no solo contra el derecho. Y
es la restricción que decide qué se queda dentro. Las siete de lista cerrada, con su nombre, su
control y la leyenda de las dos que dibujan, lo estiraban hasta los 545 píxeles: dentro de un
panel de 580 eso ya no es algo pequeño colgado de un botón, es un segundo panel tapando el
primero. Así que salen al área de contenido, que es donde ya vivían la importación y las listas
de Recordatorios y por la misma razón — del `⚙︎` sale solo la pregunta.

El corte no es por temas sino por gesto: **en el popover se queda lo que se pulsa de paso**
—encender algo, sacar los datos, salir— **y en la hoja lo que se viene a decidir mirando**.
Encender el calendario es un clic que ya se traía decidido; elegir el glifo de la barra es
compararlos, y el que importa no es el más bonito sino el que no se confunda con los vecinos que
ya haya arriba. Lo segundo pide sitio, y de paso lo gana: el área de contenido da cuarenta
píxeles más de ancho, justo los que les faltaban a los segmentados de cinco opciones. El precio
es un clic más para cambiar la vista al abrir, y es el correcto — de las dos, esa es la que no
se toca dos veces en la misma semana.

Una preferencia es una línea: su nombre a la izquierda y sus opciones a la derecha, alineadas
todas al mismo borde. Ni un renglón con palomita por opción —las seis costaban dieciocho líneas y
tapaban la lista entera— ni el nombre encima de sus opciones, que gasta una línea para diez
píxeles de texto y deja medio popover en blanco al lado: apretaba a lo alto justo donde sobraba
a lo ancho.

La del atajo (§18) no es ninguna de las dos formas de abajo: no tiene dos estados ni una lista
de opciones que quepa a la derecha, porque lo que enseña es una combinación que solo se conoce
pulsándola. Así que el control **es** el valor —el atajo escrito en la fuente de datos, sobre la
misma pista que un segmentado, contra el mismo borde derecho— y pulsarlo lo pone a escuchar. Grabando se queda con todas las teclas, o ⌘F se
escaparía a la búsqueda de detrás y ⎋ cerraría el panel en vez de cancelar; ⌫ lo quita y ⎋ lo
deja como estaba, dicho en una nota que solo sale mientras hace falta. Va la primera de la hoja
y no en medio, para no partir en dos las seis de lista cerrada: alineadas todas contra el mismo
borde derecho se leen como una tabla, y una fila de otra forma metida entre ellas la parte.

Seis de las otras son la misma forma, un segmentado; las tres de sí o no van con
interruptor, y son las que se quedan en el popover. Lo que no vale para ella es la palomita a la izquierda —la gramática de un menú
metida entre cuatro filas que ya eran tabla— pero un segmentado de «Sí / No» tampoco: pide leer
dos palabras para saber un estado que un interruptor puede simplemente *tener*, y es el control
con el que el sistema dice esto. Medidas del sistema y no aproximadas: 38 × 22 con pulgar de 18
y 150 ms de recorrido. Un interruptor con otras proporciones es de lo primero que delata que un
control está hecho a mano, y aquí todos lo están.

Mientras `launchd` no conteste va apagado y no acepta clics: no hay posición para «todavía no se
sabe», y dejarlo pulsable antes de conocer el estado convierte el primer clic en un volado.

Tres niveles de tinta y no dos: el nombre y el valor puesto en `--ink-primary`, las opciones sin
elegir en `--ink-secondary`. Un rótulo que no se pulsa no puede pesar lo mismo que algo que sí.
El elegido de un segmentado lleva fondo y nunca un anillo de color, y el interruptor encendido
lleva el acento **del sistema** y no el del proyecto: el popover y la hoja se dibujan los dos
dentro del panel, así que dentro de un proyecto heredarían su color, y ninguna de las
preferencias es de un proyecto (§3.1). Para eso está `--accent-app`, que es el acento que el
proyecto no sobreescribe. Por lo mismo, el botón primario de una hoja que no es de ningún
proyecto —«Listo» en las preferencias, importar, desinstalar— cae al acento del sistema con el
blanco que macOS pone encima; solo el editor de proyecto se pinta con el color que se está
eligiendo.

La vista al abrir se elige con los glifos de los mosaicos (§3.4), que es donde ya se
aprendieron: las cuatro del sistema, con Hoy de fábrica: los conteos de todas están
siempre en la barra (§3.4), así que abrir en la lista del día ya no esconde nada. El
icono de la barra se elige con los glifos mismos a 18px, que es el tamaño al que macOS los
dibuja: la previsualización no es una versión del glifo, es el glifo.

El texto de las tareas es «Completo» de fábrica —el título entero y las notas asomando— y
«Compacto» para quien prefiera ver más filas que más texto (§3.5).

Las opciones de cada preferencia van sobre una pista, como un segmentado del sistema, y el
elegido se levanta de ella en vez de hundirse. Un fondo suelto al 9% basta para distinguir dos
palabras, pero en una fila de cinco glifos no se lee como «este»; con la pista, además, los
cinco dejan de ser botones sueltos flotando sobre la hoja. Sigue siendo una veladura sobre el
vidrio y no un panel opaco (§3.2), y sigue sin haber color de por medio.

Y donde las opciones son dibujos —la vista al abrir, el icono de la barra— debajo va el nombre
del elegido, alineado con ellas. Un glifo de 15px se distingue de sus vecinos pero no se lee, y
sin pasar el ratón por cada uno no había forma de saber cuál está puesto. No es una segunda
línea de opciones ni contradice lo de arriba: es el valor puesto dicho en palabras.

Todo lo del popover cuelga de una sola sangría —la de `.menu__item`, que es su relleno más el
hueco de la palomita— y eso incluye las notas y los rótulos de grupo. Cada grupo de opciones es
una parada del tabulador y por dentro se recorre con las flechas, como un control segmentado del
sistema: con cada opción tabulable, cruzar Ajustes costaba dieciocho tabuladores.

Los grupos se separan con su rótulo —en sentence case, 11px y peso 600 en `--ink-secondary`,
como los encabezados de sección de un menú de macOS y como los de la lista (§3.3)— y no con
hairlines. Una regla dice que hay un corte pero no de qué, y tres
reglas en un popover de doscientos píxeles lo convierten en una reja; un rótulo separa igual y
además nombra. El bloque de preferencias es el único sin rótulo, porque es para lo que existe el
popover. **La versión es el rótulo de su grupo**, no una línea al final: lo que cuelga de ella
—actualizar, salir— son las dos cosas que se le hacen a la app misma. Colgando sola debajo de
«Buscar actualizaciones» se leía como el número que ese botón acababa de encontrar, que es justo
lo contrario de lo que es.

Importar va pegado a exportar, porque son la misma operación en los dos sentidos: un export sin
forma de volver a entrar no es un respaldo, es un archivo. Del popover sale solo la pregunta de
cuál —los puntos suspensivos son eso— y el resto ocupa el área de contenido como el editor de
proyecto, que es donde hay sitio para leer.

Va en tres tiempos que fallan por razones distintas, y solo el último escribe: validar el
archivo entero, cruzarlo con lo que hay, aplicar. Validar entero por delante es lo que evita
rechazar en la fila doscientos con las ciento noventa y nueve anteriores ya dentro, y el error
nombra el campo y no la línea —`tasks[12]: «title» está vacío`— porque un JSON que pasó por otra
herramienta viene en una sola línea y ahí «línea 1» no localiza nada. El nivel único de
subtareas (§2) se comprueba aquí también, contra el archivo y contra la base: el disparador lo
defiende igual, pero puede decir cuál es la tarea que sobra en vez de dejar salir un error de
SQLite.

El resumen antes de escribir no es una cortesía. Los dos modos hacen cosas incomparables
—combinar solo agrega, reemplazar borra las dos tablas— y elegir sin saber qué trae el archivo
es elegir a ciegas. Combinar no pisa lo que ya está por id, y eso es deliberado: un respaldo de
hace un mes no puede revivir el título viejo de una tarea que se editó ayer. Reemplazar pide un
segundo sí con la cifra de lo que se lleva por delante, como eliminar un proyecto.

Antes de escribir se guarda una copia en `Backups/`, dentro del directorio de datos, y también
al combinar: el deshacer de una importación no cabe en la pila de ⌘Z —son miles de filas y dos
tablas— así que el respaldo *es* el deshacer. Lo importado se corre detrás de lo que ya hay en
vez de conservar su `position` cruda; dos listas hechas por separado empiezan las dos cerca de
cero, y sin correrlas lo de fuera se intercala con lo propio en un orden que no es el de
ninguna de las dos. No hay transacción porque `tauri-plugin-sql` reparte las sentencias sobre un
pool y un BEGIN y su COMMIT pueden caer en conexiones distintas; lo que cubre un fallo a mitad
es esa copia.

Una tarea del archivo cuyo proyecto no venga con él entra sin proyecto y el resumen lo dice
antes de confirmar. Es el mismo resultado que borrar un proyecto (§2), así que rechazar el
archivo entero por eso sería más severo que la propia app; lo que no vale es enterarse al
terminar de que cuarenta tareas perdieron el suyo. El `parent_id` colgando sí rechaza: una
subtarea sin madre no tiene dónde entrar.

Retención de completadas: 30 días por defecto, con opciones 7 / 30 / 90 / siempre. Barrido de
completadas al arrancar y también al cambiar el plazo — bajar a 7 días y no ver ningún cambio
deja sin saber si se guardó.

Por eso mismo, **acortar el plazo pregunta antes**, con la cifra de lo que se lleva: el barrido
no pasa por la pila de ⌘Z, y es la única preferencia del popover que destruye datos. Solo
pregunta cuando de verdad hay algo que perder — alargarlo, poner «siempre» o acortarlo sin que
caiga nada se guardan de una. Una confirmación que sale siempre se aprende a pulsar sin leerla,
y entonces ya no protege de nada. Mientras espera el sí, la opción pulsada se dibuja marcada
aunque no esté guardada: es lo que se está decidiendo, y dejar la marca en la vieja haría
parecer que el clic no llegó.

---

## 9. Criterios de aceptación

La v1 está lista cuando:

1. El panel abre bajo el icono en menos de 100ms y el vidrio se ve idéntico al de un
   popover nativo del sistema, en claro y en oscuro.
2. La app no aparece en el Dock ni con ⌘Tab.
3. `Renovar dominio mañana 10:00 #infra !!` crea la tarea correcta de una sola pasada.
4. Completar una tarea se ve fluido y se puede deshacer durante 3 segundos.
5. Cambiar el modo claro/oscuro del sistema con el panel abierto reacomoda los colores sin
   reiniciar y sin parpadeo.
6. Reordenar por drag & drop persiste tras cerrar y reabrir.
7. Con `prefers-reduced-motion` activo no hay una sola animación de movimiento.
8. Navegar toda la app solo con teclado deja siempre un foco visible.
9. Ningún hex de acento está escrito en el código: cambiar el acento en Ajustes del Sistema
   recolorea el panel abierto, sin reiniciar y sin parpadeo.
10. Con `prefers-reduced-transparency` activo no queda una sola superficie translúcida.
11. Nada delata que es una webview: sin menú contextual del navegador, sin rebote elástico de
    la página, sin selección de texto fuera de los campos, sin arrastre de imágenes.
12. En reposo, con el panel cerrado, el proceso se mantiene por debajo de 60 MB. La ventana de
    captura (§18) se construye la primera vez que se pide y a partir de ahí se queda: el
    presupuesto es el de antes de haberla abierto nunca, que es el estado en el que arranca la
    app y en el que pasa la mayor parte del tiempo.
13. El atajo global abre la ventana de captura sobre lo que sea que haya delante —incluida una
    app en pantalla completa— y se lleva el teclado en el acto: lo que se escribe entra ahí y no
    en la app de detrás. Al cerrarse, la activación vuelve a quien la tenía.

---

## 10. Orden de construcción

Trabaja en este orden y verifica visualmente en cada paso antes de seguir:

1. Andamiaje de Tauri v2 + tray + panel posicionado + vibrancy + activation policy.
   **Para aquí y confirma que el vidrio se ve bien antes de escribir una línea de UI.**
2. Esquema de SQLite, migraciones y capa de acceso a datos con las reglas de la sección 2.
3. Tokens de diseño en CSS y los primitivos: fila, checkbox, punto de proyecto, chip de fecha.
4. Vista Hoy funcionando de punta a punta: leer, crear, completar.
5. Riel de proyectos, colapsado y expandido, con el selector de color.
6. Las vistas restantes y la búsqueda.
7. Parser de captura.
8. Drag & drop.
9. Notificaciones, ajustes, autostart.
10. Pasada de pulido contra los diez criterios de aceptación.

Toma capturas de pantalla y critica tu propio trabajo en los pasos 4, 5 y 10. Un panel de
vidrio con espaciados de 1px de más se ve mal de una forma difícil de nombrar y fácil de ver.

---

## 11. Actualizaciones

Añadido después de la v1. Es lo único que rompe el «todo local» del encabezado, así que hay
que ser preciso sobre hasta dónde llega.

`tauri-plugin-updater` contra un archivo estático colgado de las releases de GitHub:
`https://github.com/diegopartida22/riel/releases/latest/download/latest.json`. Sin servidor,
sin servicio de terceros, sin coste.

Lo que sale por la red es una petición GET a ese archivo y, si hay versión nueva y el usuario
pulsa, la descarga del paquete. **No se manda nada**: ni la versión instalada, ni un
identificador, ni un contador. Una descarga de un archivo estático no tiene dónde ponerlo, y
así tiene que seguir siendo — cualquier cosa que convierta esto en una petición con parámetros
es telemetría con otro nombre.

Reglas:

- **Nada se instala solo.** El chequeo es silencioso; instalar es siempre una decisión del
  usuario. Un panel de barra de menú que se reinicia solo mientras se escribe una tarea es
  exactamente lo que hace desinstalar una app.
- **El aviso es un punto de 5px en el `⚙︎`**, en `--ink-accent` aunque se esté dentro de un
  proyecto: la actualización no es del proyecto que se está mirando. Nada de banners sobre la
  lista, nada de badges numéricos.
- **Cuándo se pregunta**: al arrancar, y al abrir el panel si han pasado 24 h desde la última
  vez. No un `setInterval` de 24 h — la webview vive con el panel cerrado y macOS estrangula
  sus temporizadores, igual que con los avisos de §7.
- **Un fallo de red no se enseña.** Sin red, o con GitHub caído, la app funciona igual y se
  vuelve a preguntar en la próxima apertura. Solo se muestra un error si el usuario pulsó, y
  dice qué pasó y qué hacer (§3.8): que la versión de siempre sigue puesta, y el enlace para
  bajarla a mano.
- La firma minisign la verifica el plugin contra `pubkey` antes de reemplazar nada. Un GitHub
  comprometido no basta para colar un binario: harían falta también las llaves.

Reiniciar después de instalar es un comando propio en Rust y no `tauri-plugin-process`, por lo
mismo que `quit` (§4): el plugin traería permisos que no hacen falta para un botón. Lo que sí
hace falta es `cleanup_before_exit`, o el proceso viejo deja su glifo en la barra junto al del
nuevo.

Y **el relevo lo pide Launch Services**, no lo hace la app. Lo natural —`AppHandle::restart()`, que
es lo que había— arranca el ejecutable de dentro del paquete a mano y se muere detrás, y el paquete
que arranca lo acaba de reemplazar el actualizador medio segundo antes. Medido al actualizar a la
0.4.0, con 50 ms entre las dos líneas: el núcleo denegó el `exec` por política de seguridad
mientras `lsd` todavía estaba construyendo el registro del paquete nuevo. O sea que la app se
cerraba para actualizar y no volvía, sin decir nada. `open -a` es el mismo camino por el que se
abre desde el Finder, y es Launch Services quien espera a que el paquete esté registrado y
evaluado. Lo pide un `sh` suelto que primero ve morir a este proceso —con la copia vieja viva,
Launch Services traería al frente esa en vez de abrir una nueva— y en grupo de procesos propio, o
`launchd` se lo llevaría por delante al terminar el trabajo cuando el arranque al iniciar sesión
(§8) está puesto.

Las releases las corta `npm run release -- X.Y.Z`. La llave privada vive fuera del repo, en
`~/.tauri/riel.key`. Perderla deja a todo el que tenga una versión anterior sin actualizaciones
automáticas para siempre: no hay forma de rotarla, porque la llave pública va compilada dentro
de los binarios que ya están instalados, y una release firmada con otra llave la rechazan todos.
Así que no puede haber una sola copia. Dos, cifradas y fuera de esta máquina —un gestor de
contraseñas y un disco que no viva enchufado sirven— y el mismo cuidado que una llave SSH: se
pierde una vez y ya no se recupera.

---

## 12. Tareas recurrentes

Añadido después de la v1. Una tarea que vuelve no es una lista de fechas por delante: es **una
fila con una regla**, y la siguiente nace al completar la de ahora. Guardar el año entero de un
«cada lunes» son cincuenta y dos filas que nadie pidió, y cambiar la hora obligaría a reescribir
las cincuenta y dos.

Dos columnas nuevas en `tasks`, y ningún disparador: una regla en una subtarea es inerte, no
corrompe nada.

```sql
ALTER TABLE tasks ADD COLUMN repeat TEXT;                             -- "mensual:1:17"
ALTER TABLE tasks ADD COLUMN repeat_from TEXT NOT NULL DEFAULT 'fecha';
```

La regla es una cadena y no un JSON: son cuatro formas cerradas, se leen de un vistazo en un
export y no hay nada que versionar.

```
diario:N                 cada N días
semanal:N:1,3,5          cada N semanas, esos días (1 lunes … 7 domingo)
mensual:N:17             cada N meses, el día 17
mensual:N:ultimo         cada N meses, el último día — que en un mes son 30 y en otro 31
anual:N                  cada N años
```

Reglas:

- **Solo en las raíces.** Una subtarea vuelve con su madre, entera y sin completar. Una regla
  propia en una hija la sacaría de su grupo.
- **Sin fecha no hay regla.** Es desde ella desde donde se cuenta, así que quitar la fecha
  quita la repetición, y ponerle una regla a una tarea sin fecha le pone la de hoy.
- **La regla se muda, no se copia.** Al completar, la fila nueva se lleva la regla y la vieja se
  queda tachada y quieta. Copiarla dejaría dos filas repitiendo lo mismo cada vez que se
  desmarcara una completada.
- `repeat_from` decide desde dónde se cuenta la vuelta: `fecha` para lo que cae en un día del
  calendario —los impuestos son el 17 aunque se paguen el 19— y `completada` para lo que cuenta
  desde que se hizo —regar las plantas cada tres días, contados desde el último riego.
- **La siguiente siempre es futura.** Una tarea abandonada tres meses no reaparece con la fecha
  del mes pasado: la regla avanza hasta pasar el día en que se completó. La hora se conserva.
- El día 31 no se pierde por febrero. `31 ene → 28 feb → 31 mar`: la regla recuerda el 31 y el
  mes corto solo lo recorta, no lo reescribe.
- Deshacer una tarea completada durante sus 3 segundos (§3.6) borra también la que nació y le
  devuelve la regla a la de antes.
- En la fila, un `↻` de 11px en `--ink-tertiary` en el renglón de datos, pegado a la fecha de la
  que cuenta (§3.5). Antes de completarla es lo único que separa «esto se acabó» de «esto vuelve
  el mes que viene».
- En el detalle va pegada a la fecha, y la captura la entiende: `cada mes`, `cada 3 días`,
  `cada martes`, `cada 2 semanas`.

---

## 13. La carpeta de un proyecto

Añadido después de la v1. Un proyecto de Riel y una carpeta del disco son la misma cosa muchas
veces —«riel» es la lista de tareas y también el repositorio— y lo que se hace con la segunda es
siempre lo mismo: abrirla en el editor. Vinculadas, eso es un clic desde donde ya se está
mirando la lista.

Una columna, y ningún índice: la ruta se lee con el proyecto y nunca se busca por ella.

```sql
ALTER TABLE projects ADD COLUMN folder TEXT;
```

Reglas:

- **Se señala, no se teclea.** La ruta la pone el panel del sistema, que es lo único que
  garantiza que la que se guarda existía al elegirla. El renglón vive en el editor de proyecto,
  debajo del color: sin carpeta invita a ponerla, con una puesta la enseña —abreviada, con el
  `~` del usuario y comida por delante—, la abre en el Finder al pulsarla y la quita con la `✕`.
- **No se comprueba que siga estando**, ni al guardarla ni al importar. Una carpeta se renombra,
  se mueve o vive en un disco que no está enchufado, y romper el vínculo por eso obligaría a
  volver a elegirla cada vez. Se comprueba al abrir, que es cuando importa y cuando hay a quién
  decírselo: «La carpeta ya no está ahí. Vuelve a elegirla en el proyecto.»
- **El botón va en el encabezado de la vista del proyecto** (§3.4), en el renglón de debajo del
  nombre: la carpeta abreviada a la izquierda y «Abrir en Cursor» en texto al otro extremo, junto
  a «Editar». Solo con las dos condiciones puestas: hay carpeta y hay editor instalado. El
  encabezado sale siempre, también con la lista vacía — un proyecto recién creado es justo
  cuando hace falta abrir su carpeta.
- **Y en el menú del `⋯` de la fila**, pegado a «Ver detalle», con las mismas condiciones
  resueltas por la tarea y no por la vista. El encabezado solo sirve estando dentro del
  proyecto, y el trabajo se decide desde Hoy: entrar al proyecto para poder abrir su carpeta es
  exactamente el viaje que el vínculo existía para ahorrar. Sale también dentro del proyecto,
  donde convive con el botón, y eso no es lo mismo que el punto de proyecto de §3.5 — aquel se
  oculta por ser información que ya se sabe, y una acción duplicada no informa de nada: ahorra.
  Las dos se nombran por el editor y no por la carpeta: lo que hace falta saber antes de pulsar
  es en qué se va a abrir.
- **Qué editores hay lo contesta Rust**, preguntándole a Launch Services por identificador de
  paquete: así cuenta igual el instalado por Homebrew o fuera de `/Applications`. La lista es
  cerrada, y eso es lo que valida lo que llega del webview antes de acabar en un `open -b`. No
  se usa `tauri-plugin-shell`: ejecutar programas desde JavaScript es justo lo que una app que
  no sale a la red no tiene por qué poder hacer.
- **Cuál se usa es una preferencia de la máquina**, en `localStorage` con la vista de
  arranque. Sale en Ajustes solo con dos o más instalados: con uno, un segmentado de una opción
  no es una elección, es un rótulo. Es la única fila del popover que puede no estar, así que va
  la última de las preferencias y las de siempre no cambian de sitio según la máquina.
- Nada de git, ramas ni estado del repositorio. Eso es otra app.

---

## 14. El esquema `riel://`

Añadido después de la v1. Es la segunda cosa que cruza el borde de la app, y al revés que el
actualizador (§11) no toca la red: lo que entra viene de otra app de esta misma máquina —Atajos,
Raycast, Alfred, un `open` en la terminal— y lo hace por Launch Services, que es el mismo camino
por el que se abre un `.pdf`.

Existe porque el panel se abre con un clic en la barra, y hay un momento en el que eso ya es
demasiado: se está escribiendo en otra app, la tarea es de esa app, y el viaje de ida y vuelta
al panel es lo que hace que la tarea no se apunte. Un enlace la escribe sin moverse de sitio.

La gramática, entera:

```
riel://nueva?texto=Renovar+dominio+ma%C3%B1ana+!!   crea la tarea y no abre el panel
riel://nueva?texto=…&notas=…                        `notas` entra tal cual, sin parsear
riel://buscar?q=dominio                             abre el panel con la búsqueda puesta
riel://hoy · riel://abrir?vista=hoy                 abre el panel en esa vista
riel://proyecto?nombre=Infra                        abre el panel en ese proyecto
riel://ajustes                                      abre el panel en Ajustes
riel://                                             abre el panel
```

Reglas:

- **`texto` pasa por el parser del campo de captura (§6)**, y eso es lo que hace que el esquema
  valga la pena: `mañana`, `14:30`, `#infra`, `!!` y `cada mes` significan exactamente lo mismo
  desde un atajo que escritos a mano. Un esquema con un parámetro por campo —`fecha=`, `hora=`,
  `prioridad=`— sería otra gramática que mantener al lado de la que ya hay, y la de la app es
  además la que el usuario ya se sabe.
- **Lo que el texto no diga, no lo pone la vista.** Una tarea escrita en el panel hereda de la
  vista —dentro de un proyecto nace con el suyo, en Próximas con la fecha de mañana (§6)— y una
  que entra por un enlace no puede: llega con el panel cerrado, y heredar de la vista que quedó
  abierta hace tres días es heredar de un azar. Lo único que lleva sin haberlo dicho es la fecha
  de omisión de §6, que no sale de ninguna vista sino de una preferencia: hoy, salvo que se
  haya elegido «Sin fecha» o el texto diga `sin fecha`.
- **Crear no abre el panel, y es lo único que no lo abre.** El enlace se dispara desde otra app,
  y lo que se quiere de ahí es que la tarea quede escrita sin dejar de estar donde se estaba;
  quien lo dispara —el atajo, el lanzador— ya da su propio acuse. Todo lo demás es pedir mirar
  la lista, así que el panel lo abre Rust al recibir el enlace y no esperando a que el webview
  arranque y lo pida de vuelta.
- **Rust recoge, el webview interpreta.** La cola vive en Rust porque el caso normal es el que
  peor lo tiene: un `riel://` con Riel cerrada arranca la app, y el enlace llega antes de que el
  webview exista. Así que el evento es solo un aviso y la cola es la verdad, con un único
  consumidor —el mismo trato que las pulsaciones de un banner (§7)— que es lo que impide atender
  dos veces el mismo enlace. Y la gramática se escribe una sola vez, del lado que ya tiene el
  parser y el estado.
- **Un verbo que no se reconoce no es un error que enseñar.** El panel ya está abierto —lo abre
  Rust para todo lo que no sea `nueva`— así que se cae en la lista de siempre. Un aviso por un
  enlace disparado desde fuera saldría sin nada alrededor que explique de dónde vino. Sin
  `texto`, `nueva` no hace nada: una fila sin título en una lista que nadie está mirando es peor
  que no hacer nada.
- **Nada de `tauri-plugin-deep-link`.** En macOS el plugin escucha el mismo evento que el
  runtime ya emite con solo declarar el esquema en el `Info.plist`; lo que añadiría son los
  registros de Windows y Linux, que aquí no existen, y un permiso más.
- **El permiso de notificaciones no se pide desde aquí**, aunque la tarea traiga hora. El
  diálogo del sistema saldría sin panel delante y sin que nadie lo haya provocado, que es lo
  contrario de lo que pide §7. Se pedirá la próxima vez que se ponga una hora a mano.
- **Nada de un verbo que borre o complete.** Lo que entra por aquí no se confirma con nadie, y
  crear una tarea de más se arregla borrándola. Un `riel://completar?id=…` sería una acción
  destructiva disparada desde fuera, sin panel delante y sin nada que deshacer a la vista.

En Atajos es la acción «Abrir URL» con el texto codificado —la propia app trae «Codificar como
URL»— y con eso ya se puede dictar una tarea al asistente o mandarla desde la hoja de compartir.
No hay una extensión de App Intents, y no es un descuido: sería un binario aparte dentro del
paquete, firmado y con su propio ciclo de vida, para exponer lo que este renglón ya expone.

---

## 15. La agenda del día

Añadido después de la v1, y de las tres cosas que cruzan el borde de la app es la única que ni
sale a la red ni recibe nada de fuera: lee el Calendario de esta Mac por EventKit, que es de
donde lo lee Calendario.app.

Existe porque una lista de Hoy sin el día delante miente por omisión. La tarde con tres juntas y
la tarde libre se ven exactamente igual en una lista de tareas, y lo que se decide mirando Hoy no
es qué hay que hacer —eso ya se sabe— sino qué cabe. Poner los eventos encima cuesta cuatro
renglones y contesta esa pregunta sin abrir otra app.

Reglas:

- **Solo lee.** No crea, no edita, no borra y no marca nada en el Calendario, y no hay ningún
  camino en la app que lo haga. Los eventos tampoco se guardan en SQLite: se piden al abrir el
  panel y viven en memoria hasta que se cierra. Una copia en la base sería un segundo original
  que se queda viejo, y además metería en el export de §8 datos que no son de Riel.
- **Viene apagada, y encenderla es lo que pregunta.** El interruptor está en Ajustes, junto al
  del arranque al iniciar sesión, y es el que levanta el diálogo del sistema. Por lo mismo que
  con los avisos (§7): un permiso se entiende cuando ya se sabe para qué es, y una app de tareas
  que pide el calendario en su primer arranque parece que va a hacer algo con él. Mientras el
  sistema no diga cómo está el permiso, el interruptor no se pulsa.
- **`NSCalendarsFullAccessUsageDescription` y `NSCalendarsUsageDescription` en el `Info.plist`,
  las dos.** La clave cambió en macOS 14 y la app se instala desde la 13. Sin ellas no es que no
  haya permiso: pedirlo levanta una excepción y se lleva el proceso. El texto se escribe para
  leerse dentro del diálogo del sistema, y dice sobre todo lo que no se hace.
- **Denegado se dice una vez y no se insiste.** Con la agenda encendida y el permiso denegado,
  una nota en Ajustes con el enlace a Privacidad → Calendarios, igual que la de los avisos. El
  interruptor se queda encendido: lo que dice es que se quiere ver la agenda, y apagarlo porque
  el sistema contestó que no borraría la petición y dejaría la nota hablando sola. Concederlo
  ahí y volver al panel trae los eventos sin reiniciar nada.
- **Se quedan fuera cuatro cosas, y ninguna es un descuido**: los calendarios de cumpleaños y los
  suscritos —festivos, calendarios de equipos, lo que uno no puso ahí a mano—, porque son eventos
  de día entero que llenarían la agenda todos los días con lo mismo; los cancelados, que ya no
  son el día de nadie; y las invitaciones que uno declinó, porque contestar que no es decir que
  ese rato no es tuyo.
- **No es una fila de tarea y no lo finge.** Sin casilla, sin manija de arrastre, sin `⋯`, sin
  punto de proyecto y sin entrar en el recorrido de ↑↓. Un evento no se completa ni se reordena
  desde aquí, y darle los gestos de una tarea sería prometer cinco cosas que ninguna funciona.
  Lo único que hace es estar.
- **La hora a la izquierda, en la fuente de datos, y solo la de entrada.** Es la columna que ordena un día, y
  es donde la fila de tarea pone su casilla. El rango entero está en el tooltip, que es donde no
  le cuesta ancho a nadie. Un evento de día entero —o uno que empezó en un día anterior— no tiene
  hora que enseñar hoy: la columna se queda vacía y el título arranca donde arrancan los demás.
  Escribir «todo el día» costaría el doble de ancho que la hora más larga y torcería la única
  columna que hay. Van primero, que es el orden en que se lee un día.
- **Lo que ya pasó se queda, apagado; lo que está pasando sube a `--ink-primary`.** Una agenda
  que va borrando lo cumplido obliga a recordar si la junta de las diez estaba ahí, y a media
  mañana el renglón de lo que está pasando ahora es lo más relevante del panel entero. El resto
  va un peso por debajo del título de una tarea: el evento es el contexto y la tarea es el
  trabajo, y si los dos pesaran igual Hoy tendría dos primeros planos y ninguno mandaría.
- **Solo en Hoy.** En Próximas serían los eventos de otro día y en un proyecto no vienen a
  cuento. Va entre el encabezado de la lista y las tareas, cada bloque con su rótulo —«Agenda» y
  «Tareas»—: son dos cosas distintas, lo que ya está comprometido y lo que hay que hacer, y
  meterlas bajo el mismo nombre haría que cubriera dos gramáticas de fila a la vez. Sin eventos,
  el bloque no existe: ni rótulo ni hueco, y tampoco el de «Tareas», que solo hace falta para
  separar. Con la lista de tareas vacía también sale, o «Nada para hoy» colgaría de «Agenda» y
  se leería como que no hay más eventos.
- **Se relee al abrir el panel y al cambiar de día, no con un temporizador.** Por lo mismo que
  los avisos (§7) y el chequeo de actualizaciones (§11): con el panel cerrado la webview está
  estrangulada, y un `setInterval` de un minuto no dispara cuando toca sino todo junto al volver.
  Abrir el panel es además el único momento en que la agenda se ve.
- **Ninguna tarea se crea desde un evento y ningún evento desde una tarea.** Serían dos originales
  de lo mismo, y entonces habría que decidir qué pasa al editar uno de los dos, al borrar el otro
  y al desactivar el permiso — que es una sincronización, no una lectura, y no es esto.

---

## 16. Los Recordatorios de Apple

Añadido después de la v1. Es la tercera cosa que cruza el borde de la app y la única de las tres
que además **escribe** fuera, así que hay que ser preciso sobre qué escribe: una casilla.

Existe porque en un iPhone no hay Riel. Lo que se dicta al reloj, lo que se pide desde el coche y
lo que llega compartido de otra persona cae en Recordatorios, y sin vínculo la elección es tener
la lista partida en dos o copiar a mano de una app a otra. Traerlo es lo que permite que Riel sea
donde se mira el día sin dejar de recoger lo que se apuntó lejos de la Mac.

### 16.1 Hasta dónde llega

Ida y vuelta, pero solo sobre lo vinculado:

- Los recordatorios **sin completar** de las listas elegidas entran en Riel como tareas.
- Completar la tarea en Riel marca el recordatorio; completar el recordatorio en el iPhone marca
  la tarea. El deshacer de los 3 segundos (§3.6) también lo desmarca allá.
- **Riel no crea recordatorios.** Lo que se escribe aquí se queda aquí.

Esa asimetría es la decisión, no una etapa a medio hacer. Un vínculo que escribiera en los dos
sentidos convertiría cualquier error de esta app en la lista de otra app estropeada, y de las dos
la que lleva años ahí y tiene el respaldo de iCloud detrás no es esta. Escribir una casilla es
reversible con un clic; crear, editar y borrar no lo es.

Por eso **lo único que Riel escribe fuera de su base es `isCompleted`**. Ni el título, ni las
notas, ni la fecha, ni la lista, ni la prioridad, ni el orden. No hay ningún camino en la app que
lo haga.

### 16.2 Quién manda cuando los dos lados cambiaron

La regla cabe en una línea, y todo lo demás sale de ella:

> **Si el recordatorio cambió fuera desde la última vez que Riel lo miró, manda el recordatorio.
> Si no cambió, manda Riel.**

El árbitro es `lastModifiedDate`, que EventKit ya lleva por su cuenta, guardado en el vínculo
junto al identificador. No hace falta nada más y no puede haber menos: sin él, «lo completaron en
el iPhone» y «Riel lo completó y el empuje se quedó a medias» son exactamente el mismo par de
estados —uno hecho de un lado y no del otro— y piden resultados opuestos.

Lo que se gana con eso, y que es la razón de elegir un sello y no un contador de versiones:

- Es independiente del orden. Da igual cuál de los dos lados se mire primero.
- Se cura solo. Si el vínculo no llegó a sellarse tras traer un cambio, la pasada siguiente lo
  vuelve a traer: escribir lo mismo encima de lo mismo no rompe nada.
- Un empuje que falló —Recordatorios cerrado a la fuerza, iCloud caído— se distingue de un cambio
  ajeno y se reintenta solo, sin pila de pendientes ni cola que mantener.

Que mandar signifique **pisar** lo editado aquí es la parte incómoda y también la correcta: si se
cambia el título de una tarea vinculada y en paralelo cambia el recordatorio, gana el
recordatorio. Vincular una tarea a algo que vive en otra app es exactamente aceptar eso, y la
alternativa —fusionar campo por campo— pide inventar reglas que nadie puede predecir de memoria.

### 16.3 Lo que nunca pasa

- **Nada se borra por lo que le falte al otro lado.** Un recordatorio que desaparece no se lleva
  su tarea: si lo que falló fue iCloud y no un borrado, la pasada siguiente lo encuentra donde
  estaba, y mientras tanto la tarea sigue ahí. Y una tarea eliminada en Riel no borra su
  recordatorio — borrar fuera lo que se borró aquí es lo que la §16.1 promete no hacer.
- **Una tarea eliminada no vuelve.** Su vínculo se queda como lápida —el identificador con la
  tarea en nulo— para que la pasada siguiente lo reconozca y no lo trate como recién llegado.
  Sin lápida, borrar una tarea vinculada la haría reaparecer treinta segundos después, que es de
  las peores cosas que puede hacer una lista.
- **Los recordatorios que se repiten se quedan fuera.** Recordatorios ya los hace volver por su
  cuenta, y encima de una tarea recurrente de Riel (§12) serían dos calendarios discutiendo: al
  completarla, EventKit adelanta el recordatorio a la vuelta siguiente y Riel además dejaría otra
  detrás. La hoja de listas dice cuántos hay y por qué, cuando hay alguno.
- **Desvincular una lista no toca las tareas que ya trajo**, pero sí deja de escribirlas en los
  dos sentidos: «solo lo vinculado» es literal. El vínculo se queda de todas formas, y no es
  contradicción — es lo que hace que volver a vincular la lista reconozca la tarea que ya existe
  en vez de crear una segunda igual.

### 16.4 El proyecto es de Riel

Una tarea que llega de Recordatorios **entra sin proyecto**, igual que una que llega por un
`riel://` (§14): lo que no dice el origen no lo pone la vista que se estuviera mirando. Una lista
de Recordatorios no es un proyecto de Riel, y adivinar la equivalencia por el nombre acierta una
vez y falla las demás.

Y el proyecto que se le dé aquí **se queda puesto para siempre**, aunque el recordatorio cambie
fuera y mande él (§16.2). El proyecto no está entre los campos que se copian, así que no hay nada
que pisar. Es lo que permite que el vínculo sea útil: se recoge lo apuntado en el iPhone, se
archiva aquí, y editarlo en el iPhone no lo devuelve al montón.

### 16.5 La tabla del vínculo

```sql
CREATE TABLE reminder_links (
  reminder_id TEXT PRIMARY KEY,
  task_id     TEXT,
  changed     REAL NOT NULL DEFAULT 0
);
```

Tabla aparte y no dos columnas en `tasks`, porque un vínculo tiene que poder sobrevivir a su
tarea (la lápida de §16.3) y una columna no sobrevive a su fila.

Y **`task_id` a propósito sin clave foránea**, que es lo que más se va a querer «arreglar» al
leerlo. Con `ON DELETE SET NULL` la lápida saldría gratis, pero una importación en modo
reemplazar (§8) vacía `tasks` y vuelve a insertar las mismas filas con los mismos identificadores:
la foránea convertiría de golpe todos los vínculos en lápidas, y el archivo que se acaba de
restaurar quedaría con sus tareas sin poder volver a hablar con sus recordatorios. Sin foránea,
las tareas vuelven a existir con su mismo id y el vínculo las encuentra donde estaban.

### 16.6 Permiso, listas y cadencia

- **Viene apagado, y encenderlo es lo que pregunta**, igual que la agenda (§15) y los avisos (§7).
  El interruptor está en Ajustes. Mientras el sistema no diga cómo está el permiso, no se pulsa.
- **`NSRemindersFullAccessUsageDescription` y `NSRemindersUsageDescription` en el `Info.plist`,
  las dos**, por lo mismo que las dos del Calendario: la clave cambió en macOS 14 y la app se
  instala desde la 13, y sin ellas pedir el permiso levanta una excepción y se lleva el proceso.
  El texto no puede decir «solo se lee», porque completar escribe: dice qué escribe y qué no.
- **Denegado se dice una vez y no se insiste**: una nota en Ajustes con el enlace a Privacidad →
  Recordatorios. El interruptor se queda encendido, que es lo que se pidió.
- **Qué listas se vinculan se elige en el área de contenido, no dentro del popover**, por lo mismo
  que la importación (§8): del `⚙︎` sale solo la pregunta de cuáles. Cada lista es una fila con
  interruptor —la misma gramática de Ajustes— y **con su conteo de pendientes al lado del
  nombre**, porque «Trabajo» a secas no dice si vincularla trae cinco tareas o doscientas, que es
  justo lo que se está decidiendo. Cada interruptor guarda al pulsarse; el botón es «Listo» y no
  «Guardar», y al cerrarse pide una pasada sin esperar.
- **Se sincroniza al arrancar y al abrir el panel, no con un temporizador**, por lo mismo que los
  avisos (§7), el actualizador (§11) y la agenda (§15): con el panel cerrado macOS estrangula la
  webview. Con un mínimo de 30 segundos entre pasadas automáticas, que es corto de sobra para que
  lo completado en el iPhone se vea al abrir, y largo de sobra para que abrir y cerrar el panel no
  lo repita. Pedirlo a mano se lo salta.
- **Un fallo no se enseña**, como el del actualizador: la app funciona igual sin el vínculo y la
  próxima apertura lo vuelve a intentar.

### 16.7 Qué se le pregunta a EventKit

Dos preguntas por pasada y ninguna barre nada:

1. Los **sin completar** de las listas elegidas. Los completados de una cuenta con años encima son
   miles de filas y de ellas solo importan las que Riel ya tiene vinculadas.
2. Los **ya vinculados, por identificador**. Es lo que cubre la vuelta: uno completado en el
   iPhone deja de salir entre los pendientes, y sin preguntar por él directamente sería
   indistinguible de uno borrado. Es una búsqueda por clave, así que preguntar por unos cuantos
   cientos no cuesta nada.

La segunda tiene un respaldo y conviene saber por qué está: Apple documenta la búsqueda por
identificador como perezosa para los recordatorios —puede contestar nada mientras nadie los haya
traído antes—, y en el sistema donde eso pasara la vuelta dejaría de funcionar en silencio, que es
la peor forma de fallar. Cuando no aparece **ninguno** de los pedidos se barre la lista entera,
completados incluidos, y se cruza con lo que se preguntaba. Ninguno de muchos es la firma de una
API que no contesta; que falte uno es simplemente que lo borraron, y eso no dispara nada.

La capa de Rust es tonta a propósito, como la de la agenda: sabe el permiso, sabe traer y sabe
marcar uno. Qué entra, quién gana y qué no se toca nunca lo decide TypeScript, que es donde está
la base.

Ojo con el nombre al leer el código: `notify::Reminder` es un aviso programado del sistema (§7) y
no tiene nada que ver con esto. Son dos cosas que en castellano se llaman igual.

---

## 17. Las sesiones de Claude

Añadido después de la v1, y es lo que más se sale del tema de la app: no es una tarea, no tiene
fecha y no se completa. Está aquí por lo mismo que la agenda (§15) — porque lo que se decide
mirando el panel no es solo qué hay que hacer, sino con qué se cuenta para hacerlo, y una sesión
de Claude Code olvidada es medio giga de memoria que nadie está usando y que nada anuncia.

El caso es literal y se midió antes de escribir esto: tres sesiones abiertas a la vez, 1.5 GB
entre las tres, y de esas tres solo una con alguien delante. Una llevaba casi cuatro horas quieta
y otra se había abierto sin llegar a escribir un mensaje. Ninguna de las dos se ve en ningún
sitio: no tienen ventana propia —viven dentro de un panel de VS Code, o de una pestaña de terminal
que se perdió de vista hace rato— y el Monitor de Actividad las enseña como varios `node`
idénticos, sin nada que diga cuál es cuál.

Lo que contesta este apartado es una sola pregunta, y de ahí sale todo lo demás: **qué tengo
abierto y qué de eso no está haciendo nada.** No es un monitor de procesos y no va a crecer hacia
uno.

### 17.1 Qué se lee, y qué no se mira

Tres sitios, todos de esta máquina y ninguno en la red:

- `~/.claude/sessions/<pid>.json`, que es lo que Claude Code deja escrito mientras corre: el pid,
  el identificador de la sesión, la carpeta, cuándo arrancó, la versión y desde dónde se lanzó. El
  archivo se borra al salir limpiamente, así que su existencia es la primera pista de que hay algo
  vivo — pero solo la primera (§17.2).
- El proceso, por `proc_pidinfo`: si sigue ahí, cuándo arrancó de verdad, cómo se llama y cuánta
  memoria residente ocupa.
- La transcripción, `~/.claude/projects/<carpeta>/<sesión>.jsonl`: **la fecha del archivo** —que es
  cuándo se escribió la última línea, y por tanto cuánto lleva quieta— y de dentro, únicamente los
  campos `usage` y `model` de cada mensaje.

Y una línea que va aparte porque es la que más importa: **no se lee lo que dicen los mensajes.** Ni
se muestra, ni se guarda, ni cruza al webview. Una transcripción tiene todo lo que se ha escrito y
todo lo que Claude leyó del disco al escribirlo, y una app de tareas no tiene nada que hacer ahí.
Lo que llega a TypeScript son números y sellos de tiempo; el nombre de la sesión es el `name` que
Claude Code ya puso, y la carpeta es la carpeta.

Tampoco se escribe nada dentro de `~/.claude`. Lo único que este apartado hace además de leer es
mandarle una señal a un proceso (§17.3).

### 17.2 Qué es una sesión viva

Un `.json` en `sessions/` no basta, y confiar en él es lo que convertiría este apartado en algo
peligroso. Un archivo se queda huérfano cuando el proceso se fue de golpe, y macOS recicla los
pid: el 43560 de esta mañana puede ser cualquier otra cosa esta tarde, incluida una que importe.

Una sesión está viva cuando se cumplen las tres:

1. Hay un `sessions/<pid>.json`.
2. El pid contesta a `proc_pidinfo`.
3. **La hora de arranque real del proceso es la que dice el archivo.**

La tercera se compara con una ventana y no con un margen simétrico, porque los dos sellos no
miden lo mismo: el proceso arranca primero y escribe su `.json` después, y `proc_pidinfo` da el
arranque truncado al segundo. Medido sobre sesiones reales, el archivo va entre medio segundo y
un segundo por detrás. Así que vale desde un segundo antes —el truncamiento— hasta un minuto
después, que da aire de sobra para un arranque lento sin dejar sitio a nada más: para colarse
por esa ventana, un pid reciclado tendría que haber arrancado en el mismo minuto que la sesión
que suplanta.

Sin la tercera, un pid reciclado se enseñaría como una sesión de Claude y —esto es lo grave— se
podría cerrar como una. La tercera no es una comprobación de más: es lo que hace aceptable el botón
de §17.3.

Lo que no cumple las tres no sale en la lista, y su archivo huérfano no se toca. Limpiar
`sessions/` sería escribir en `~/.claude`, y no se escribe.

Y una cosa que no se puede saber, dicha aquí para no fingir lo contrario en la pantalla: **quieta
no es lo mismo que ociosa.** Una sesión que lleva ocho minutos sin escribir una línea puede estar
esperando a que termine una compilación. La fecha del archivo es la mejor señal que hay y no es
una certeza, así que la app enseña el número y no saca la conclusión: dice «hace 3 h 55 min», nunca
«inactiva».

### 17.3 Cerrar una sesión

Es lo único que la app hace hacia fuera aquí, y va con todo el cuidado que eso pide.

- **Es `SIGTERM` y no `SIGKILL`.** El proceso tiene que poder cerrar su transcripción antes de
  irse; matarlo a la brava puede dejar el `.jsonl` a medias, y esa transcripción es lo único que
  queda de la conversación.
- **Lo que cruza desde el webview es el identificador de la sesión, no el pid.** Rust vuelve a leer
  `sessions/`, encuentra la entrada, comprueba las tres condiciones de §17.2 y solo entonces manda
  la señal. Es el mismo trato que la lista cerrada de editores de §13: si el webview no puede
  nombrar un pid, no hay forma de que nombre uno equivocado.
- **Siempre pregunta**, y la pregunta dice tres cosas: cuál es —su nombre y su carpeta—, cuánto
  lleva sin escribir, y que **la transcripción se queda en el disco y `claude --resume` la
  recupera**. Esa última es la que cambia la decisión: sin ella, cerrar parece perder la
  conversación, y no lo es.
- **Y dice desde dónde se lanzó**, cuando lo sabe. Una sesión de `claude-vscode` es hija de VS
  Code, y cerrarla deja el panel del editor enseñando una sesión muerta hasta que se abra otra. No
  es un fallo de la app, pero enterarse después es peor que leerlo antes.
- **No se cierra nada en lote.** Un botón de «cerrar las inactivas» operaría sobre la conclusión
  que §17.2 dice que no se puede sacar. Se cierran de una en una, que además son tres o cuatro.
- Cerrar no entra en la pila de ⌘Z. No hay nada que deshacer: el proceso se fue, y lo que lo trae
  de vuelta es `--resume` en la terminal, no esta app.

### 17.4 Lo que se enseña de cada sesión

Una fila por sesión, ordenadas por tiempo quieto de mayor a menor: lo que se está preguntando es
qué se puede cerrar, y lo que se puede cerrar va arriba. La que se está usando ahora acaba la
última, que es donde estorba menos.

**No es una fila de tarea y no lo finge**, exactamente por lo que dice §15 de los eventos: sin
casilla, sin manija de arrastre, sin punto de proyecto. Una sesión no se completa ni se reordena.

```
 ‹ Listas
 Sesiones de Claude                                   3
 1.5 GB de memoria                       Volver a leer

 12:28   reno-04                        hace 4 h 23 min
         ~/Desktop/Trabajo/RENO · opus-5
         ▓▓▓▓▓▓▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒   337 MB
         ▓▓▓▓▓▓▓▓▓▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒   68k ctx
         47.8M tok                     $127.77 estimado

 18:49   riel-14                                  ahora
         ~/Documents/Projects/riel · opus-5
         ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓   655 MB
         ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓   207k ctx
         50.1M tok                     $122.37 estimado
```

- La hora de arranque a la izquierda y en la fuente de datos, que es la columna donde la agenda
  pone la suya y la fila de tarea su casilla.
- El nombre con el peso del título de una fila, y la carpeta debajo en `--ink-secondary`,
  abreviada con el `~` del usuario igual que la del proyecto en §13. A su lado, el modelo.
- **Los cuatro números van en dos renglones y no en uno.** Nació como una medida —con el riel de
  antes expandido, al cuerpo de la fila le quedaban 218 px y las cuatro cifras con sus rótulos no
  cabían— y se quedó cuando el riel se fue, porque lo que separa es otra cosa: arriba lo que la
  sesión ocupa ahora —memoria y contexto—, que es lo que se puede cerrar, y abajo lo que lleva
  gastado, que ya no. La unidad de los tokens va cortada a tres letras, `tok`
  como `ctx`: escrita entera se comía el ancho que necesita el rótulo del costo, y ese no puede
  faltar. Las cifras caen contra el mismo borde en todas las filas, que es justo para lo que
  existe la fuente de datos (§3.3): comparar dos sesiones es leer una columna.
- **Lo que ocupa ahora lleva además su barra** (§3.11), una por renglón, a la izquierda de su
  cifra. Es lo que contesta de un vistazo la pregunta del apartado —cuál de las abiertas pesa—
  sin leer cuatro números de uno en uno.
- **Y la vara de esas barras es la mayor de las sesiones abiertas, no un tope.** El contexto no
  tiene denominador que se pueda saber: la transcripción guarda el `usage` y el modelo, y de ahí
  no sale cuál es la ventana —`claude-opus-5` es el mismo nombre con 200k que con 1M— así que
  dibujar `68k / 200k` sería inventarse la mitad del dato. Y la memoria residente contra la RAM
  de la máquina da fracciones de un dos por ciento, que a lo ancho de una fila no es una barra
  sino una raya. Contra la mayor sí se contesta lo que se pregunta aquí. Por eso mismo **con una
  sola sesión no hay barras**: la vara sería ella misma, las dos saldrían llenas, y «lleno» se
  lee como un tope alcanzado que aquí no existe — la fila cae entonces a los dos renglones de
  cifras sueltas. Y por eso la cifra de al lado siempre es la absoluta.
- **El encabezado es el de cualquier lista** (§3.4): el chevron de vuelta, «Sesiones de Claude»
  en grande, cuántas hay a la derecha y debajo lo que ocupan entre todas. Mientras se lee la
  primera vez dice «Leyendo…» y no un cero: cero es una respuesta, y darla antes de saberla es
  mentir durante medio segundo. «Volver a leer» va en el mismo renglón, como «Pasar a hoy» en Hoy
  (§21): es texto y no un `↻` suelto, porque un glifo de flecha circular ya quiere decir «se
  repite» en esta app (§12).
- Ese renglón dice **«1.5 GB de memoria»** y no «1.5 GB» a secas. Debajo, el bloque del disco
  (§17.5) enseña otro número en gigas que no es ese, y dos cifras iguales sin rótulo en la misma
  pantalla se leen como la misma cifra repetida.
- **La que se está usando sube a `--ink-primary` —el nombre y también sus cifras—; las quietas van
  un peso por debajo**, la misma gramática que la agenda usa para el evento que está pasando. La
  unidad de cada cifra baja un peso más: `MB` y `ctx` se saben de memoria y no hay que volver a
  leerlos, el número sí. Y ni una en `--danger`: una sesión olvidada no es un error, es una
  decisión que todavía no se ha tomado.
- El acento del apartado es `--accent-app` y no el de ningún proyecto (§3.1). No es un proyecto y
  no está dentro de uno.
- «Cerrar» aparece al hover, en el hueco de la derecha, como el `⋯` de una fila de tarea (§3.5).
- ↑↓ recorre las sesiones. Espacio y ⏎ no hacen nada aquí: no hay nada que completar ni que editar.

El contexto es el `usage` del último mensaje del asistente —lo que ocupa la conversación ahora
mismo— y no la suma de todo; los tokens gastados sí son la suma, y por eso van en el renglón de
abajo, pegados al costo que salen de multiplicar. Y por eso el de abajo no lleva barras: lo
gastado ya no se puede cerrar, así que compararlo de un vistazo no cambia ninguna decisión. No hay una pantalla de detalle:
una sesión son cuatro números, y abrir algo para leerlos sería esconderlos.

**El costo es una estimación y se dice así, en la propia etiqueta.** Sale de multiplicar tokens por
el precio de lista de la API, y quien paga una suscripción no paga eso: el número sirve para
comparar una sesión con otra —para ver que la de la mañana costó diez veces lo que la de ahora— y
no para cuadrar nada. Enseñarlo sin el rótulo sería inventarle una factura al usuario.

Vacío: «No hay ninguna sesión abierta.» Sin dibujo y sin frase de ánimo, como todos los de §3.7.

### 17.5 El disco

Un bloque al final del apartado, y no una fila por carpeta: `~/.claude` entero, con las dos piezas
que explican el tamaño —las transcripciones y el historial de archivos— y el resto junto.

```
 Disco                                           ⌸
 ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▒▒▒▒░░   1.7 GB
 ▓ Transcripciones                        1.5 GB
 ▒ Historial de archivos                  151 MB
 ░ Resto                                   15 MB
```

Las tres piezas van en **una sola barra partida** y no en tres: lo que se está preguntando es qué
llena el disco, y eso es una proporción entre ellas — tres barras sueltas, cada una contra su
propia vara, dirían tres veces «lleno». La partición es la de §3.11: el mismo acento en tres
densidades, de mayor a menor, sin un segundo color de por medio. Cada pieza lleva su renglón
debajo con su cuadradito, su nombre y su cifra, porque a la densidad más floja no se le puede
pedir que se distinga sola y porque tres trozos sin rótulo no dicen de qué son (§3.11: la barra
nunca es el dato). El total va contra el borde derecho y en `--ink-primary`: es la cifra que
manda del bloque.

**No se borra nada.** Ni un botón de limpiar, ni uno de vaciar lo viejo. Es la misma razón por la
que §16.1 solo escribe una casilla: lo que hay ahí dentro es de otra app y tiene años encima, y una
app de tareas que se equivoque borrando transcripciones es una app de tareas que borró el trabajo
de alguien. Lo que sí hay es el enlace a la carpeta en el Finder, la misma salida que §8 le da a
los datos de Riel: enseñar el número y abrir la puerta es todo lo que hace falta para decidir.

Y el número tarda, porque recorrer `~/.claude` son varios miles de archivos. Se calcula aparte, con
el apartado ya en pantalla, y mientras tanto el bloque dice «Contando…» en vez de saltar de vacío a
un número. El rótulo «Disco» sale desde el primer momento y el enlace al Finder no, que llega con la
cifra: un botón que se puede pulsar antes de que haya nada que mirar promete un sitio al que
todavía no lleva.

### 17.6 Dónde vive y cuándo se lee

- **Un renglón propio en la pantalla de listas**, abajo del todo —debajo de «Mis proyectos» y de
  «Nuevo proyecto»— y en su propio grupo, separado de ellos igual que ellos lo están de los cuatro
  mosaicos (§3.4). No es una vista de tareas y no es un proyecto: estar aparte dice justo eso. Se
  entra como a cualquier lista —el renglón lleva su chevron, y el encabezado el de vuelta— y
  `⌘5`, detrás de `⌘1..4`, lleva directo.
- **Se lee cuando el apartado está a la vista, y no al abrir el panel.** Contar `~/.claude` cuesta
  más que el presupuesto entero del criterio 1, y no hay ninguna razón para pagarlo al abrir Hoy.
  Es lo contrario de la agenda (§15), que tiene que estar puesta en el instante en que se dibuja
  Hoy porque es ahí donde vive.
- **Ni temporizador ni vigilancia del sistema de archivos**, por lo mismo que §7, §11, §15 y §16.
  Se lee al entrar, y hay un botón para volver a leer. Lo que sí avanza solo es el «hace 3 h 55
  min», que se dibuja del reloj sobre un sello ya leído y no vuelve a tocar el disco.
- La búsqueda no entra aquí. `⌘F` busca tareas (§5), y una sesión no lo es.

---

## 18. La captura rápida

Añadida después de la v1. Es la segunda ventana de la app y la única que se abre sin tocar la
barra de menú: un atajo global la pone en medio de la pantalla, se escribe una tarea y se va. Y
debajo del campo, siempre, lo que hay pendiente (§18.5): apuntar sin ver la lista era apuntar a
ciegas.

Existe por lo mismo que el esquema `riel://` (§14) y donde aquel no llega. El enlace resuelve
el caso de la otra app que ya sabe qué apuntar —un atajo, un lanzador, la hoja de compartir—
pero no el de acordarse de algo a media frase: para eso hay que ir a escribir el enlace a algún
sitio, que es más viaje que el que se quería ahorrar. Y el icono de la barra pide subir el
ratón hasta la esquina, apuntar a un glifo de 22 px y volver. La captura rápida es la misma
gramática con una tecla delante.

Y resuelve además lo que el panel no resolvía bien: **poner los detalles al escribir, no
después.** Antes, una tarea con proyecto, fecha y prioridad era escribirla, abrir su detalle y
elegir tres veces. El parser de §6 ya evitaba eso desde el primer día, pero solo para quien se
supiera la gramática de memoria — y no había en ninguna parte dónde aprenderla. Eso es lo que
hace el menú de comandos.

### 18.1 El menú de comandos

Una barra abre una lista de lo que se puede poner, agrupada por qué pone: cuándo, prioridad,
proyecto, repetición, notas. Se filtra escribiendo, se recorre con las flechas y se acepta con
⏎ o ⇥.

Y **cada renglón enseña a su derecha el literal que va a escribir** —«Alta … !!», «Cada mes …
cada mes»—, en la fuente de datos y un tono por debajo. Eso es lo único que separa un menú que
enseña la gramática de uno que la esconde, y es la decisión entera del apartado: lo que el menú
inserta es texto en el campo, no un estado invisible pegado a la tarea. Quien pulse «Alta»
veinte veces acaba escribiendo `!!` sin abrir nada, y entonces el menú ya hizo su trabajo.

Por eso tampoco hay una segunda gramática. Es el mismo argumento con el que §14 se niega a que
`riel://` tenga un parámetro por campo: mantener dos formas de decir lo mismo cuesta el doble y
la que la persona ya se sabe es la de la app.

Reglas:

- **Filtra por prefijo y por palabra, no difuso.** `/ma` da «Mañana» y «Martes», y eso se puede
  predecir de memoria. La búsqueda de tareas (§5) sí es difusa porque ahí lo buscado puede
  estar escrito de cualquier forma; aquí hay veinte renglones que uno acaba de ver, y un menú
  que reordena por parecido no se aprende nunca. Casa también contra el literal, porque lo que
  a veces se recuerda es el `!!` y no el nombre.
- **La barra tiene que ir suelta**: al principio o detrás de un espacio. Es lo mismo que se le
  pide a las marcas de proyecto, y es lo que deja que una fecha escrita `3/5` no abra nada.
- **`/notas` es el único comando que no escribe en el título.** Abre un segundo campo debajo,
  y por eso solo existe donde ese campo cabe — en esta ventana. En el pie del panel un comando
  que abre algo que no está sería un renglón prometiendo lo que no hay.
- El menú vive **dentro** de la superficie, que crece para hacerle sitio. No es un popover
  encima: lo que flota sobre el vidrio lleva su material, y un segundo material sobre el
  primero es el segundo nivel de blur que §4 prohíbe. Una hairline lo separa del campo y ya.
- **Abierto, ocupa el sitio de la lista**, no se apila debajo de ella. Mientras se elige un
  comando la pregunta es qué poner, no qué hay; y dos listas recorribles una encima de otra
  dejarían sin saber a cuál van las flechas. Al cerrarse, la lista vuelve donde estaba.

### 18.2 La ventana

620 × lo que mida su contenido, centrada a lo ancho de la pantalla donde está el puntero y
anclada al 30% de lo que sobra a lo alto.

- **620 y no los 440 del panel.** Aquí no hay pantalla de listas a la que volver: hay un renglón
  que se lee de una pasada y una lista que se ve entera de un vistazo, y las dos cosas quieren
  ancho. Es también lo que
  hace que los chips del parser quepan en una sola fila.
- **El 30% y no la mitad.** Es lo que hacen Spotlight y cualquier alerta del sistema, y por lo
  mismo: una superficie centrada de verdad se lee como baja, porque el ojo pone el centro
  óptico por encima del geométrico. Deja además sitio por debajo para que los chips y el menú
  crezcan sin que la ventana salte hacia arriba para seguir cabiendo.
- **La pantalla la decide el puntero**, como el panel. Aquí además no hay icono de barra del
  que tirar: el atajo se pulsa mirando cualquiera de las dos pantallas, y la que se está
  mirando es donde está el ratón.
- **El alto lo decide el contenido y la ventana lo sigue.** Sin eso habría que elegir entre un
  alto fijo con vidrio vacío debajo del campo o uno que recorta el menú, y las dos se ven mal
  de la misma forma. **El techo no lo decide el alto**: se calcula contra un alto de referencia
  fijo (`ANCLA`, 300) y no contra el de la ventana, que cambia con lo pendiente. Si dependiera
  de él, una lista de dos tareas y una de ocho abrirían el campo en filas distintas de la
  pantalla; así el borde de arriba cae siempre en el mismo sitio y lo que crece, crece hacia
  abajo.
- **Con el vidrio nuevo lleva `--veil`**, la misma veladura de lectura que el panel (§3.2), de
  borde a borde y con el arco de la ventana. Aquí fue donde nació: en medio de la pantalla la
  captura tiene debajo la ventana que se estaba usando, con su texto, y una lista encima de otro
  texto no se lee. Llevaba la suya, más clara que la del panel; desde la 1.0 es una sola para
  las dos ventanas, porque el panel tenía el mismo problema con un fondo de pantalla con
  textura. Sigue siendo una capa con alfa sobre el material y no un fondo opaco; con «Reducir
  transparencia» la tapa el sólido de §3.9 como a todo lo demás.
- **Es el mismo `RielPanel` que el panel de la barra**, con su vidrio y su excepción de foco:
  se le pide lo mismo —aparecer sobre lo que haya delante, incluida una app en pantalla
  completa, y llevarse el teclado. Lo único que cambia es dónde se coloca y con qué arco: 26
  con el vidrio nuevo y 16 con el heredado, que es la misma proporción que guardan los dos
  radios del panel. 620 px de ancho con el arco de un popover se leen como una barra recortada.
- **Abrirla activa Riel, y no hay forma de que no lo haga.** macOS entrega las teclas a la app
  activa y no a la ventana que esté más arriba: una ventana flotante de una app inactiva se
  dibuja entera, enseña su cursor parpadeando y no recibe una sola letra —lo que se escribe se
  lo queda la app de detrás. Es lo mismo que hacen Spotlight, Alfred y Raycast. `NonactivatingPanel`
  promete lo contrario y no es eso lo que evita: lo que evita es que **un clic** en la ventana
  active la app, que es otra cosa. Lo que sí se puede prometer es lo de después, y por eso hay
  que apuntar quién tenía el teclado antes de pedirlo: al cerrarse la ventana, la activación
  vuelve a quien la tenía. macOS no lo hace por su cuenta —medido: con la ventana ya escondida
  la app de delante seguía siendo Riel, que a esas alturas no tiene ninguna ventana donde poner
  lo que se escriba.
- **Se construye la primera vez que se pide, no al arrancar.** Un segundo `WKWebView` vivo
  desde el primer momento es memoria que el criterio 12 no tiene de dónde sacar, y la mayoría
  de los arranques —los de iniciar sesión— nunca la usan. A partir de ahí se queda: reconstruir
  el webview en cada pulsación metería su arranque entre el atajo y el cursor, que es justo lo
  que esto existe para no tener.
- Se oculta al perder el foco, como el panel, y sin mirar el `KEEP_OPEN` de aquel: son dos
  ventanas y cerrar una no puede cerrar la otra.

### 18.3 Que no se lea como una línea de comandos

Es lo que más fácil sale mal. Un campo ancho sobre vidrio, con barra y arroba, es exactamente
la forma de una terminal, y una app de tareas que parece una terminal la usan tres personas.
Lo que lo separa:

- **La casilla de una fila de tarea a la izquierda**, a escala: 18 px, el mismo grosor de trazo
  y el mismo tono en reposo, y toma el color del proyecto en cuanto el texto lo nombra. Dice
  con el vocabulario que la app ya tiene qué es lo que se está escribiendo. Un prompt diría
  otra cosa.
- **El cuerpo grande**, 21 px, que es la única escala de toda la app por encima del título de
  una fila y existe solo aquí. Con tracking negativo, porque la fuente del sistema se dibuja
  con el suyo pensado para 13 px y a 21 las letras quedan sueltas — macOS lo corrige solo a
  partir de los tamaños de título, y en un webview hay que pedirlo. No es otra tipografía: §3.3
  dice que cualquier cosa que no sea la del sistema delata a la app, y sigue diciéndolo.
- **El renglón de pistas abajo**, con las teclas en la fuente de datos y las palabras en la de
  interfaz. Dice qué hay sin pedir que se pruebe, que es lo contrario de un prompt vacío
  esperando a que aciertes. Las dos marcas van siempre porque son lo que hay que aprender; lo
  de la derecha cambia con lo que ya se puede hacer. Y las teclas sin caja alrededor: macOS
  escribe ⌘ y ⏎ en sus menús sin encerrarlos en nada.
- **El acento de la ventana es el del proyecto en cuanto el texto lo nombra.** La misma regla
  que hace que dentro de un proyecto manden sus colores (§3.1), y aquí «dentro de un proyecto»
  es que se haya escrito. Es también la única confirmación en color de que la marca se entendió.
- **Sin anillo de foco en el campo.** No tiene caja de la que colgarlo y no hay más que un
  sitio donde escribir: señalarlo sería señalar lo único que hay. Lo que sí queda es el cursor,
  del color del acento.

### 18.4 Qué hacen las teclas

Lo mismo que en el pie del panel, salvo lo que de verdad cambia:

```
⏎        agregar y cerrar
⌘⏎       agregar y seguir aquí
⇧⏎       renglón nuevo, dentro de las notas
⇥  ⇧⇥    siguiente lista / la anterior
⌘1..3    Hoy / Próximas / Todas
↑ ↓      con el campo vacío, señalar una tarea
␣        con el campo vacío, completar la señalada — o desmarcarla
⌘O       abrir el panel en la lista que se está mirando
Esc      cerrar el menú, soltar la señalada, limpiar, cerrar la ventana
```

⏎ cierra porque quien la abrió estaba escribiendo en otra app y quiere volver; ⌘⏎ es lo que
deja apuntar tres cosas seguidas sin volver a pulsar el atajo. La escalera de Escape es la del
panel (§4) con dos peldaños más arriba: el menú y la fila señalada.

**⇥ cambia de lista** y no mueve el foco. En un campo de una línea no hay a dónde más llevarlo
—lo único que hay detrás son las pestañas— y llegar hasta ellas para pulsarlas es más viaje que
cambiar de lista directamente. ⌘1..3 es la misma numeración que ⌘1..4 en el panel (§5), con las
tres primeras.

**Las flechas y el espacio, y solo con el campo vacío.** Ahí el espacio no escribe nada —un
título se recorta antes de guardarse— así que la tecla está libre, y es la de la casilla en
todas las listas del sistema. Con algo escrito las flechas vuelven a ser del campo y el espacio
vuelve a ser un espacio, que es lo que tiene que ser: lo que se está haciendo es escribir.

### 18.5 Lo pendiente, siempre debajo

Debajo del campo está la lista, sin pedirla: tres pestañas —Hoy, Próximas, Todas— con su conteo,
y las tareas de la elegida. Hoy es lo vencido y lo de hoy; Próximas, lo que tiene fecha más
adelante, por fecha; Todas, todo lo pendiente. Siempre raíces, nunca subtareas.

Lo que había antes era Hoy detrás del espacio, seis filas de solo lectura que escribir cerraba.
Era la respuesta correcta a una pregunta demasiado pequeña. La ventana se abre para apuntar lo
que se acaba de recordar, y lo primero que se quiere saber antes de apuntarlo es si ya estaba,
y dónde: «¿ya lo tenía para el viernes?» es una pregunta de Próximas, y «¿lo apunté alguna vez?»
una de Todas. Escondida detrás de una tecla que nadie sabía que existía, la lista no la
encontraba nadie; y sin poder completar desde ahí, verla era ver trabajo hecho que seguía
pendiente sin poder quitarlo — que es justo lo que hace que se deje de mirar una lista.

Reglas:

- **Se ve sin pedirla, y mientras se escribe también.** Escribir no es lo contrario de mirar:
  es mirando cuando se descubre que lo que se iba a apuntar ya estaba. Los chips del parser
  caben encima, y la ventana crece para ellos.
- **Las pestañas son un segmentado**, la misma pista con el elegido levantado de Ajustes (§8).
  El conteo va al lado del nombre en la fuente de datos, y una pestaña vacía no enseña un cero.
  Al cerrarse la ventana vuelve a Hoy: es lo que se mira casi siempre, y una ventana que abre
  donde quedó hace tres días abre en un azar.
- **Es una fila de tarea, en pequeño**: casilla, la prioridad delante del título, y a la derecha
  el punto de proyecto, el `↻` y la fecha, con los mismos colores y la misma gramática que en el
  panel (§3.5). El título en un renglón y no partido como allí: ocho filas de alto fijo son lo
  que deja saber cuánto mide la ventana antes de pintarla, y lo que no quepa está entero un ⌘O
  más allá. Sin manija ni `⋯`:
  desde aquí no se reordena ni se edita, y una fila que promete gestos que no tiene engaña.
- **Completar es completar**, con todo lo de §3.6: la casilla se llena, el título se tacha, la
  fila espera sus 3 segundos —en los que otro clic lo deshace todo, regla recurrente incluida
  (§12)— y luego se va. Con el ratón o con ␣ sobre la señalada. Es el gesto que justifica tener
  la lista aquí: ver lo que ya se hizo y no poder quitarlo es ruido.
- **Ocho filas, y luego se desplaza.** Ocho es lo que cabe sin que la ventana llegue a la mitad
  de la pantalla; el resto se alcanza con la rueda o con las flechas, que llevan la señalada a
  la vista.
- **La señalada es del teclado, no del ratón.** El hover pinta su veladura como en cualquier
  lista, pero solo ↑↓ deciden a qué fila va el espacio. Si el puntero también señalara, el
  espacio completaría lo que quedó debajo del ratón por casualidad.
- **«Abrir en el panel» y ⌘O** llevan a la misma lista en el panel, para todo lo que aquí no se
  hace: editar, mover, arrastrar. Cierran esta ventana: son dos sitios para la misma lista y
  verlos a la vez no sirve de nada.
- **⌘⏎ enseña dónde cayó la que se acaba de escribir.** Si la tarea nueva es de mañana, la lista
  se va a Próximas y la fila entra con un fundido. Sin eso, escribir tres seguidas y no verlas
  aparecer en ninguna parte es preguntarse si se guardaron.
- **Los estados vacíos son los de §3.7**, sin el botón: el campo donde se agrega está justo
  encima.

### 18.6 Lo que no hereda, y lo que no pide

- **Nada se hereda de ninguna vista**, por lo mismo que un `riel://` (§14): la ventana se abre
  con el panel cerrado, y heredar de la vista que quedó abierta hace tres días es heredar de un
  azar. Lo único que la tarea lleva sin que el texto lo diga es la fecha de omisión de §6, y
  los chips son lo que dice, antes de guardar, a dónde va: por eso esa fecha sale ahí como un
  chip tácito `hoy`, que al pulsarlo escribe `sin fecha`.
- **El permiso de avisos no se pide desde aquí**, aunque la tarea traiga hora, exactamente por
  lo que dice §14: el diálogo del sistema saldría sin panel delante y sin que nadie lo haya
  provocado. Se pedirá la próxima vez que se ponga una hora a mano.
- **Lo que cambia aquí se le dice al panel por un evento**, no se espera a que alguien lo abra:
  la tarea creada, y también la completada y la desmarcada. El panel sigue vivo con la ventana
  escondida, así que se entera en el momento: es lo que hace que la tarea ya esté ahí y ya
  programada si trae hora, y que una completada aquí no siga sonando a su hora. Completar
  además empuja la casilla a Recordatorios (§16), igual que en el panel.
- **Y el texto que no se pudo guardar no se borra.** Vaciar el campo antes de que conteste la
  base se siente más rápido, pero si la escritura falla se lleva por delante lo que la persona
  escribió.

### 18.7 El atajo

`tauri-plugin-global-shortcut`, con ⌥Espacio de fábrica.

- **Puesto de fábrica y no en blanco.** Un atajo global que hay que ir a configurar antes de
  que exista no lo encuentra nadie, y entonces esta ventana es una que no se puede abrir.
  ⌥Espacio está libre en macOS —⌘Espacio es Spotlight— y quitarlo es un clic.
- **Pide al menos un modificador.** Un atajo global sin modificador se queda con esa tecla en
  todas las apps de la máquina, incluida la que se esté usando para escribir.
- **La preferencia vive en `localStorage`**, con la vista de arranque y el editor (§13): es del
  equipo y no de la lista, y perderla no borra ninguna tarea. Rust no la puede leer, así que se
  la pasa el webview al arrancar y cada vez que cambia. Con la app recién instalada no hay nada
  registrado hasta que la página del panel corre, que es lo mismo que ya pasa con el glifo de
  la barra.
- **Un atajo que ya usa otra app se dice y no se pone.** Es el único fallo que quien lo pulsó
  puede arreglar, así que es el único que se enseña: «Ese atajo ya lo usa otra app. Prueba con
  otro.» El anterior se queda puesto.
- El plugin **no** aparece en ninguna capacidad: no se invoca desde JavaScript. Lo que cruza el
  puente es la preferencia, y quien registra es Rust.

**Y elegirlo no se hace a ciegas.** Un atajo global que ya usa otra cosa casi nunca falla al
ponerse: se pone, y luego no pasa nada al pulsarlo, porque quien llegó antes se lo queda.
Enterarse así es enterarse tarde y sin nada alrededor que lo explique. Dos preguntas, y ninguna
sale de esta máquina:

- **Lo del sistema tiene nombre.** Sale de `com.apple.symbolichotkeys`, que es donde macOS
  guarda las funciones rápidas del teclado, leído por `defaults` y no del archivo —quien manda
  sobre las preferencias es `cfprefsd`, y el archivo puede llevar minutos sin el último cambio.
  De la configuración de verdad y no de una tabla nuestra: a quien haya movido Spotlight a
  ⌥Espacio hay que decírselo. Lo que sí sale de una tabla es cómo se llama cada función, porque
  el plist solo guarda un número, y esa tabla es corta a propósito: lo que no está nombrado se
  dice «el sistema», que sigue siendo verdad. **El aviso nunca se inventa; como mucho no da
  nombres.**
- **Lo de otras apps solo se sabe pidiéndolo.** No hay registro público de quién tiene qué, así
  que la única forma es intentar registrarlo y soltarlo enseguida. Por eso de esas lo único que
  se puede decir es que la combinación está cogida, nunca por quién — y por eso no se convierten
  en un aviso: se caen de las sugerencias, que es donde no hace falta nombrar a nadie.

Las **sugerencias** son tres combinaciones libres, escritas en la fuente de datos como el propio
control, y pulsarlas lo pone. Salen en los dos momentos en que hay que pensar una —grabando y
cuando la puesta choca— y en ningún otro, como la nota de ⌫ y ⎋: un renglón permanente debajo de
un control que se usa una vez en la vida gasta el alto del popover en algo que ya se sabe. La
que ya está puesta no se ofrece.

Y **el aviso no bloquea nada**, igual que el del hex de un proyecto (§3.2): dice qué pasa —«⌘[
ya lo usa el sistema: macOS se queda con él»— y deja la decisión donde estaba.

---

## 19. El horizonte de la lista

Añadido después de la v1, y es lo que arregla el ruido que trajeron las tareas recurrentes
(§12). Una regla no guarda el año por delante: la vuelta siguiente nace al completar la de
ahora, y nace *ya*. Pagar los impuestos el 10 de septiembre deja «17 de octubre» en la lista
ese mismo día, y de ahí en adelante el mes que viene está delante todo el mes.

En Hoy y en Próximas eso no molesta —la primera no la enseña y a la segunda se entra a
propósito a ver lo que viene— pero Todas es donde hay que mirar, porque es la única vista donde
vive lo que todavía no tiene fecha. Y ahí la fila de octubre se lee cada vez, no se puede hacer
nada con ella, y sube el ruido de fondo hasta que la lista deja de contestar lo que se le
pregunta.

**No se filtra: se pliega.** Lo que pasa del horizonte se junta al final bajo un encabezado que
lo cuenta —«Más adelante 7»— y un clic lo abre. Esconder tareas de la vista que se llama
«Todas» sería mentirle al nombre; una lista de tareas solo sirve mientras se pueda creer que
está entera.

Reglas:

- **Todas y las vistas de proyecto, y ninguna más.** Son las dos que traen la lista completa de
  una vez. Próximas se queda entera, porque plegarle lo de más adelante sería quitarle lo único
  que enseña; en Hoy no hay nada que plegar; en Completadas el orden lo da la fecha en que se
  terminó cada tarea y no la de vencimiento, así que un horizonte de futuro no aplica.
- **Lo que no tiene fecha nunca se pliega.** No está «más adelante», está sin decidir — y es
  justo lo que se viene a ver a Todas.
- **Fin de mes de fábrica**, con 30 días, 90 días y todo detrás. La preferencia vive en Ajustes
  y en `localStorage` con la vista de arranque (§8): es de la máquina, no de la lista,
  y perderla no borra nada. El mes y no los treinta días aunque midan casi lo mismo: la
  frontera del mes ya se tiene en la cabeza y se queda quieta, mientras que «30 días» el 25 de
  septiembre alcanza al 25 de octubre y vuelve a colar la vuelta siguiente de lo mensual, que es
  exactamente el ruido del que esto viene a librar.
- **Plegado de fábrica, y se vuelve a plegar al cambiar de vista.** No es un estado que
  persista: lo que el grupo existe para hacer es que la lista arranque sin lo del mes que
  viene, y una vista que recuerda que la abriste hace media hora no arranca así.
- **Si no queda nada de este lado, no se pliega nada.** Un grupo que se lleva todas las filas
  dejaría la vista en blanco diciendo «No hay nada pendiente», que es mentira. Sin nada que
  separar, la lista se enseña entera y el encabezado no sale.
- **El encabezado va dentro de la misma lista**, no entre dos listas: una fila se sigue pudiendo
  arrastrar de un lado al otro del corte, y dos `ul` separadas lo harían imposible. Del mismo
  peso y el mismo cuerpo que «Agenda» o «Tareas» en Hoy (§3.3), porque nombra un grupo igual
  que ellos; lo único que lo separa es que se pulsa, y eso lo dice el triángulo que gira. El conteo va pegado
  al nombre y no contra el borde derecho: no es una columna que se compare con nada, es cuánto
  hay ahí dentro, y sin él un grupo plegado no dice si esconde una tarea o cuarenta.
- **Lo plegado no está en el recorrido de ↑↓**, porque no está pintado. Nada que no se vea puede
  tener el foco.
- **La búsqueda no lleva horizonte.** `⌘F` mira todo (§5) — es la salida de emergencia de «sé
  que la escribí y no sé dónde la puse», y esconderle a quien busca lo que cae en diciembre es
  justo lo contrario de eso.
- **Los conteos de la pantalla de listas tampoco.** Lo que dice un proyecto al lado de su nombre es cuántas
  pendientes tiene, no cuántas caben en este mes: un conteo que no cuadra con lo que se ve al
  entrar es peor que uno grande.

---

## 20. Desinstalar

Añadido después de la v1. En macOS una app se quita arrastrándola a la papelera, y eso está
bien: no hace falta un desinstalador para borrar un programa. Lo que hace falta es para lo que
la papelera no alcanza.

Porque de lo que Riel deja escrito fuera de su paquete hay una pieza que no se queda quieta:
**el registro de `launchd` del arranque al iniciar sesión (§8)**. Es un plist en
`~/Library/LaunchAgents` con la ruta absoluta del ejecutable de dentro del paquete, así que con
el paquete en la papelera `launchd` sigue intentando abrir un binario que ya no existe, en cada
sesión, para siempre y sin decirlo. Es el único rastro que sigue *haciendo* algo, y es el único
que solo Riel puede quitar: de fuera hay que saber que existe y dónde vive.

Lo demás —la caché, el almacén del webview, las preferencias de ventana que macOS guarda por su
cuenta a nombre del identificador— no molesta a nadie, pero ya que se pregunta se pregunta una
vez.

Reglas:

- **Riel no se borra a sí misma.** Una app que se manda sola a la papelera mientras corre es una
  promesa que se rompe en cuanto algo falla a mitad, y el gesto de quitar una app en macOS es
  arrastrarla. Lo que sí hace es dejar el paquete **señalado en el Finder** al salir, que es
  donde se termina el gesto.
- **Dos modos, como importar (§8)**, y por lo mismo: hacen cosas incomparables y elegir sin leer
  qué se lleva cada uno es elegir a ciegas. «Conservar» quita lo que Riel dejó puesto y deja la
  carpeta de datos donde está —volver a instalarla la encuentra—; «Borrarlo todo» se lleva
  además las tareas y las copias de `Backups/`.
- **Borrarlo todo pide un segundo sí, con la cifra delante**, exactamente como reemplazar al
  importar: son las dos acciones de la app que se llevan por delante todo lo que hay. Y **no lo
  pide cuando no hay nada que perder** — una confirmación que sale siempre se aprende a pulsar
  sin leerla.
- **Y lleva el export al lado**, solo en ese modo. Es lo que convierte «esto no se puede
  deshacer» en una decisión reversible, que es el mismo argumento por el que importar va pegado
  a exportar.
- **El renglón de `launchd` se dice entero, y solo cuando es verdad.** Con el arranque apagado no
  hay nada que explicar; con él puesto es la razón por la que el botón existe.
- **Lo que no se puede hacer en caliente se hace desde fuera.** El registro de `launchd` se quita
  con la API del propio plugin, que es suyo. El resto no: `~/Library/WebKit/<id>` está abierto
  bajo un `WKWebView` vivo, y las preferencias no las manda el archivo sino `cfprefsd`, que tiene
  su copia en memoria y la vuelve a escribir al salir la app —borrar el plist en caliente lo
  resucita medio segundo después—. Así que lo hace el mismo `sh` huérfano que pide el relevo tras
  actualizar (§11), y por las mismas razones: espera a ver morir este proceso y corre en grupo
  propio, o `launchd` se lo llevaría por delante cuando el arranque al iniciar sesión está puesto.
- **Las rutas las calcula Rust, nunca un comodín.** Al guion llegan una por una como argumentos,
  así que una ruta con una comilla dentro no puede acabar siendo parte del guion. Una
  desinstalación es el peor sitio posible para que un `rm -rf` se coma algo por un patrón que
  casó de más.
- **El renglón vive en el grupo de la versión** (§8), junto a actualizar y a salir: las tres son
  lo que se le hace a la app misma. Con puntos suspensivos, porque al pulsarlo no pasa nada
  todavía. La hoja ocupa el área de contenido, como la importación y por lo mismo.
- Y **nada de una lista de rastros con sus tamaños.** Todo junto no llega al medio mega; enseñar
  un desglose de eso sería dibujar un dato que no cambia ninguna decisión (§3.11). Lo que sí se
  dice es cuántas tareas hay, que es de lo que va la única pregunta que se hace aquí.

---

## 21. Mover de día

Añadido después de la v1. Lo que más se le hace a una tarea después de escribirla no es
completarla: es decir que hoy no. Y eso pedía abrir el detalle, desplegar el selector de fecha,
elegir y volver — cuatro gestos para la decisión más repetida del día, que es justo la que se
deja de tomar cuando cuesta. Lo que pasa entonces se ve en Hoy: una columna de fechas en rojo que
ya nadie lee.

Dos atajos, y ninguno es una gramática nueva:

- **«Para cuándo» en el menú del `⋯`**, entre «Ver detalle» y la prioridad: Hoy, Mañana, Lunes y
  Sin fecha, como un segmentado —la misma pista que las preferencias de Ajustes (§8)— con el día
  puesto levantado. Cuatro y no más: son los que se eligen sin pensar, y cualquier otro día pide
  mirar un calendario, que está en el detalle. El lunes es el siguiente que no sea mañana —un
  domingo, «Lunes» y «Mañana» serían el mismo botón dos veces— y el día exacto va en el tooltip.
- **«Pasar a hoy» en el encabezado de Hoy**, solo cuando hay vencidas de días anteriores. Un botón
  de texto en el acento, en el renglón de debajo del título (§3.4) y al otro extremo del día que
  ese renglón nombra, como el «Borrar» de un grupo del Centro de notificaciones. Las de hoy con la hora ya pasada no cuentan: también están en
  rojo, pero pasarlas a hoy no les cambiaría nada. Buscando no sale, porque lo que se ve es la
  consulta y no Hoy.

Reglas:

- **La hora se conserva mientras siga por delante.** Pasar a hoy lo de ayer a las 9:00 cuando ya
  son las 14:00 lo dejaría vencido otra vez, en rojo, en la lista que se quería limpiar. La hora
  que ya pasó se cae y la tarea queda para el día.
- **Va a la pila de ⌘Z, como una sola acción.** No borra nada, pero pisa algo que no está escrito
  en ningún otro sitio —qué día tenía cada una— y de un clic pueden ser doce. Deshacer devuelve
  fecha, hora y regla de cada una.
- **«Sin fecha» se lleva la regla**, porque sin fecha no hay desde dónde contar (§12), y el
  tooltip lo dice en una tarea que se repite. Mover de día una recurrente, en cambio, solo mueve
  esta vuelta: la regla sigue, y la siguiente se cuenta desde la fecha nueva.
- **Ni un renglón de «Mañana» en cada fila, ni un gesto de deslizar.** Lo primero rompe la fila en
  reposo que es solo texto (§3.5); lo segundo es un gesto de pantalla táctil, y con un trackpad se
  confunde con el desplazamiento de la lista.

---

## 22. El logo de un proyecto

Añadido en la 1.1. Un proyecto se reconocía por su color y su inicial, y con ocho colores curados
dos proyectos acaban compartiendo uno. Casi todos los proyectos que tienen carpeta (§13) tienen
ya un icono dentro de ella, y es lo que de verdad los distingue.

```sql
ALTER TABLE projects ADD COLUMN logo TEXT;   -- data URL PNG, 64 px de lado como mucho
```

Reglas:

- **Se guarda la imagen, no la ruta.** Reducida a 64 px y como data URL, dentro de la fila: así
  viaja con el export (§8) y no se rompe cuando la carpeta se mueve, que es justo lo que §13
  dice que pasa con las rutas. A ese tamaño son unos pocos KB por proyecto.
- **Se señala, no se teclea**, igual que la carpeta: el panel del sistema, o «Usar el icono de la
  carpeta» cuando el proyecto tiene una y dentro hay un icono en alguno de los sitios de siempre.
- **La reducción la hace `sips`, desde Rust.** Es del sistema, y evita meter un decodificador de
  imágenes en el binario para una operación que se hace una vez por proyecto.
- **Donde hay logo sustituye al punto o a la inicial; el color se queda.** El color sigue siendo
  el acento dentro del proyecto (§3.1) y el punto de las filas: el logo nombra, el color tiñe.
- El import lo acepta opcional y lo rechaza si no es una imagen o pasa de 200 KB.
