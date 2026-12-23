# Port de NF a Blood: paridad con la 0.7.1

Referencia: `main` en `4693351` (0.7.1). Blood `v0.0.19`, fuentes leídas en `d37052e`.
Cómo se porta: [porting.md](porting.md).

## Checklist

El detalle está en cinco ficheros, uno por área, para que varios subagentes puedan marcar a la vez.
Un punto se marca cuando el comportamiento está portado **y** lo comprueba un test o una comparación
con la versión TS. Las cifras son casillas marcadas / totales.

| Área | Fichero | Casillas |
|---|---|---|
| Store, dominio, intentos y coordinación | [parity/store.md](parity/store.md) | 0 / 660 |
| CLI `nf` | [parity/cli.md](parity/cli.md) | 0 / 424 |
| T3, consumo, política, git y sistema | [parity/integrations.md](parity/integrations.md) | 0 / 504 |
| Servidor del tablero | [parity/server.md](parity/server.md) | 0 / 528 |
| UI del tablero | [parity/ui.md](parity/ui.md) | 0 / 358 |
| Skills, npm y CI | esta página | 0 / 11 |

Algunas reglas salen en más de una lista, así que los totales no se pueden sumar como trabajo distinto.

### Skills, npm y CI

- [ ] Las cinco skills `nf-*` siguen igual: `nf-autoconfigure`, `nf-direct`, `nf-meta`, `nf-review`, `nf-worker` (`skills/`)
- [ ] `nf skills link` las enlaza en `~/.agents/skills` y `~/.claude/skills`
- [ ] El paquete lleva `model-traits.yaml`, la página del tablero, las skills, `LICENSE`, `THIRD-PARTY-NOTICES.md` y `README.md` (`packages/nf/scripts/build.mjs`)
- [ ] `npm i -g @p.otero/nf-stack` deja `nf` en el `PATH`
- [ ] La instalación limpia pasa las comprobaciones de `packages/nf/scripts/clean-install.mjs`
- [ ] `sharp` deja de ser dependencia
- [ ] Desde un checkout, un solo comando compila, enlaza `nf` y ejecuta `nf setup` (hoy `bun run setup`, `scripts/setup.mjs`)
- [ ] CI comprueba y pasa los tests en Linux (`.github/workflows/ci.yml`)
- [ ] La etiqueta de la release coincide con la versión publicada (`.github/workflows/release.yml`)
- [ ] La publicación en npm conserva la procedencia (`--provenance`)
- [ ] Avisos de terceros actualizados: sin React ni UI SDK; con Blood y las fuentes Geist

## Decisiones

| Decisión | De quién |
|---|---|
| Todo en Blood, front incluido. El front de React ya construido no se empaqueta | Pablo |
| Se reparte entre varios subagentes Opus y se mide el tiempo real. Sin fecha límite | Pablo |
| Si SQLite no se puede usar en Windows, el port se aplaza | Pablo |
| El alcance es la paridad con la 0.7.1. La revisión guiada y la app nativa van aparte | Pablo |
| El tablero estrena diseño antes del port: barra lateral y barra superior de Eskais UI (`Shell`). La versión de Blood sale ya así | Pablo |
| La referencia visual es el tablero de React de esta rama con ese diseño, no el de la 0.7.1. Es solo referencia y no se empaqueta | Propuesta del port |
| El tablero genera el mismo DOM con el mismo CSS, desde Blood compilado a WebAssembly, con un cargador JavaScript mínimo | Propuesta del port |
| El store se escribe contra `sql.Db`: `winsqlite3` en Windows, `bsqlite` en macOS y Linux | Propuesta del port |
| Las rarezas actuales se conservan, aunque parezcan errores, y se anotan | Propuesta del port |

## Después de la paridad: git local

Pablo quiere que NF sirva también como aplicación local de git, tareas y revisiones, para dejar
herramientas como GitKraken (2026-12-23). No entra en la paridad con la 0.7.1. Se tiene en cuenta así:

- El tablero de hoy solo lee: repos, ramas, worktrees, historia con grafo, commits y cambios sin confirmar.
- Las escrituras irían con el `git` instalado, que NF ya exige. `pkg/git` de Blood es solo de lectura.
- En el port, las órdenes de git pasan por un único servicio, para añadir ahí las escrituras después.

## Huecos de Blood

Lo que Blood no puede hacer, o no igual. «Leído» sale de su código o su documentación; «probado», de
ejecutarlo aquí.

| # | Hueco | Efecto en NF | Qué se hace | Estado |
|---|---|---|---|---|
| 1 | `bsqlite` no comparte en Windows una base WAL abierta por otro proceso (`pkg/bsqlite/storage/snapshot_guard.blood:499`) | `nf.db` la usan a la vez el tablero y los comandos, y la base de T3 se lee mientras T3 la usa | Enlazar `winsqlite3.dll`, el SQLite que trae Windows. Es una biblioteca en C | Probado. 370 procesos de Blood escribiendo, de cuatro en cuatro, con el tablero, la CLI y otro proceso usando la base a la vez: 9326 filas de 9326, sin errores e integridad correcta |
| 2 | No hay binario de Blood para Windows ([#187](https://github.com/anomalyco/blood/issues/187)) | Hay que compilar el compilador | Usar el que ya se compiló aquí el 2026-12-23 en otro proyecto (`blood 0.0.19`) | Resuelto en esta máquina |
| 3 | Blood se ejecuta en el navegador como WebAssembly, pero necesita JavaScript para arrancar y llegar a la página. Su propio `ui.web` trae 122 KB sin comprimir y pinta la interfaz él mismo, sin el HTML ni el CSS de NF | El tablero necesita un cargador | Toda la lógica en Blood y un cargador JavaScript mínimo. Se anotará su tamaño | Leído |
| 4 | `bsqlite` no admite subconsultas correlacionadas generales | Doce sentencias del store, solo en macOS y Linux | Reescribirlas como `JOIN` o bucle, con el mismo resultado | Leído |
| 5 | No hay equivalente a `Intl` ni a `localeCompare` en lo revisado | Fechas, plurales y orden alfabético | En el navegador, `Intl` a través del cargador. En la CLI, reglas propias | Leído |
| 6 | `pkg/syntax` no es lezer | Los colores del código pueden cambiar en los diffs | Usar `pkg/syntax` y enseñar las diferencias | Leído |
| 7 | `pkg/image` no aplica la rotación EXIF, y su JPEG no sale igual byte a byte que el de `sharp` | Miniaturas de las capturas | Leer la orientación aparte y aceptar igualdad visual, no de bytes | Leído |
| 8 | TLS en alfa temprana y sin auditar, según Blood | Precios de OpenRouter, que se piden por HTTPS | Usarlo solo para ese catálogo público. Nunca con credenciales | Leído |
| 9 | `pkg/yaml` descarta los comentarios al leer (`pkg/yaml/parse/state.blood:135`) | `nf policy apply` conserva los de `policy.yaml` | Editar el texto por tramos y usar `pkg/yaml` solo para leer | Leído |
| 10 | Un `package.lock` escrito en Windows se rechaza en Linux ([#633](https://github.com/anomalyco/blood/issues/633)) | CI en Linux | Generarlo en Linux | Leído |

Dos puntos no son huecos de Blood, pero cambian con un binario nativo:

- **npm:** hoy el lanzador es JavaScript. Hay que ver si `bin` puede apuntar al ejecutable de cada plataforma.
- **Convivencia:** el servidor TS y el de Blood comparten `server.json` y comparan versiones. Uno de Blood con
  versión igual o menor reutilizaría el antiguo en vez de sustituirlo ([parity/server.md](parity/server.md), 1.9).

## Tiempos

Hora local del 2026-12-23. La espera se cuenta aparte.

| Fase | Inicio | Fin | Trabajo | Nota |
|---|---|---|---|---|
| Lectura de Blood e inventario | 01:40 | 02:00 | 20 min | Cinco subagentes para el inventario |
| Código sin compilar: `nf.sqlite`, prueba y migraciones | 02:00 | 02:07 | 7 min | |
| Espera | 02:07 | 03:20 | | Pablo levanta la espera hasta las 09:00 |
| 0. Herramientas, prueba de SQLite y rediseño | 03:20 | 03:49 | 29 min | Las dos cosas a la vez |
| 1. Store y migraciones | | | | |
| 2. CLI | | | | |
| 3. Tablero | | | | |
| 4. Tests y mediciones | | | | |

## Mediciones frente a la 0.7.1

| Medida | TypeScript | Blood |
|---|---|---|
| Arranque de `nf --version` | | |
| `nf status` con la copia de la base real | | |
| Tamaño instalado | | |
| `GET /api/board` | | |
| Página del tablero | | |
| Memoria de `nf serve` en reposo | | |
