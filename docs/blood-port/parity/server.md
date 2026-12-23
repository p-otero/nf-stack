# Paridad del servidor del tablero (`nf serve`, `nf board`)

Inventario por lectura de código, sin ejecutar nada. Prefijos de ruta usados en cada `fichero:línea`:

- `S/` = `packages/cli/src/commands/` · `L/` = `packages/cli/src/` · `C/` = `packages/core/src/` · `K/` = `packages/contracts/src/`
- `B/` = `packages/board/` · `T/` = `packages/cli/test/` · `U/` = `packages/core/test/`

`JSON` significa `JSON.stringify` compacto: orden de inserción de claves y claves `undefined` omitidas. «Omitido» = la clave no aparece (no es `null`).

---

## 1. Ciclo de vida de `nf serve`

### 1.1 Órdenes, flags y salida

- [ ] `nf serve [--port <n>] [--background]`, `nf serve --private on|off|status`, `nf serve status`, `nf serve stop` — `L/help/system.ts:17-48`
- [ ] Flags de `serve`: `port` string, `background` bool, `private` string, ocultos `unless-stopped` bool y `background-server` string — `L/command-specs.ts:222-228`, ocultos `:254-256`
- [ ] `serve status` y `serve stop` no tienen flags propios — `L/command-specs.ts:229-230`; cero posicionales — `S/serve-background.ts:339`, `:395`, `S/serve.ts:326`
- [ ] Flags de `board`: `out` string, `json-only` bool — `L/command-specs.ts:221`
- [ ] Solo el PRIMER argumento decide el subcomando (`status`/`stop`); lo demás se parsea como `serve` — `S/serve.ts:324-325`
- [ ] Flags comunes `--json --project --actor --help` — `L/args.ts:34-39`
- [ ] `--help`/`-h` en posición de opción imprime la ayuda de `serve status`/`serve stop`/`serve` — `L/main.ts:76-81`, `:102-104`
- [ ] Error de uso: stderr `nf: <mensaje> (see 'nf help')`, código 2 — `L/main.ts:118-121`
- [ ] `NfError`: stderr `nf: <mensaje>`, código 1 — `L/main.ts:122-125`
- [ ] SQLite ocupado: `nf: the store is busy with another nf command; run the command again`, código 1 — `L/main.ts:126-133`
- [ ] Error inesperado: `nf: internal error: <texto>`, código 1; con `NF_DEBUG` añade la traza — `L/main.ts:135-138`
- [ ] Con `--json` se imprime una línea JSON en lugar del texto — `L/context.ts` (`emit`), usado en `S/serve.ts:396`, `:402`
- [ ] `--private` junto a `--port` o `--background`: error de uso `--private takes no --port or --background: it follows the board's port` — `S/serve.ts:328-333`
- [ ] `--private x`: error de uso `--private takes on|off|status, not 'x'` — `S/serve-private.ts:222-227`

### 1.2 Puerto

- [ ] Escucha solo en `127.0.0.1` (nunca `::1` ni `0.0.0.0`) — `S/serve-health.ts:9`, `S/serve-bind.ts:32`
- [ ] Puerto por defecto 4646 — `S/serve-health.ts:10`
- [ ] `--port` entero de 0 a 65535 vía `Number(text)` (acepta `"1e3"`, `"0x10"`, `""`→0): `--port needs a number from 0 to 65535, not '<x>'` — `L/args.ts:126-137`
- [ ] `--port 0` toma un puerto libre y se informa el real — `S/serve-bind.ts:25-29`, `S/serve.ts:390`
- [ ] En primer plano el defecto es siempre 4646, NO el puerto grabado — `S/serve.ts:336`
- [ ] En segundo plano sin `--port` usa el puerto de `server.json`, o 4646 — `S/serve-background.ts:238`, `:248`, `S/serve-state.ts:87`
- [ ] No busca otro puerto si está ocupado: `EADDRINUSE` lleva a sondear quién lo tiene — `S/serve-bind.ts:37-55`
- [ ] Otro error al escuchar: `port_unavailable`, `cannot listen on 127.0.0.1:<p>: <err>` — `S/serve-bind.ts:42-45`
- [ ] Puerto de otro proceso: `port_in_use`, `port <p> is already in use by another process; pass --port <n> (nf serve defaults to 4646)` — `S/serve-health.ts:97-101`
- [ ] nf con otro home: `nf_home_mismatch`, `nf serve is already running on port <p> with NF_HOME <home>; one server serves one store, so use that one or pass another --port` — `S/serve-health.ts:103-107`, `S/serve.ts:393-395`
- [ ] nf con el mismo home: se reutiliza, código 0 y el proceso termina — `S/serve.ts:392-401`

### 1.3 Arranque en primer plano

- [ ] Orden de arranque: `status`/`stop` → flags → `--private` → `--background` → salud → token → página → config de máquina → avisos → sync → outbox → bind → salida → entrada de Tailscale → timers — `S/serve.ts:322-424`
- [ ] El objeto de salud (versión incluida) se calcula una vez al arrancar y no cambia tras una actualización en disco — `S/serve.ts:89-90`, `:343`
- [ ] Token por ejecución: 32 bytes aleatorios en base64url sin relleno (43 caracteres) — `S/serve.ts:344`
- [ ] La página HTML se renderiza una vez y se guarda en memoria — `S/serve.ts:345-350`
- [ ] En un checkout, arrancar puede recompilar la página (`bun run board:build`) — `C/system/board-bundle.ts:79-112`
- [ ] Una config inválida impide arrancar el servidor (`invalid_machine_config`) — `S/serve.ts:351`, `C/system/machine-config.ts:38-42`
- [ ] Salida: JSON `{url,port,reused:false}` o `nf serve: http://localhost:<port>/ (live board with review actions and telemetry sync, 127.0.0.1 only)` — `S/serve.ts:402-405`
- [ ] Salida reutilizado: JSON `{url,port,reused:true}` o `nf serve: already running at <url>` — `S/serve.ts:396-399`
- [ ] La URL siempre es `http://localhost:<port>/` aunque escuche en 127.0.0.1 — `S/serve-health.ts:39`
- [ ] El servidor de primer plano NO escribe `server.json` — solo lo hace `S/serve-bind.ts:75-83`
- [ ] SIGINT y SIGTERM terminan ordenadamente — `S/serve-bind.ts:99-107`
- [ ] Cierre: retira la entrada de Tailscale, `closeAllConnections()` y `close()`, en ese orden — `S/serve.ts:417-418`, `S/serve-bind.ts:109-113`
- [ ] Notas de Tailscale en terminal: stderr `note: <línea>` — `S/serve.ts:406-408`

### 1.4 Config, variables y fuentes

- [ ] `$NF_HOME/config.yaml`: `sync.intervalMinutes` (defecto 10; 0 apaga el timer; negativo → error; fracciones válidas) — `C/system/machine-config.ts:19`, `:64-77`
- [ ] `serve.autoStart`: `true`/`false`/ausente (`null`) — `C/system/machine-config.ts:24`, `:75`
- [ ] Claves desconocidas: `<ruta>: unknown key (one of a|b)`; mensaje total `invalid machine config <fichero>:\n  <línea>…` — `C/system/machine-config.ts:38-42`, `:51-69`
- [ ] YAML inválido `yaml: <primera línea>`; ilegible `cannot be read: <err>`; documento vacío = `{}` — `C/system/machine-config.ts:46-49`, `:84-88`, `:101-104`
- [ ] El servidor lee la config solo al arrancar — `S/serve.ts:351`, `docs/configuration.md:116`
- [ ] `NF_PI_SESSIONS` o `~/.pi/agent/sessions` — `S/serve.ts:355`
- [ ] `NF_T3_STATE` o `~/.t3/userdata/statev2.sqlite` — `S/serve.ts:354`
- [ ] `NF_PRICES` y precios en caché, sin red; se releen en cada petición y en cada sync — `S/serve.ts:177`, `:356`
- [ ] Otras variables: `NF_HOME`, `NF_T3_CLI`, `T3CODE_CLI_PATH`, `NF_TAILSCALE_CLI`, `NF_TAILSCALE_STATUS_MS`, `NF_TAILSCALE_CHANGE_MS`, `NF_TAILSCALE_RETRY_MS`, `NF_DEBUG` — `C/coordination/coordinator-notifier.ts:86`, `S/serve-tailscale.ts:81,232,345`, `S/serve-tailnet.ts:30`, `L/main.ts:137`

### 1.5 Ficheros de estado: `$NF_HOME/serve/`

- [ ] Carpeta creada con `mkdir -p` al usarla — `S/serve-state.ts:66-68`
- [ ] `server.json` = `{"port":int,"pid":int,"version":string}` compacto, sin salto final — `S/serve-state.ts:24-28`, `:89-91`
- [ ] `stopped`: marcador vacío; su existencia mantiene apagado el tablero — `S/serve-state.ts:99-104`
- [ ] `starting`: marcador vacío con creación exclusiva (`wx`) — `S/serve-state.ts:163-175`
- [ ] `claimStart`: `first`; `busy` si mtime < 2 min; `retry` si es más viejo (y toca el mtime) — `S/serve-state.ts:21`, `:163-175`
- [ ] `starting` se borra cuando el servidor de fondo hace bind o cuando se reutiliza uno — `S/serve.ts:389`, `S/serve-background.ts:254`, `:261`
- [ ] `serve.log` — `S/serve-state.ts:64`
- [ ] `private.json` = `{"host":string,"port":int}` — `S/serve-state.ts:33`, `:114-116`
- [ ] `tailnet.json` = `{"port":int}`: entrada que nf añadió y no ha retirado — `S/serve-state.ts:38`, `:151-153`
- [ ] `private-retry.json` = `{"port":int,"reason":string}` — `S/serve-state.ts:42`, `:132-134`
- [ ] Cualquier fichero ausente, ilegible o mal formado se lee como `null`, nunca error — `S/serve-state.ts:70-76`, `:106-149`
- [ ] Escrituras NO atómicas; un registro a medio escribir (existe pero no decodifica) no cuenta como «otro servidor» — `S/serve-state.ts:89-97`
- [ ] Varios procesos escriben cada fichero según un reparto fijo (servidor, órdenes, lanzadores) — `S/serve-state.ts:46-51`

### 1.6 Log

- [ ] Línea: `<ISO UTC ms> <texto recortado por el final>\n`; un fallo al escribir se ignora — `S/serve-state.ts:199-205`
- [ ] Máximo 128 KiB: al pasarlo conserva la mitad nueva (64 KiB), empezando tras el primer `\n` — `S/serve-state.ts:182-191`
- [ ] Se recorta al abrirlo y cada 10 s en el servidor de fondo — `S/serve-state.ts:193-196`, `S/serve-background.ts:87-89`
- [ ] stdout y stderr del servidor de fondo van al log como líneas con fecha — `S/serve-state.ts:224-228`, `L/main.ts:86`
- [ ] Caída: escribe la traza y DESPUÉS `pid N crashed: <mensaje>`, que debe quedar la última; mensaje vacío → `String(error)`; código de salida 1 — `S/serve-state.ts:207-221`
- [ ] Fin: `pid N ended: signal|stopped|replaced|updated|uninstalled` — `S/serve-background.ts:69`, `:107-116`
- [ ] Líneas con contrato, leídas por otro proceso: `pid N private access at …` y `pid N private access is not available: …` — `S/serve-tailnet.ts:109-129`

### 1.7 `nf serve --background`

- [ ] Sin `--unless-stopped` borra `stopped`; con él y `stopped` presente no hace ni imprime nada (código 0) — `S/serve-background.ts:236-237`, `:292`
- [ ] `--port` distinto del grabado con tablero vivo: `already_running`, `nf serve already runs at <url>; run 'nf serve stop' before you change its port` — `S/serve-background.ts:239-247`
- [ ] Tablero propio ocupado → reutilizado con `busy:true` — `S/serve-background.ts:253-256`
- [ ] Puerto `other`/`silent` → `port_in_use`; otro home → `nf_home_mismatch` — `S/serve-background.ts:257-259`
- [ ] Mismo home y no reemplazable → reutilizado, también si es de terminal — `S/serve-background.ts:260-263`
- [ ] Mismo home, de fondo y versión anterior → se lanza uno nuevo que lo reemplaza — `S/serve-background.ts:264`, `S/serve-bind.ts:64-68`
- [ ] Espera hasta 60 s, sondeando cada 100 ms, a que `server.json` nombre un pid que responde y no sea el reemplazado — `S/serve-background.ts:180-202`
- [ ] Deja de esperar en cuanto ni el pid lanzado ni el grabado viven; acepta un servidor de terminal que ganó el puerto — `S/serve-background.ts:193-197`
- [ ] Fallo: `serve_failed`, `the background nf serve did not start: <última línea|no output> (log: <fichero>)` — `S/serve-background.ts:125-129`
- [ ] `--background` pedido a mano lanza aunque `starting` esté `busy` (ignora el resultado de `claimStart`); solo el auto-arranque respeta `busy` — `S/serve-background.ts:267-268`, `:442-443`
- [ ] Tras arrancar espera ≤5 s la publicación en Tailscale (`retrying`/`pending` → aviso) — `S/serve-background.ts:270-279`
- [ ] JSON `{url,port,pid,background,reused,busy}` — `S/serve-background.ts:295-296`
- [ ] Texto `nf serve: running|already running at <url> in the background|in a terminal (pid N)` + `, slow to answer` + `; private access is publishing in the background` + `; stop it with 'nf serve stop'` — `S/serve-background.ts:297-301`
- [ ] Varias órdenes simultáneas terminan informando todas del mismo servidor ganador — `S/serve-background.ts:180-202`, `T/serve-background.test.ts:314`

### 1.8 Lanzamiento del proceso

- [ ] Argumentos: `<exe> <NF_BIN> serve --background-server=<codeStamp|vacío> --port=<n>`, cwd = home — `S/serve-launch.ts:98-106`
- [ ] Windows: `%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe -NoProfile -NonInteractive -Command <script>`, 15 s, ventana oculta — `S/serve-launch.ts:64-83`
- [ ] El script crea el proceso con WMI `Win32_Process.Create`, `CreateFlags=8` (DETACHED_PROCESS), `ShowWindow=0` y las variables de entorno explícitas — `S/serve-launch.ts:49-61`
- [ ] Orden y carpeta viajan en `NF_LAUNCH_COMMAND`/`NF_LAUNCH_DIRECTORY`, que se borran antes de crear — `S/serve-launch.ts:51-53`, `:80`
- [ ] El pid se lee de stdout; si falla se usa `spawn` separado con stdio `ignore` — `S/serve-launch.ts:85-86`, `:107-118`
- [ ] Objetivo: sobrevive al job object con el que T3 mata al agente — `S/serve-launch.ts:92-97`, `T/serve-background.test.ts:345`
- [ ] No hereda handles: quien captura la salida de la orden no se queda colgado — `S/serve-launch.ts:93`, `T/serve-background.test.ts:56-70`
- [ ] Entorno: elimina `/^(T3CODE_(?!(CLI_PATH|HOME)$)|T3_ACP_|CLAUDE|CODEX_|AI_AGENT$)/i` — `S/serve-launch.ts:22`, `:33-36`
- [ ] `NF_HOME`, `NF_T3_STATE`, `NF_PI_SESSIONS`, `NF_PRICES` se vuelven absolutas respecto al cwd del que llama — `S/serve-launch.ts:16`, `:37-40`
- [ ] Lanzamiento sin esperar: `nf serve --background --unless-stopped --port=<n>`, stderr al log — `S/serve-launch.ts:125-145`

### 1.9 Reemplazo y vigilancia

- [ ] Nunca se mata un proceso: el viejo se va al ver que `server.json` ya no lo nombra — `S/serve-bind.ts:70-73`
- [ ] El nuevo escribe `server.json` ANTES de tener el puerto y reintenta bind cada 250 ms hasta 30 s — `S/serve-bind.ts:82-91`
- [ ] Si otro se adelanta en `server.json`, cede e informa del que ya corría — `S/serve-bind.ts:85`, `:92`
- [ ] Si el viejo no se va: `port_in_use`, `the nf serve <v> on port <p> did not leave it` — `S/serve-bind.ts:93-96`
- [ ] «Más viejo» = `!meetsMinimum(parseVersion(found), parseVersion(current))`; nunca se reemplaza uno igual o más nuevo — `S/serve-bind.ts:57-68`
- [ ] Vigilancia cada 1 s: `stopped` → `stopped`; `server.json` con otro pid o ausente → `replaced` — `S/serve-background.ts:83-86`, `:97-103`
- [ ] Huella de código cada 10 s; debe cambiar y repetirse en dos lecturas seguidas → `updated` — `S/serve-background.ts:87-95`
- [ ] Instalación incompleta (`null`) más de 10 min → `uninstalled` — `S/serve-background.ts:91`
- [ ] Con `updated` lanza su sucesor en el mismo puerto; con los demás motivos no — `S/serve-background.ts:114`
- [ ] Huella: sha256 hex de líneas `<ruta> <tamaño> <mtimeMs>` (o `<ruta> missing`) unidas por `\n` — `L/nf-code.ts:31-45`
- [ ] Rutas: npm = `package.json` + `dist/`; checkout = `package.json` y `src` de contracts/core/cli/board + `components.json` — `L/nf-code.ts:13-21`
- [ ] Necesarios (si falta uno, `null`): `bin/nf.js` + `package.json`, `main.js`, `board/index.html`, `model-traits.yaml` (npm) o `main.ts` (checkout) — `L/nf-code.ts:24-29`

### 1.10 Sonda de salud e instancia única

- [ ] `portHolder`: `GET /api/health` a 127.0.0.1 sin keep-alive; `free` (ECONNREFUSED), `nf` (200 y esquema válido), `other`, `silent` (timeout) — `S/serve-health.ts:60-87`
- [ ] Esquema aceptado: `{app:"nf",version,nfHome,pid?,background?}`; `pid` y `background` faltan en versiones < 0.6.0 — `S/serve-health.ts:15-22`
- [ ] Respuesta de más de 16 KiB → se corta — `S/serve-health.ts:13`, `:69`
- [ ] Tiempos: 1.500 ms al hacer bind y en `--private`, 5.000 ms en órdenes, 250 ms en auto-arranque, 1.000 ms al limpiar en auto-arranque — `S/serve-bind.ts:9`, `S/serve-private.ts:22`, `S/serve-background.ts:45-48`
- [ ] `portIsFree`: conexión TCP; solo ECONNREFUSED es libre — `S/serve-health.ts:47-58`
- [ ] Mismo home: compara `realpath`; si falla, `resolve` — `S/serve-health.ts:89-95`
- [ ] Tablero ocupado = puerto `silent` + `server.json` con ese puerto + pid vivo + mtime ≥ arranque del equipo − 2 s — `S/serve-background.ts:148-168`
- [ ] Pid vivo: señal 0; `EPERM` cuenta como vivo; pid ≤ 0 no — `S/serve-background.ts:135-142`

### 1.11 `nf serve status`

- [ ] Primero retira una entrada sobrante de Tailscale (nota a stderr) — `S/serve-background.ts:340`, `:322-333`
- [ ] JSON `{running,busy,url|null,port,pid|null,version|null,nfHome,background,stop|null,held|null,autoStart,autoStartOff|null,log}` — `S/serve-background.ts:358-373`
- [ ] Texto: `nf serve: running at <url> in the background|in a terminal[, slow to answer]` o `nf serve: not running[; <held>]` — `S/serve-background.ts:376-378`
- [ ] Filas de dos espacios + etiqueta rellena a 12: `pid`, `version`, `stop` (o `start  nf serve --background`), `home`, `auto-start`, `log` — `S/serve-background.ts:335`, `:379-388`
- [ ] `stop` = `nf serve stop` o `Ctrl+C in the terminal that runs it` — `S/serve-background.ts:349`
- [ ] `held`: `port N serves NF_HOME X`, `port N is in use by a process that does not answer`, `port N is in use by another process` — `S/serve-background.ts:350-357`
- [ ] Código 0 aunque no corra — `S/serve-background.ts:358`
- [ ] Solo mira el puerto grabado: un `nf serve --port` de terminal en otro puerto no aparece — `S/serve-background.ts:342-345`

### 1.12 `nf serve stop`

- [ ] Servidor de terminal: `serve_in_terminal`, `the nf serve at <url> runs in a terminal (pid N); stop it there`; no escribe `stopped` — `S/serve-background.ts:398-403`
- [ ] Escribe `stopped` aunque no haya servidor — `S/serve-background.ts:404-407`
- [ ] Espera ≤30 s a que el puerto quede libre o cambie el pid — `S/serve-background.ts:204-213`
- [ ] Si no se va: `serve_stuck`, `the nf serve at <url> (pid N) was told to stop and is still running` — `S/serve-background.ts:408-413`
- [ ] Retira entradas de Tailscale del puerto grabado y del publicado; notas a stderr — `S/serve-background.ts:414-417`, `S/serve-tailnet.ts:167-170`
- [ ] JSON `{stopped,port|null,pid|null}`; texto `nf serve: stopped|not running; it stays off until 'nf serve --background'` — `S/serve-background.ts:418-422`

### 1.13 Auto-arranque

- [ ] Tras el ÉXITO de `attempt start`, `task add`, `task deliver`, `coordinator register` — `S/attempt.ts:319`, `S/task.ts:322,333`, `S/coordinator.ts:32`, `S/serve-background.ts:452-455`
- [ ] La orden nunca falla ni espera por ello, tampoco con config inválida — `S/serve-background.ts:451-455`
- [ ] Apagado si `serve.autoStart: false`, si `NF_HOME` está puesto sin `true`, o si existe `stopped` — `S/serve-background.ts:306-315`
- [ ] Motivos en `status`: `serve.autoStart is false`, `NF_HOME is set; serve.autoStart: true turns it on`, `stopped with 'nf serve stop'; 'nf serve --background' turns it on again` — `S/serve-background.ts:308-313`
- [ ] Solo arranca si el puerto está libre o el tablero propio es más viejo; puerto ajeno → silencio — `S/serve-background.ts:434-439`
- [ ] Limpia una entrada de Tailscale sobrante antes de decidir, incluso con auto-arranque apagado — `S/serve-background.ts:429-430`
- [ ] Nota `note: starting the live board at <url> ('nf serve stop' keeps it off)` — `S/serve-background.ts:446`
- [ ] Nota de reintento `note: the live board did not start last time, trying again (log: <fichero>)` — `S/serve-background.ts:447`
- [ ] Relacionado, fuera de alcance: `nf t3 init --port` escribe el script Board en `t3.json` — `L/command-specs.ts:231`, `docs/board.md:289-310`

### 1.14 Trabajo de fondo del servidor

- [ ] Sync de telemetría inmediata al arrancar y luego cada intervalo tras acabar la anterior — `C/usage/sync-scheduler.ts:133-136`
- [ ] Vigilante cada 10 s del fin de intento más reciente; un fin nuevo dispara una sync; al arrancar no — `C/usage/sync-scheduler.ts:25`, `:125-145`
- [ ] El vigilante sigue activo con `intervalMinutes: 0` — `C/usage/sync-scheduler.ts:134-137`
- [ ] Una sola pasada a la vez; quien llega se une y recibe el mismo resultado — `C/usage/sync-scheduler.ts:97-107`
- [ ] Resultados `{kind:"ok",at,result}`, `{kind:"failed",at,message}`, `{kind:"skipped",at,reason:"no T3 or Pi usage source is readable"}` — `C/usage/sync-status.ts:6-9`, `C/usage/sync-scheduler.ts:27`, `:56`
- [ ] Hay fuente si existe el fichero de T3 o la carpeta de Pi — `C/usage/sync-scheduler.ts:187-189`
- [ ] Outbox cada 30 s como máximo, antes si algo vence; una pasada a la vez; un fallo no lo detiene — `C/coordination/outbox.ts:15`, `:60-85`
- [ ] Tras CADA respuesta refresca ubicaciones en segundo plano (sección 4.6) — `S/serve.ts:317-320`, `:379`

---

## 2. Rutas HTTP

### 2.0 Reglas comunes

- [ ] Orden: cabeceras de seguridad → admisión → `/api/sync` → accept/reject → `/api/answers` → retry de mensaje → retry de aviso → método ≠ GET (405) → `/` → health → board → questions → git → artifacts → 404 — `S/serve.ts:224-310`, `:376`
- [ ] La ruta se parsea con `new URL(req.url, "http://127.0.0.1")`: normaliza `..`, no decodifica `%xx`, distingue mayúsculas; URL inválida → 500 — `S/serve.ts:232`, `:378`
- [ ] JSON: `Content-Type: application/json; charset=utf-8`, `Vary: Accept-Encoding`, `Content-Length` — `S/serve-http.ts:33`, `:44-48`
- [ ] Gzip en TODO JSON, errores incluidos y sin tamaño mínimo, si `Accept-Encoding` trae `gzip` o `x-gzip` sin `q=0`; añade `Content-Encoding: gzip` — `S/serve-http.ts:6-14`, `:49-51`
- [ ] `Accept-Encoding: *` no activa gzip; no hay brotli ni deflate — `S/serve-http.ts:11`
- [ ] HTML y adjuntos nunca se comprimen — `S/serve.ts:217`, `:284`
- [ ] 304: solo `ETag` y las cabeceras de seguridad, cuerpo vacío (sin `Vary` ni `Cache-Control`) — `S/serve-http.ts:54-57`
- [ ] `If-None-Match` es igualdad exacta con un único valor, o `*`; ni listas ni `W/` — `S/serve-http.ts:59-62`
- [ ] El `ETag` es el mismo con y sin gzip — `S/serve.ts:185-190`, `T/serve.test.ts:355`
- [ ] 404: `{"error":"'<path>' is not an nf serve route"}` — `S/serve.ts:309`
- [ ] 405: `{"error":…}` con `Allow` — `S/serve.ts:132-137`
- [ ] Método ≠ GET fuera de rutas POST (HEAD y OPTIONS incluidos): 405, `Allow: GET`, `nf serve answers GET only`; también en rutas inexistentes — `S/serve.ts:280-282`
- [ ] Error no controlado: 500 `{"error":<texto>}`; con cabeceras ya enviadas solo cierra — `S/serve.ts:312-315`
- [ ] Health, questions, POST y errores no llevan `Cache-Control` ni `ETag` — `S/serve.ts:289`, `S/serve-answers.ts:220`, `S/serve-http.ts:44-48`

### 2.1 `GET /`

- [ ] 200 `text/html; charset=utf-8`, `Cache-Control: no-store`, `Content-Length`; sin ETag — `S/serve.ts:283-288`
- [ ] Ignora la query: `?project=` la lee el navegador — `B/src/board-data.ts:129-133`
- [ ] Solo pasa por la admisión (sección 3.2); el HTML contiene el token de escritura — `S/serve.ts:230-231`, `:345-350`

### 2.2 `GET /api/health`

- [ ] 200 `{app:"nf",version,nfHome,background,pid}` en ese orden de claves — `S/serve-health.ts:33-37`, `S/serve.ts:289`
- [ ] No abre el store y debe contestar mientras se construye un tablero grande — `S/serve.ts:289`, `C/board/board-cache.ts:77-88`

### 2.3 `GET /api/board[?project=<PREFIJO>]`

- [ ] Sin `project`: todos los proyectos; con él: uno, sin distinguir mayúsculas — `S/serve.ts:158-161`, `:291`
- [ ] Proyecto desconocido: 404 `project '<ref>' is not registered (known: AL, B|none)`; `?project=` vacío también es 404 — `S/serve.ts:162-167`
- [ ] 200 documento de la sección 4.1, `Cache-Control: no-store`, `ETag` — `S/serve.ts:187-190`
- [ ] ETag = `"` + sha256 hex del JSON + `"`, con `generatedAt:""`, `sync.running:false`, `sync.error:null`, `sync.skipped:null` y `telemetry.*.range:{from:"",to:""}` — `S/serve.ts:107-127`
- [ ] Por tanto un cambio solo de `running`/`error`/`skipped` responde 304 a un cliente que revalide — `S/serve.ts:107-112`
- [ ] El JSON se construye entero antes de decidir el 304 — `S/serve.ts:169-186`

### 2.4 `GET /artifacts/<id>`

- [ ] Regex `^/artifacts/([A-Za-z0-9]+)$` — `S/serve.ts:85`
- [ ] 200 con los bytes originales, `Cache-Control: private, max-age=3600`, `ETag "<sha256 guardado>"` — `S/serve.ts:215-221`
- [ ] Tipo por extensión: png, jpg/jpeg, webp, gif, webm, mp4, mov `video/quicktime`, mkv `video/x-matroska`; resto `application/octet-stream` — `C/system/artifacts.ts:8-22`, `S/serve.ts:218`
- [ ] 404 `attachment '<id>' is not recorded` / `is outside the artifact tree` / `cannot be read` — `S/serve.ts:201-214`
- [ ] Contención: `resolve(path)` empieza por `<home>/artifacts` + separador; no resuelve enlaces simbólicos y distingue mayúsculas — `S/serve.ts:204-208`
- [ ] Lee el fichero entero en memoria antes de mirar el ETag; sin `Range`/206 — `S/serve.ts:209-217`

### 2.5 `POST /api/tasks/<KEY>/accept` y `/reject`

- [ ] Regex `^/api/tasks/([A-Za-z0-9]+-[0-9]+)/(accept|reject)$` — `S/serve-write.ts:32`
- [ ] Método distinto: 405 `Allow: POST`, `review actions answer POST only` — `S/serve.ts:243-245`
- [ ] 403 `review actions come from this board's own page` (token u origen, sección 3.3) — `S/serve-write.ts:194-196`
- [ ] 415 `review actions take an application/json body`; regex `/^application\/json\s*(;|$)/i` — `S/serve-write.ts:197-199`
- [ ] 413 `the body is larger than 16384 bytes`; límite 16 KiB inclusive, contado al leer (no por `Content-Length`) — `S/serve-write.ts:35`, `:105-133`, `:204-208`
- [ ] Cuerpo `{shown:{attempt:string|null,commit:string|null,updatedAt:string},comment?:string}`; claves extra se ignoran; `comment:null` es inválido — `S/serve-write.ts:39-48`
- [ ] 400 `the body must be JSON like {"shown": {"attempt", "commit", "updatedAt"}, "comment": "..."}` — `S/serve-write.ts:210-215`
- [ ] 404 `task '<ref>' is not recorded` — `S/serve-write.ts:219-220`
- [ ] 200 `{key,action:"accept"|"reject",status,notice:{state,reason?}}` — `S/serve-write.ts:250-255`
- [ ] `notice.state`: `sending` se informa como `pending`; `reason` solo con `failed`, `no_coordinator`, `expired` — `S/serve-write.ts:150-164`
- [ ] Espera ≤5 s el primer envío; el envío sigue después — `S/serve-write.ts:37`, `:167-183`
- [ ] Errores: `not_found`→404, `invalid_value`→400, otro `NfError`→409, resto→500; cuerpo `{error}` — `S/serve-write.ts:135-142`
- [ ] 409 con `code:"task_changed"` solo para una decisión obsoleta — `S/serve-write.ts:140`

### 2.6 `POST /api/tasks/<KEY>/notices/<id>/retry`

- [ ] Regex `^/api/tasks/([A-Za-z0-9]+-[0-9]+)/notices/([A-Za-z0-9]+)/retry$` — `S/serve-write.ts:33`
- [ ] 405 `notice retries answer POST only` — `S/serve.ts:272-274`
- [ ] 403 `notice retries come from this board's own page`; 415 `notice retries take an application/json body`; 413 a 16 KiB — `S/serve-write.ts:270-284`
- [ ] El contenido del cuerpo no se mira (vacío vale); la página manda `{}` — `S/serve-write.ts:276-285`, `B/src/board-data.ts:253`
- [ ] 404 `notice '<id>' is not recorded` / `notice '<id>' belongs to <KEY>, not <ref>` (clave comparada con mayúsculas exactas) — `S/serve-write.ts:287-294`
- [ ] 409 `notice <id> is <estado>; only a failed or expired notice is sent again` — `C/persistence/coordinator-notices.persistence.ts:188-198`
- [ ] 200 `{key,notice:{state,reason?}}`, con la misma espera de 5 s — `S/serve-write.ts:296-298`

### 2.7 `POST /api/answers`

- [ ] 405 `answers are sent with POST` — `S/serve.ts:252-254`
- [ ] 403 `answers come from this board's own page`; 415 `answers take an application/json body`; 413 `the body is larger than 65536 bytes` — `S/serve-answers.ts:31`, `:93-114`
- [ ] Cuerpo `{answers:[{question:string,option?:string|null,text?:string|null}]}`; `question` es id o clave (`AN-Q1`, `q1`) — `S/serve-answers.ts:34-43`, `C/persistence/questions.persistence.ts:66-67`, `:175-195`
- [ ] 400 (también lista vacía) `the body must be JSON like {"answers": [{"question": "...", "option": "o1"}]}` — `S/serve-answers.ts:130-134`
- [ ] Todas rechazadas: 409 `{error:<motivos unidos por \n>,answers,messages:[]}` — `S/serve-answers.ts:139-148`
- [ ] 200 (al menos una aceptada) `{answers:[…],messages:[…]}` — `S/serve-answers.ts:149-150`
- [ ] `answers[]`: `{question:<id>,key,outcome:"answered"}` o `{question,key:string|null,outcome:"refused",reason}`, en el orden enviado — `C/coordination/questions.ts:189-196`, `:264-289`
- [ ] `messages[]`: `{id,thread,state,delivery,reason}`; `sending`→`pending`; `reason` solo si `failed`, si no `null` — `S/serve-answers.ts:54-63`
- [ ] Envía los mensajes en paralelo y espera ≤5 s en total — `S/serve-answers.ts:66-90`

### 2.8 `POST /api/messages/<id>/retry`

- [ ] Regex `^/api/messages/([A-Za-z0-9]+)/retry$` — `S/serve-answers.ts:29`
- [ ] 405 `message retries answer POST only`; 403/415 con `message retries …`; 413 a 64 KiB — `S/serve.ts:260-262`, `S/serve-answers.ts:164`
- [ ] 200 `{message:{id,thread,state,delivery,reason}}` — `S/serve-answers.ts:175-176`
- [ ] 404 `message <id> not found` — `C/persistence/questions.persistence.ts:312`
- [ ] 409 `message <id> belongs to machine <M>; only that machine sends it` / `message <id> is <estado>; only a failed message is sent again` — `C/persistence/questions.persistence.ts:386-403`

### 2.9 `GET /api/questions`

- [ ] Query `project` (vacío = todos, distinto de `/api/board`), `state=closed|waiting` (defecto `closed`), `search`, `before` — `S/serve-answers.ts:189-218`
- [ ] 404 `project '<ref>' is not registered`; 400 `state is closed or waiting` — `S/serve-answers.ts:196-202`
- [ ] 200 `{questions:[QuestionView]}`, máximo 50, más nuevas primero; `blocks` sin `title` — `S/serve-answers.ts:32`, `:214-224`
- [ ] `closed` = `answered`, `answered_in_chat`, `withdrawn` — `S/serve-answers.ts:208-211`
- [ ] `search`: cada palabra (Y) en título, contexto o texto de respuesta con `LOWER … LIKE`, escapando `%`, `_`, `\` — `C/persistence/questions.persistence.ts:221-226`
- [ ] `before`: `COALESCE(closed_at, asked_at) < before`, como texto — `C/persistence/questions.persistence.ts:227-229`

### 2.10 `POST /api/sync`

- [ ] 405 `the telemetry sync answers POST only` — `S/serve.ts:233-236`
- [ ] 403 `the sync comes from this board's own page` — `S/serve-sync.ts:29-31`
- [ ] No comprueba `Content-Type`, no lee cuerpo ni pone límite — `S/serve-sync.ts:23-36`
- [ ] Dispara el reintento de avisos y mensajes sin esperarlo y saltándose su espera — `S/serve-sync.ts:32`, `C/coordination/outbox.ts:78`
- [ ] Espera a que acabe la pasada, propia o en curso — `S/serve-sync.ts:33`
- [ ] 200 `{kind:"ok",at,result}` o `{kind:"skipped",at,reason}`; fallo 500 `{error:<mensaje>}` — `S/serve-sync.ts:34-35`

### 2.11 Git de solo lectura

- [ ] Todas GET, 200 con `Cache-Control: no-store`, sin ETag — `S/serve-git.ts:145-146`
- [ ] Error `{error,code}`: `invalid_value` 400, `repo_outside_workspace` 403, `not_found` 404, otro código 500; no `NfError` → 500 `{error}` — `S/serve-git.ts:24-33`
- [ ] Parámetro obligatorio ausente o vacío: 400 `{error:"pass <nombre>",code:"invalid_value"}` — `S/serve-git.ts:37-41`, `:139-141`
- [ ] Proyecto desconocido: 404 `project '<p>' is not registered (known: …)` con `code` — `C/git/git-api.ts:54`
- [ ] `/api/git/<otro>` → 404 genérico sin `code` — `S/serve-git.ts:123-124`
- [ ] `GET /api/git/repos?project` → `[{id,path,branch,head,dirty,uncommitted,ahead,behind,upstream,remote,commits}]` — `S/serve-git.ts:71-72`, `K/git.ts:24-42`
- [ ] `GET /api/git/worktrees?project&repo` → `[{path,branch,head,main,locked,prunable}]`, la principal primero — `S/serve-git.ts:73-76`, `K/git.ts:131-144`
- [ ] `GET /api/git/branches?project&repo[&worktree]` → `[{name,head,current,upstream,ahead,behind,unpushed,base,updatedAt,author}]`, hasta 200 por fecha — `S/serve-git.ts:77-85`, `K/git.ts:44-59`, `C/git/git-branches.ts:11`
- [ ] `GET /api/git/log?project&repo[&worktree][&branch][&all=1|true][&cursor][&limit]` → `{commits,total,next}` — `S/serve-git.ts:86-94`, `K/git.ts:77-82`
- [ ] `limit` 100 por defecto, 1–500, solo dígitos (`1e2` → 400); `cursor` = desplazamiento en dígitos; `next` = `String(skip+limit)` o `null`; `all` gana a `branch` — `C/git/git-history.ts:10-11`, `:157-206`
- [ ] Commit: `{sha,parents,author,email,date,subject,body,refs,filesChanged,insertions,deletions}` — `K/git.ts:61-74`
- [ ] `GET /api/git/commit?project&repo&sha` (`sha` admite refs) → `{commit,parent,files,patch,truncated,tree,treeTruncated}` contra el primer padre — `S/serve-git.ts:95-103`, `K/git.ts:104-113`, `C/git/git-history.ts:235-262`
- [ ] `GET /api/git/compare?project&repo&base&head` → `{base,head,mergeBase,ahead,behind,commits,commitsTruncated,files,patch,truncated}`, 300 commits — `S/serve-git.ts:104-113`, `K/git.ts:116-127`, `C/git/git-history.ts:9`
- [ ] `GET /api/git/worktree?project&repo[&worktree]` o `?task=<KEY>` → `{repo,path,branch,head,staged,unstaged,untracked,untrackedTruncated}` — `S/serve-git.ts:114-122`, `K/git.ts:146-157`
- [ ] Sin `task` ni pareja: 400 `pass project and repo, or task`; tarea sin worktree local: 404 `task '<k>' has no worktree on this machine` — `C/git/git-api.ts:192-206`
- [ ] `GET /api/tasks/<KEY>/branch` → `TaskBranch` o `null` con 200; tarea inexistente 404 `task '<k>' is not recorded` — `S/serve-git.ts:22`, `:67-68`, `C/git/git-api.ts:139-141`, `:267-277`
- [ ] `TaskBranch`: `{task,attempt,repo,repoPath,name,head,base,upstream,ahead,behind,unpushed,worktree,uncommitted,commits[{…commit,pushed}],commitsTruncated,pullRequest:{url,number,state}|null}`, 200 commits — `K/git.ts:160-194`, `C/git/git-api.ts:30`
- [ ] Cambio de fichero `{path,status,from,additions,deletions}`; estados `added,modified,deleted,renamed,copied,type_changed,unmerged,unknown` — `K/git.ts:4-13`, `:85-93`
- [ ] Parche cortado en límite de fichero a 2 MiB o 300 ficheros con `truncated:true` — `K/git.ts:18`, `C/git/git-diff.ts:76-91`
- [ ] Sin seguimiento: 2.000 ficheros, lotes de 8, `git diff --no-index -- /dev/null <ruta>` (códigos 0 y 1 válidos); un fichero desaparecido queda sin contar — `C/git/git-worktree.ts:16-17`, `:111-175`
- [ ] Árbol de un commit: 4 MiB, `treeTruncated` — `C/git/git-history.ts:8`, `:245`
- [ ] Args fijos: `--no-optional-locks -c core.quotepath=false -c core.fsmonitor=false -c color.ui=never -c log.showSignature=false -c diff.noprefix=false -c diff.mnemonicPrefix=false -c diff.relative=false` — `C/git/git-read.ts:10-26`
- [ ] Entorno: `GIT_OPTIONAL_LOCKS=0 GIT_TERMINAL_PROMPT=0 GIT_PAGER=cat PAGER=cat LC_ALL=C`; quita `GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR` — `C/git/git-read.ts:28-41`
- [ ] 30 s y 64 MiB por orden; al llegar al tope mata git y devuelve lo leído — `C/git/git-read.ts:43-44`, `:90-102`
- [ ] Fallo de git: `git_failed`, `git <args> failed in <cwd>: <1.ª línea de stderr|exit N>` → 500 — `C/git/git-read.ts:58-62`, `:112-113`
- [ ] Flags de diff: `--no-color --no-ext-diff --no-textconv --find-renames --src-prefix=a/ --dst-prefix=b/` — `C/git/git-diff.ts:16-23`
- [ ] Un ref del cliente solo llega a git tras `--end-of-options` en `rev-parse`; el resto usa shas validados — `C/git/git-history.ts:25-57`
- [ ] Mensajes: `'<x>' is not a branch, tag or commit` (400), `'<x>' is not a commit here` (404), `cursor '<x>' is not one this log returned` (400), `limit must be a whole number from 1 to 500` (400) — `C/git/git-history.ts:63-66`, `:165-170`
- [ ] Workspace = raíz de proyecto T3 más profunda que contiene el checkout; si no, el checkout — `C/git/git-workspace.ts:34-39`
- [ ] `repo` debe estar dentro del workspace por ruta real, ser top level y tener dentro su git common dir (bloquea `.git` que apunta fuera) — `C/git/git-workspace.ts:85-130`
- [ ] Mensajes: `repository '<r>' is outside the project's workspace` (403), `repository '<r>' does not exist`, `'<r>' is not the top level of a git repository` — `C/git/git-workspace.ts:85`, `:116`, `:124`
- [ ] `worktree` debe ser uno de `git worktree list`; si no, 400 `'<w>' is not a worktree of this repository`; `worktree=` vacío no equivale a ausente — `C/git/git-worktree.ts:77-90`
- [ ] Escaneo de repos: 4 niveles, 5.000 carpetas, lista de carpetas omitidas; id relativo con `/`, `.` = raíz — `C/git/git-workspace.ts:9-71`
- [ ] Git ≥ 2.41 usa `%(ahead-behind:<sha>)`; antes, una orden por rama; la versión solo se recuerda si contestó — `C/git/git-branches.ts:15-31`, `:109-165`

### 2.12 Actualización en vivo

- [ ] Solo sondeo: no hay SSE ni WebSocket — `B/src/components/nf/board-page.tsx:44`
- [ ] `/api/board` cada 5.000 ms, no con la pestaña en segundo plano — `B/src/components/nf/board-page.tsx:44-45`
- [ ] Git de la tarea abierta cada 15.000 ms — `B/src/components/nf/task-git-state.ts:16`, `:83-119`
- [ ] La página manda `Accept: application/json`, no `If-None-Match`; con `no-store` el navegador tampoco revalida, así que el 304 solo sirve a clientes propios — `B/src/board-data.ts:163-164`, `S/serve.ts:188`
- [ ] Un sondeo fallido se muestra al momento, sin reintento interno — `B/src/main.tsx:20-21`

---

## 3. Seguridad

### 3.1 Cabeceras

- [ ] En toda respuesta, también 304/403/405/500: `Content-Security-Policy: frame-ancestors 'none'` — `S/serve-http.ts:18`, `S/serve.ts:376`
- [ ] `X-Frame-Options: DENY` — `S/serve-http.ts:19`
- [ ] `X-Content-Type-Options: nosniff` — `S/serve-http.ts:20`
- [ ] La CSP no limita scripts ni estilos (la página los lleva inline) — `S/serve-http.ts:17-21`
- [ ] No hay cookies, CORS, `Referrer-Policy` ni HSTS — `S/serve-http.ts:17-52`

### 3.2 Admisión, antes de cualquier ruta (GET incluidas)

- [ ] `Host` en minúsculas debe ser exactamente `localhost:<port>` o `127.0.0.1:<port>` (contra DNS rebinding) — `S/serve-access.ts:8`, `:83-84`
- [ ] `[::1]:<port>` y un `Host` sin puerto se rechazan — `S/serve-access.ts:8`, `:17-18`
- [ ] `Host` local con cabecera `/^(?:tailscale-.*|x-forwarded-for|x-forwarded-host)$/`: 403 `a forwarded request must name the board's tailnet address` — `S/serve-access.ts:13`, `:85-87`
- [ ] `Forwarded` y `X-Forwarded-Proto` no están en esa lista — `S/serve-access.ts:13`
- [ ] Otro `Host`: 403 `nf serve answers only at its own address` — `S/serve-access.ts:89-91`
- [ ] Dirección tailnet válida solo si `private.json` existe y su `port` es el del servidor; se relee en cada petición, así `off` corta al instante — `S/serve-access.ts:40-45`
- [ ] Tailnet con `Tailscale-Funnel-Request` o sin `Tailscale-User-Login`: 403 `this board opens only for the Tailscale login that owns its machine` — `S/serve-access.ts:92-95`
- [ ] Dueño desconocido: 503 `nf cannot ask Tailscale who owns this machine right now` — `S/serve-access.ts:96-98`
- [ ] Login = dueño exacto, con mayúsculas, comparando sha256 en tiempo constante; si no, el mismo 403 — `S/serve-access.ts:69-72`, `:99-101`
- [ ] Caché del dueño 60 s, o 10 s si no se supo; una sola consulta en vuelo — `S/serve-access.ts:14-15`, `:28-50`
- [ ] El puerto comparado es el real tras el bind (necesario con `--port 0`) — `S/serve.ts:381-384`, `:390`

### 3.3 Escritura (CSRF)

- [ ] Los cinco POST exigen `X-NF-Board-Token`, `Origin` y `Host` — `S/serve-write.ts:34`, `:92-96`
- [ ] `Origin` debe estar entre los locales o el de tailnet Y ser igual a `http://` + `Host` en minúsculas (no se mezclan localhost, 127.0.0.1 y tailnet) — `S/serve-write.ts:81-84`, `:97-100`
- [ ] Token comparado por sha256 con `timingSafeEqual` — `S/serve-write.ts:72-78`, `:101`
- [ ] Orden de comprobación: método 405 → guardia 403 → tipo 415 → tamaño 413 → forma 400 → existencia 404 → negocio 409 — `S/serve.ts:239-279`, `S/serve-write.ts:194-220`
- [ ] El token viaja solo en el HTML; un reinicio invalida las páginas abiertas (403 al escribir) — `S/serve.ts:344-350`
- [ ] Las lecturas no exigen token: cualquier proceso local puede leer — `S/serve.ts:280-309`

### 3.4 Tailscale: órdenes e identidad

- [ ] Búsqueda: `NF_TAILSCALE_CLI`, luego PATH, luego rutas de instalación (Windows `%ProgramFiles%\Tailscale\tailscale.exe`; mac 3 rutas; Linux 3 rutas) — `S/serve-tailscale.ts:53-90`
- [ ] Un `.cmd`/`.bat` se ejecuta con `cmd.exe /d /s /c ""<ruta>" args"` sin reescapar — `S/serve-tailscale.ts:89-106`
- [ ] `tailscale status --json`, 10 s (`NF_TAILSCALE_STATUS_MS`) — `S/serve-tailscale.ts:8`, `:228-237`
- [ ] `tailscale serve status --json`, 10 s — `S/serve-tailscale.ts:307-311`
- [ ] Publicar: `tailscale serve --bg --http=<port> http://127.0.0.1:<port>`, 30 s (`NF_TAILSCALE_CHANGE_MS`) — `S/serve-tailscale.ts:9`, `:352-353`
- [ ] Retirar: `tailscale serve --http=<port> off` — `S/serve-tailscale.ts:356-357`
- [ ] Nunca ejecuta `funnel`, `up`, `down` ni `sudo` — `S/serve-tailscale.ts:351`, `T/fake-tailscale.ts:5-8`
- [ ] Los timeouts por variable: número > 0, mínimo 1 ms, máximo 2^31−1; inválido → defecto — `S/serve-tailscale.ts:11-21`
- [ ] `UserID` es de 64 bits: se conserva el texto original del JSON — `S/serve-tailscale.ts:167-176`
- [ ] Identidad: `BackendState` = `Running`, sin `Tags`, `DNSName` sin punto final y en minúsculas, `MagicDNSEnabled` ≠ false, dueño = `User[UserID].LoginName` — `S/serve-tailscale.ts:195-225`
- [ ] Textos por causa: no instalado, no arrancado, `Stopped`, `NeedsLogin`, `NeedsMachineAuth`, otro estado, etiquetado, MagicDNS apagado, sin dueño — `S/serve-tailscale.ts:77-78`, `:184-193`, `:203-223`
- [ ] Clasificación de la entrada: `free`, `ours`, `renamed`, `foreign`, `funnel` — `S/serve-tailscale.ts:266`, `:291-299`
- [ ] `ours`: TCP solo HTTP, un único handler `/` con proxy exacto `http://127.0.0.1:<port>` y clave `<host>:<port>` — `S/serve-tailscale.ts:272-277`, `:291-299`
- [ ] Una entrada `Web` sin TCP es inerte (`free`); las capas `Foreground` cuentan como `foreign` o `funnel` — `S/serve-tailscale.ts:286-293`, `:324-328`
- [ ] Rechazo Funnel y ajeno, sin cambiar nada: `port N is published to the internet with Tailscale Funnel; nf never serves the board there. …` / `Tailscale already serves another target on port N …` — `S/serve-tailscale.ts:359-379`
- [ ] Linux sin permiso: `tailscale serve needs operator rights on Linux: run 'sudo tailscale set --operator=$USER' once, then try again` — `S/serve-tailscale.ts:331-336`
- [ ] Otro fallo: `tailscale serve failed: <1.ª línea|tailscale did not answer|no reason given>` — `S/serve-tailscale.ts:337-341`
- [ ] Lectura fallida: `tailscale serve status failed: tailscale did not answer|<1.ª línea>|no readable answer`; salida acumulada hasta 1 MiB por canal — `S/serve-tailscale.ts:10`, `:125-130`, `:313-323`
- [ ] Solo un timeout de `serve status` o de un cambio marca `timedOut` y permite reintentar — `S/serve-tailscale.ts:314-319`, `:338-341`, `S/serve-tailnet.ts:98-102`
- [ ] Publicar es idempotente: no llama a `--bg` si ya es `ours` — `S/serve-tailscale.ts:382-389`
- [ ] Retirar solo lo propio; `renamed` se publica primero con el nombre nuevo y luego se quita — `S/serve-tailscale.ts:391-405`

### 3.5 Tailscale: publicación con el servidor

- [ ] La entrada se publica al escuchar y se retira antes de cerrar (≤15 s) — `S/serve.ts:409`, `:417`, `S/serve-tailnet.ts:23`, `:140-164`
- [ ] Publicar no retrasa la salida ni las peticiones — `S/serve-tailnet.ts:210-235`
- [ ] El tablero de fondo lleva la dirección a su puerto (reescribe `private.json`, retira la del viejo); el de terminal solo publica si su puerto es el de `private.json` — `S/serve-tailnet.ts:79-97`
- [ ] Si se apaga mientras publica, retira lo publicado — `S/serve-tailnet.ts:90-93`
- [ ] Reintento solo si Tailscale no contestó y solo en segundo plano: 30, 60, 120, 300 s y luego 300 s — `S/serve-tailnet.ts:24`, `:101`, `:192-227`
- [ ] `NF_TAILSCALE_RETRY_MS`: lista CSV, mínimo 1.000 ms, inválidos ignorados — `S/serve-tailnet.ts:29-38`
- [ ] `private-retry.json` con `tailscale did not answer` mientras reintenta; se borra al lograrlo, al parar o al apagar — `S/serve-tailnet.ts:25`, `:188-191`, `:210-218`, `:237-246`
- [ ] Notas: `private access at <url>`, `private access is not available: <motivo>`, `private access paused until the board starts again`, `removed nf's Tailscale entry on port N; private access is off` — `S/serve-tailnet.ts:97-100`, `:151-153`
- [ ] Fallo al retirar: `could not remove the Tailscale entry on port N: <motivo>; remove it with 'tailscale serve --http=N off'` — `S/serve-tailnet.ts:43-44`
- [ ] En el log esas líneas llevan `pid N ` delante; en terminal no — `S/serve-tailnet.ts:185-187`
- [ ] Una entrada que dejó una caída la retira la siguiente orden (`serve status` o una escritura con auto-arranque), salvo que el tablero propio viva u ocupe el puerto — `S/serve-background.ts:317-333`
- [ ] El login del dueño nunca aparece en salidas ni en el log — `T/serve-private.test.ts:241-244`, `:483`

### 3.6 `--private on|off|status`

- [ ] `on`: identidad, comprobar puerto, escribir `private.json`, limpiar puerto anterior; publica solo si el tablero corre — `S/serve-private.ts:78-105`
- [ ] Si publicar falla restaura el `private.json` anterior (o lo borra) — `S/serve-private.ts:96-101`
- [ ] Con el tablero apagado solo graba la elección y limpia sobrantes — `S/serve-private.ts:102-105`
- [ ] Salida `on`: JSON `{private:true,url,port,running}`; texto de 3 líneas, más `the board is not running, so nothing is published yet; the address works once it starts ('nf serve --background')` — `S/serve-private.ts:45-46`, `:106-114`
- [ ] Errores: código `tailscale_unavailable` o `serve_failed` — `S/serve-private.ts:29-37`
- [ ] `off`: borra `private.json` ANTES de hablar con Tailscale; siempre código 0 — `S/serve-private.ts:117-146`
- [ ] Salida `off`: `{private:false,removed:false}` si no estaba; si no `{private:false,removed,note|null}` — `S/serve-private.ts:125-144`
- [ ] Notas de `off`: `the Tailscale entry on port N is not the board's, so nf left it` / `the board refuses its tailnet address already, but nf could not remove the Tailscale entry (<motivo>); remove it later with 'tailscale serve --http=N off'` — `S/serve-private.ts:136-141`
- [ ] `status`: `{private:false}` o `{private:true,url,port,tailscale,entry,running,retrying}`; filas `tailscale`, `entry`, `board`, `who` — `S/serve-private.ts:167-219`
- [ ] `status` apagado no llama a Tailscale — `S/serve-private.ts:170-176`, `T/serve-private.test.ts:219`
- [ ] Textos de `entry` según estado, si corre y si reintenta — `S/serve-private.ts:148-163`

---

## 4. Datos del tablero

### 4.1 Documento de `/api/board` (orden de claves)

- [ ] `tasks: TaskView[]` proyectos en el orden del store, tareas por `seq` — `C/board/board-data.ts:82-104`, `C/persistence/board-records.persistence.ts:57-58`
- [ ] `stages: {id,label,tone?}[]` unión sin repetir id — `C/board/board-data.ts:57-66`, `K/board.ts:180-184`
- [ ] `telemetry: {strategy,model,coordinator}` (TelemetryView cada uno) — `C/board/board-data.ts:105-110`
- [ ] `sync: {lastRunAt:string|null,running:boolean,error:string|null,skipped:string|null}` — `C/usage/sync-status.ts:18-37`
- [ ] `inbox: {questions,messages,coordinators,waiting}` — `C/board/inbox-view.ts:194-205`
- [ ] `project: string|null` prefijo elegido — `C/board/board-data.ts:130`
- [ ] `projects: {prefix,name}[]` siempre TODOS los del store — `C/board/board-data.ts:68-71`, `:131`
- [ ] `generatedAt: string` ISO UTC con ms — `C/board/board-data.ts:132`, `S/serve.ts:173`
- [ ] `timeZone: string` zona IANA de la máquina, `UTC` si no se sabe — `C/board/board-data.ts:21-23`
- [ ] La página valida el sobre entero: si falta una clave muestra `the board API answered with an unexpected shape` — `B/src/board-data.ts:80-96`, `:169`

### 4.2 `TaskView`

- [ ] Esquema — `K/board.ts:198-255`; construcción — `C/board/board-view.ts:163-248`; se decodifica contra el esquema antes de salir — `C/board/board-view.ts:370`
- [ ] `id` clave (`AL-001`), `title`, `goal`, `project` (nombre, no prefijo), `status` — `C/board/board-view.ts:197-201`
- [ ] `ready: boolean` solo en `todo` — `C/board/board-view.ts:202`
- [ ] `profile`, `analysisMode` omitidos si son null — `C/board/board-view.ts:203-204`
- [ ] `dependsOn: {id,title,status}[]`; dependencias no encontradas se saltan — `C/board/board-view.ts:205-210`
- [ ] `acceptance: {text,result,evidence?,attempt?,commit?,checkedAt?,staleSince?}[]` — `C/board/board-view.ts:211-219`
- [ ] `attempts: AttemptView[]` en orden `seq` — `C/board/board-view.ts:220-229`
- [ ] `activeAttemptId` último intento vivo — `C/board/board-view.ts:191`, `:230`
- [ ] `decisionNeeded` — `C/board/board-view.ts:231`
- [ ] `uiChange: string` solo en tareas `ui`, `small (42 lines, 2 files)` / `large (<motivos>)` — `C/board/board-view.ts:232`, `:330-342`, `C/domain/ui-change.ts:92-128`
- [ ] `awaitingApproval: true` solo si `review` y (`ui` o diseño); si no, omitido — `C/board/board-view.ts:195`, `:233`
- [ ] `usage` omitido sin eventos — `C/board/board-view.ts:234`
- [ ] `counts: {attempts,repairs,reviews,humanInterventions}` — `C/board/board-view.ts:235-240`
- [ ] `acceptedFirstPass: boolean` — `C/board/board-view.ts:241`
- [ ] `labels`: `UI`, `Design` en ese orden, omitido si vacío — `C/board/board-view.ts:194`, `:242`
- [ ] `attachments`, `links`, `location` omitidos si vacíos — `C/board/board-view.ts:243-245`
- [ ] `updatedAt` texto exacto del store (se compara en `shown`) — `C/board/board-view.ts:246`
- [ ] `notice: {id,state,delivery|null,reason|null}` último aviso, estado crudo (incluye `sending`), tras `updatedAt` — `C/board/notice-view.ts:6-25`, `K/board.ts:188-195`

### 4.3 `AttemptView`

- [ ] Esquema — `K/board.ts:68-113`; construcción — `C/board/board-view.ts:106-161`
- [ ] `id`, `kind`, `status`, `profile` (del intento o de la tarea) — `C/board/board-view.ts:118-125`
- [ ] `configured: {provider,model,effort?}`; proveedor/modelo ausentes = `unknown`; `effort` = primera opción escalar en el orden de claves del JSON — `C/board/attempt-presentation.ts:11-29`
- [ ] `executed` solo si el modelo ejecutado difiere — `C/board/attempt-presentation.ts:32-40`
- [ ] `fallbacks: {agent,reason}[]`; entradas mal formadas se descartan — `C/board/attempt-presentation.ts:43-50`
- [ ] `contextMode`, `sourceThread:{id}`, `reason`, `repairOf` — `C/board/board-view.ts:129-134`
- [ ] `thread: {id,href?}`; `t3code://threads/<entorno>/<encodeURIComponent(hilo)>` si hay entorno y `t3DeepLinks`; si no, el enlace guardado; `t3-thread:` nunca — `C/board/attempt-presentation.ts:53-77`
- [ ] `startedAt`, `endedAt?` — `C/board/board-view.ts:143-144`
- [ ] `liveness`: `running|idle|waiting_input|suspect_dead|finished` — `K/board.ts:58-66`
- [ ] Desde T3 si se pudo leer — `C/board/board-view.ts:73-94`, `:266-278`
- [ ] Si no, heurística: ≤10 min `running`, ≤6 h `idle`, más `suspect_dead`; `dispatching`→`running`; `unknown`→`suspect_dead` — `C/board/board-view.ts:42-43`, `:57-70`
- [ ] `livenessEvidence`, `lastActivityAt` — `C/board/board-view.ts:117`, `:146-147`
- [ ] `usage`, `checks: {name,result,note?}[]`, `commits` — `C/board/board-view.ts:148-158`
- [ ] `blocker: {kind,summary,retryAt?}` solo en `failed` con detalle — `C/board/board-view.ts:96-104`

### 4.4 Uso y telemetría

- [ ] `Quantity = {value:number|null,quality:"measured"|"estimated"|"derived"|"unknown",source?}`; null sii `unknown` — `K/board.ts:8-22`
- [ ] `UsageSummary`: `inputTokens,outputTokens,cacheReadTokens,cacheWriteTokens,reasoningTokens,costUsd,durationMs?` — `C/board/project-records.ts:42-54`
- [ ] Desconocido nunca es cero; agregados de subagentes excluidos — `C/board/project-records.ts:14-23`
- [ ] Coste `measured`/`pi`, o `estimated`/`litellm` si algún evento es estimado o sin precio; `Number(x.toFixed(12))` — `C/board/project-records.ts:25-40`
- [ ] `durationMs` `derived`, solo por intento terminado — `C/board/project-records.ts:66-72`, `:112`
- [ ] TelemetryView `{range:{from,to},groupBy,rows,totals,unpriced:{events,tokens|null},cache,daily,price_sources}` — `K/telemetry.ts:184-198`, `C/usage/telemetry.ts:228-243`, `:360-366`
- [ ] Fila: `{entity:{id,label,kind,color|null},tasks,n,firstPass:{accepted,total},costToAcceptance:{…Quantity,base,repair,median},costPerAcceptedTask,tokens,cacheRead,cacheShare,repairs,spawns,share:{cost,tokens}}` — `K/telemetry.ts:44-111`, `C/usage/telemetry.ts:54-100`, `:326-336`
- [ ] `totals` = mismas métricas + `coordination:{cost,tokens,spawns}`; el coordinador no suma en los totales — `C/usage/telemetry.ts:199-210`
- [ ] Fila `coordination` en las tres agrupaciones si hay uso o spawns del coordinador, con `color:null` y `share:{cost:null,tokens:null}` — `C/usage/telemetry.ts:341-357`, `:386-387`
- [ ] Orden: estrategias canónicas, sin estrategia, coordinación; en las demás, coste descendente, null al final, etiqueta por unidades de código — `C/usage/telemetry.ts:373-402`
- [ ] Etiquetas `none`/`(no strategy)`, `(unknown)`, `(no profile)` — `C/usage/telemetry.ts:266-274`, `C/usage/telemetry-labels.ts:2-5`
- [ ] Color 1–5 por orden alfabético; con más de 5 entidades, hash FNV-1a del id — `C/domain/telemetry.ts:25-31`
- [ ] `cache.contexts[]` por modo: `{mode,tasks,n,firstPass,costToAcceptance,costPerAcceptedTask,tokens,cacheRead,cacheShare,attempts:{newWork,repair}}` — `C/usage/telemetry-cache.ts:44-89`
- [ ] `cache.models[]` `{id,tokens,cacheRead,cacheShare,unpriced}` por lectura de caché descendente e id — `C/usage/telemetry-cache.ts:93-118`
- [ ] `cache.totals` `{tokens,cacheRead,cacheShare,savings,unpriced|null}`; ahorro = (tarifa entrada − tarifa caché) × tokens — `C/usage/telemetry.ts:235-239`, `C/usage/telemetry-metrics.ts:100-126`
- [ ] `daily[]` `{date:"YYYY-MM-DD",workers,coordination}` por día UTC, solo días con eventos — `C/usage/telemetry-cache.ts:121-142`
- [ ] `range` sin uso = instante de la petición (por eso se neutraliza en el ETag) — `C/usage/telemetry.ts:216-217`
- [ ] Todos los cocientes, medianas y ahorros pasan por `toFixed(12)` — `C/usage/telemetry-metrics.ts:91`, `:122`, `:137`, `:143`, `:148`

### 4.5 Cachés e invalidación

- [ ] Caché de telemetría y registros por proyecto (`""` = todos), solo en `nf serve` — `C/board/board-cache.ts:59-94`, `C/board/project-records.ts:124-137`
- [ ] Generación = `<conexión>:<PRAGMA data_version>:<total_changes()>` — `C/persistence/store-generation.persistence.ts:15-31`
- [ ] La telemetría se invalida también si cambian las tarifas de los modelos usados, o la hora si el rango es vacío — `C/board/board-cache.ts:47-53`, `:69-76`
- [ ] El resto se lee en cada petición: avisos, buzón, config de proyecto, precios, sync, liveness y títulos de T3 — `C/board/board-data.ts:99-123`, `S/serve.ts:168-177`
- [ ] Cede el turno entre pasos largos para que health conteste — `C/board/board-cache.ts:77-88`, `C/board/project-records.ts:90-96`
- [ ] Un store que falló al abrirse se reabre en la siguiente petición — `L/context.ts` (`store`), `T/serve-background.test.ts:591`
- [ ] Hasta 3 proyectos y 8 tareas a la vez — `C/board/board-data.ts:26`, `C/board/board-view.ts:49`

### 4.6 Ubicación, enlaces y pull requests

- [ ] Etapas por defecto `branch/Branch/info`, `pr/PR/warning`, `merged/Merged/success`; con config, `branch`, `pr` y las del proyecto (sin `merged`) — `C/board/code-location.ts:25-44`, `:329-333`
- [ ] Config `$NF_HOME/projects/<prefijo>.yaml`: `defaultBranch`, `stages`, `t3DeepLinks`, `ui.themes`, `ui.review`; inválida → la petición entera falla con 500 — `C/system/project-config.ts:24-45`, `:194-222`, `S/serve.ts:378`
- [ ] `location: {stage,href?}`: la etapa más avanzada entre los intentos — `C/board/code-location.ts:263-298`, `:346-357`
- [ ] Rama por defecto: configurada → `origin/HEAD` → `main` → `master` — `C/board/code-location.ts:139-155`
- [ ] Contención: `for-each-ref`, `rev-list --end-of-options <ref>`, `tag --list <glob> --contains <c> --sort=-v:refname` — `C/board/code-location.ts:70-134`
- [ ] Squash merge: PR `MERGED` cuya base es la rama de la etapa — `C/board/code-location.ts:245`, `:286`
- [ ] `links: {kind,href,label,state?}`: PR `#N` o `PR`; rama con su nombre; commit a 7 caracteres; sin duplicar tipo+href — `C/board/code-location.ts:300-327`, `:358-360`
- [ ] Solo remotos de github.com generan enlaces — `C/domain/pull-request.ts:44-75`
- [ ] `gh --version` una vez por fuente — `C/board/pull-request-source.ts:125-134`
- [ ] `gh auth token --user <owner>` → `GH_TOKEN` por llamada; guardado para todo el proceso — `C/board/pull-request-source.ts:107-108`, `:136-153`
- [ ] `gh pr list --repo <o>/<n> --state all --limit 100 --json number,url,state,isDraft,baseRefName,headRefName,mergedAt` — `C/board/pull-request-source.ts:155-172`
- [ ] PR fuera del lote: `gh pr view <href> --json state,isDraft,baseRefName` — `C/board/pull-request-source.ts:181-194`
- [ ] 4 s y 8 MiB por llamada; cualquier fallo → `null`, nunca error — `C/board/pull-request-source.ts:30`, `:83-105`, `:119`
- [ ] `draft` solo si está abierto; varios PR de una rama → gana el número mayor — `C/board/pull-request-source.ts:59-81`
- [ ] Caché de 5 min que sirve lo viejo mientras calienta el reemplazo repitiendo las preguntas recordadas, 8 a la vez, un solo refresco — `C/board/location-cache.ts:8-9`, `:54-192`
- [ ] Solo caduca si alguien preguntó pasado el TTL: sin visitas no se llama a `gh` — `C/board/location-cache.ts:73`, `:119`, `:181`
- [ ] El recálculo de `uiChange` usa las mismas respuestas de git cacheadas — `C/board/board-view.ts:339`

### 4.7 Aprobar, rechazar y `shown`

- [ ] La página calcula `shown`: clave del último intento, último commit del último intento con commits, `updatedAt` — `B/src/board-data.ts:197-205`
- [ ] El servidor recalcula y compara las tres por igualdad exacta DENTRO de la transacción — `C/board/board-decision.ts:37-58`, `:70-72`
- [ ] Obsoleta: `task_changed`, `<KEY> changed after the board showed it; nothing was recorded, look at it again`; ni evento ni aviso — `C/board/board-decision.ts:51-55`
- [ ] Decisión, evento y aviso se confirman juntos o ninguno — `C/board/board-decision.ts:64-114`
- [ ] Aceptar: actor `user`, `approvedByUser:true`, temas de la config, `uiChange` medido fuera de la transacción — `S/serve-write.ts:228-245`
- [ ] Comentario recortado; vacío = sin comentario — `C/board/board-decision.ts:73`
- [ ] Una persona aprueba también los criterios que piden su aprobación, con evidencia `approved by the user`, solo en diseño (`personApproved`) — `C/persistence/task-transitions.persistence.ts:230-262`, `:345`
- [ ] 409 `<KEY>: <de> -> done is not allowed…` — `C/persistence/task-transitions.persistence.ts:190-198`
- [ ] 409 `<KEY> is a UI task; acceptance is missing a dark screenshot on <A> (…)` — `C/persistence/task-transitions.persistence.ts:111-134`
- [ ] 409 `<KEY>: cannot be done; acceptance not passing: #1 unverified` — `C/persistence/task-transitions.persistence.ts:235-242`
- [ ] 409 por hijas abiertas, revisión que pide cambios o intento vivo (`attempt <A> is still <estado>; finish or reconcile it first`) — `C/persistence/task-transitions.persistence.ts:152-165`, `:217-227`
- [ ] Aceptar fija `accepted_first_pass`, borra la nota de rechazo y registra `ui_change` y `accept` — `C/persistence/task-transitions.persistence.ts:263-298`
- [ ] Rechazar sin comentario: 400 `rejection comment must not be empty` — `C/persistence/task-transitions.persistence.ts:361`, `C/board/board-decision.ts:102`
- [ ] Rechazar fuera de `review`: 409 `<KEY> is <estado>; only a task in review can be rejected` — `C/persistence/task-transitions.persistence.ts:363-368`
- [ ] Rechazar: estado `working`, `decision_needed` = comentario, evento `review_rejected` — `C/persistence/task-transitions.persistence.ts:369-376`

### 4.8 Avisos al coordinador

- [ ] Texto `<KEY> approved on the board.` / `<KEY> approved on the board: <c>` / `<KEY> rejected on the board: <c>` — `C/board/board-decision.ts:31-35`
- [ ] Destino: coordinador del último intento si sigue registrado → hilo registrado más nuevo → `projects.coordinator_thread_id` → `no_coordinator` — `C/persistence/coordinator-notices.persistence.ts:71-88`
- [ ] Un aviso por evento de decisión — `C/persistence/coordinator-notices.persistence.ts:111-115`
- [ ] Estados `pending,sending,sent,failed,no_coordinator,expired`; errores `t3_missing,server_not_running,unreachable,thread_not_found,rejected`; entrega `started,queued` — `K/notice.ts:7-37`
- [ ] Reserva por UPDATE condicional: un solo emisor gana — `C/persistence/coordinator-notices.persistence.ts:143-150`
- [ ] Antes de CADA envío busca el texto exacto en `orchestration_v2_projection_messages` (`role='user'`, `created_at >=` el del aviso); si está, `sent` sin reenviar — `C/coordination/coordinator-notifier.ts:256-298`, `C/sources/t3-messages.ts:36-58`
- [ ] Mensaje ya llegado: se marca `sent` con `delivery:"started"` y los ids de T3, sin reservar la fila — `C/coordination/coordinator-notifier.ts:290-297`
- [ ] Envío: `t3 thread send --json <hilo> -`, texto por stdin UTF-8, 15 s, stdout ≤64 KiB, stderr ≤4.096 caracteres — `C/coordination/coordinator-notifier.ts:26-28`, `:157-210`, `:279-287`
- [ ] Lanzador `NF_T3_CLI` → `T3CODE_CLI_PATH` → `~/.t3/bin/t3[.cmd]`; `.cmd` por `cmd.exe /d /s /c` — `C/coordination/coordinator-notifier.ts:85-109`
- [ ] Respuesta `{threadId,messageId,runId?,delivery?}`; código 0 sin JSON → `rejected` — `C/coordination/coordinator-notifier.ts:30-36`, `:132-146`
- [ ] stderr → tipo de error con las regex tal cual; lo no reconocido es `unreachable` — `C/coordination/coordinator-notifier.ts:43-52`, `:147-154`
- [ ] Hilo no registrado: `thread_not_found`, `'<hilo>' is not a coordinator thread of the project` — `C/coordination/coordinator-notifier.ts:300-307`
- [ ] `t3_missing` y `server_not_running` no gastan intento y esperan 30 s — `C/coordination/notice-drain.ts:20`, `:31-34`, `C/persistence/coordinator-notices.persistence.ts:40`
- [ ] Resto: 1, 2, 4, 8 min; máximo 5 intentos automáticos — `C/coordination/notice-drain.ts:14-17`, `:31-34`, `:48-49`
- [ ] Caduca a las 24 h (`expired`) — `C/coordination/notice-drain.ts:10`, `:85-88`
- [ ] La caducidad se mira antes que nada: un aviso `sending` viejo de más de 24 h también pasa a `expired` — `C/coordination/notice-drain.ts:84-88`
- [ ] `sending` de más de 60 s se recupera como `unreachable` — `C/coordination/notice-drain.ts:12`, `:89-94`
- [ ] `thread_not_found` y `rejected` esperan a una persona — `C/coordination/notice-drain.ts:44-46`

### 4.9 Buzón y respuestas

- [ ] `inbox.questions`: las que esperan y las cerradas en 24 h — `C/board/inbox-view.ts:21`, `:135-147`
- [ ] QuestionView `{id,key,project,thread,title,context?,options:[{id,label,detail?}],recommended?,recommendationReason?,blocks:[{id,title?}],state,answer?:{option?,text?},closeReason?,message?,askedAt,closedAt?}` — `C/board/inbox-view.ts:44-84`, `K/question.ts:98-129`
- [ ] `inbox.messages`: sin entregar o de 24 h, `{id,thread,state,delivery,reason,createdAt}` — `C/board/inbox-view.ts:86-93`, `:145`
- [ ] `inbox.coordinators`: `{thread,project,title,href?}`, uno por proyecto e hilo — `C/board/inbox-view.ts:152-180`
- [ ] Título: el de T3 → el guardado al preguntar → `Coordinator, opened 5 Dec` → `Coordinator, asked 5 Dec` → `Coordinator <hilo>`; fecha `en-GB`, día y mes corto, en la zona de la máquina — `C/board/inbox-view.ts:95-115`
- [ ] `inbox.waiting: {PREFIJO:n}`: preguntas en espera + mensajes `failed` salvo `thread_not_found`; solo > 0; de TODOS los proyectos — `C/board/inbox-view.ts:181-193`
- [ ] Todas las respuestas de un envío en una transacción; cada una se acepta o rechaza por separado — `C/coordination/questions.ts:258-289`
- [ ] Un mensaje por máquina, proyecto e hilo, ordenado por `seq` — `C/coordination/questions.ts:290-311`
- [ ] Formato: `1 answer from the board.` / `N answers from the board.`, `n. <título> (<clave>) → <opción o texto>`, `Note: <texto>` con 3 espacios de sangría — `C/coordination/questions.ts:198-217`
- [ ] Rechazos: `<K> was asked on machine <M>, not this one (<m>); answer it on that machine's board`, `<K>: pick an option or write an answer`, `<K>: '<o>' is not one of its options` — `C/coordination/questions.ts:227-245`
- [ ] Ya cerrada: `<K> was already answered on the board|answered in chat|withdrawn[ by the <rol>] at <fecha>` — `C/persistence/questions.persistence.ts:256-286`
- [ ] Los mensajes no caducan ni tienen tope de intentos — `C/coordination/message-drain.ts:20-33`
- [ ] Mensaje a un hilo con id no válido: `thread_not_found`, `'<hilo>' is not a T3 thread id` — `C/coordination/coordinator-notifier.ts:325-331`
- [ ] Solo la máquina que preguntó envía — `C/coordination/coordinator-notifier.ts:314`, `C/persistence/questions.persistence.ts:431-438`

### 4.10 Adjuntos e imágenes

- [ ] AttachmentView `{id,name,kind:"image"|"file",src,srcDark?,thumbnail?,thumbnailDark?,alt,href?,attempt}` — `K/board.ts:121-135`, `C/board/attachment-view.ts:119-158`, `:207`
- [ ] Servido: `src` = `href` = `/artifacts/<id>`; sin miniaturas y sin usar sharp — `C/board/attachment-view.ts:75-82`
- [ ] Foto estática: `src` = `href` = `file://…` + `thumbnail` como data URI — `C/board/attachment-view.ts:63-73`
- [ ] Capturas claras y oscuras del mismo nombre se unen dentro de un intento; gana la primera de cada tema — `C/board/attachment-view.ts:89-105`, `:160-192`
- [ ] Fichero ausente: `kind:"file"`, sin `href` — `C/board/attachment-view.ts:107-117`, `:143-158`
- [ ] Solo se reducen png, jpg, jpeg, webp, gif existentes — `C/board/attachment-view.ts:41`
- [ ] Llamada exacta: `sharp(path,{failOn:"none"}).rotate()` → `metadata()` → `resize({width:min(meta.width,320),withoutEnlargement:true})` → `jpeg({quality:72})` → `data:image/jpeg;base64,` — `C/board/attachment-view.ts:48-52`, `:60`
- [ ] `.rotate()` sin ángulo aplica la orientación EXIF; `meta.width` es el ancho ANTES de girar — `C/board/attachment-view.ts:48-51`
- [ ] Solo se fija el ancho: el alto sale proporcional; sin ancho conocido usa 320 — `C/board/attachment-view.ts:50-52`
- [ ] Animados: no se pide `animated`/`pages`, así que por defecto de sharp entra solo el primer fotograma; en vivo se sirve el original animado — `C/board/attachment-view.ts:48`
- [ ] Transparencia: sin `flatten`, el JPEG queda con el fondo por defecto de sharp (negro) — `C/board/attachment-view.ts:52`
- [ ] No se piden metadatos, `mozjpeg`, progresivo ni submuestreo: valen los defectos de sharp — `C/board/attachment-view.ts:52`
- [ ] Presupuesto: 8 MiB de bytes JPEG (antes de base64) por proyecto; la que no cabe se omite y se sigue con las siguientes — `C/board/attachment-view.ts:12`, `:58-59`, `C/board/board-view.ts:313`
- [ ] Imagen indescifrable → sin miniatura, conserva el enlace — `C/board/attachment-view.ts:42-58`
- [ ] sharp se carga solo al usarse (su binario queda bloqueado en Windows y estorbaría a `npm i -g`) — `C/board/attachment-view.ts:45-47`
- [ ] Versión actual de la librería: `sharp` 0.35.5, dependencia de core — `packages/core/package.json:13`

---

## 5. Construcción de la página

- [ ] Plantilla con marcadores `nf-board-style`, `nf-board-appearance`, `nf-board-data`, `nf-board-script`; título `NF board`, icono `data:,`, `<noscript>` — `B/src/index.html`
- [ ] `build.mjs`: Tailwind compilado; fuentes geist y geist-mono en base64 `data:font/woff2` — `B/scripts/build.mjs:27-61`
- [ ] JS: `bun build src/main.tsx --target=browser --production --minify --define=process.env.NODE_ENV="production"`, un único fichero — `B/scripts/build.mjs:70-92`
- [ ] `</script` se escapa como `<\/script`; `<script type="module">` inline; script de apariencia antes de pintar — `B/scripts/build.mjs:95-108`
- [ ] Comprobaciones: sin script/estilo/asset externo, sin unidades `vh`, marcador presente, sin React de desarrollo — `B/scripts/page-checks.mjs:4-38`
- [ ] Salida `B/dist/index.html` — `B/scripts/build.mjs:25`, `:119-120`
- [ ] `install-registry.mjs` reinstala componentes de Eskais UI con versión fijada (desarrollo, no ejecución) — `B/scripts/install-registry.mjs:11-105`
- [ ] `contract.ts` solo comprueba tipos entre `@nf/contracts` y Eskais UI — `B/src/contract.ts:13-19`
- [ ] Checkout: recompila si falta o si `src/**`, `package.json` o `components.json` son más nuevos — `C/system/board-bundle.ts:13-63`, `:79-93`
- [ ] Errores `board_build_failed` (`the board bundle is missing|is older than … and 'bun run board:build' failed: <3 últimas líneas>`) y `board_not_built` — `C/system/board-bundle.ts:67-72`, `:95-131`
- [ ] npm: `dist/board/index.html`; si falla, `reinstall @p.otero/nf-stack` — `L/board-page.ts:6-19`, `C/system/board-bundle.ts:150-151`
- [ ] Datos: reemplaza la primera `<!-- nf-board-data -->` por un `<script type="application/json">`, con función de reemplazo (los `$` no se interpretan) — `C/system/board-page.ts:4`, `:53-67`
- [ ] Todo `<` del JSON sale como `\u003c` — `C/system/board-page.ts:54-55`
- [ ] En vivo: `id="board-source"`, `{kind:"live",api:"/api/board",actions:"/api/tasks",token}` — `C/system/board-page.ts:40-51`, `:65-67`, `S/serve.ts:345-350`
- [ ] Foto: `id="board-data"` con el documento completo — `C/system/board-page.ts:49`, `:60-62`
- [ ] La página en modo foto falla con `nf board: the page is missing its board data or root element.` si el JSON no valida — `B/src/main.tsx:10-15`
- [ ] La página deriva las demás rutas quitando `/api/board` de `api` — `B/src/board-data.ts:267-284`
- [ ] Preferencias en `localStorage`: `nf-board.color-scheme`, `nf-board.density`, `nf-board.theme` — `B/src/board-appearance.ts`

### 5.1 `nf board` frente a la página servida

- [ ] Un solo proyecto (el del cwd o `--project`), nunca todos — `S/board.ts:19`, `:36`
- [ ] Salida por defecto `$NF_HOME/boards/<nombre de proyecto>-<YYYYMMDDTHHMMSSZ>.html|json`; crea carpetas — `S/board.ts:12-14`, `:23-24`, `:47`
- [ ] Imprime la ruta, o JSON `{path,tasks,bytes}` — `S/board.ts:50`
- [ ] `--json-only`: solo el array de tareas, sangrado a 2 y `\n` final, SIN `notice` — `S/board.ts:27-32`
- [ ] `--json-only` también genera miniaturas (no pasa `artifactBase`) — `S/board.ts:29`, `C/board/attachment-view.ts:171`
- [ ] Sin token, sondeo, escrituras ni pestaña Git; `sync` = `{lastRunAt,running:false,error:null,skipped:null}` — `C/board/board-data.ts:123`, `B/src/board-data.ts:136-151`
- [ ] Sin cachés: cada `nf board` consulta git y `gh` — `S/board.ts:35-41`, `C/board/code-location.ts:175-181`
- [ ] El HTML se abre desde `file://` sin red; en `serve` siempre es la página viva — `B/scripts/page-checks.mjs:1-3`

---

## 6. Tests

«Negra» = vale contra cualquier servidor. Todos usan `bun:test`, y lanzan `NF_TEST_NODE` (defecto `node`) + `packages/cli/bin/nf.js` (`T/serve.test.ts:25-26`). Basta cambiar ese lanzador si el binario nuevo respeta la CLI, las variables de 1.4 y el esquema de `nf.db`.

| Fichero | Tests | Qué fija | ¿Negra? |
| --- | --- | --- | --- |
| `T/serve.test.ts` | 36 | Página, API, ETag/304, gzip, filtro, adjuntos, reutilización, guardias, accept/reject, `shown`, cabeceras, git, sync, avisos, buzón | Sí: 34 por HTTP + CLI. Los de `:1745` y `:1781` son solo CLI. Varios leen o alteran `nf.db` con SQLite (`storedTask`, `noticeRows`, `backdateNotice`, `:1832`) |
| `T/serve-background.test.ts` | 18 (20 con `test.each` ×3) | Arranque, stop, log, caída, reemplazo, auto-arranque, job object, precios por sync | Mayormente: 14 por CLI y puerto. No: `:302` y `:309` (usan `--import` de Node), `:370` (función interna), `:591` (capa interna). `:284` depende de la huella de código |
| `T/serve-private.test.ts` | 30 | Admisión tailnet, publicar, retirar, renombrar, reintentos, limpieza | Sí con `fake-tailscale.ts` vía `NF_TAILSCALE_CLI`; no `:374` (`ensurePublished`) y parte de `:523` (`boardEntry`) |
| `T/serve-state.test.ts` | 2 | `claimStart`/`endStart`, home no ASCII | No: funciones internas |
| `T/board.test.ts` | 11 | Foto HTML/JSON, autocontenida, claves, capturas, etapas, aprobación | Sí por CLI y fichero, salvo `:188`; `:569` usa una copia de un store grabado |
| `T/notice.test.ts` | 1 | `nf task accept` por CLI no crea aviso | CLI en proceso; fácil de pasar a binario |
| `T/ui.test.ts` | 11 | `--ui`, adjuntos, puertas de aceptación, tamaño del cambio de UI | CLI en proceso; sin HTTP |
| `U/board.test.ts` | 9 | Proyección de tareas, uso, liveness, esquema | No: core. Reescribible contra `/api/board` |
| `U/board-cache.test.ts` | 5 | Caché = construcción nueva byte a byte, generación | No |
| `U/board-decision.test.ts` | 9 | Textos, destinatario, transacción conjunta | No; cubierto en parte por `serve.test.ts` |
| `U/board-bundle.test.ts` | 3 | Página ausente, vieja, recompilación fallida | No |
| `B/scripts/page-checks.test.mjs` | 6 | Reglas de la página autocontenida | No es servidor; sigue válido si la página no cambia |

- [ ] Total del alcance pedido: 135 tests, más 6 de `page-checks` — recuento de declaraciones `test(` en los ficheros de la tabla
- [ ] Vecinos que fijan comportamiento usado por el servidor: `location-cache` 5, `location` 28, `pull-request-source` 8, `notice-drain` 12, `outbox` 4, `coordinator-notices` 16, `coordinator-notifier` 14, `questions` 19, `sync-scheduler` 6, `git-api` 17, `git-version-probe` 1, `attachments` 16, `telemetry` 10 — `U/<nombre>.test.ts`
- [ ] `T/fake-tailscale.ts`: CLI falsa con estado en `state.json` y llamadas en `calls.jsonl`; dueño e invitado con ids 9007199254740993 y …992 para cazar el redondeo a double — `T/fake-tailscale.ts:9-84`
- [ ] `job object`: solo Windows, usa PowerShell y `TerminateJobObject` — `T/serve-background.test.ts:203-222`, `:345`
- [ ] El tope de escritura en tablero ocupado se mide: < 2.500 ms de más — `T/serve-private.test.ts:818-857`

### 6.1 Comportamiento sin test localizado en los ficheros de esta tabla

- [ ] 413 en los POST, 400 de cuerpo mal formado en `/api/answers`, `GET /api/questions` completo (filtros, búsqueda, `before`) — sin caso en `T/serve.test.ts:282-1843`
- [ ] 503 de dueño desconocido — `S/serve-access.ts:97-98`, sin caso en `T/serve-private.test.ts`
- [ ] Expiración de la caché del dueño (60 s / 10 s) — `S/serve-access.ts:14-15`
- [ ] `If-None-Match: *` y `x-gzip` — `S/serve-http.ts:6-14`, `:59-62`
- [ ] Miniaturas de EXIF girado, GIF animado, transparencia y presupuesto de 8 MiB — `C/board/attachment-view.ts:37-61`

---

## Riesgos para el port

- [ ] **ETag y orden de claves.** El ETag es el sha256 del JSON exacto. Otro orden de claves, `null` en vez de omisión u otro formato de número cambian el valor. No rompe a la página, pero sí a quien compare las dos versiones byte a byte — `S/serve.ts:113-127`
- [ ] **Números.** `toFixed(12)`, sumas en double en el orden de las filas y la impresión corta de JS deben coincidir para tener paridad — `C/usage/telemetry-metrics.ts:91-148`
- [ ] **Lanzamiento en Windows.** Sin WMI (o una salida equivalente del job object) el tablero muere con el agente. Un `CreateProcess` separado no basta — `S/serve-launch.ts:44-61`, `:92-97`
- [ ] **Convivencia de versiones.** El servidor TypeScript y el nuevo comparten `server.json`, `/api/health` y la comparación de versiones. Con versión menor o igual, el nuevo reutilizará al viejo sin reemplazarlo — `S/serve-bind.ts:57-97`
- [ ] **Huella de código.** `codeStamp` recorre los ficheros JS. Un binario compilado necesita otra definición, y en Windows un `.exe` en uso no se puede sobrescribir, así que «se actualiza y se reinicia solo» puede no llegar a pasar — `L/nf-code.ts:13-45`
- [ ] **UserID de 64 bits.** Leerlo como double elige a otra persona y le abre el tablero — `S/serve-tailscale.ts:167-176`
- [ ] **Admisión.** Debe ir antes que cualquier ruta, con `Host` exacto y la regla de cabeceras reenviadas. Una librería HTTP que normalice `Host`, fusione cabeceras repetidas o admita conexiones por `::1` cambia la seguridad — `S/serve-access.ts:78-102`
- [ ] **Escritura con doble comprobación de origen.** `Origin` permitido y además igual a `Host`; es fácil portar solo la mitad — `S/serve-write.ts:92-103`
- [ ] **Comandos `.cmd`.** Tailscale y t3 pasan por `cmd.exe` con citado manual. El texto de la persona va por stdin y nunca por argumentos: mantenerlo evita inyección — `C/coordination/coordinator-notifier.ts:102-109`, `S/serve-tailscale.ts:94-98`
- [ ] **Envío único.** La búsqueda del mensaje ya llegado y la reserva por UPDATE evitan avisos dobles; ambas dependen de tablas privadas de T3 y del texto exacto — `C/coordination/coordinator-notifier.ts:256-298`
- [ ] **Health bajo carga.** Si construir el tablero bloquea al servidor, otra orden lo ve `silent` y solo el registro reciente evita darlo por ajeno — `C/board/board-cache.ts:77-88`, `S/serve-background.ts:148-168`
- [ ] **Generación del store.** `data_version` y `total_changes()` son por conexión. Con un pool, la caché puede servir datos viejos — `C/persistence/store-generation.persistence.ts:15-31`
- [ ] **sharp.** EXIF, primer fotograma, fondo de la transparencia, calidad 72 y presupuesto dependen de libvips; otra librería no dará los mismos bytes ni el mismo corte por presupuesto. Hay que acordar tolerancia — `C/board/attachment-view.ts:48-59`
- [ ] **Log como protocolo.** `--background` busca en `serve.log` la PRIMERA línea con `pid N private access `: cambiar el texto o reutilizar un pid altera el resultado — `S/serve-tailnet.ts:115-125`
- [ ] **Fechas y zona.** Hacen falta la zona IANA de Windows y el formato `en-GB` (`5 Dec`; la abreviatura de algún mes puede cambiar según la versión de ICU) — `C/board/inbox-view.ts:95-98`, `C/board/board-data.ts:21-23`
- [ ] **Búsqueda y orden de texto.** `LOWER` de SQLite solo cubre ASCII; los órdenes de JS son por unidades UTF-16 — `C/persistence/questions.persistence.ts:221-226`, `C/domain/telemetry.ts:25-26`
- [ ] **Regex de JS.** `SESSION_VARIABLE` usa lookahead negativo; un motor sin él necesita código equivalente — `S/serve-launch.ts:22`
- [ ] **Señales en Windows.** Matar el proceso allí no ejecuta el cierre ordenado: la entrada de Tailscale queda y la limpia la siguiente orden — `S/serve-bind.ts:99-107`, `S/serve-background.ts:317-333`
- [ ] **Rarezas a decidir (copiar o corregir).** `/api/board?project=` da 404 y `/api/questions?project=` da todo; `/api/sync` no exige `application/json`; health y questions no llevan `Cache-Control`; no hay `Range` para vídeo; una config de proyecto inválida tumba todo `/api/board` — `S/serve.ts:158-167`, `S/serve-answers.ts:192-195`, `S/serve-sync.ts:23-36`, `S/serve.ts:217`, `C/board/board-view.ts:299`
- [ ] **413 a medio leer.** El servidor pausa la petición y responde sin consumir el resto; otra librería puede cortar la conexión antes de que el cliente lea el 413 — `S/serve-write.ts:114-125`
- [ ] **Página estricta.** El navegador rechaza el documento completo si falta una clave del sobre: probar siempre la página real contra el servidor nuevo — `B/src/board-data.ts:80-96`
