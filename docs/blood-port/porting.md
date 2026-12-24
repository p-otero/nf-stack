# Cómo se porta NF a Blood

Para quien porte una pieza. El qué está en [parity.md](parity.md); esto es el cómo.

## Paquetes

El código TS se queda en `packages/` como referencia hasta que haya paridad. El de Blood va en `blood/`.

| Paquete | Carpeta | Contiene | Depende de |
|---|---|---|---|
| `nf.sqlite` | `blood/sqlite` | Capa `sql.Db` sobre `winsqlite3`. Único paquete con FFI de SQLite | `sql` |
| `nf.contracts` | `blood/contracts` | Tipos, valores permitidos y JSON compartidos por CLI, servidor y página | `std` |
| `nf.domain` | `blood/domain` | Reglas puras, sin disco ni base ni procesos | `nf.contracts` |
| `nf.store` | `blood/store` | Migraciones, copias y todo el SQL de `nf.db` | `nf.domain`, `sql` |
| `nf.diff` | `blood/diff` | Diferencias entre dos listas de líneas o palabras | `std` |
| `nf.git` | `blood/git` | Lo que git respondería sobre un repositorio, leído de sus ficheros. Lo que no sabe, lo dice | `nf.diff`, `git` |
| `nf.sources` | `blood/sources` | T3, Pi, precios, git, configuración y ficheros de política | `nf.store`, `nf.git` |
| `nf.work` | `blood/work` | Intentos, revisión, entrega y avisos al coordinador | `nf.store`, `nf.sources` |
| `nf.usage` | `blood/usage` | Sincronización del consumo, estadísticas, telemetría, operaciones de política y bloqueos | `nf.store`, `nf.sources` |
| `nf.board` | `blood/board` | Datos del tablero, servidor HTTP y acceso privado | `nf.work`, `nf.usage`, `http` |
| `nf.view` | `blood/view` | Lógica del front sin pantalla: diffs, historia, bandeja, gráficas y peticiones | `nf.domain`, `syntax` |
| `nf.kit` | `blood/kit` | [Componentes que no saben nada de NF](../../blood/kit/README.md): tema, controles y visor de registros | `ui` |
| `nf.page` | `blood/page` | Vistas y estado del front con `pkg/ui`, para ventana nativa y navegador | `nf.kit`, `nf.contracts`, `ui` |
| `nf.packed` | `blood/packed` | Los ficheros que viajan al final del programa | `std` |
| `nf.desktop` | `blood/desktop` | La ventana: dibuja `nf.page` y responde a sus peticiones en el mismo proceso | `nf.page`, `nf.board`, `ui` |
| `nf` | `blood/cli` | Comandos, ayuda y `main` | todos |

Las dependencias van solo en ese sentido. `nf.page` no puede depender de nada que toque el sistema.

## Reglas

- **La TS manda.** Lee el fichero que portas y sus tests antes de escribir. La lista de paridad ayuda a no
  olvidar nada, pero ante la duda vale el código.
- **Salida idéntica.** Textos, orden de claves JSON, claves que se omiten y códigos de salida. Un número
  desconocido es `null`, nunca `0`.
- **No tapes un hueco.** Si Blood no puede hacer algo, anótalo en la tabla de [parity.md](parity.md) y dilo.
- **Sin comentarios** salvo los imprescindibles. El nombre y la estructura explican el código.
- **Datos inventados** en los fixtures: ni nombres, rutas ni textos reales.
- **Nada fuera de sitio.** Los tests usan un `NF_HOME` temporal y otro puerto que no sea el 4646. T3 y Pi
  son de solo lectura.

## Convenciones

- **Errores:** una operación rechazada falla con `nf.contracts.NfError { code, message }`. `sql.Error` se
  traduce en `nf.store` y no sale de ahí.
- **SQL:** solo en `nf.store`, con parámetros enlazados. Dentro de lo que admite `bsqlite`: sin
  subconsultas correlacionadas, para que el mismo código sirva en los tres sistemas.
- **Transacciones:** `sql.tx_write`. Lo que se llame dentro va en `provide { sql.InTx(tx.id()) }`.
- **Servicios:** pide el más pequeño (`std.sys.Fs`, `std.sys.Clock`, `std.sys.Process`), no `std.sys.Host`.
  Solo `main` y los tests hacen `provide`.
- **Reloj y azar:** siempre por `std.sys.Clock` y `std.sys.Random`, para poder fijarlos en los tests.
- **Texto:** Blood indexa bytes UTF-8 y JavaScript unidades UTF-16. Donde la TS mide o recorta, usa las
  funciones de `nf.domain` que cuentan en UTF-16.
- **Semántica de JavaScript** (`toFixed`, `Date.parse`, `localeCompare`, `JSON.stringify`): vive una sola vez
  en `nf.domain` y se compara con resultados grabados de Node.

## Saber qué ha comprobado una comparación

Que una comparación salga igual no dice qué líneas de la TS ha ejecutado. Con `NF_COVER=<carpeta>`, los
comparadores de `blood/cli/fixtures` y `blood/work/fixtures` guardan las líneas que ejecutó cada operación
igual y los textos que salieron. Después:

- `node blood/work/fixtures/cover-report.mjs <carpeta> docs/blood-port/parity/store.md` dice, punto por punto, si
  se ejecutaron las líneas que cita y si se oyeron los textos que copia.
- El mismo programa con `--missing` lista lo que nunca se ejecutó.

`run` quiere decir ejecutado y comparado, no leído: quien marca la casilla mira el punto.

## Lo que el compilador enseña

Comprobado con `blood 0.0.19` en Windows:

- `std.sys.Env.arg(0)` es el primer argumento del usuario, no el nombre del programa.
- `std.num.parse_u64(s)`. Para escribir, `std.sys.Stdio.write_out(s)?`; no hay `println`. `eprintln` no falla.
- Un `try` sobre algo con dos tipos de fallo necesita el tipo escrito: `let x: Option<T> = try …`.
- Dentro de `==`, una llamada genérica lleva su tipo: `sql.scalar<i64>(…)`.
- En `catch`, cada rama es `patrón => …` y `e => …` recoge el resto. Una rama inalcanzable no compila.
- Los `caps` de una dependencia no pueden pasar de los del paquete.
- Un patrón de `Batch` que no encuentra ningún fichero es un error, también en `check`: crea pronto el primer test.
- `catch` no admite `e: Tipo =>`. Desestructura primero el error conocido; en `e =>` queda el otro.
- Un `TempDir` se cierra con `defer std.r#test.TempDir.close_quiet(move dir)`, o un `?` posterior no compila.
- `std.sys.Host` choca con `Stdio.Capture`: enumera las capas una a una.
- `sql.exec_script` falla dentro de `sql.InTx`: ejecuta las sentencias de una en una.
- Lee el mensaje de SQLite antes del rollback, que lo borra.
- Una capa que acaba en `..` reenvía el resto a la que envuelve.
- Un campo `priv` impide construir el struct desde otro paquete aunque todos tengan valor por defecto: dale un `new()` público.
- Un fichero a medias bloquea la carga de todos los paquetes. Con dos agentes en la carpeta, reintenta antes de buscar el fallo en lo tuyo.
- `blood test` solo compila lo que alcanzan los tests: pasa siempre `check` también.
- `find` y `rfind` fallan en vez de devolver una opción: `… ?? return .None`.
- No hay `panic`; `assert false` sirve como valor.
- `.to_owned()` guarda una vista. Si llega como trozo de otro texto y da `view_escapes`, usa `"$text"`.
- En `@derive` se escribe `std.Json`. Lee `null` como clave ausente y acepta claves que faltan: para leer estricto, `nf.contracts.decode_value`.
- Para JSON idéntico al de JavaScript, `nf.contracts.encode`: `std.json` escribe `1.0` donde JavaScript escribe `1`.
- En `pkg/regex`, el final del texto es `\z`, no `$`.
- En un `loop`, lo reservado dentro de `try { … } catch { … }` no se libera hasta salir de la función: pasa ese cuerpo a otra función. Importa en `nf serve`.
- Un valor lineal no puede seguir vivo cuando un `?` puede salir: haz antes lo que pueda fallar.
- Un `///` vacío es un error de sintaxis y esconde los demás. Usa `check --all-errors`.
- Un clon limpio necesita `blood pkg fetch` antes de `blood test`.
- Dos procesos de `blood` no pueden compartir el mismo `--db`.
- Un struct lleva un solo `@derive` con toda la lista.
- Los nombres de primer nivel son comunes a todo el paquete, tests incluidos. Un método `priv` solo se ve en su fichero; una función `priv`, en todo el paquete.
- `check` y `lint` a la vez en el mismo workspace se cancelan. Varios `test --dev` a la vez, no.
- `**/` en un patrón no incluye los ficheros de la propia carpeta.
- Los permisos de una dependencia de otra dependencia (`grants`) solo se aceptan en `workspace.blood`.
- `Channel`, `Shared`, `Fd` y `Task` son lineales: pon su `defer` de cierre nada más crearlos. `Task.join` devuelve un `Result`.
- Abre `SignalWatcher` en la misma tarea que lo espera.
- Una capa no puede tomar prestado un `Mutex` local: tiene que ser suya, con `Shared`.
- Una lista literal es un array fijo si no se anota `Vec<T>`.
- `try` solo da un `Result` con un único tipo de fallo; con más, `catch`.
- En un texto, `$` se escribe `$$`. `"${method}"` da `Get`: usa `http.method_name`.
- En Windows, quita del entorno las entradas que empiezan por `=` antes de `Command.env`.
- `Fs.write` y `write_text` escriben otro fichero y lo renombran encima: sustituyen un fichero de solo lectura y
  rompen los enlaces. Para escribir como Node, `nf.sources.write_file`.
- `blood test --dev` compila más rápido. Úsalo mientras trabajas, desde una ruta corta.

- Cortar un `str` en mitad de un carácter y desbordar un entero paran el programa. Compara bytes y resta los
  tokens en `f64`.
- Una llamada con punto no encuentra una `priv fn Tipo.método`: usa una función suelta.
- `Clone` es automático y `@derive` va una sola vez por tipo.
- Un `$` literal se escribe `$$`. Un bloque `sql"""` necesita un salto de línea tras abrirse.
- `Vec` no tiene `.iter()`: `for x in mut xs`, o un índice.
- Una lista literal guardada en un `let` y pasada como `Vec<T>` necesita su tipo escrito.
- Un bloque pasado a una función `@inline` conserva la `Db` del sitio donde se escribe: dale él mismo
  `sql.InTx(tx)`, o saldrá «database is locked».
- `sql.list` rechaza una lista vacía.
- Los argumentos van por posición, sin nombre.
- `..base` en un struct mueve los campos de `base` y va al final. Para volver a usarla, `..base.clone()`.
- `Map.get`, `Vec.pop` y `Vec.insert` fallan en vez de devolver una opción: usa `lookup` y `truncate`. Un `Map`
  se recorre con `keys_view()` o `values_view()`.
- Llamar a un método `priv` desde otro fichero dice «no method», no «private».
- `match` e `is` no admiten `mut`. Guarda un `try` en una variable antes de comprobarlo.
- El lado derecho de `??` no puede ser una opción.
- Las tuplas y las listas fijas no tienen `std.Json`.
- Un servicio `shareable` no puede necesitar otro que no lo sea.
- Un fallo no sale de un `with_mutex`: devuelve un `Result` y falla fuera.
- Un `Option<Option<T>>` con JSON derivado lee `null` como ausente.
- Una función no puede llamar a un `main`. Un servicio de otro paquete solo se da en `main` y en los tests.
- Una función anónima no se guarda en un struct ni pide servicios.
- Lo que devuelve `Cursor.next_doc` sigue prestado del cursor: no puedes preguntarle nada más hasta soltarlo.
- `std.json.Cursor.skip_value` valida una línea entera sin reservar memoria.
- `std.sys.MemFs` da a los tests un disco en memoria sin pedir más permisos.
- `std.path.join_in` pierde la primera carpeta si la segunda parte empieza por barra.
- No hay patrones de lista en un `let`: usa una tupla.
- `http.DnsLookup` solo se puede dar en `main` o en un test.
- Dos `blood test` o `blood build` a la vez en la misma carpeta se cancelan entre sí: una sola ejecución, o una
  copia de la carpeta para cada una.
- Los pasos de una capa son llamadas a funciones con nombre y argumentos simples. Una capa no se puede dar dentro del
  cierre de `par_map`: llama a una función con nombre que la dé.
- `scope(max_concurrency = N)` solo admite un literal. En bucles, `std.tasks.par_for` o `par_map_dynamic`.
- Un `?` que falla en un test solo dice `error unknown (tag N)`, sin el mensaje.
- Un test de tiempos espera a que ocurra algo, no unos milisegundos fijos: con el PC cargado fallaría.
- `.None` en un `match` o un `if` necesita el tipo escrito.
- Pasar `p.key` junto con un cierre que usa `p` da `call_aliases`: copia antes la clave.
- Un `for` sobre un literal `[str]` presta sus elementos: usa `.clone()`.
- Una función con `@export` va también en `ffi.symbols`.
- `v.style(...)` o `v.scope_id()` dentro de un bloque anidado que también captura se rechaza: calcúlalo antes.
- `assert .Some(x) == y` no se analiza: escribe `assert y == Option<T>.Some(x)`.
- Los enteros no tienen `.min` ni `.max`: usa `std.num`.
- `str` no tiene `.bytes()`: corta con `texto[a..b]`.
- Un estado de tarea o intento no válido en un fixture impide cargar el tablero entero, sin error.
- Compilar encima de un `.exe` que está en marcha falla con `errno 13`.
- Un trait de un paquete no se puede implementar para un tipo de otro: usa un envoltorio.
- `scope` es palabra reservada.
- Mide las consultas en modo WAL, como la base real: sin él, las lecturas salen varias veces más lentas.
- Los permisos para dependencias de una dependencia van solo en el `workspace.blood` raíz.

## Front

- Se hace con `pkg/ui` (`ui.View`, `ui.kit`). La misma vista se abre en una ventana nativa y en el navegador con
  `ui.web`. Las vistas no saben en cuál están.
- La referencia es el tablero de React de esta rama, con la barra lateral y la superior de Eskais UI: mismos
  textos, datos, orden, estados y atajos, y un aspecto lo más cercano posible.
- Colores, radios, espacios y letra salen de un solo tema con los valores de Eskais UI, en claro y en oscuro.
- Primero `ui.kit`. Si un control no llega, se compone con `ui.View` en un paquete de controles propio; no se
  dibuja a mano lo que `pkg/ui` ya hace.
- `v.canvas` solo para gráficas y para el grafo de commits.
- Cada nodo lleva una clave estable: el refresco cada 5 s no puede perder foco, scroll ni borradores.
- Las listas largas van con `v.list`.
- Todo control tiene nombre accesible y se maneja con el teclado.

Trampas de `pkg/ui` ya conocidas:

- Un cierre no se puede guardar en un `let`, y anidar muchos dentro de funciones propias falla: pasa la parte
  interior a una `fn` con nombre.
- Un parámetro con valor por defecto delante de un cierre final se queda con el cierre.
- `blocks_input` es `true` por defecto en los `overlay`: escribe `false` si no debe bloquear.
- `v.on_input` se engancha al contenedor que se acaba de cerrar.
- Un campo de 32 pt o más alinea el texto arriba.
- Una capa que bloquea toda la ventana esconde los menús posteriores del árbol de accesibilidad.
- Pasa `check` antes que `test`: una definición rechazada hizo crecer `blood test` hasta 1,6 GB.
- Tres niveles de cierres anidados no se admiten.
- Un cierre que se pasa a una función propia no admite dentro otros cierres con varias instrucciones.
- Lo que crece con los datos se dibuja solo si está a la vista, y se mueve con `nf.page.place`: el tema lleva el
  sitio, y cada control se pone a la vista al recibir el foco.
- `pkg/ui` no saca un nodo del orden del tabulador.
- Un campo que recibe el foco antes de dibujarse no se entera.
- Todo nodo que escucha el puntero se vuelve parada del tabulador, también sin nombre.
- Los tests que leen ficheros necesitan `test_caps: [.Fs]`.
- `v.canvas_static` admite 256 trazos y 128 triángulos por lienzo; `nf.page.drawing` lo usa. Líneas verticales con
  ancho entero: con 1,5 quedan puntos en las uniones de la ventana.
- Los números de línea llevan la clave `gutter` y los títulos `heading`: así la copia en el navegador los distingue.
- `node blood/web/check/page.mjs CARPETA` prueba la página en un Chrome propio; `node blood/samples/run.mjs` compila
  los ejemplos de dibujo, diff y registros, y `check.mjs` los prueba.
- `blood check` no ve un fichero de tests roto; `lint` y `test` sí. `blood test PAQUETE` no pasa sus tests: da la ruta.
- `provide { ui.WindowHost }` solo se admite en la función de entrada.
- Un `Runner` sin ventana espera 2 s por vuelta si no llamas a `set_idle_wait_ms(0)`.
- `v.key` es un atajo de toda la ventana. Para el nodo que se acaba de declarar, `v.on_key`.
- En una fila, pinta los rectángulos antes que el texto: al revés, el navegador copia la ventana entera.
- `step_with` no vuelve a dibujar si el estado cambió fuera de `dispatch`.
- Una tupla de literales que sale de un `if` necesita su tipo.
- El id de un hijo con índice es `.child("line").index(i)`.
- `opcion == a ?? b` necesita paréntesis. Un `const` de texto no vale como patrón de un `match`.
- Las sombras salen de `t.raised()` y `t.floating()`, no de cifras sueltas.
- `pkg lock` después del último cambio y antes de compilar en una copia. Una carpeta por compilación en paralelo: dos en
  la misma se cancelan.
- `blood/desktop --shots` saca las capturas de todos los estados. No pintan la fila de menú con el foco.

## Seguridad de la máquina

- El tablero real usa el 4646, el puerto por defecto. Una prueba de `nf serve` lleva siempre `NF_HOME` temporal
  **y** puerto explícito: sin puerto, las comprobaciones de salud llaman al tablero real.
- Tailscale, siempre el falso de los tests.

## Lecturas de git

`nf.sources.Git.Direct` contesta en el propio proceso y pasa a `git.exe` lo que `nf.git` no sabe contestar.

- `nf.git` recibe los mismos argumentos que git y devuelve los mismos bytes. Quien lee no distingue de dónde viene
  la respuesta, y una duda (un filtro, un clon parcial, una opción nueva) acaba siempre en git.
- `git status` y los diffs contra la carpeta de trabajo siguen en `git.exe`: dependen de reglas de fin de línea, de
  filtros y de ficheros ignorados. Se ahorran cuando el estado dice que no hay cambios.
- Un fichero sin seguimiento con finales de línea de Windows se lee en el proceso. Lo que diga `core.autocrlf` puede
  estar en varios ficheros de configuración, así que se le pregunta a git una vez por repositorio. Un cambio en la
  configuración global se nota al reiniciar NF.
- Hasta dieciséis repositorios quedan abiertos, en cuatro estantes con su propio cerrojo: dos proyectos no se esperan
  salvo que caigan en el mismo.
- Los packs se abren solo mientras dura una respuesta, para que git pueda borrarlos al compactar.
- Los diffs aplican igual que los de git y nunca marcan más líneas, pero pueden elegir otras cuando hay empate.
- `NF_GIT=installed` manda todo a `git.exe`. Lo usan las comparaciones que miran qué se le pide o lo hacen fallar.

## Un solo ejecutable

`python blood/pack/pack.py SALIDA.exe` compila el programa y la página, y añade al final del `.exe` la página, las
fuentes, las skills, los precios por modelo y los avisos, cada uno con gzip. `nf.packed` los lee de ahí.

- `nf serve` manda la página tal como viaja, ya comprimida. `nf board` monta con ella el fichero suelto.
- Windows solo admite fuentes en ficheros: la ventana las deja en `%LOCALAPPDATA%\nf-stack\fonts`. Las skills, en
  `%LOCALAPPDATA%\nf-stack\files`, adonde apuntan los enlaces de `nf setup`.
- En un checkout, `nf` usa las skills y `target/web` del checkout.
- Las bibliotecas de la ventana van con `/DELAYLOAD`. Sin eso, cada comando tarda 6 ms más en arrancar.
- `libvcruntime` va primero en `libs`: así el `.exe` no necesita instalar Visual C++.
- Una prueba con el `.exe` empaquetado lleva también un `LOCALAPPDATA` temporal.

## La página en el navegador y en el móvil

- `build.mjs` junta el código del navegador en `host.js`. `early.js` va aparte y antes: pide el tablero mientras baja
  el WebAssembly. `nf board --out` quita ese bloque, porque un fichero suelto no pide nada.
- `nf.words.feed` decide cuándo preguntar: cada 5 s si contestan; si no, a los 2, 5, 10, 20, 40 y 60 s, y al momento
  cuando la página vuelve a verse. Nunca con la página oculta.
- La página del móvil no es un contexto seguro: ni `navigator.clipboard`, ni service worker, ni WebGPU. Copiar usa
  `execCommand` y el dibujo, Canvas 2D.
- Los iconos salen de `node blood/web/icons.mjs`. En iOS mandan las etiquetas `meta` y `apple-touch-icon`; los demás
  leen el manifiesto, que la política de contenido permite solo de la propia página.
- `nf.page.phone` tiene los estados y mensajes para encender y apagar la entrada del móvil, y `code` dibuja su QR. Cada
  `Look` ejecuta Tailscale: se pide al abrir la pantalla, no en cada sondeo.

Sus comprobaciones, además de `page.mjs`:

| Orden | Qué comprueba |
| --- | --- |
| `node blood/web/check/live.mjs CARPETA` | La página contra un servidor inventado: sondeo, cortes, copiar, enlaces |
| `node blood/web/check/real.mjs x NF_EXE CARPETA` | La página contra `nf serve`. Crear los datos necesita `node_modules` |
| `node --no-warnings blood/web/check/phone.mjs NF_EXE` | Encender y apagar con el programa real y un Tailscale falso |
| `node blood/view/dev/qr.mjs` | Los QR, leídos por un lector ajeno |

## La barra de la ventana

`pkg/ui` crea siempre el marco normal de Windows. `blood/desktop/frame.blood` se engancha a la ventana, le quita la
barra de título y pone sus botones en la barra superior de NF.

- La ventana se abre oculta, dibuja una vez, cambia el marco y se enseña: nunca se ve la barra de Windows.
- Los huecos por los que se arrastra salen de lo dibujado: todo lo que toca la barra y no es un botón ni un campo.
- `State.window_buttons` es el ancho que ocupan los botones, 0 en el navegador. Lo que llegue arriba a la derecha
  (diálogos, paneles) deja ese hueco.
- `HTMAXBUTTON` sobre el botón de maximizar da el menú de ventanas acopladas de Windows 11.

## Comprobar

1. `blood test` del fichero que tocas, mientras trabajas.
2. `blood check` y `blood lint` al terminar.
3. Comparación con la 0.7.1: la misma orden contra dos copias de la misma base.
4. Marca en la lista de paridad solo lo que hayas comprobado.
