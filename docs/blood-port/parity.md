# Port de NF a Blood: paridad con la 0.7.1

Referencia: `main` en `4693351` (0.7.1). Blood `v0.0.19`, fuentes leídas en `d37052e`.
Cómo se porta: [porting.md](porting.md).

## Checklist

El detalle está en cinco ficheros, uno por área, para que varios subagentes puedan marcar a la vez.
Un punto se marca cuando el comportamiento está portado **y** lo comprueba un test o una comparación
con la versión TS. Las cifras son casillas marcadas / totales. Un punto que no
se marca lleva al lado «no aplica» o «sin marcar», con el motivo.

| Área | Fichero | Casillas |
|---|---|---|
| Store, dominio, intentos y coordinación | [parity/store.md](parity/store.md) | 677 / 687. 7 no aplican y 3 siguen sin marcar |
| CLI `nf` | [parity/cli.md](parity/cli.md) | 409 / 424. 11 no aplican y 4 siguen sin marcar |
| T3, consumo, política, git y sistema | [parity/integrations.md](parity/integrations.md) | 543 / 555. Otras 10 no aplican |
| Servidor del tablero | [parity/server.md](parity/server.md) | 498 / 528. Otras 23 no aplican |
| UI del tablero | [parity/ui.md](parity/ui.md) | 266 / 358. Otras 58 no aplican |
| Skills, npm y CI | esta página | 8 / 12 |

Algunas reglas salen en más de una lista, así que los totales no se pueden sumar como trabajo distinto.

### Skills, npm y CI

- [x] Las cinco skills `nf-*` siguen igual: `nf-autoconfigure`, `nf-direct`, `nf-meta`, `nf-review`, `nf-worker` (`skills/`)
- [x] `nf skills link` las enlaza en `~/.agents/skills` y `~/.claude/skills`
- [x] El paquete lleva `model-traits.yaml`, la página del tablero, las skills y los avisos dentro de `nf.exe` (`blood/pack/pack.py`), y al lado `LICENSE`, `THIRD-PARTY-NOTICES.md` y `README.md` (`packages/nf/scripts/build.mjs`)
- [x] `npm i -g @p.otero/nf-stack` deja `nf` en el `PATH`, también con el tablero en marcha, que pasa solo a la versión nueva
- [x] La instalación limpia pasa las comprobaciones de `packages/nf/scripts/clean-install.mjs`
- [x] `sharp` deja de ser dependencia
- [x] Desde un checkout, un solo comando compila, enlaza `nf` y ejecuta `nf setup` (`bun run setup`, `scripts/setup.mjs`)
- [ ] CI comprueba y pasa los tests en Linux (`.github/workflows/ci.yml`)
- [ ] La etiqueta de la release coincide con la versión publicada (`.github/workflows/release.yml`)
- [ ] La publicación en npm conserva la procedencia (`--provenance`)
- [x] Avisos de terceros actualizados: sin React ni UI SDK; con Blood y las fuentes Geist
- [ ] README, `docs/` y CHANGELOG cuentan los requisitos nuevos: Windows de 64 bits, sin Node ni Bun

## Decisiones

| Decisión | De quién |
|---|---|
| Todo en Blood, front incluido. El front de React ya construido no se empaqueta | Pablo |
| Se reparte entre varios subagentes Opus y se mide el tiempo real. Sin fecha límite | Pablo |
| Si SQLite no se puede usar en Windows, el port se aplaza | Pablo |
| El alcance es la paridad con la 0.7.1. La revisión guiada y la app nativa van aparte | Pablo |
| El tablero estrena diseño antes del port: barra lateral y barra superior de Eskais UI (`Shell`). La versión de Blood sale ya así | Pablo |
| La referencia visual es el tablero de React de esta rama con ese diseño, no el de la 0.7.1. Es solo referencia y no se empaqueta | Propuesta del port |
| El front va con `pkg/ui`, la interfaz de Blood, no con HTML propio ni con un lienzo dibujado a mano (2026-12-23). La misma vista sirve en una ventana nativa y en el navegador (`ui.web`) | Pablo |
| La paridad del front es de contenido, comportamiento y aspecto. El HTML y el CSS del tablero de React ya no se copian | Consecuencia de lo anterior |
| El detalle de una tarea pasa de diálogo a pantalla propia, pero después de migrar | Pablo |
| El store se escribe contra `sql.Db`: `winsqlite3` en Windows, `bsqlite` en macOS y Linux | Propuesta del port |
| Las rarezas actuales se conservan, aunque parezcan errores, y se anotan | Propuesta del port |
| El aspecto de Tasks en Blood queda aprobado (2026-12-23) | Pablo |
| Radio y densidad son tokens, como en Eskais UI. Appearance gana una opción para las esquinas | Pablo pidió conservar los tokens |
| El navegador lleva una capa de texto real para seleccionar, copiar y buscar: T3 Code abre NF en su navegador | Coordinador |

## Después de la paridad: git local

Pablo quiere que NF sirva también como aplicación local de git, tareas y revisiones, para dejar
herramientas como GitKraken (2026-12-23). No entra en la paridad con la 0.7.1. Se tiene en cuenta así:

- El tablero de hoy solo lee: repos, ramas, worktrees, historia con grafo, commits y cambios sin confirmar.
- Las lecturas se hacen ya en el proceso (ver «Lecturas de git» en [porting.md](porting.md)). Las escrituras irían con
  el `git` instalado, que NF ya exige. `pkg/git` de Blood es solo de lectura.
- En el port, las órdenes de git pasan por un único servicio, para añadir ahí las escrituras después.

## Huecos de Blood

Lo que Blood no puede hacer, o no igual. «Leído» sale de su código o su documentación; «probado», de
ejecutarlo aquí.

| # | Hueco | Efecto en NF | Qué se hace | Estado |
|---|---|---|---|---|
| 1 | `bsqlite` no comparte en Windows una base WAL abierta por otro proceso (`pkg/bsqlite/storage/snapshot_guard.blood:499`) | `nf.db` la usan a la vez el tablero y los comandos, y la base de T3 se lee mientras T3 la usa | Enlazar `winsqlite3.dll`, el SQLite que trae Windows. Es una biblioteca en C. Pedido en [#1423](https://github.com/anomalyco/blood/issues/1423) | Probado. 370 procesos de Blood escribiendo, de cuatro en cuatro, con el tablero, la CLI y otro proceso usando la base a la vez: 9326 filas de 9326, sin errores e integridad correcta |
| 2 | No hay binario de Blood para Windows ([#187](https://github.com/anomalyco/blood/issues/187)) | Hay que compilar el compilador | Usar el que ya se compiló aquí el 2026-12-23 en otro proyecto (`blood 0.0.19`) | Resuelto en esta máquina |
| 3 | En el navegador, `pkg/ui` necesita JavaScript para arrancar y pinta en un lienzo. Los controles y los campos llevan HTML por encima, pero el resto del texto no es HTML | Seleccionar y copiar texto, buscar en la página, contraste alto e impresión | Usar `ui.web` y su JavaScript. Medir su tamaño y probar cada efecto | Leído |
| 4 | `bsqlite` no admite subconsultas correlacionadas generales | Doce sentencias del store, solo en macOS y Linux | Reescribirlas como `JOIN` o bucle, con el mismo resultado | Leído |
| 5 | No hay equivalente a `Intl` ni a `localeCompare` en lo revisado | Fechas, plurales y orden alfabético | En el navegador, `Intl` a través del cargador. En la CLI, reglas propias | Leído |
| 6 | `pkg/syntax` no es lezer, y no tiene CSS, HTML ni Markdown | Colores del código en los diffs: TypeScript y JavaScript coinciden en el 97 % de los caracteres; JSON, en todos; CSS, HTML y Markdown, en casi todos | `nf.view` tiene sus propios lectores de CSS, HTML y Markdown | Resuelto |
| 7 | `pkg/image` no aplica la rotación EXIF, y su JPEG no sale igual byte a byte que el de `sharp` | Miniaturas de las capturas | Leer la orientación aparte y aceptar igualdad visual, no de bytes | Leído |
| 8 | TLS en alfa temprana y sin auditar, según Blood. Solo TLS 1.3, IPv4 y respuestas de hasta 8 MiB | Precios de OpenRouter, que se piden por HTTPS | Usarlo solo para ese catálogo público. Nunca con credenciales | Probado: verifica el certificado y lee los 394 modelos |
| 9 | `pkg/yaml` descarta los comentarios y no da la posición de cada nodo (`pkg/yaml/parse/state.blood:135`) | `nf policy apply` conserva los de `policy.yaml` | `yaml_spans.blood` edita el texto por tramos. Un fichero que no se puede editar sin riesgo da `policy_not_editable` y no se toca | Probado |
| 10 | Un `package.lock` escrito en Windows se rechaza en Linux ([#633](https://github.com/anomalyco/blood/issues/633)) | CI en Linux | Generarlo en Linux | Leído |
| 11 | Desde una ruta de carpeta larga, `blood build` y `blood test` fallan en Windows con `emit: I/O errno 2` | Tests y compilación en carpetas profundas | Trabajar desde una ruta corta. [#142](https://github.com/anomalyco/blood/issues/142) figura como cerrado después de la 0.0.19 | Probado |
| 12 | Un paquete que solo pasa una capa con FFI de otro debe declarar también `ffi` | `nf.store` lo declara con la lista de símbolos vacía | Ninguna. No enlaza nada | Probado |
| 13 | Un `Vec` local se libera tras su último uso, aunque C conserve su puntero ([#717](https://github.com/anomalyco/blood/issues/717)) | Ninguno: `nf.sqlite` ya pide a SQLite que copie el texto durante la llamada (`SQLITE_TRANSIENT`) | Mantener esa regla en cualquier FFI nuevo | Comprobado en el código |
| 14 | `std` no convierte fechas a la zona local, aunque sí da su diferencia horaria (`std.sys.Clock.zone_offset`) | Fechas sin zona en `nf route block --reset-at` y en `tasks.json` importados | `nf.usage.instant_ms` lee la fecha y aplica esa diferencia. Las formas sueltas como `Jan 2 2026` no se aceptan, y antes de 1996 puede variar | Resuelto. 35.976 fechas iguales a Node |
| 15 | `std` no tiene el orden de `Intl.Collator` por idioma | En este PC Node ordena con `es-ES`, que coloca la `ñ` de otra forma | Orden raíz fijo, igual en todas las máquinas | Probado |
| 16 | No se puede incluir un fichero dentro del programa | Fuentes, `model-traits.yaml` y skills | Viajan comprimidos al final del ejecutable (`nf.packed`, `blood/pack/pack.py`). En un checkout se leen del checkout | Resuelto |
| 17 | `ld_flags` no deja crear un `.exe` sin consola ([#353](https://github.com/anomalyco/blood/issues/353)) | La ventana de NF abriría una consola | `blood/pack/pack.py` añade `consoleAllocationPolicy` al manifiesto: `nf.exe` sigue siendo de consola, y con el ratón se abre sin ella (Windows 11 24H2; antes, la suelta al arrancar) | Resuelto |
| 18 | `pkg/http` fija el máximo de cabeceras en 8 KiB y 32 líneas, sin ajuste | El servidor TS admite 16 KiB. Las cookies de `localhost` se comparten entre puertos: con muchas, el tablero respondería 431 | Se conserva `localhost`, como la TS. Caben unos 7,5 KB de cookies; con más, responde 431 y sirve abrir `http://127.0.0.1:<puerto>/`, que no recibe las cookies de `localhost` | Aceptado |
| 19 | `pkg/http` contesta en texto plano y sin las cabeceras del tablero a peticiones mal formadas | Rutas con `%2F` o `\\`, sin `Host` o con cuerpos troceados de más de 64 KiB. Se rechazan igual, con otro texto o código | Aceptar la diferencia | Probado |
| 20 | Un fallo interno de Blood en un proceso sin consola no se escribe en ningún sitio | `serve.log` no guardaría la causa de una caída | La salida de errores del servidor va a `serve.log`: queda el fallo, su fichero, su línea y la pila. Sin la hora ni la línea `pid N crashed` de la TS | Resuelto |
| 21 | `ui.web` pinta el texto en un lienzo | En el navegador no se puede seleccionar, copiar ni buscar texto, y un lector de pantalla solo ve botones y campos | Blood da a la página cada texto con su orden e identidad, y `blood/web/page/text.js` pone texto HTML transparente encima. En la ventana nativa sigue sin haber selección con el ratón: Ctrl+C copia el texto bajo el puntero y Ctrl+Mayús+C amplía | Resuelto en el navegador |
| 22 | `ui.web` solo pinta rectángulos y texto: ni líneas, ni triángulos, ni imágenes | Gráficas, grafo de commits y capturas adjuntas en el navegador | `blood/web/page/shapes.js` pinta trazos, triángulos e imágenes. Las vistas usan `nf.page.drawing` | Resuelto |
| 23 | El anfitrión de `ui.web` no pasa atajos con Ctrl, flechas, Inicio, Fin ni desplazamiento táctil | Teclado y móvil | `blood/web/window.js` los reenvía, y `build.mjs` corrige cuatro ficheros JavaScript de Blood. Se para con un error si cambian | Probado |
| 24 | `ui.web` no atiende al alto contraste ni a la impresión | Accesibilidad e impresión en el navegador | Alto contraste y colores forzados, en `contrast.js`. Al imprimir, `print.js` pinta el texto de los campos vacíos. La página no se parte | Resuelto en parte |
| 25 | En Windows, `pkg/ui` no informa del tema claro u oscuro del sistema | «System» siempre sale claro en la ventana nativa | La ventana lee el registro de Windows por FFI cuando Windows avisa de un cambio, y una vez cada 5 s por si no avisó | Resuelto |
| 26 | `pkg/ui` solo carga fuentes nativas desde un fichero | El ejecutable necesita sus fuentes al lado, o escribirlas en una carpeta al arrancar | El ejecutable lleva las fuentes y las escribe en `%LOCALAPPDATA%\nf-stack\fonts` | Resuelto |
| 27 | El efecto de cristal solo existe en macOS | La opción «Liquid» de Appearance no está | Quitarla en Windows y en el navegador | Leído |
| 28 | `Fs.symlink` no funciona en Windows (`std/os/fd/paths.blood:150`) | `nf skills link` | Crear las uniones con `cmd /c mklink /J` | Probado |
| 29 | Una función que se llama a sí misma dentro de un bloque pasa `check`, pero puede fallar al compilar (`bad_callback`, `malformed`) | Ninguno | Usar un bucle o sacar la recursión del bloque. Compilar siempre, no solo `check` | Probado el primer error |
| 30 | `bsqlite` no tiene `data_version`, rechaza uniones grandes y escribe despacio | macOS y Linux: el tablero no notaría cambios de otro proceso y registrar un coordinador tardaría más de 1 s | Por decidir antes de dar soporte a esos sistemas. En Windows no afecta: se usa `winsqlite3` | Probado |
| 31 | Sin `Intl`, el front no sabe el idioma del navegador | Las fechas de los commits y el orden salen siempre con reglas inglesas. La TS usa ahí el idioma del navegador | Aceptarlo: el resto del tablero ya está en inglés | Probado |
| 32 | Un código de salida mayor que 255 se recorta a un byte (`std.sys.Exit` es `u8`) | Solo el texto `t3 exited with N`, si T3 no explica el fallo | Aceptarlo | Probado |
| 33 | La ventana de Windows dibuja hasta 4.096 cajas y 32.768 letras, y quita el resto sin avisar | Un tablero con unas 170 tarjetas las pasaba | Se dibuja solo lo visible. Una ventana de más de unos 14.000 px de alto avisa en Backlog de que no cabe todo | Resuelto |
| 34 | `pkg/ui` no desplaza la vista hasta un control con el foco que queda fuera, ni deja mover un área desde el programa | Teclado: no se llegaba a las tarjetas de más abajo | `nf.page.place` mueve nuestras vistas | Resuelto |
| 35 | `pkg/ui` no tiene papeles de accesibilidad para tablas, filas, pestañas ni orden ([#352](https://github.com/anomalyco/blood/issues/352)) | Un lector de pantalla no anuncia la tabla como tabla | En el navegador, por ver con la capa de texto | Probado |
| 36 | `pkg/ui` ignora el botón derecho en Windows | Menús del botón derecho en la ventana. En el navegador sale el del navegador | Por ver. Los enlaces, que tampoco abre, los abren nuestros dos anfitriones | Resuelto en parte |
| 37 | La ventana nativa mezcla los colores translúcidos en luz lineal; el navegador, en sRGB | Fondos de diálogos, sombras y áreas de gráficas de distinta fuerza | El tema mezcla los colores antes. En el negro corrige la opacidad (`State.linear`). En oscuro el fondo de los diálogos queda algo distinto | Resuelto |
| 38 | `pkg/image` rechaza un PNG con la suma de comprobación mal o con datos detrás del final | Miniaturas de capturas dañadas | Los datos de detrás se cortan antes. Un PNG dañado se ve sin miniatura | Resuelto en parte |
| 39 | Pasar a Windows un `Option` de una estructura transparente manda un valor equivocado | Ninguno | Usar `u64` | Probado |
| 40 | `pkg/ui` no tiene papeles de accesibilidad de opción, aviso, estado ni grupo | Un lector de pantalla no anuncia los errores ni las opciones de Inbox como tales | En el navegador, por ver con la capa de texto | Probado |
| 41 | El foco que mueve el programa se pinta como si fuera del teclado | El control con el teclado se pintaba como pulsado: una pestaña quedaba algo más clara | `nf.page.ring` le deja su color y le pone el anillo | Resuelto |
| 42 | `pkg/ui` no pinta bordes discontinuos ni el brillo superior de las tarjetas | Tarjetas de aviso con borde continuo | Los bordes discontinuos se dibujan con `nf.page.drawing`. Falta el brillo superior de las tarjetas | Resuelto en parte |
| 43 | Las sombras no tienen expansión: la de Eskais UI no se puede copiar tal cual | Sombras de tarjetas y diálogos | Dos sombras ajustadas a las de React (`Theme.raised` y `Theme.floating`): unos 10 grises de diferencia como mucho junto al borde | Resuelto |
| 44 | `pkg/ui` no tiene cifras de ancho fijo ni separación entre letras | Columnas de números de Telemetry algo menos alineadas | Aceptarlo | Probado |
| 45 | Los atajos de `v.key` valen para toda la ventana mientras el nodo exista | Uno puesto en un botón se come la tecla en todas partes | `v.on_key`, que es del nodo | Resuelto |
| 46 | `pkg/ui` ignora los márgenes interiores negativos | Ninguno | Calcular la posición | Resuelto |
| 47 | En el navegador, un rectángulo pintado sobre texto anterior copia la ventana entera a otra textura | Más tiempo por fotograma en diffs largos | Pintar primero los fondos de las filas y después el texto | Resuelto |
| 48 | `NF_DEBUG=1` no añade la traza de un error: Blood no la conserva en los errores esperados | Diagnóstico | Aceptarlo. Añade una línea con la causa, `store_failed: <mensaje>`. El texto y el código de salida son los mismos | Probado |
| 49 | El detalle de un YAML o un JSON roto lo redacta otra biblioteca | `policy.yaml`, `config.yaml`, configuración de proyecto, `t3.json` y skills con un error de sintaxis. El código, el fichero y el principio del mensaje son iguales | Aceptarlo | Probado |
| 50 | Un ejecutable en uso no se puede sobrescribir en Windows | La actualización lo renombra antes. La marca de versión del servidor sale de la ruta, el tamaño y la fecha del ejecutable, no de los ficheros JavaScript | Ninguna | Resuelto |
| 51 | Una respuesta de `/api/health` de algo más de 16 KiB se rechaza siempre | La TS la acepta si llega en un solo trozo. Solo la daría otro programa en el puerto de NF | Aceptarlo | Probado |
| 52 | La página de Blood lleva una política de contenido más estricta: solo carga código, estilos, fuentes y datos de su propio servidor. La TS solo impide que otra página la meta en un marco, y Blood también | Ninguno para quien usa el tablero | Conservarla | Decidido |
| 53 | Si `gh auth token` contesta vacío, se vuelve a preguntar en la siguiente consulta. La TS lo recuerda | Alguna llamada más a `gh` en máquinas sin esa cuenta | Aceptarlo | Leído |
| 54 | De los errores de la CLI de T3 se leen 64 KiB. La TS deja de leer pasados 4.096 caracteres | Ninguno: solo se usa la primera línea | Aceptarlo | Leído |
| 55 | `nf setup` no comprueba Node, y si su tablero de prueba contesta con un código de error dice `did not answer for nf` y no `answered N` | Una fila menos en la salida | Aceptarlo: el ejecutable no usa Node | Probado sin el código de error |
| 56 | `Fs.write` escribe otro fichero y lo renombra encima | `t3.json`, `policy.yaml` y `nf board --out`: sustituía un fichero de solo lectura y rompía los enlaces | `nf.sources.write_file` escribe sobre el propio fichero | Resuelto |

Dos puntos no son huecos de Blood, pero cambian con un binario nativo:

- **npm:** `bin` apunta a `bin/nf.exe`, así que `nf` ya no necesita Node. El paquete declara `os: win32` y `cpu: x64`: en
  macOS y Linux npm se niega a instalarlo, y allí hay que quedarse en la última versión TS.
- **CI:** no hay compilador de Blood para Windows que descargar (hueco 2), así que la versión se compila en esta máquina.
  npm solo firma la procedencia desde CI: por decidir al publicar.
- **Convivencia:** los dos servidores comparten `server.json` y comparan versiones. Está probado con los dos ejecutables
  a la vez sobre el mismo `NF_HOME` (`blood/cli/fixtures/coexist.mjs`):

  | Llega con `serve --background` | Servidor en marcha, en segundo plano | Qué pasa |
  |---|---|---|
  | Versión mayor, Blood o TS | El otro, menor | Lo sustituye. Conserva el puerto, `server.json` y la entrada privada |
  | Versión igual o menor | El otro | Lo reutiliza |
  | Cualquiera | Uno abierto en una terminal | No lo toca |

  `serve status` y `serve stop` funcionan sobre el servidor del otro. Al actualizar con npm de TS a Blood, el servidor TS
  que ya estaba en marcha no se cambia solo: lo cambia el primer `nf serve --background`, o la primera escritura que
  arranca el tablero, y solo si la versión es mayor. Por eso la primera versión en Blood tiene que llevar un número mayor
  que la última TS. De Blood a Blood sí se cambia solo.

Otras diferencias que se ven y se aceptan:

- **Peticiones HTTP mal formadas:** 21 de las 524 que se comparan. Seis llevan `Host` vacío (400 en vez de 403). Cuatro llevan
  `%2F`, `%zz` o `\` en la ruta (400 en vez de 404). Cinco son de protocolo: sin `Host`, dos `Host`, 40 cabeceras, cabeceras de
  12 KiB y un cuerpo troceado de más de 64 KiB. Seis declaran un cuerpo mayor que el límite: Blood contesta 413 sin esperarlo.
- **Tests TS del servidor contra el ejecutable:** fallan los que miran cómo está hecho el servidor TS, no lo que hace.
  Dos provocan una caída con un módulo de Node (hueco 20). Dos miran el código de un adjunto mal escrito y la política de
  contenido exacta (huecos 19 y 52). Tres miran un PNG dañado (hueco 38) y el HTML de React. Uno prueba el lanzador de Node.
- **Fallos de disco:** donde la TS enseña el error de Node, Blood da un código propio: `price_cache_failed`,
  `policy_write_failed`, `policy_unreadable`, `proposal_write_failed`, `store_failed` o `serve_failed`.
- **`nf policy apply`:** Blood deja cada comentario en su línea. La TS mueve algunos a la línea siguiente y quita líneas en blanco.
- **Sumas de tokens por encima de 2^53:** Blood las da exactas.

## Comparaciones con la TS

Las mismas preguntas a las dos versiones. Se ejecutan con Node, que es la referencia: con Bun cambia el texto
de algún error del sistema. Las casillas de cada lista se marcan línea a línea al final, no por sección.

| Parte | Programa | Iguales | Secciones que cubre en `integrations.md` |
|---|---|---|---|
| Consumo y política, datos inventados | `blood/usage/fixtures/compare-usage.mjs` | 11.956 de 11.956 respuestas y 26.444 de 26.444 filas | `integrations.md` 2.1 a 2.7, 3.1 a 3.4, 4.6 y 4.7 |
| Consumo, copia de la base real | El mismo, con otra carpeta | 900 de 900 respuestas y 110.848 de 110.848 filas | Las mismas |
| Intentos, revisión y avisos | `blood/work/fixtures/compare-tests.mjs` | 3.675 de 3.675 operaciones de los propios tests de la TS y de casos añadidos | `store.md` 3.7 a 3.16, 4.8, 4.14 y 5; `integrations.md` 1.6 a 1.8 |
| CLI con datos | `blood/cli/fixtures/compare-tests.mjs` | 6.011 de 6.011 llamadas, 15 de ellas con diferencias conocidas | `cli.md` 1.2 a 1.7, 2 sin `board`, `serve` ni `setup`, y 3 |
| CLI, líneas sueltas | `blood/cli/fixtures/compare-cli.mjs` | 1.663 de 1.663, byte a byte. De 23 almacenes, 21 iguales y 2 con el texto de un error del sistema | Las mismas |
| Servidor con datos | `blood/board/fixtures/compare.mjs` | 524 peticiones: 503 iguales y 21 diferencias conocidas. 655 comprobaciones con datos y escrituras, iguales | `server.md`, `integrations.md` 3.4, 5.6, 6.2 y 6.6 |
| `board`, `setup`, `serve`, políticas escritas a mano y un git que falla a mitad | `blood/cli/fixtures/compare-commands.mjs` | 122 de 122 | `cli.md` 2, esas órdenes; `integrations.md` 4.1, 4.5 y 6.3 |
| `serve` por dentro: puertos ocupados, Tailscale, límites de git, `gh`, Ctrl+C, miniaturas | `blood/cli/fixtures/compare-serve.mjs` | 273 de 273 | `server.md` 1, 2 y 4; `integrations.md` 5, 6.2 y 6.8 |
| Los dos servidores en el mismo `NF_HOME` | `blood/cli/fixtures/coexist.mjs` | 13 de 13 | `server.md` 1.9 |
| Mensajes de la consola y ficheros protegidos | `blood/cli/fixtures/compare-console.ps1` | 18 de 18 | `cli.md` 1.2 y 2 |
| Cambio de versión, datos inventados | `blood/cli/fixtures/compare-versions.mjs` | 339 de 339 al migrar de v1 a v17, 446 de 446 al alternar las dos versiones y 3 de 3 con las dos a la vez | `store.md` 1 y 2 |
| Cambio de versión, copia de la base real | El mismo | 109.911 filas y 1.064 lecturas, ninguna distinta | Las mismas |
| Listas de valores y códigos de error | `blood/contracts/fixtures/compare-words.mjs` | 97 listas y 78 códigos | `cli.md` 1.8 y 1.9 |
| Tests de la TS contra el ejecutable | `blood/cli/fixtures/on-blood.ts` | 237 de 241. Fallan dos por los huecos 19 y 38, y dos que inyectan un módulo JavaScript en el servidor | `cli.md` 5 |
| Lecturas de la copia de la base real | `blood/board/fixtures/measure-home.mjs` | 970 de 970 | Rutas de lectura |
| Diffs del front | `blood/view/fixtures/compare.mjs` | 400 de 400 parches y 55 de 55 ficheros enteros | `ui.md` 6.3 |
| Store, base real | Grabación y repetición, fuera del repo | 3.189 lecturas y 12.420 escrituras, todas | `store.md` 1.9 a 1.11 y 3.1 a 3.19 |
| Store, suites de tests | Igual | 15.867 de 16.114. El resto son carreras o cambios hechos con SQL directo en los propios tests | `store.md` 3 |
| Git | `blood/sources/fixtures/compare-git.mjs` | 102 de 102 | 5.1 a 5.5 |
| Git en el proceso frente a `git.exe` | `blood/sources/fixtures/compare-raw-git.mjs` | Ninguna respuesta distinta en cinco repositorios, con hasta 400 commits de cada uno. En los empates de un diff cuenta como igual el que aplica y no marca más líneas | 5.1 a 5.5 |
| Sistema | `compare-system.mjs` | 186 de 186 | 6.1, 6.4, 6.5, 6.7 y 6.3 sin `serve` |
| T3, Pi y precios | `compare-sources.mjs` | 1029 de 1029 | 1.1 a 1.5, 1.10, 2.4 y 2.6 |
| Política | `compare-policy.mjs` | 1867 de 1867 | 4.1 a 4.5, sin los textos de la CLI |
| Catálogo de OpenRouter | `compare-openrouter.mjs` | 5 de 5 | 2.6 |

## Tiempos

Hora local del 2026-12-23. La espera se cuenta aparte.

| Fase | Inicio | Fin | Trabajo | Nota |
|---|---|---|---|---|
| Lectura de Blood e inventario | 01:40 | 02:00 | 20 min | Cinco subagentes para el inventario |
| Código sin compilar: `nf.sqlite`, prueba y migraciones | 02:00 | 02:07 | 7 min | |
| Espera | 02:07 | 03:20 | | Pablo levanta la espera hasta las 09:00 |
| 0. Herramientas, prueba de SQLite y rediseño | 03:20 | 03:49 | 29 min | Las dos cosas a la vez |
| Parada por el límite de uso de Claude | 03:58 | 06:20 | | No cuenta como trabajo |
| 1a. Motor del store: abrir, copiar y migrar | 06:20 | 06:38 | 18 min | Un subagente Opus. 26 de 27 casos iguales a la TS; el otro cambia el texto de un error |
| 1b. Tipos y reglas | 06:20 | 06:54 | 34 min | Un subagente Opus, a la vez que 1a. Los tests comparan con respuestas grabadas de la TS |
| 1c. Consultas del store | 06:57 | 08:13 | 76 min | Un subagente Opus. 55 tests |
| 1d. Git, T3, política y sistema | 06:57 | 08:14 | 77 min | Un subagente Opus. Falta lo que necesita `nf.db`: operaciones de política, bloqueos y sincronización del consumo |
| 1e. Intentos y coordinación | 08:18 | 09:25 | 67 min | Un subagente Opus |
| 1f. Consumo, telemetría y operaciones de política | 08:18 | 09:16 | 58 min | Un subagente Opus. 42 tests |
| 2a. Base de la CLI: argumentos, ayuda y textos | 07:05 | 07:43 | 38 min | Un subagente Opus. Los comandos que necesitan datos se conectan después |
| 2b. Comandos con datos | 09:22 | 12:10 | 69 min | Un subagente Opus. Sin contar la pausa de 09:41 a 11:20 por el límite de uso |
| 3a. Servidor HTTP del tablero | 07:06 | 07:59 | 53 min | Un subagente Opus. Los datos del tablero se conectan después |
| 3a2. Lógica del front sin pantalla | 08:02 | 09:15 | 73 min | Un subagente Opus. 117 tests |
| 3b. Front: marco y Tasks | 06:57 | 08:10 | 73 min | Un subagente Opus. Ventana nativa y navegador |
| 3c. Datos reales del tablero, `nf serve`, `board` y `setup` | 09:22 | 13:19 | 138 min | Un subagente Opus. Sin contar la pausa de 09:41 a 11:20 |
| 3d. Tokens, piezas compartidas, Table y Backlog | 11:42 | 12:48 | 66 min | Un subagente Opus |
| 3e. Texto y dibujos en el navegador, y ventana nativa | 11:42 | 13:03 | 81 min | Un subagente Opus |
| 3f. Inbox | 12:53 | 13:42 | 49 min | Un subagente Opus |
| 3g. Detalle de tarea y diálogos de revisión | 12:53 | 14:18 | 74 min | Un subagente Opus. Sin contar una pausa de 11 min |
| 3h. Tablero con muchas tarjetas y foco | 12:52 | 14:21 | 77 min | El agente de 3d. Sin contar una pausa de 11 min |
| 3i. Git | 13:09 | 14:52 | 91 min | Un subagente Opus. Sin contar una pausa de 12 min |
| 3j. Telemetry | 13:09 | 13:54 | 45 min | Un subagente Opus |
| 3k. Peticiones de la página al servidor y ajustes guardados | 13:09 | 14:52 | 91 min | El agente de 3e. Sin contar una pausa de 12 min |
| 3l. Unión de todo, cambios de Git en el detalle y sombras | 14:21 | 15:20 | 59 min | El coordinador |
| 3m. Repaso final del front | 15:13 | 17:33 | 90 min | Un subagente Opus. Sin contar una pausa de 50 min |
| 3n. Repaso línea a línea de integraciones y servidor | 15:14 | 18:00 | 113 min | Un subagente Opus. Sin contar una pausa de 53 min |
| 3ñ. Store y CLI: listas línea a línea y cambio de versión | 15:13 | 18:05 | 120 min | Un subagente Opus. Sin contar la pausa de 15:28 a 16:20 |
| 4. Unión, comparaciones y mediciones | 18:06 | 18:27 | 21 min | El coordinador |

## Repaso final del front

Hecho el 2026-12-23, comparando cada estado con React a 1440 y 390 px, en claro y en oscuro. De 358 puntos, 266
están hechos, 58 no se aplican y 34 quedan abiertos. Lo que falta está
sin marcar en [parity/ui.md](parity/ui.md), con su razón. Aquí queda lo que se nota al usarlo:

- Ctrl+F en el navegador llega a las tarjetas fuera de la vista en tableros de hasta 1.000 tareas. Con más, el
  desplazamiento pierde fluidez: con 2.000, de 33 a 42 ms por paso. En tablas de más de 100 filas, en la historia
  de Git y en los diffs solo encuentra lo dibujado.
- Git, estrecho: la vista completa de un commit apila los ficheros sobre el diff. En React van al lado y dejan
  unos 50 px para el código.
- Al imprimir sale lo que hay en pantalla, sin partir la página: es un lienzo.
- Con el teclado, cada tarjeta y cada fila es una parada del tabulador. En React, el tablero entero es una.
  `pkg/ui` no saca un nodo de ese orden.
- Diálogos, menús y secciones se abren sin animación, y el punto de «Running» no late.
- Sin fondos translúcidos: `pkg/ui` no desenfoca fuera de macOS.
- Git conserva el sitio al salir y volver, y Atrás y Adelante lo recorren. React no hace ninguna de las dos. Se queda así.
- Location del detalle enseña todas las etapas. En React no sale por un fallo: `nf` no le pasa las etapas. Se queda así.

## Mediciones frente a la 0.7.1

Contra el paquete de npm, con el PC libre (del 5 al 10 % de CPU) y las dos versiones por turnos. Comandos: medianas de
30 ejecuciones. Servidor: copia de la base real. Página: Chrome sin ventana, 11 cargas sobre datos inventados.

| Medida | TypeScript | Blood |
|---|---|---|
| Arranque de `nf --version` | 77 ms | 9 ms |
| `nf status`, datos inventados | 114 ms | 22 ms |
| `nf status`, copia de la base real | 91 ms | 12 ms |
| `nf task list` | 93 ms | 13 ms |
| `nf task show` | 89 ms | 11 ms |
| `nf stats` | 117 ms | 23 ms |
| `nf task check` | 99 ms | 15 ms |
| `nf serve` hasta la primera respuesta | 118 ms | 21 ms |
| `GET /api/board`, primera vez | 1.321 ms | 1.031 ms |
| `GET /api/board`, siguientes | 32 ms | 16 ms |
| `GET /api/board` sin cambios (304) | 27 ms | 13 ms |
| Página del tablero hasta ver las tareas, navegador nuevo | 208 ms | 242 ms |
| La misma, con sus ficheros ya guardados | 205 ms | 233 ms |
| Página del tablero, lo que se descarga | 2,3 MB | 1,9 MB |
| Memoria de `nf serve` en reposo (en uso / privada) | 69 / 55 MiB | 14 / 41 MiB |
| Memoria tras unas 250 peticiones | 86 / 59 MiB | 56 / 116 MiB |
| Memoria tras unas 1.250 peticiones | 235 / 210 MiB | 65 / 130 MiB |
| Tamaño instalado, sin contar Node | 34 MB | 16,3 MB, un solo fichero con la ventana |
| Descarga de npm, sin las dependencias de la TS | 1,2 MB | 8,9 MB |

### Con git leído en el proceso

Medianas de cinco peticiones por turnos, después de una primera sin contar. Son posteriores a la tabla de arriba.

| Petición | nf-stack, TS | nf-stack, Blood | Repositorio de 8.800 commits, TS | El mismo, Blood |
|---|---|---|---|---|
| Repositorios | 190 ms | 42 ms | 147 ms | 54 ms |
| Worktrees | 150 ms | 17 ms | 160 ms | 113 ms |
| Ramas | 366 ms | 61 ms | 697 ms | 83 ms |
| Historia de una rama | 286 ms | 13 ms | 480 ms | 29 ms |
| Historia de todas | 319 ms | 97 ms | 1.450 ms | 163 ms |
| Un commit | 183 ms | 11 ms | 279 ms | 37 ms |
| Comparar con `main` | 267 ms | 11 ms | 457 ms | 46 ms |
| Cambios sin confirmar | 141 ms | 40 ms | 630 ms | 222 ms |
| Memoria del servidor al acabar (en uso / privada) | 104 / 106 MB | 23 / 67 MB | 116 / 137 MB | 48 / 98 MB |

En el front, un parche de 2 MB se abre en unos 10 ms y se colorea por partes; antes
esperaba a los colores de todos los ficheros, unos 40 ms (código nativo).

### Un solo ejecutable, con la ventana

`nf.exe` lleva la CLI, el servidor, la página, la ventana, las skills y los avisos. Las bibliotecas que solo usa la
ventana se cargan al usarlas, así que `nf --version` sigue en 9 ms. `nf app` devuelve la terminal en 17 ms.

| Ventana (`nf app`) | Almacén vacío | Copia de la base real |
|---|---|---|
| Hasta verse (la primera vez tras compilar, 0,8 s) | 0,24 s | 0,25 s |
| CPU en reposo, de un núcleo | 0,1–0,2 % | 1 % |
| Memoria (en uso / privada) | 154 / 176 MB | 180 / 234 MB |

Medido con la barra de título propia. La ventana suelta de antes, que además necesitaba `nf serve`, gastaba 165 / 187 MB. Casi todo es de
Direct3D y de `pkg/ui`.

Un proceso abierto (`nf serve` o la ventana) ya no repite trabajo:

- Los precios se vuelven a leer solo si cambia su fichero. Eran el 70 % de cada consulta del tablero, cada 5 s.
- Las sesiones de Pi se vuelven a leer solo si cambia alguna. Con 1,1 GB de sesiones, cada pasada costaba unos 4 s de
  CPU cada 10 minutos.
- `nf sync --source pi` con esas sesiones tarda 2,9 s (la TypeScript, 5,0 s). Antes de este cambio, 7,8 s.

Con 1.000 tareas inventadas, cada una con dos intentos, tres criterios y veinte registros de consumo, antes y después:

| Medida | Antes | Después |
|---|---|---|
| Trabajo de la página por paso de rueda | 44 ms | 14 ms |
| `GET /api/board` sin cambios (304) | 30 ms | 8 ms |
| Memoria del servidor tras 500 respuestas 304 (en uso / privada) | 164 / 232 MB | 54 / 125 MB |
| CPU de la ventana en reposo, de un núcleo | 0,9–1,8 % | 0,2–0,6 % |
| `nf task list` | 37 ms | 20 ms |
| Memoria gráfica de la ventana con 20 capturas de 2560 × 1440 a la vista / al cerrar la tarea | 357 / 357 MB | 45 / 35 MB |

La tira de capturas pide `/artifacts/<id>?thumb=1`, que da una copia pequeña. La TS no la tiene y sirve el fichero entero.

Se repiten con `blood/cli/fixtures/time-cli.mjs`, `blood/board/fixtures/measure-home.mjs` (con `NF_TS_LAUNCHER` en el
paquete) y `blood/web/check/time-load.mjs`.
