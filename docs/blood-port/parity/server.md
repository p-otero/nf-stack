# Paridad del servidor del tablero (`nf serve`, `nf board`)

Inventario por lectura de código, sin ejecutar nada. Prefijos de ruta usados en cada `fichero:línea`:

- `S/` = `packages/cli/src/commands/` · `L/` = `packages/cli/src/` · `C/` = `packages/core/src/` · `K/` = `packages/contracts/src/`
- `B/` = `packages/board/` · `T/` = `packages/cli/test/` · `U/` = `packages/core/test/`

`JSON` significa `JSON.stringify` compacto: orden de inserción de claves y claves `undefined` omitidas. «Omitido» = la clave no aparece (no es `null`).

Tras la flecha de cada punto va el código de Blood (rutas desde `blood/`) y lo que lo comprueba. Los nombres entre «» son los del caso o el test.

- **BT** `paquete/fichero`: test de Blood, `<fichero>_tests.blood`. **TS** `nombre`: test de TypeScript de `packages/cli/test` ejecutado contra `nf.exe` con `blood/cli/fixtures/on-blood.ts`.
- **WIRE** y **DATA**: `board/fixtures/compare.mjs`, las respuestas HTTP de los dos servidores; DATA son lecturas y escrituras sobre un home inventado, con las filas de la base.
- **CMD**: `cli/fixtures/compare-commands.mjs`. **SRV**: `cli/fixtures/compare-serve.mjs`. **LIN**: `cli/fixtures/compare-cli.mjs`. **CLI**: `cli/fixtures/compare-tests.mjs`. **COX**: `cli/fixtures/coexist.mjs`.
- **SRC**, **GIT**, **SYS**, **POL**: `sources/fixtures/compare-{sources,git,system,policy}.mjs`. **USE**: `usage/fixtures/compare-usage.mjs`. **WRK**: `work/fixtures/compare-tests.mjs`.

Sin marcar quedan los puntos que no aplican a un programa nativo y los que cambia una decisión: `hueco N` es la fila N de [parity.md](../parity.md#huecos-de-blood).

---

## 1. Ciclo de vida de `nf serve`

### 1.1 Órdenes, flags y salida

- [x] `nf serve [--port <n>] [--background]`, `nf serve --private on|off|status`, `nf serve status`, `nf serve stop` — `L/help/system.ts:17-48` → `cli/commands/serve`, `cli/help/system` · CMD «serve: …», LIN
- [x] Flags de `serve`: `port` string, `background` bool, `private` string, ocultos `unless-stopped` bool y `background-server` string — `L/command-specs.ts:222-228`, ocultos `:254-256` → `cli/command_specs` · LIN, BT cli/help_rules «every flag a command accepts…», «hidden flags stay out…»
- [x] `serve status` y `serve stop` no tienen flags propios — `L/command-specs.ts:229-230`; cero posicionales — `S/serve-background.ts:339`, `:395`, `S/serve.ts:326` → `cli/command_specs` · CMD «serve status x», «serve stop --port 3»
- [x] Flags de `board`: `out` string, `json-only` bool — `L/command-specs.ts:221` → `cli/command_specs` · CMD «board: under its own name», «only the tasks»
- [x] Solo el PRIMER argumento decide el subcomando (`status`/`stop`); lo demás se parsea como `serve` — `S/serve.ts:324-325` → `cli/commands/serve` · CMD «serve later», «serve status x»
- [x] Flags comunes `--json --project --actor --help` — `L/args.ts:34-39` → `cli/args` · LIN, BT cli/args
- [x] `--help`/`-h` en posición de opción imprime la ayuda de `serve status`/`serve stop`/`serve` — `L/main.ts:76-81`, `:102-104` → `cli/dispatch` · LIN, BT cli/main «a dash where an option stands…»
- [x] Error de uso: stderr `nf: <mensaje> (see 'nf help')`, código 2 — `L/main.ts:118-121` → `cli/dispatch` · CMD «serve --nope», LIN
- [x] `NfError`: stderr `nf: <mensaje>`, código 1 — `L/main.ts:122-125` → `cli/dispatch` · CMD «held by another program: background», LIN
- [x] SQLite ocupado: `nf: the store is busy with another nf command; run the command again`, código 1 — `L/main.ts:126-133` → `cli/dispatch` · SRV «locked: a write»
- [ ] Error inesperado: `nf: internal error: <texto>`, código 1; con `NF_DEBUG` añade la traza — `L/main.ts:135-138` → `cli/dispatch` · hueco 48: el texto y el código son iguales (LIN), pero `NF_DEBUG` no añade traza
- [x] Con `--json` se imprime una línea JSON en lugar del texto — `L/context.ts` (`emit`), usado en `S/serve.ts:396`, `:402` → `cli/commands/serve` · CMD «status while it runs, JSON», SRV «terminal: what it says, JSON»
- [x] `--private` junto a `--port` o `--background`: error de uso `--private takes no --port or --background: it follows the board's port` — `S/serve.ts:328-333` → `cli/commands/serve` · CMD «serve --private on --background»
- [x] `--private x`: error de uso `--private takes on|off|status, not 'x'` — `S/serve-private.ts:222-227` → `board/private` · CMD «serve --private maybe», BT board/private

### 1.2 Puerto

- [x] Escucha solo en `127.0.0.1` (nunca `::1` ni `0.0.0.0`) — `S/serve-health.ts:9`, `S/serve-bind.ts:32` → `board/bind` · SRV «terminal: only loopback IPv4 reaches it»
- [x] Puerto por defecto 4646 — `S/serve-health.ts:10` → `board/state`, `cli/commands/serve` · BT board/state «the state files keep…» (sin registro, 4646), LIN `help serve`
- [x] `--port` entero de 0 a 65535 vía `Number(text)` (acepta `"1e3"`, `"0x10"`, `""`→0): `--port needs a number from 0 to 65535, not '<x>'` — `L/args.ts:126-137` → `cli/args` · CMD «serve --port -1», «70000», «x», BT cli/args «a port is what Number makes of the text»
- [x] `--port 0` toma un puerto libre y se informa el real — `S/serve-bind.ts:25-29`, `S/serve.ts:390` → `board/bind` · TS serve, CLI (puerto libre con `--port 0`)
- [ ] En primer plano el defecto es siempre 4646, NO el puerto grabado — `S/serve.ts:336` → `cli/commands/serve` · sin comprobar: habría que abrir el 4646, que es el tablero real; leído en `serve.blood`, que toma `DEFAULT_BOARD_PORT` y no el registro
- [x] En segundo plano sin `--port` usa el puerto de `server.json`, o 4646 — `S/serve-background.ts:238`, `:248`, `S/serve-state.ts:87` → `board/background` · CMD «serve: background», BT board/state «the state files keep…»
- [x] No busca otro puerto si está ocupado: `EADDRINUSE` lleva a sondear quién lo tiene — `S/serve-bind.ts:37-55` → `board/bind` · SRV «held by …» (6 ocupantes)
- [x] Otro error al escuchar: `port_unavailable`, `cannot listen on 127.0.0.1:<p>: <err>` — `S/serve-bind.ts:42-45` → `board/bind` · BT board/bind «a port the system refuses says so in Node's words»
- [x] Puerto de otro proceso: `port_in_use`, `port <p> is already in use by another process; pass --port <n> (nf serve defaults to 4646)` — `S/serve-health.ts:97-101` → `board/health` · SRV «held by another program», BT board/bind
- [x] nf con otro home: `nf_home_mismatch`, `nf serve is already running on port <p> with NF_HOME <home>; one server serves one store, so use that one or pass another --port` — `S/serve-health.ts:103-107`, `S/serve.ts:393-395` → `board/health` · SRV «held by an nf of another home», TS serve
- [x] nf con el mismo home: se reutiliza, código 0 y el proceso termina — `S/serve.ts:392-401` → `cli/commands/serve` · CMD «in the terminal while it runs», TS serve

### 1.3 Arranque en primer plano

- [x] Orden de arranque: `status`/`stop` → flags → `--private` → `--background` → salud → token → página → config de máquina → avisos → sync → outbox → bind → salida → entrada de Tailscale → timers — `S/serve.ts:322-424` → `cli/commands/serve`, `board/server` · SRV «terminal …», «off: …», TS serve-private; orden leído en los dos
- [x] El objeto de salud (versión incluida) se calcula una vez al arrancar y no cambia tras una actualización en disco — `S/serve.ts:89-90`, `:343` → `board/health` · COX (la versión vieja sigue contestando), BT board/health «own health keeps…»
- [x] Token por ejecución: 32 bytes aleatorios en base64url sin relleno (43 caracteres) — `S/serve.ts:344` → `board/server` · BT board/server «a token is 32 random bytes…»
- [x] La página HTML se renderiza una vez y se guarda en memoria — `S/serve.ts:345-350` → `board/server` · BT board/server «the live page carries its source once…», WIRE `/`
- [ ] En un checkout, arrancar puede recompilar la página (`bun run board:build`) — `C/system/board-bundle.ts:79-112` → no aplica: la página de Blood sale de `node blood/web/build.mjs` y no se recompila sola
- [x] Una config inválida impide arrancar el servidor (`invalid_machine_config`) — `S/serve.ts:351`, `C/system/machine-config.ts:38-42` → `sources/machine_config` · SRV «off: status, not valid», SYS, TS serve
- [x] Salida: JSON `{url,port,reused:false}` o `nf serve: http://localhost:<port>/ (live board with review actions and telemetry sync, 127.0.0.1 only)` — `S/serve.ts:402-405` → `cli/commands/serve` · SRV «terminal: what it says», «…JSON»
- [x] Salida reutilizado: JSON `{url,port,reused:true}` o `nf serve: already running at <url>` — `S/serve.ts:396-399` → `cli/commands/serve` · CMD «in the terminal while it runs», TS serve
- [x] La URL siempre es `http://localhost:<port>/` aunque escuche en 127.0.0.1 — `S/serve-health.ts:39` → `board/health` · SRV «terminal: what it says»
- [x] El servidor de primer plano NO escribe `server.json` — solo lo hace `S/serve-bind.ts:75-83` → `board/bind` · SRV «terminal: it leaves no record»
- [x] SIGINT y SIGTERM terminan ordenadamente — `S/serve-bind.ts:99-107` → `board/server` · SRV «Ctrl+C: how it ends…»; SIGTERM no existe en Windows, mismo camino
- [x] Cierre: retira la entrada de Tailscale, `closeAllConnections()` y `close()`, en ese orden — `S/serve.ts:417-418`, `S/serve-bind.ts:109-113` → `board/server` · SRV «Ctrl+C: the entry it takes away», TS serve-private
- [x] Notas de Tailscale en terminal: stderr `note: <línea>` — `S/serve.ts:406-408` → `cli/commands/serve` · SRV «Ctrl+C: how it ends and what it says»

### 1.4 Config, variables y fuentes

- [x] `$NF_HOME/config.yaml`: `sync.intervalMinutes` (defecto 10; 0 apaga el timer; negativo → error; fracciones válidas) — `C/system/machine-config.ts:19`, `:64-77` → `sources/machine_config` · SYS, BT sources/system «the machine config sets the interval…», TS serve
- [x] `serve.autoStart`: `true`/`false`/ausente (`null`) — `C/system/machine-config.ts:24`, `:75` → `sources/machine_config` · SRV «off: …», SYS
- [x] Claves desconocidas: `<ruta>: unknown key (one of a|b)`; mensaje total `invalid machine config <fichero>:\n  <línea>…` — `C/system/machine-config.ts:38-42`, `:51-69` → `sources/machine_config` · SYS, CMD «setup: an invalid machine config»
- [x] YAML inválido `yaml: <primera línea>`; ilegible `cannot be read: <err>`; documento vacío = `{}` — `C/system/machine-config.ts:46-49`, `:84-88`, `:101-104` → `sources/machine_config` · SYS (el texto de un YAML roto cambia: hueco 49)
- [x] El servidor lee la config solo al arrancar — `S/serve.ts:351`, `docs/configuration.md:116` → `cli/commands/serve` · SRV «terminal: the configuration is read once»
- [x] `NF_PI_SESSIONS` o `~/.pi/agent/sessions` — `S/serve.ts:355` → `cli/home` · SRV «sources: Pi only»
- [x] `NF_T3_STATE` o `~/.t3/userdata/statev2.sqlite` — `S/serve.ts:354` → `cli/home` · SRV «sources: T3 only»
- [x] `NF_PRICES` y precios en caché, sin red; se releen en cada petición y en cada sync — `S/serve.ts:177`, `:356` → `sources/prices` · TS serve-background «prices each sync with the rates on disk», DATA
- [ ] Otras variables: `NF_HOME`, `NF_T3_CLI`, `T3CODE_CLI_PATH`, `NF_TAILSCALE_CLI`, `NF_TAILSCALE_STATUS_MS`, `NF_TAILSCALE_CHANGE_MS`, `NF_TAILSCALE_RETRY_MS`, `NF_DEBUG` — `C/coordination/coordinator-notifier.ts:86`, `S/serve-tailscale.ts:81,232,345`, `S/serve-tailnet.ts:30`, `L/main.ts:137` → `board/tailscale`, `work/coordinator_notifier` · hueco 48 por `NF_DEBUG`; las demás, comprobadas: SRV, TS serve-private, WRK

### 1.5 Ficheros de estado: `$NF_HOME/serve/`

- [x] Carpeta creada con `mkdir -p` al usarla — `S/serve-state.ts:66-68` → `board/state` · CMD «serve: what stays off», SRV «process: …»
- [x] `server.json` = `{"port":int,"pid":int,"version":string}` compacto, sin salto final — `S/serve-state.ts:24-28`, `:89-91` → `board/state` · BT board/state «the state files keep…», COX
- [x] `stopped`: marcador vacío; su existencia mantiene apagado el tablero — `S/serve-state.ts:99-104` → `board/state` · CMD «serve: what stays off», COX
- [x] `starting`: marcador vacío con creación exclusiva (`wx`) — `S/serve-state.ts:163-175` → `board/state` · SRV «starting: …», BT board/state «the start claim…»
- [x] `claimStart`: `first`; `busy` si mtime < 2 min; `retry` si es más viejo (y toca el mtime) — `S/serve-state.ts:21`, `:163-175` → `board/state` · BT board/state «the start claim…», TS serve-state, SRV «starting: a write after one that never finished»
- [x] `starting` se borra cuando el servidor de fondo hace bind o cuando se reutiliza uno — `S/serve.ts:389`, `S/serve-background.ts:254`, `:261` → `board/background`, `board/bind` · SRV «starting: the mark is gone»
- [x] `serve.log` — `S/serve-state.ts:64` → `board/state` · SRV «process: background», TS serve-background
- [x] `private.json` = `{"host":string,"port":int}` — `S/serve-state.ts:33`, `:114-116` → `board/state` · SRV «private: …» (fichero comparado), COX
- [x] `tailnet.json` = `{"port":int}`: entrada que nf añadió y no ha retirado — `S/serve-state.ts:38`, `:151-153` → `board/state` · SRV «private: …» (fichero comparado)
- [x] `private-retry.json` = `{"port":int,"reason":string}` — `S/serve-state.ts:42`, `:132-134` → `board/state` · TS serve-private «a claim Tailscale did not answer retries…», BT board/tailnet
- [x] Cualquier fichero ausente, ilegible o mal formado se lee como `null`, nunca error — `S/serve-state.ts:70-76`, `:106-149` → `board/state` · BT board/state «a record that is not one reads as none…»
- [x] Escrituras NO atómicas; un registro a medio escribir (existe pero no decodifica) no cuenta como «otro servidor» — `S/serve-state.ts:89-97` → `board/state` · BT board/state «…a half-written one still names this process»
- [x] Varios procesos escriben cada fichero según un reparto fijo (servidor, órdenes, lanzadores) — `S/serve-state.ts:46-51` → `board/state` · COX, TS serve-background «several starts…»

### 1.6 Log

- [x] Línea: `<ISO UTC ms> <texto recortado por el final>\n`; un fallo al escribir se ignora — `S/serve-state.ts:199-205` → `board/state` · BT board/state «the log keeps whole lines…», TS serve-background
- [x] Máximo 128 KiB: al pasarlo conserva la mitad nueva (64 KiB), empezando tras el primer `\n` — `S/serve-state.ts:182-191` → `board/state` · BT board/state «the log keeps whole lines of its newest half»
- [x] Se recorta al abrirlo y cada 10 s en el servidor de fondo — `S/serve-state.ts:193-196`, `S/serve-background.ts:87-89` → `board/state`, `board/server` · BT board/state «starting a server without waiting…», «the log keeps…»
- [x] stdout y stderr del servidor de fondo van al log como líneas con fecha — `S/serve-state.ts:224-228`, `L/main.ts:86` → `board/server` · TS serve-background, SRV «process: …»; el fallo sin fecha es el hueco 20
- [ ] Caída: escribe la traza y DESPUÉS `pid N crashed: <mensaje>`, que debe quedar la última; mensaje vacío → `String(error)`; código de salida 1 — `S/serve-state.ts:207-221` → `board/crash` · hueco 20: el fallo se escribe sin hora y sin la línea `pid N crashed`
- [x] Fin: `pid N ended: signal|stopped|replaced|updated|uninstalled` — `S/serve-background.ts:69`, `:107-116` → `board/background` · BT board/background «a background server leaves…», COX
- [x] Líneas con contrato, leídas por otro proceso: `pid N private access at …` y `pid N private access is not available: …` — `S/serve-tailnet.ts:109-129` → `board/tailnet` · TS serve-private «after stop, --background republishes…», BT board/tailnet

### 1.7 `nf serve --background`

- [x] Sin `--unless-stopped` borra `stopped`; con él y `stopped` presente no hace ni imprime nada (código 0) — `S/serve-background.ts:236-237`, `:292` → `board/background` · CMD «serve: stop», «background again», SRV «start: attempt start after a stop»
- [x] `--port` distinto del grabado con tablero vivo: `already_running`, `nf serve already runs at <url>; run 'nf serve stop' before you change its port` — `S/serve-background.ts:239-247` → `board/background` · CMD «serve: another port»
- [x] Tablero propio ocupado → reutilizado con `busy:true` — `S/serve-background.ts:253-256` → `board/background` · SRV «silent: background with a record of a live process»
- [x] Puerto `other`/`silent` → `port_in_use`; otro home → `nf_home_mismatch` — `S/serve-background.ts:257-259` → `board/background` · SRV «held by …: background»
- [x] Mismo home y no reemplazable → reutilizado, también si es de terminal — `S/serve-background.ts:260-263` → `board/background` · SRV «terminal: in the background»
- [x] Mismo home, de fondo y versión anterior → se lanza uno nuevo que lo reemplaza — `S/serve-background.ts:264`, `S/serve-bind.ts:64-68` → `board/background`, `board/bind` · COX, BT board/background «start reuses…»
- [x] Espera hasta 60 s, sondeando cada 100 ms, a que `server.json` nombre un pid que responde y no sea el reemplazado — `S/serve-background.ts:180-202` → `board/background` · CMD «serve: background», SRV «stuck: background over an older one»
- [x] Deja de esperar en cuanto ni el pid lanzado ni el grabado viven; acepta un servidor de terminal que ganó el puerto — `S/serve-background.ts:193-197` → `board/background` · SRV «stuck …», TS serve-background «starts one board even when two commands…»
- [x] Fallo: `serve_failed`, `the background nf serve did not start: <última línea|no output> (log: <fichero>)` — `S/serve-background.ts:125-129` → `board/background` · SRV «off: status, not valid», BT board/state «the last line of the log…», TS serve-background
- [x] `--background` pedido a mano lanza aunque `starting` esté `busy` (ignora el resultado de `claimStart`); solo el auto-arranque respeta `busy` — `S/serve-background.ts:267-268`, `:442-443` → `board/background` · SRV «starting: a person does not wait for the other start»
- [x] Tras arrancar espera ≤5 s la publicación en Tailscale (`retrying`/`pending` → aviso) — `S/serve-background.ts:270-279` → `board/background` · TS serve-private «--background returns while a claim is still waiting», SRV «private board: background»
- [x] JSON `{url,port,pid,background,reused,busy}` — `S/serve-background.ts:295-296` → `cli/commands/serve` · SRV «process: background», CMD
- [x] Texto `nf serve: running|already running at <url> in the background|in a terminal (pid N)` + `, slow to answer` + `; private access is publishing in the background` + `; stop it with 'nf serve stop'` — `S/serve-background.ts:297-301` → `cli/commands/serve` · CMD «serve: background», «background again», SRV «silent: …», «terminal: in the background»
- [x] Varias órdenes simultáneas terminan informando todas del mismo servidor ganador — `S/serve-background.ts:180-202`, `T/serve-background.test.ts:314` → `board/background` · TS serve-background «several starts that replace an older server…»

### 1.8 Lanzamiento del proceso

- [x] Argumentos: `<exe> <NF_BIN> serve --background-server=<codeStamp|vacío> --port=<n>`, cwd = home — `S/serve-launch.ts:98-106` → `board/launch` · SRV «process: its command line»
- [x] Windows: `%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe -NoProfile -NonInteractive -Command <script>`, 15 s, ventana oculta — `S/serve-launch.ts:64-83` → `board/launch` · SRV «process: …», TS serve-background; leído
- [x] El script crea el proceso con WMI `Win32_Process.Create`, `CreateFlags=8` (DETACHED_PROCESS), `ShowWindow=0` y las variables de entorno explícitas — `S/serve-launch.ts:49-61` → `board/launch` · SRV «process: its command line», TS serve-background (job object)
- [x] Orden y carpeta viajan en `NF_LAUNCH_COMMAND`/`NF_LAUNCH_DIRECTORY`, que se borran antes de crear — `S/serve-launch.ts:51-53`, `:80` → `board/launch` · SRV «process: …»; leído, el mismo guion
- [x] El pid se lee de stdout; si falla se usa `spawn` separado con stdio `ignore` — `S/serve-launch.ts:85-86`, `:107-118` → `board/launch` · SRV «process: background» (el pid es el del servidor), BT board/background «without PowerShell the server is started directly…»
- [x] Objetivo: sobrevive al job object con el que T3 mata al agente — `S/serve-launch.ts:92-97`, `T/serve-background.test.ts:345` → `board/launch` · TS serve-background (el test del job object)
- [x] No hereda handles: quien captura la salida de la orden no se queda colgado — `S/serve-launch.ts:93`, `T/serve-background.test.ts:56-70` → `board/launch` · TS serve-background, que lee la salida hasta el final
- [x] Entorno: elimina `/^(T3CODE_(?!(CLI_PATH|HOME)$)|T3_ACP_|CLAUDE|CODEX_|AI_AGENT$)/i` — `S/serve-launch.ts:22`, `:33-36` → `board/launch` · BT board/background «the launched server loses the session's variables…», TS serve-background
- [x] `NF_HOME`, `NF_T3_STATE`, `NF_PI_SESSIONS`, `NF_PRICES` se vuelven absolutas respecto al cwd del que llama — `S/serve-launch.ts:16`, `:37-40` → `board/launch` · BT board/background «…gets absolute paths», TS serve-background
- [x] Lanzamiento sin esperar: `nf serve --background --unless-stopped --port=<n>`, stderr al log — `S/serve-launch.ts:125-145` → `board/launch` · SRV «start: …», COX

### 1.9 Reemplazo y vigilancia

- [x] Nunca se mata un proceso: el viejo se va al ver que `server.json` ya no lo nombra — `S/serve-bind.ts:70-73` → `board/bind` · COX, SRV «stuck …»
- [x] El nuevo escribe `server.json` ANTES de tener el puerto y reintenta bind cada 250 ms hasta 30 s — `S/serve-bind.ts:82-91` → `board/bind` · BT board/bind «a background server waits for an older one…», COX
- [x] Si otro se adelanta en `server.json`, cede e informa del que ya corría — `S/serve-bind.ts:85`, `:92` → `board/bind` · TS serve-background «several starts…», BT board/bind
- [x] Si el viejo no se va: `port_in_use`, `the nf serve <v> on port <p> did not leave it` — `S/serve-bind.ts:93-96` → `board/bind` · SRV «stuck: background over an older one»
- [x] «Más viejo» = `!meetsMinimum(parseVersion(found), parseVersion(current))`; nunca se reemplaza uno igual o más nuevo — `S/serve-bind.ts:57-68` → `board/bind`, `board/release` · COX (menor, igual y mayor), BT board/message «versions compare by their numbers»
- [x] Vigilancia cada 1 s: `stopped` → `stopped`; `server.json` con otro pid o ausente → `replaced` — `S/serve-background.ts:83-86`, `:97-103` → `board/background` · BT board/background «a background server leaves…», TS serve-background «leaves when its home names another server»
- [x] Huella de código cada 10 s; debe cambiar y repetirse en dos lecturas seguidas → `updated` — `S/serve-background.ts:87-95` → `board/background` · BT board/background «a background server leaves…», TS serve-background «restarts when its code changed…»
- [x] Instalación incompleta (`null`) más de 10 min → `uninstalled` — `S/serve-background.ts:91` → `board/background` · BT board/background «…uninstalled»
- [x] Con `updated` lanza su sucesor en el mismo puerto; con los demás motivos no — `S/serve-background.ts:114` → `board/background` · TS serve-background «restarts when its code changed…», COX
- [ ] Huella: sha256 hex de líneas `<ruta> <tamaño> <mtimeMs>` (o `<ruta> missing`) unidas por `\n` — `L/nf-code.ts:31-45` → no aplica: un ejecutable no tiene ficheros JS; la huella es la ruta, el tamaño y la fecha del `.exe` (hueco 50)
- [ ] Rutas: npm = `package.json` + `dist/`; checkout = `package.json` y `src` de contracts/core/cli/board + `components.json` — `L/nf-code.ts:13-21` → no aplica: igual que la anterior
- [ ] Necesarios (si falta uno, `null`): `bin/nf.js` + `package.json`, `main.js`, `board/index.html`, `model-traits.yaml` (npm) o `main.ts` (checkout) — `L/nf-code.ts:24-29` → no aplica: igual que la anterior; si falta el `.exe`, la huella es nula (BT board/background)

### 1.10 Sonda de salud e instancia única

- [x] `portHolder`: `GET /api/health` a 127.0.0.1 sin keep-alive; `free` (ECONNREFUSED), `nf` (200 y esquema válido), `other`, `silent` (timeout) — `S/serve-health.ts:60-87` → `board/health` · SRV «held by …», BT board/health «a port says who holds it»
- [x] Esquema aceptado: `{app:"nf",version,nfHome,pid?,background?}`; `pid` y `background` faltan en versiones < 0.6.0 — `S/serve-health.ts:15-22` → `board/health` · SRV «held by an nf that names no pid», BT board/health
- [x] Respuesta de más de 16 KiB → se corta — `S/serve-health.ts:13`, `:69` → `board/health` · SRV «held by an answer that is too long», BT board/health (hueco 51: una respuesta apenas mayor)
- [x] Tiempos: 1.500 ms al hacer bind y en `--private`, 5.000 ms en órdenes, 250 ms en auto-arranque, 1.000 ms al limpiar en auto-arranque — `S/serve-bind.ts:9`, `S/serve-private.ts:22`, `S/serve-background.ts:45-48` → `board/bind`, `board/background`, `board/private` · SRV «silent: …», TS serve-private «…a write waits about a second for it»; valores leídos
- [x] `portIsFree`: conexión TCP; solo ECONNREFUSED es libre — `S/serve-health.ts:47-58` → `board/health` · BT board/health «a free port is known at once…»
- [x] Mismo home: compara `realpath`; si falla, `resolve` — `S/serve-health.ts:89-95` → `board/health` · BT board/health «homes are the same when they are the same folder»
- [x] Tablero ocupado = puerto `silent` + `server.json` con ese puerto + pid vivo + mtime ≥ arranque del equipo − 2 s — `S/serve-background.ts:148-168` → `board/background` · SRV «silent: …» (4 registros), BT board/background
- [x] Pid vivo: señal 0; `EPERM` cuenta como vivo; pid ≤ 0 no — `S/serve-background.ts:135-142` → `board/background` · SRV «silent: … a process nobody may signal», «… that is gone»

### 1.11 `nf serve status`

- [x] Primero retira una entrada sobrante de Tailscale (nota a stderr) — `S/serve-background.ts:340`, `:322-333` → `board/background` · SRV «private board: …», TS serve-private «the next command removes an entry…»
- [x] JSON `{running,busy,url|null,port,pid|null,version|null,nfHome,background,stop|null,held|null,autoStart,autoStartOff|null,log}` — `S/serve-background.ts:358-373` → `cli/commands/serve` · CMD «status while it runs, JSON», SRV «held by …: status, JSON»
- [x] Texto: `nf serve: running at <url> in the background|in a terminal[, slow to answer]` o `nf serve: not running[; <held>]` — `S/serve-background.ts:376-378` → `cli/commands/serve` · CMD «status while it runs», «status after a stop», SRV «held by …: status»
- [x] Filas de dos espacios + etiqueta rellena a 12: `pid`, `version`, `stop` (o `start  nf serve --background`), `home`, `auto-start`, `log` — `S/serve-background.ts:335`, `:379-388` → `cli/commands/serve` · CMD «status while it runs», SRV «terminal: status»
- [x] `stop` = `nf serve stop` o `Ctrl+C in the terminal that runs it` — `S/serve-background.ts:349` → `cli/commands/serve` · SRV «terminal: status»
- [x] `held`: `port N serves NF_HOME X`, `port N is in use by a process that does not answer`, `port N is in use by another process` — `S/serve-background.ts:350-357` → `cli/commands/serve` · SRV «held by …: status» (los tres textos)
- [x] Código 0 aunque no corra — `S/serve-background.ts:358` → `cli/commands/serve` · CMD «status with nothing»
- [x] Solo mira el puerto grabado: un `nf serve --port` de terminal en otro puerto no aparece — `S/serve-background.ts:342-345` → `board/background` · SRV «terminal: status»; un terminal no deja registro

### 1.12 `nf serve stop`

- [x] Servidor de terminal: `serve_in_terminal`, `the nf serve at <url> runs in a terminal (pid N); stop it there`; no escribe `stopped` — `S/serve-background.ts:398-403` → `board/background` · SRV «terminal: stop»
- [x] Escribe `stopped` aunque no haya servidor — `S/serve-background.ts:404-407` → `board/background` · CMD «stop with nothing», «what stays off»
- [x] Espera ≤30 s a que el puerto quede libre o cambie el pid — `S/serve-background.ts:204-213` → `board/background` · CMD «serve: stop», SRV «stuck: stop»
- [x] Si no se va: `serve_stuck`, `the nf serve at <url> (pid N) was told to stop and is still running` — `S/serve-background.ts:408-413` → `board/background` · SRV «stuck: stop»
- [x] Retira entradas de Tailscale del puerto grabado y del publicado; notas a stderr — `S/serve-background.ts:414-417`, `S/serve-tailnet.ts:167-170` → `board/background`, `board/tailnet` · SRV «private board: stop», TS serve-private «nf serve stop removes an entry…»
- [x] JSON `{stopped,port|null,pid|null}`; texto `nf serve: stopped|not running; it stays off until 'nf serve --background'` — `S/serve-background.ts:418-422` → `cli/commands/serve` · CMD «serve: stop», «stop again»

### 1.13 Auto-arranque

- [x] Tras el ÉXITO de `attempt start`, `task add`, `task deliver`, `coordinator register` — `S/attempt.ts:319`, `S/task.ts:322,333`, `S/coordinator.ts:32`, `S/serve-background.ts:452-455` → `cli/commands/attempt`, `task`, `deliver`, `question` · SRV «start: task add», «attempt start», «task deliver», «coordinator register»
- [x] La orden nunca falla ni espera por ello, tampoco con config inválida — `S/serve-background.ts:451-455` → `board/background` · SRV «off: task add, not valid», «held by …: a write»
- [x] Apagado si `serve.autoStart: false`, si `NF_HOME` está puesto sin `true`, o si existe `stopped` — `S/serve-background.ts:306-315` → `board/background` · SRV «off: …», «starting: …»
- [x] Motivos en `status`: `serve.autoStart is false`, `NF_HOME is set; serve.autoStart: true turns it on`, `stopped with 'nf serve stop'; 'nf serve --background' turns it on again` — `S/serve-background.ts:308-313` → `board/background` · SRV «off: status, …», CMD «status after a stop»
- [x] Solo arranca si el puerto está libre o el tablero propio es más viejo; puerto ajeno → silencio — `S/serve-background.ts:434-439` → `board/background` · SRV «held by …: a write», BT board/background «a write starts the board only…»
- [x] Limpia una entrada de Tailscale sobrante antes de decidir, incluso con auto-arranque apagado — `S/serve-background.ts:429-430` → `board/background` · TS serve-private «the next command removes an entry a crash left…»
- [x] Nota `note: starting the live board at <url> ('nf serve stop' keeps it off)` — `S/serve-background.ts:446` → `board/background` · SRV «start: task add»
- [x] Nota de reintento `note: the live board did not start last time, trying again (log: <fichero>)` — `S/serve-background.ts:447` → `board/background` · SRV «starting: a write after one that never finished»
- [x] Relacionado, fuera de alcance: `nf t3 init --port` escribe el script Board en `t3.json` — `L/command-specs.ts:231`, `docs/board.md:289-310` → `sources/t3_project_file` · SYS, BT sources/system «t3.json gains the board script once…», LIN

### 1.14 Trabajo de fondo del servidor

- [x] Sync de telemetría inmediata al arrancar y luego cada intervalo tras acabar la anterior — `C/usage/sync-scheduler.ts:133-136` → `usage/scheduler` · BT usage/scheduler «the interval repeats…», TS serve-background «starts once…»
- [x] Vigilante cada 10 s del fin de intento más reciente; un fin nuevo dispara una sync; al arrancar no — `C/usage/sync-scheduler.ts:25`, `:125-145` → `usage/scheduler` · BT usage/scheduler «an attempt that ends starts one pass…», TS serve «syncs after an attempt finishes…»
- [x] El vigilante sigue activo con `intervalMinutes: 0` — `C/usage/sync-scheduler.ts:134-137` → `usage/scheduler` · TS serve (el tablero sin temporizador), BT usage/scheduler
- [x] Una sola pasada a la vez; quien llega se une y recibe el mismo resultado — `C/usage/sync-scheduler.ts:97-107` → `usage/scheduler` · BT usage/scheduler «two requests share one pass»
- [x] Resultados `{kind:"ok",at,result}`, `{kind:"failed",at,message}`, `{kind:"skipped",at,reason:"no T3 or Pi usage source is readable"}` — `C/usage/sync-status.ts:6-9`, `C/usage/sync-scheduler.ts:27`, `:56` → `usage/scheduler` · DATA «a telemetry sync», BT usage/scheduler «without a source a pass is skipped quietly…», «a pass that fails…»
- [x] Hay fuente si existe el fichero de T3 o la carpeta de Pi — `C/usage/sync-scheduler.ts:187-189` → `usage/scheduler` · BT usage/scheduler «without a source…», SRV «sources: …»
- [x] Outbox cada 30 s como máximo, antes si algo vence; una pasada a la vez; un fallo no lo detiene — `C/coordination/outbox.ts:15`, `:60-85` → `work/outbox` · WRK `outbox_wait`, `outbox_retry`, BT work/coordination «the outbox sends when a try is due…», TS serve
- [x] Tras CADA respuesta refresca ubicaciones en segundo plano (sección 4.6) — `S/serve.ts:317-320`, `:379` → `board/errands` · DATA «gh calls: each question once», BT boarddata/location_cache

---

## 2. Rutas HTTP

### 2.0 Reglas comunes

- [x] Orden: cabeceras de seguridad → admisión → `/api/sync` → accept/reject → `/api/answers` → retry de mensaje → retry de aviso → método ≠ GET (405) → `/` → health → board → questions → git → artifacts → 404 — `S/serve.ts:224-310`, `:376` → `board/routes` · WIRE method, csrf, type, size, BT board/routes
- [x] La ruta se parsea con `new URL(req.url, "http://127.0.0.1")`: normaliza `..`, no decodifica `%xx`, distingue mayúsculas; URL inválida → 500 — `S/serve.ts:232`, `:378` → `board/target` · WIRE path y traversal (`//` da 500 en las dos), BT board/message «a target reads like the URL…»; `%2F`, `%zz` y `\` dan 400: hueco 19
- [x] JSON: `Content-Type: application/json; charset=utf-8`, `Vary: Accept-Encoding`, `Content-Length` — `S/serve-http.ts:33`, `:44-48` → `board/message` · WIRE gzip, BT board/message «a JSON answer names its length…»
- [x] Gzip en TODO JSON, errores incluidos y sin tamaño mínimo, si `Accept-Encoding` trae `gzip` o `x-gzip` sin `q=0`; añade `Content-Encoding: gzip` — `S/serve-http.ts:6-14`, `:49-51` → `board/message` · WIRE gzip (también `/nope`), BT board/message «gzip is used only…»
- [x] `Accept-Encoding: *` no activa gzip; no hay brotli ni deflate — `S/serve-http.ts:11` → `board/message` · WIRE gzip `*`, `br, gzip`
- [x] HTML y adjuntos nunca se comprimen — `S/serve.ts:217`, `:284` → `board/routes` · WIRE gzip `/`, DATA artifacts
- [x] 304: solo `ETag` y las cabeceras de seguridad, cuerpo vacío (sin `Vary` ni `Cache-Control`) — `S/serve-http.ts:54-57` → `board/message` · WIRE etag
- [x] `If-None-Match` es igualdad exacta con un único valor, o `*`; ni listas ni `W/` — `S/serve-http.ts:59-62` → `board/message` · WIRE etag `W/`, lista, `*`
- [x] El `ETag` es el mismo con y sin gzip — `S/serve.ts:185-190`, `T/serve.test.ts:355` → `board/routes` · WIRE etag y gzip, TS serve «gzip-compresses JSON answers…»
- [x] 404: `{"error":"'<path>' is not an nf serve route"}` — `S/serve.ts:309` → `board/routes` · WIRE path `/nope`
- [x] 405: `{"error":…}` con `Allow` — `S/serve.ts:132-137` → `board/message` · WIRE method
- [x] Método ≠ GET fuera de rutas POST (HEAD y OPTIONS incluidos): 405, `Allow: GET`, `nf serve answers GET only`; también en rutas inexistentes — `S/serve.ts:280-282` → `board/routes` · WIRE method HEAD, OPTIONS, `/nope`
- [x] Error no controlado: 500 `{"error":<texto>}`; con cabeceras ya enviadas solo cierra — `S/serve.ts:312-315` → `board/routes` · WIRE path `//`, SRV «rare: a project config that is not valid»; una respuesta de Blood no empieza hasta estar entera
- [x] Health, questions, POST y errores no llevan `Cache-Control` ni `ETag` — `S/serve.ts:289`, `S/serve-answers.ts:220`, `S/serve-http.ts:44-48` → `board/routes` · WIRE path `/api/health`, DATA, WIRE csrf

### 2.1 `GET /`

- [x] 200 `text/html; charset=utf-8`, `Cache-Control: no-store`, `Content-Length`; sin ETag — `S/serve.ts:283-288` → `board/routes` · WIRE `/`; la política de seguridad de la página es más estricta: hueco 52
- [x] Ignora la query: `?project=` la lee el navegador — `B/src/board-data.ts:129-133` → `board/routes` · WIRE `/?a=1`
- [x] Solo pasa por la admisión (sección 3.2); el HTML contiene el token de escritura — `S/serve.ts:230-231`, `:345-350` → `board/routes`, `board/server` · WIRE host `/`, BT board/server «the live page carries its source once…»

### 2.2 `GET /api/health`

- [x] 200 `{app:"nf",version,nfHome,background,pid}` en ese orden de claves — `S/serve-health.ts:33-37`, `S/serve.ts:289` → `board/health` · WIRE `/api/health`, BT board/health «own health keeps the key order…»
- [x] No abre el store y debe contestar mientras se construye un tablero grande — `S/serve.ts:289`, `C/board/board-cache.ts:77-88` → `board/routes`, `board/health` · medida con 400.000 eventos: 3 ms como mucho mientras se construye el tablero (TS, 1.993 ms)

### 2.3 `GET /api/board[?project=<PREFIJO>]`

- [x] Sin `project`: todos los proyectos; con él: uno, sin distinguir mayúsculas — `S/serve.ts:158-161`, `:291` → `board/routes` · WIRE path `?project=BX`, `bx`, TS serve «serves every project…»
- [x] Proyecto desconocido: 404 `project '<ref>' is not registered (known: AL, B|none)`; `?project=` vacío también es 404 — `S/serve.ts:162-167` → `board/routes` · WIRE path `?project=`, `NO`
- [x] 200 documento de la sección 4.1, `Cache-Control: no-store`, `ETag` — `S/serve.ts:187-190` → `board/routes` · DATA, WIRE etag
- [x] ETag = `"` + sha256 hex del JSON + `"`, con `generatedAt:""`, `sync.running:false`, `sync.error:null`, `sync.skipped:null` y `telemetry.*.range:{from:"",to:""}` — `S/serve.ts:107-127` → `board/source` · BT board/routes «the board's ETag covers its data…», DATA «unchanged»
- [x] Por tanto un cambio solo de `running`/`error`/`skipped` responde 304 a un cliente que revalide — `S/serve.ts:107-112` → `board/source` · BT board/routes «the board's ETag covers its data…»
- [x] El JSON se construye entero antes de decidir el 304 — `S/serve.ts:169-186` → `board/routes` · DATA «unchanged», WIRE etag

### 2.4 `GET /artifacts/<id>`

- [x] Regex `^/artifacts/([A-Za-z0-9]+)$` — `S/serve.ts:85` → `board/routes` · WIRE path `/artifacts/a-b`, traversal
- [x] 200 con los bytes originales, `Cache-Control: private, max-age=3600`, `ETag "<sha256 guardado>"` — `S/serve.ts:215-221` → `board/routes` · DATA artifacts, WIRE etag
- [x] Tipo por extensión: png, jpg/jpeg, webp, gif, webm, mp4, mov `video/quicktime`, mkv `video/x-matroska`; resto `application/octet-stream` — `C/system/artifacts.ts:8-22`, `S/serve.ts:218` → `board/routes` · SRV «files: a.png» … «a.mkv» (14 tipos)
- [x] 404 `attachment '<id>' is not recorded` / `is outside the artifact tree` / `cannot be read` — `S/serve.ts:201-214` → `board/routes` · SRV «files: a path that is …», WIRE
- [x] Contención: `resolve(path)` empieza por `<home>/artifacts` + separador; no resuelve enlaces simbólicos y distingue mayúsculas — `S/serve.ts:204-208` → `board/routes` · SRV «files: a path that is linked», «upper», «beside», «dots»
- [x] Lee el fichero entero en memoria antes de mirar el ETag; sin `Range`/206 — `S/serve.ts:209-217` → `board/routes` · SRV «files: part of one»

### 2.5 `POST /api/tasks/<KEY>/accept` y `/reject`

- [x] Regex `^/api/tasks/([A-Za-z0-9]+-[0-9]+)/(accept|reject)$` — `S/serve-write.ts:32` → `board/routes` · WIRE path `/api/tasks/1-1/accept/x`, method
- [x] Método distinto: 405 `Allow: POST`, `review actions answer POST only` — `S/serve.ts:243-245` → `board/routes` · WIRE method, BT board/routes «every route takes one method»
- [x] 403 `review actions come from this board's own page` (token u origen, sección 3.3) — `S/serve-write.ts:194-196` → `board/routes`, `board/admission` · WIRE csrf
- [x] 415 `review actions take an application/json body`; regex `/^application\/json\s*(;|$)/i` — `S/serve-write.ts:197-199` → `board/routes` · WIRE type
- [ ] 413 `the body is larger than 16384 bytes`; límite 16 KiB inclusive, contado al leer (no por `Content-Length`) — `S/serve-write.ts:35`, `:105-133`, `:204-208` → `board/routes` · hueco 19: mismo límite y mismo texto (WIRE size), pero un `Content-Length` mayor recibe el 413 sin esperar al cuerpo
- [x] Cuerpo `{shown:{attempt:string|null,commit:string|null,updatedAt:string},comment?:string}`; claves extra se ignoran; `comment:null` es inválido — `S/serve-write.ts:39-48` → `board/routes` · WIRE body
- [x] 400 `the body must be JSON like {"shown": {"attempt", "commit", "updatedAt"}, "comment": "..."}` — `S/serve-write.ts:210-215` → `board/routes` · WIRE body
- [x] 404 `task '<ref>' is not recorded` — `S/serve-write.ts:219-220` → `board/routes` · WIRE body `NO-1`, `BX-999`
- [x] 200 `{key,action:"accept"|"reject",status,notice:{state,reason?}}` — `S/serve-write.ts:250-255` → `board/routes` · DATA writes, TS serve
- [x] `notice.state`: `sending` se informa como `pending`; `reason` solo con `failed`, `no_coordinator`, `expired` — `S/serve-write.ts:150-164` → `board/errands` · DATA writes, BT board/routes «a decision answers with the task and its notice…»
- [x] Espera ≤5 s el primer envío; el envío sigue después — `S/serve-write.ts:37`, `:167-183` → `board/errands` · BT board/routes «a response waits for the first send…»
- [x] Errores: `not_found`→404, `invalid_value`→400, otro `NfError`→409, resto→500; cuerpo `{error}` — `S/serve-write.ts:135-142` → `board/routes` · DATA writes, WIRE body
- [x] 409 con `code:"task_changed"` solo para una decisión obsoleta — `S/serve-write.ts:140` → `board/routes` · DATA «accept BX-009 {"commit":"abc"}», TS serve

### 2.6 `POST /api/tasks/<KEY>/notices/<id>/retry`

- [x] Regex `^/api/tasks/([A-Za-z0-9]+-[0-9]+)/notices/([A-Za-z0-9]+)/retry$` — `S/serve-write.ts:33` → `board/routes` · WIRE method, DATA «an unknown notice»
- [x] 405 `notice retries answer POST only` — `S/serve.ts:272-274` → `board/routes` · WIRE method
- [x] 403 `notice retries come from this board's own page`; 415 `notice retries take an application/json body`; 413 a 16 KiB — `S/serve-write.ts:270-284` → `board/routes` · WIRE csrf, type, size
- [x] El contenido del cuerpo no se mira (vacío vale); la página manda `{}` — `S/serve-write.ts:276-285`, `B/src/board-data.ts:253` → `board/routes` · DATA «retry every notice», WIRE type
- [x] 404 `notice '<id>' is not recorded` / `notice '<id>' belongs to <KEY>, not <ref>` (clave comparada con mayúsculas exactas) — `S/serve-write.ts:287-294` → `board/routes` · DATA «an unknown notice», TS serve
- [x] 409 `notice <id> is <estado>; only a failed or expired notice is sent again` — `C/persistence/coordinator-notices.persistence.ts:188-198` → `store/coordinator_notices` · DATA «retry every notice»
- [x] 200 `{key,notice:{state,reason?}}`, con la misma espera de 5 s — `S/serve-write.ts:296-298` → `board/routes` · DATA «retry every notice», TS serve «retries a failed notice…»

### 2.7 `POST /api/answers`

- [x] 405 `answers are sent with POST` — `S/serve.ts:252-254` → `board/routes` · WIRE method
- [x] 403 `answers come from this board's own page`; 415 `answers take an application/json body`; 413 `the body is larger than 65536 bytes` — `S/serve-answers.ts:31`, `:93-114` → `board/routes` · WIRE csrf, type, size (65.535 a 65.537)
- [x] Cuerpo `{answers:[{question:string,option?:string|null,text?:string|null}]}`; `question` es id o clave (`AN-Q1`, `q1`) — `S/serve-answers.ts:34-43`, `C/persistence/questions.persistence.ts:66-67`, `:175-195` → `board/routes` · WIRE body, DATA «answers of three threads», TS serve
- [x] 400 (también lista vacía) `the body must be JSON like {"answers": [{"question": "...", "option": "o1"}]}` — `S/serve-answers.ts:130-134` → `board/routes` · WIRE body
- [x] Todas rechazadas: 409 `{error:<motivos unidos por \n>,answers,messages:[]}` — `S/serve-answers.ts:139-148` → `board/routes` · DATA «the same answers again»
- [x] 200 (al menos una aceptada) `{answers:[…],messages:[…]}` — `S/serve-answers.ts:149-150` → `board/routes` · DATA «answers of three threads»
- [x] `answers[]`: `{question:<id>,key,outcome:"answered"}` o `{question,key:string|null,outcome:"refused",reason}`, en el orden enviado — `C/coordination/questions.ts:189-196`, `:264-289` → `work/questions` · DATA «answers of three threads», WRK `answer_on_board`
- [x] `messages[]`: `{id,thread,state,delivery,reason}`; `sending`→`pending`; `reason` solo si `failed`, si no `null` — `S/serve-answers.ts:54-63` → `board/errands` · DATA «answers of three threads»
- [x] Envía los mensajes en paralelo y espera ≤5 s en total — `S/serve-answers.ts:66-90` → `board/errands` · BT board/routes «a response waits for the first send, side by side…»

### 2.8 `POST /api/messages/<id>/retry`

- [x] Regex `^/api/messages/([A-Za-z0-9]+)/retry$` — `S/serve-answers.ts:29` → `board/routes` · WIRE method, path `/api/messages/01JB`
- [x] 405 `message retries answer POST only`; 403/415 con `message retries …`; 413 a 64 KiB — `S/serve.ts:260-262`, `S/serve-answers.ts:164` → `board/routes` · WIRE method, csrf, type
- [x] 200 `{message:{id,thread,state,delivery,reason}}` — `S/serve-answers.ts:175-176` → `board/routes` · DATA «retry every message»
- [x] 404 `message <id> not found` — `C/persistence/questions.persistence.ts:312` → `board/routes` · DATA «an unknown message»
- [x] 409 `message <id> belongs to machine <M>; only that machine sends it` / `message <id> is <estado>; only a failed message is sent again` — `C/persistence/questions.persistence.ts:386-403` → `store/questions` · DATA «retry every message», TS serve «…belongs to another machine»

### 2.9 `GET /api/questions`

- [x] Query `project` (vacío = todos, distinto de `/api/board`), `state=closed|waiting` (defecto `closed`), `search`, `before` — `S/serve-answers.ts:189-218` → `board/routes` · DATA «/api/questions», BT board/routes «reads answer with their status and text»
- [x] 404 `project '<ref>' is not registered`; 400 `state is closed or waiting` — `S/serve-answers.ts:196-202` → `board/routes` · DATA «/api/questions…»
- [x] 200 `{questions:[QuestionView]}`, máximo 50, más nuevas primero; `blocks` sin `title` — `S/serve-answers.ts:32`, `:214-224` → `board/routes` · DATA «/api/questions» (más de 50 cerradas)
- [x] `closed` = `answered`, `answered_in_chat`, `withdrawn` — `S/serve-answers.ts:208-211` → `store/questions` · DATA «/api/questions?state=closed»
- [x] `search`: cada palabra (Y) en título, contexto o texto de respuesta con `LOWER … LIKE`, escapando `%`, `_`, `\` — `C/persistence/questions.persistence.ts:221-226` → `store/questions` · DATA «/api/questions?search=…» (`100%`, `_x_`)
- [x] `before`: `COALESCE(closed_at, asked_at) < before`, como texto — `C/persistence/questions.persistence.ts:227-229` → `store/questions` · DATA «/api/questions?before=…»

### 2.10 `POST /api/sync`

- [x] 405 `the telemetry sync answers POST only` — `S/serve.ts:233-236` → `board/routes` · WIRE method
- [x] 403 `the sync comes from this board's own page` — `S/serve-sync.ts:29-31` → `board/routes` · WIRE csrf
- [x] No comprueba `Content-Type`, no lee cuerpo ni pone límite — `S/serve-sync.ts:23-36` → `board/routes` · WIRE csrf `/api/sync`; leído
- [x] Dispara el reintento de avisos y mensajes sin esperarlo y saltándose su espera — `S/serve-sync.ts:32`, `C/coordination/outbox.ts:78` → `board/errands` · TS serve «Refresh sends an undelivered answer at once…»
- [x] Espera a que acabe la pasada, propia o en curso — `S/serve-sync.ts:33` → `board/routes` · DATA «a telemetry sync», BT usage/scheduler
- [x] 200 `{kind:"ok",at,result}` o `{kind:"skipped",at,reason}`; fallo 500 `{error:<mensaje>}` — `S/serve-sync.ts:34-35` → `board/routes` · DATA «a telemetry sync», TS serve «answers a failed sync…»

### 2.11 Git de solo lectura

- [x] Todas GET, 200 con `Cache-Control: no-store`, sin ETag — `S/serve-git.ts:145-146` → `board/routes` · DATA git
- [x] Error `{error,code}`: `invalid_value` 400, `repo_outside_workspace` 403, `not_found` 404, otro código 500; no `NfError` → 500 `{error}` — `S/serve-git.ts:24-33` → `board/routes` · DATA git, BT board/routes «reads answer…»
- [x] Parámetro obligatorio ausente o vacío: 400 `{error:"pass <nombre>",code:"invalid_value"}` — `S/serve-git.ts:37-41`, `:139-141` → `board/routes` · DATA git
- [x] Proyecto desconocido: 404 `project '<p>' is not registered (known: …)` con `code` — `C/git/git-api.ts:54` → `boarddata/git_api` · DATA git
- [x] `/api/git/<otro>` → 404 genérico sin `code` — `S/serve-git.ts:123-124` → `board/routes` · WIRE path `/api/git/nope`
- [x] `GET /api/git/repos?project` → `[{id,path,branch,head,dirty,uncommitted,ahead,behind,upstream,remote,commits}]` — `S/serve-git.ts:71-72`, `K/git.ts:24-42` → `sources/git_repos` · GIT `repos`, DATA, SRV «limits: repositories»
- [x] `GET /api/git/worktrees?project&repo` → `[{path,branch,head,main,locked,prunable}]`, la principal primero — `S/serve-git.ts:73-76`, `K/git.ts:131-144` → `sources/git_worktree` · GIT `worktrees`, DATA
- [x] `GET /api/git/branches?project&repo[&worktree]` → `[{name,head,current,upstream,ahead,behind,unpushed,base,updatedAt,author}]`, hasta 200 por fecha — `S/serve-git.ts:77-85`, `K/git.ts:44-59`, `C/git/git-branches.ts:11` → `sources/git_branches` · GIT `branches`, SRV «limits: branches» (206 ramas)
- [x] `GET /api/git/log?project&repo[&worktree][&branch][&all=1|true][&cursor][&limit]` → `{commits,total,next}` — `S/serve-git.ts:86-94`, `K/git.ts:77-82` → `sources/git_history` · GIT `log`, DATA
- [x] `limit` 100 por defecto, 1–500, solo dígitos (`1e2` → 400); `cursor` = desplazamiento en dígitos; `next` = `String(skip+limit)` o `null`; `all` gana a `branch` — `C/git/git-history.ts:10-11`, `:157-206` → `sources/git_history` · GIT `log` (`1e3`, `0`, `501`), SRV «limits: a full page», «the page after»
- [x] Commit: `{sha,parents,author,email,date,subject,body,refs,filesChanged,insertions,deletions}` — `K/git.ts:61-74` → `sources/git_history` · GIT `log`, `commit`
- [x] `GET /api/git/commit?project&repo&sha` (`sha` admite refs) → `{commit,parent,files,patch,truncated,tree,treeTruncated}` contra el primer padre — `S/serve-git.ts:95-103`, `K/git.ts:104-113`, `C/git/git-history.ts:235-262` → `sources/git_history` · GIT `commit` (13 referencias), DATA
- [x] `GET /api/git/compare?project&repo&base&head` → `{base,head,mergeBase,ahead,behind,commits,commitsTruncated,files,patch,truncated}`, 300 commits — `S/serve-git.ts:104-113`, `K/git.ts:116-127`, `C/git/git-history.ts:9` → `sources/git_history` · GIT `compare`, SRV «limits: 301 commits apart»
- [x] `GET /api/git/worktree?project&repo[&worktree]` o `?task=<KEY>` → `{repo,path,branch,head,staged,unstaged,untracked,untrackedTruncated}` — `S/serve-git.ts:114-122`, `K/git.ts:146-157` → `sources/git_worktree` · GIT `worktree`, DATA
- [x] Sin `task` ni pareja: 400 `pass project and repo, or task`; tarea sin worktree local: 404 `task '<k>' has no worktree on this machine` — `C/git/git-api.ts:192-206` → `boarddata/git_api` · DATA git, TS serve
- [x] `GET /api/tasks/<KEY>/branch` → `TaskBranch` o `null` con 200; tarea inexistente 404 `task '<k>' is not recorded` — `S/serve-git.ts:22`, `:67-68`, `C/git/git-api.ts:139-141`, `:267-277` → `boarddata/git_api` · DATA, BT boarddata/git_api
- [x] `TaskBranch`: `{task,attempt,repo,repoPath,name,head,base,upstream,ahead,behind,unpushed,worktree,uncommitted,commits[{…commit,pushed}],commitsTruncated,pullRequest:{url,number,state}|null}`, 200 commits — `K/git.ts:160-194`, `C/git/git-api.ts:30` → `sources/git_task_branch` · DATA, SRV «limits: the branch of a task»
- [x] Cambio de fichero `{path,status,from,additions,deletions}`; estados `added,modified,deleted,renamed,copied,type_changed,unmerged,unknown` — `K/git.ts:4-13`, `:85-93` → `sources/git_diff` · GIT, SRV «limits: a type that changed», BT sources/git_parse «name-status…»
- [x] Parche cortado en límite de fichero a 2 MiB o 300 ficheros con `truncated:true` — `K/git.ts:18`, `C/git/git-diff.ts:76-91` → `sources/git_diff` · GIT (302 ficheros y 2,7 MB), BT sources/git_parse «a patch is cut…»
- [x] Solo en Blood: `patches=first` en `commit`, `compare` y `worktree`, y `GET /api/git/patch?project&repo&from?&to&path…&was…&at` o `task|project+repo+worktree & group=staged|unstaged|untracked` → `{patch,next,more}` → `sources/git_patch`, `board/routes` · BT sources/git_patch, sources/git_direct, board/routes
- [x] Sin seguimiento: 2.000 ficheros, lotes de 8, `git diff --no-index -- /dev/null <ruta>` (códigos 0 y 1 válidos); un fichero desaparecido queda sin contar — `C/git/git-worktree.ts:16-17`, `:111-175` → `sources/git_worktree` · SRV «limits: 2,003 new files»; el fichero que desaparece, leído
- [x] Árbol de un commit: 4 MiB, `treeTruncated` — `C/git/git-history.ts:8`, `:245` → `sources/git_history` · SRV «limits: a tree of 4 MiB»
- [x] Args fijos: `--no-optional-locks -c core.quotepath=false -c core.fsmonitor=false -c color.ui=never -c log.showSignature=false -c diff.noprefix=false -c diff.mnemonicPrefix=false -c diff.relative=false` — `C/git/git-read.ts:10-26` → `sources/git_read` · SRV «git: each read» (cada orden, comparada)
- [x] Entorno: `GIT_OPTIONAL_LOCKS=0 GIT_TERMINAL_PROMPT=0 GIT_PAGER=cat PAGER=cat LC_ALL=C`; quita `GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR` — `C/git/git-read.ts:28-41` → `sources/git_read` · SRV «git: each read» (variables comparadas, con `GIT_DIR` y `PAGER` puestas)
- [x] 30 s y 64 MiB por orden; al llegar al tope mata git y devuelve lo leído — `C/git/git-read.ts:43-44`, `:90-102` → `sources/git_read` · SRV «git: one that takes a minute…», «git: one that says 80 MiB…»
- [x] Fallo de git: `git_failed`, `git <args> failed in <cwd>: <1.ª línea de stderr|exit N>` → 500 — `C/git/git-read.ts:58-62`, `:112-113` → `sources/git_read` · GIT, BT sources/git_read «a failed read names the command…»
- [x] Flags de diff: `--no-color --no-ext-diff --no-textconv --find-renames --src-prefix=a/ --dst-prefix=b/` — `C/git/git-diff.ts:16-23` → `sources/git_diff` · SRV «git: each read», GIT
- [x] Un ref del cliente solo llega a git tras `--end-of-options` en `rev-parse`; el resto usa shas validados — `C/git/git-history.ts:25-57` → `sources/git_history` · GIT `--output=x`, BT sources/git_parse «refs that could be options…»
- [x] Mensajes: `'<x>' is not a branch, tag or commit` (400), `'<x>' is not a commit here` (404), `cursor '<x>' is not one this log returned` (400), `limit must be a whole number from 1 to 500` (400) — `C/git/git-history.ts:63-66`, `:165-170` → `sources/git_history` · GIT (los cuatro textos)
- [x] Workspace = raíz de proyecto T3 más profunda que contiene el checkout; si no, el checkout — `C/git/git-workspace.ts:34-39` → `sources/git_workspace` · GIT `root`, BT sources/git_repos «prefers the T3 project…»
- [x] `repo` debe estar dentro del workspace por ruta real, ser top level y tener dentro su git common dir (bloquea `.git` que apunta fuera) — `C/git/git-workspace.ts:85-130` → `sources/git_workspace` · GIT `resolve-repo`, TS serve
- [x] Mensajes: `repository '<r>' is outside the project's workspace` (403), `repository '<r>' does not exist`, `'<r>' is not the top level of a git repository` — `C/git/git-workspace.ts:85`, `:116`, `:124` → `sources/git_workspace` · GIT `resolve-repo` (los tres textos)
- [x] `worktree` debe ser uno de `git worktree list`; si no, 400 `'<w>' is not a worktree of this repository`; `worktree=` vacío no equivale a ausente — `C/git/git-worktree.ts:77-90` → `sources/git_worktree` · GIT `worktree-at`, TS serve
- [x] Escaneo de repos: 4 niveles, 5.000 carpetas, lista de carpetas omitidas; id relativo con `/`, `.` = raíz — `C/git/git-workspace.ts:9-71` → `sources/git_workspace` · SRV «folders: repositories», «limits: repositories»
- [x] Git ≥ 2.41 usa `%(ahead-behind:<sha>)`; antes, una orden por rama; la versión solo se recuerda si contestó — `C/git/git-branches.ts:15-31`, `:109-165` → `sources/git_branches` · GIT `branches-old`, BT sources/git_parse «knows which git versions…»

### 2.12 Actualización en vivo

- [x] Solo sondeo: no hay SSE ni WebSocket — `B/src/components/nf/board-page.tsx:44` → `web/page/server.js` · web/check/live.mjs «reads the board every five seconds…»; las rutas, WIRE
- [x] `/api/board` cada 5.000 ms, no con la pestaña en segundo plano — `B/src/components/nf/board-page.tsx:44-45` → `view/reads` · BT view/reads «when each read is asked again», web/check/live.mjs «reads the board every five seconds, and not while hidden»
- [x] Git de la tarea abierta cada 15.000 ms — `B/src/components/nf/task-git-state.ts:16`, `:83-119` → `view/reads` · BT view/reads «when each read is asked again», BT page/changes «it reads again while the detail is open…»
- [x] La página manda `Accept: application/json`, no `If-None-Match`; con `no-store` el navegador tampoco revalida, así que el 304 solo sirve a clientes propios. **Cambiado a propósito**: la de Blood manda el `ETag` y un tablero igual cuesta un 304 — `B/src/board-data.ts:163-164`, `S/serve.ts:188` → `web/page/server.js` · web/check/live.mjs (cabeceras de la primera lectura)
- [x] Un sondeo fallido se muestra al momento, sin reintento interno — `B/src/main.tsx:20-21` → `view/reads` · BT page/page «a board that cannot be read says so…»

---

## 3. Seguridad

### 3.1 Cabeceras

- [x] En toda respuesta, también 304/403/405/500: `Content-Security-Policy: frame-ancestors 'none'` — `S/serve-http.ts:18`, `S/serve.ts:376` → `board/message` · WIRE (las cabeceras de cada respuesta), TS serve
- [x] `X-Frame-Options: DENY` — `S/serve-http.ts:19` → `board/message` · WIRE
- [x] `X-Content-Type-Options: nosniff` — `S/serve-http.ts:20` → `board/message` · WIRE
- [ ] La CSP no limita scripts ni estilos (la página los lleva inline) — `S/serve-http.ts:17-21` → `board/routes` · hueco 52: la página de Blood sí limita guiones y estilos en su política
- [x] No hay cookies, CORS, `Referrer-Policy` ni HSTS — `S/serve-http.ts:17-52` → `board/message` · WIRE (cabeceras comparadas)

### 3.2 Admisión, antes de cualquier ruta (GET incluidas)

- [x] `Host` en minúsculas debe ser exactamente `localhost:<port>` o `127.0.0.1:<port>` (contra DNS rebinding) — `S/serve-access.ts:8`, `:83-84` → `board/admission` · WIRE host
- [x] `[::1]:<port>` y un `Host` sin puerto se rechazan — `S/serve-access.ts:8`, `:17-18` → `board/admission` · WIRE host `[::1]`, `127.0.0.1`
- [x] `Host` local con cabecera `/^(?:tailscale-.*|x-forwarded-for|x-forwarded-host)$/`: 403 `a forwarded request must name the board's tailnet address` — `S/serve-access.ts:13`, `:85-87` → `board/admission` · WIRE forwarded
- [x] `Forwarded` y `X-Forwarded-Proto` no están en esa lista — `S/serve-access.ts:13` → `board/admission` · WIRE forwarded `Forwarded`, `X-Forwarded-Proto`
- [x] Otro `Host`: 403 `nf serve answers only at its own address` — `S/serve-access.ts:89-91` → `board/admission` · WIRE host
- [x] Dirección tailnet válida solo si `private.json` existe y su `port` es el del servidor; se relee en cada petición, así `off` corta al instante — `S/serve-access.ts:40-45` → `board/admission` · BT board/tailnet «the tailnet origin holds only on the recorded port…», TS serve-private
- [x] Tailnet con `Tailscale-Funnel-Request` o sin `Tailscale-User-Login`: 403 `this board opens only for the Tailscale login that owns its machine` — `S/serve-access.ts:92-95` → `board/admission` · TS serve-private «serves the tailnet address only…», BT board/admission
- [x] Dueño desconocido: 503 `nf cannot ask Tailscale who owns this machine right now` — `S/serve-access.ts:96-98` → `board/admission` · BT board/admission «the tailnet address opens only…»
- [x] Login = dueño exacto, con mayúsculas, comparando sha256 en tiempo constante; si no, el mismo 403 — `S/serve-access.ts:69-72`, `:99-101` → `board/admission` · BT board/admission, TS serve-private
- [x] Caché del dueño 60 s, o 10 s si no se supo; una sola consulta en vuelo — `S/serve-access.ts:14-15`, `:28-50` → `board/tailnet` · BT board/tailnet «a known owner is asked for again after a minute…»
- [x] El puerto comparado es el real tras el bind (necesario con `--port 0`) — `S/serve.ts:381-384`, `:390` → `board/server` · TS serve (con `--port 0`), BT board/admission

### 3.3 Escritura (CSRF)

- [x] Los cinco POST exigen `X-NF-Board-Token`, `Origin` y `Host` — `S/serve-write.ts:34`, `:92-96` → `board/admission` · WIRE csrf (6 rutas)
- [x] `Origin` debe estar entre los locales o el de tailnet Y ser igual a `http://` + `Host` en minúsculas (no se mezclan localhost, 127.0.0.1 y tailnet) — `S/serve-write.ts:81-84`, `:97-100` → `board/admission` · WIRE csrf «host localhost, origin 127.0.0.1», TS serve-private
- [x] Token comparado por sha256 con `timingSafeEqual` — `S/serve-write.ts:72-78`, `:101` → `board/admission` · WIRE csrf (6 fichas); leído
- [x] Orden de comprobación: método 405 → guardia 403 → tipo 415 → tamaño 413 → forma 400 → existencia 404 → negocio 409 — `S/serve.ts:239-279`, `S/serve-write.ts:194-220` → `board/routes` · WIRE csrf, type, size, body; BT board/routes «a write checks its body…»
- [x] El token viaja solo en el HTML; un reinicio invalida las páginas abiertas (403 al escribir) — `S/serve.ts:344-350` → `board/server` · BT board/server «a token is 32 random bytes…», WIRE csrf; la página de Blood pide la ficha nueva y repite
- [x] Las lecturas no exigen token: cualquier proceso local puede leer — `S/serve.ts:280-309` → `board/routes` · WIRE host

### 3.4 Tailscale: órdenes e identidad

- [x] Búsqueda: `NF_TAILSCALE_CLI`, luego PATH, luego rutas de instalación (Windows `%ProgramFiles%\Tailscale\tailscale.exe`; mac 3 rutas; Linux 3 rutas) — `S/serve-tailscale.ts:53-90` → `board/tailscale` · BT board/tailscale «the command is looked for in the path…», TS serve-private
- [x] Un `.cmd`/`.bat` se ejecuta con `cmd.exe /d /s /c ""<ruta>" args"` sin reescapar — `S/serve-tailscale.ts:89-106` → `board/tailscale` · SRV y TS serve-private (la CLI falsa es un `.cmd`)
- [x] `tailscale status --json`, 10 s (`NF_TAILSCALE_STATUS_MS`) — `S/serve-tailscale.ts:8`, `:228-237` → `board/tailscale` · SRV «private: …» (llamadas comparadas)
- [x] `tailscale serve status --json`, 10 s — `S/serve-tailscale.ts:307-311` → `board/tailscale` · SRV «private: …» (llamadas comparadas)
- [x] Publicar: `tailscale serve --bg --http=<port> http://127.0.0.1:<port>`, 30 s (`NF_TAILSCALE_CHANGE_MS`) — `S/serve-tailscale.ts:9`, `:352-353` → `board/tailscale` · SRV «private board: background»
- [x] Retirar: `tailscale serve --http=<port> off` — `S/serve-tailscale.ts:356-357` → `board/tailscale` · SRV «private board: stop», «off»
- [x] Nunca ejecuta `funnel`, `up`, `down` ni `sudo` — `S/serve-tailscale.ts:351`, `T/fake-tailscale.ts:5-8` → `board/tailscale` · SRV (llamadas comparadas en 21 estados)
- [x] Los timeouts por variable: número > 0, mínimo 1 ms, máximo 2^31−1; inválido → defecto — `S/serve-tailscale.ts:11-21` → `board/tailscale` · BT board/tailscale «a timeout from the environment…», TS serve-private
- [x] `UserID` es de 64 bits: se conserva el texto original del JSON — `S/serve-tailscale.ts:167-176` → `board/tailscale` · BT board/tailscale «the owner is told apart…», TS serve-private
- [x] Identidad: `BackendState` = `Running`, sin `Tags`, `DNSName` sin punto final y en minúsculas, `MagicDNSEnabled` ≠ false, dueño = `User[UserID].LoginName` — `S/serve-tailscale.ts:195-225` → `board/tailscale` · SRV «private: … tagged», «no names», BT board/tailscale
- [x] Textos por causa: no instalado, no arrancado, `Stopped`, `NeedsLogin`, `NeedsMachineAuth`, otro estado, etiquetado, MagicDNS apagado, sin dueño — `S/serve-tailscale.ts:77-78`, `:184-193`, `:203-223` → `board/tailscale` · SRV «private: on when Tailscale …», BT board/tailscale «each state of Tailscale is explained»
- [x] Clasificación de la entrada: `free`, `ours`, `renamed`, `foreign`, `funnel` — `S/serve-tailscale.ts:266`, `:291-299` → `board/tailscale` · SRV «private: status when Tailscale publishes …»
- [x] `ours`: TCP solo HTTP, un único handler `/` con proxy exacto `http://127.0.0.1:<port>` y clave `<host>:<port>` — `S/serve-tailscale.ts:272-277`, `:291-299` → `board/tailscale` · SRV «publishes on another path», «with TLS», BT board/tailscale «nf's entry is known…»
- [x] Una entrada `Web` sin TCP es inerte (`free`); las capas `Foreground` cuentan como `foreign` o `funnel` — `S/serve-tailscale.ts:286-293`, `:324-328` → `board/tailscale` · SRV «keeps a name without a port», «from a terminal»
- [x] Rechazo Funnel y ajeno, sin cambiar nada: `port N is published to the internet with Tailscale Funnel; nf never serves the board there. …` / `Tailscale already serves another target on port N …` — `S/serve-tailscale.ts:359-379` → `board/tailscale` · SRV «publishes to the internet», «another program»
- [x] Linux sin permiso: `tailscale serve needs operator rights on Linux: run 'sudo tailscale set --operator=$USER' once, then try again` — `S/serve-tailscale.ts:331-336` → `board/tailscale` · TS serve-private «gives the exact operator command…»
- [x] Otro fallo: `tailscale serve failed: <1.ª línea|tailscale did not answer|no reason given>` — `S/serve-tailscale.ts:337-341` → `board/tailscale` · SRV «refuses the change», «fails for another reason»
- [x] Lectura fallida: `tailscale serve status failed: tailscale did not answer|<1.ª línea>|no readable answer`; salida acumulada hasta 1 MiB por canal — `S/serve-tailscale.ts:10`, `:125-130`, `:313-323` → `board/tailscale` · SRV «answers no JSON», «fails for another reason», TS serve-private
- [x] Solo un timeout de `serve status` o de un cambio marca `timedOut` y permite reintentar — `S/serve-tailscale.ts:314-319`, `:338-341`, `S/serve-tailnet.ts:98-102` → `board/tailscale` · TS serve-private «a definite claim failure is not retried»
- [x] Publicar es idempotente: no llama a `--bg` si ya es `ours` — `S/serve-tailscale.ts:382-389` → `board/tailscale` · SRV «publishes the board already»
- [x] Retirar solo lo propio; `renamed` se publica primero con el nombre nuevo y luego se quita — `S/serve-tailscale.ts:391-405` → `board/tailscale` · SRV «publishes under an old name», TS serve-private

### 3.5 Tailscale: publicación con el servidor

- [x] La entrada se publica al escuchar y se retira antes de cerrar (≤15 s) — `S/serve.ts:409`, `:417`, `S/serve-tailnet.ts:23`, `:140-164` → `board/tailnet` · SRV «Ctrl+C: …», TS serve-private
- [x] Publicar no retrasa la salida ni las peticiones — `S/serve-tailnet.ts:210-235` → `board/tailnet` · TS serve-private «--background returns while a claim is still waiting»
- [x] El tablero de fondo lleva la dirección a su puerto (reescribe `private.json`, retira la del viejo); el de terminal solo publica si su puerto es el de `private.json` — `S/serve-tailnet.ts:79-97` → `board/tailnet` · TS serve-private «…across restarts and a port change», «a terminal board on another port…»
- [x] Si se apaga mientras publica, retira lo publicado — `S/serve-tailnet.ts:90-93` → `board/tailnet` · TS serve-private «--private off while the board publishes…», BT board/tailnet
- [x] Reintento solo si Tailscale no contestó y solo en segundo plano: 30, 60, 120, 300 s y luego 300 s — `S/serve-tailnet.ts:24`, `:101`, `:192-227` → `board/tailnet` · TS serve-private «a claim Tailscale did not answer retries…», BT board/tailnet
- [x] `NF_TAILSCALE_RETRY_MS`: lista CSV, mínimo 1.000 ms, inválidos ignorados — `S/serve-tailnet.ts:29-38` → `board/tailnet` · BT board/tailnet «the retry delays come from the environment…», TS serve-private
- [x] `private-retry.json` con `tailscale did not answer` mientras reintenta; se borra al lograrlo, al parar o al apagar — `S/serve-tailnet.ts:25`, `:188-191`, `:210-218`, `:237-246` → `board/tailnet` · TS serve-private «…does not write retry state again», BT board/tailnet
- [x] Notas: `private access at <url>`, `private access is not available: <motivo>`, `private access paused until the board starts again`, `removed nf's Tailscale entry on port N; private access is off` — `S/serve-tailnet.ts:97-100`, `:151-153` → `board/tailnet` · SRV «Ctrl+C: …», TS serve-private, BT board/tailnet
- [x] Fallo al retirar: `could not remove the Tailscale entry on port N: <motivo>; remove it with 'tailscale serve --http=N off'` — `S/serve-tailnet.ts:43-44` → `board/tailnet` · BT board/tailnet «an entry that cannot be removed says how to do it»
- [x] En el log esas líneas llevan `pid N ` delante; en terminal no — `S/serve-tailnet.ts:185-187` → `board/tailnet` · TS serve-private, SRV «Ctrl+C: …»
- [x] Una entrada que dejó una caída la retira la siguiente orden (`serve status` o una escritura con auto-arranque), salvo que el tablero propio viva u ocupe el puerto — `S/serve-background.ts:317-333` → `board/background` · TS serve-private «the next command …» (3 tests)
- [x] El login del dueño nunca aparece en salidas ni en el log — `T/serve-private.test.ts:241-244`, `:483` → `board/tailnet` · TS serve-private (busca el nombre en salidas y en el log)

### 3.6 `--private on|off|status`

- [x] `on`: identidad, comprobar puerto, escribir `private.json`, limpiar puerto anterior; publica solo si el tablero corre — `S/serve-private.ts:78-105` → `board/private` · SRV «private: on when …», BT board/private
- [x] Si publicar falla restaura el `private.json` anterior (o lo borra) — `S/serve-private.ts:96-101` → `board/private` · TS serve-private «--private on while the board runs publishes, and puts the choice back…»
- [x] Con el tablero apagado solo graba la elección y limpia sobrantes — `S/serve-private.ts:102-105` → `board/private` · SRV «private: on when Tailscale is ready», BT board/private
- [x] Salida `on`: JSON `{private:true,url,port,running}`; texto de 3 líneas, más `the board is not running, so nothing is published yet; the address works once it starts ('nf serve --background')` — `S/serve-private.ts:45-46`, `:106-114` → `cli/commands/serve` · SRV «private: on …», «private board: on»
- [x] Errores: código `tailscale_unavailable` o `serve_failed` — `S/serve-private.ts:29-37` → `board/private` · SRV «private: on when …»
- [x] `off`: borra `private.json` ANTES de hablar con Tailscale; siempre código 0 — `S/serve-private.ts:117-146` → `board/private` · SRV «private: off when …», BT board/private
- [x] Salida `off`: `{private:false,removed:false}` si no estaba; si no `{private:false,removed,note|null}` — `S/serve-private.ts:125-144` → `cli/commands/serve` · SRV «private: off while off», «off when …»
- [x] Notas de `off`: `the Tailscale entry on port N is not the board's, so nf left it` / `the board refuses its tailnet address already, but nf could not remove the Tailscale entry (<motivo>); remove it later with 'tailscale serve --http=N off'` — `S/serve-private.ts:136-141` → `board/private` · SRV «off when Tailscale publishes another program», «refuses the change»
- [x] `status`: `{private:false}` o `{private:true,url,port,tailscale,entry,running,retrying}`; filas `tailscale`, `entry`, `board`, `who` — `S/serve-private.ts:167-219` → `board/private` · SRV «private: status when …», «private board: status, JSON»
- [x] `status` apagado no llama a Tailscale — `S/serve-private.ts:170-176`, `T/serve-private.test.ts:219` → `board/private` · SRV «private: status while off» (sin llamadas)
- [x] Textos de `entry` según estado, si corre y si reintenta — `S/serve-private.ts:148-163` → `board/private` · SRV «private: status when …», TS serve-private

---

## 4. Datos del tablero

### 4.1 Documento de `/api/board` (orden de claves)

- [x] `tasks: TaskView[]` proyectos en el orden del store, tareas por `seq` — `C/board/board-data.ts:82-104`, `C/persistence/board-records.persistence.ts:57-58` → `boarddata/board_data` · DATA
- [x] `stages: {id,label,tone?}[]` unión sin repetir id — `C/board/board-data.ts:57-66`, `K/board.ts:180-184` → `boarddata/code_location` · DATA, SRV «rare: the rest»
- [x] `telemetry: {strategy,model,coordinator}` (TelemetryView cada uno) — `C/board/board-data.ts:105-110` → `usage/telemetry` · DATA, USE
- [x] `sync: {lastRunAt:string|null,running:boolean,error:string|null,skipped:string|null}` — `C/usage/sync-status.ts:18-37` → `usage/scheduler` · DATA «after a telemetry sync»
- [x] `inbox: {questions,messages,coordinators,waiting}` — `C/board/inbox-view.ts:194-205` → `boarddata/inbox_view` · DATA, SRV «rare: the inbox»
- [x] `project: string|null` prefijo elegido — `C/board/board-data.ts:130` → `boarddata/board_data` · DATA `?project=BX`
- [x] `projects: {prefix,name}[]` siempre TODOS los del store — `C/board/board-data.ts:68-71`, `:131` → `boarddata/board_data` · DATA `?project=BX`
- [x] `generatedAt: string` ISO UTC con ms — `C/board/board-data.ts:132`, `S/serve.ts:173` → `boarddata/board_data` · DATA, TS board
- [x] `timeZone: string` zona IANA de la máquina, `UTC` si no se sabe — `C/board/board-data.ts:21-23` → `boarddata/board_data` · DATA, CMD «board: the page of every kind of task»
- [x] La página valida el sobre entero: si falta una clave muestra `the board API answered with an unexpected shape` — `B/src/board-data.ts:80-96`, `:169` → `view/board_data` · BT view/reads «a board and its failures»

### 4.2 `TaskView`

- [x] Esquema — `K/board.ts:198-255`; construcción — `C/board/board-view.ts:163-248`; se decodifica contra el esquema antes de salir — `C/board/board-view.ts:370` → `contracts`, `boarddata/board_view` · DATA; los tipos sustituyen a la decodificación
- [x] `id` clave (`AL-001`), `title`, `goal`, `project` (nombre, no prefijo), `status` — `C/board/board-view.ts:197-201` → `boarddata/board_view` · DATA
- [x] `ready: boolean` solo en `todo` — `C/board/board-view.ts:202` → `boarddata/board_view` · DATA, BT boarddata/board_view
- [x] `profile`, `analysisMode` omitidos si son null — `C/board/board-view.ts:203-204` → `boarddata/board_view` · DATA, SRV «rare: BX-001» … «BX-009»
- [x] `dependsOn: {id,title,status}[]`; dependencias no encontradas se saltan — `C/board/board-view.ts:205-210` → `boarddata/board_view` · DATA, BT boarddata/board_view «tasks, dependencies…»
- [x] `acceptance: {text,result,evidence?,attempt?,commit?,checkedAt?,staleSince?}[]` — `C/board/board-view.ts:211-219` → `boarddata/board_view` · DATA
- [x] `attempts: AttemptView[]` en orden `seq` — `C/board/board-view.ts:220-229` → `boarddata/board_view` · DATA, SRV «rare: BX-001» … «BX-009»
- [x] `activeAttemptId` último intento vivo — `C/board/board-view.ts:191`, `:230` → `boarddata/board_view` · DATA, SRV «rare: BX-001» … «BX-009»
- [x] `decisionNeeded` — `C/board/board-view.ts:231` → `boarddata/board_view` · DATA «after reject…»
- [x] `uiChange: string` solo en tareas `ui`, `small (42 lines, 2 files)` / `large (<motivos>)` — `C/board/board-view.ts:232`, `:330-342`, `C/domain/ui-change.ts:92-128` → `boarddata/board_view` · DATA, WRK `ui_change_of`
- [x] `awaitingApproval: true` solo si `review` y (`ui` o diseño); si no, omitido — `C/board/board-view.ts:195`, `:233` → `boarddata/board_view` · DATA, TS board
- [x] `usage` omitido sin eventos — `C/board/board-view.ts:234` → `boarddata/board_view` · DATA
- [x] `counts: {attempts,repairs,reviews,humanInterventions}` — `C/board/board-view.ts:235-240` → `boarddata/board_view` · DATA
- [x] `acceptedFirstPass: boolean` — `C/board/board-view.ts:241` → `boarddata/board_view` · DATA
- [x] `labels`: `UI`, `Design` en ese orden, omitido si vacío — `C/board/board-view.ts:194`, `:242` → `boarddata/board_view` · DATA, TS board
- [x] `attachments`, `links`, `location` omitidos si vacíos — `C/board/board-view.ts:243-245` → `boarddata/board_view` · DATA
- [x] `updatedAt` texto exacto del store (se compara en `shown`) — `C/board/board-view.ts:246` → `boarddata/board_view` · DATA (las decisiones lo comparan)
- [x] `notice: {id,state,delivery|null,reason|null}` último aviso, estado crudo (incluye `sending`), tras `updatedAt` — `C/board/notice-view.ts:6-25`, `K/board.ts:188-195` → `boarddata/board_view` · DATA «after accept…», TS serve «the board payload carries each task's latest notice…»

### 4.3 `AttemptView`

- [x] Esquema — `K/board.ts:68-113`; construcción — `C/board/board-view.ts:106-161` → `boarddata/board_view` · DATA, SRV «rare: BX-001» … «BX-009»
- [x] `id`, `kind`, `status`, `profile` (del intento o de la tarea) — `C/board/board-view.ts:118-125` → `boarddata/board_view` · DATA, SRV «rare: BX-001» … «BX-009»
- [x] `configured: {provider,model,effort?}`; proveedor/modelo ausentes = `unknown`; `effort` = primera opción escalar en el orden de claves del JSON — `C/board/attempt-presentation.ts:11-29` → `boarddata/attempt_presentation` · SRV «rare: …» (sin modelo, opciones objeto y lista)
- [x] `executed` solo si el modelo ejecutado difiere — `C/board/attempt-presentation.ts:32-40` → `boarddata/attempt_presentation` · SRV «rare: …»
- [x] `fallbacks: {agent,reason}[]`; entradas mal formadas se descartan — `C/board/attempt-presentation.ts:43-50` → `boarddata/attempt_presentation` · SRV «rare: …» (mal formadas)
- [x] `contextMode`, `sourceThread:{id}`, `reason`, `repairOf` — `C/board/board-view.ts:129-134` → `boarddata/board_view` · SRV «rare: …», DATA
- [x] `thread: {id,href?}`; `t3code://threads/<entorno>/<encodeURIComponent(hilo)>` si hay entorno y `t3DeepLinks`; si no, el enlace guardado; `t3-thread:` nunca — `C/board/attempt-presentation.ts:53-77` → `boarddata/attempt_presentation` · SRV «rare: …» (id con espacios y `ñ`), BT boarddata/board_view «a thread links by…»
- [x] `startedAt`, `endedAt?` — `C/board/board-view.ts:143-144` → `boarddata/board_view` · DATA
- [x] `liveness`: `running|idle|waiting_input|suspect_dead|finished` — `K/board.ts:58-66` → `contracts` · SRV «rare: …» (los cinco estados)
- [x] Desde T3 si se pudo leer — `C/board/board-view.ts:73-94`, `:266-278` → `boarddata/board_view`, `sources/t3_liveness` · SRV «rare: …» (24 intentos con hilo), SRC
- [x] Si no, heurística: ≤10 min `running`, ≤6 h `idle`, más `suspect_dead`; `dispatching`→`running`; `unknown`→`suspect_dead` — `C/board/board-view.ts:42-43`, `:57-70` → `boarddata/board_view` · SRV «rare: …» (1, 60 y 500 minutos), BT boarddata/board_view
- [x] `livenessEvidence`, `lastActivityAt` — `C/board/board-view.ts:117`, `:146-147` → `boarddata/board_view` · SRV «rare: …»
- [x] `usage`, `checks: {name,result,note?}[]`, `commits` — `C/board/board-view.ts:148-158` → `boarddata/board_view` · DATA, SRV «rare: …»
- [x] `blocker: {kind,summary,retryAt?}` solo en `failed` con detalle — `C/board/board-view.ts:96-104` → `boarddata/board_view` · SRV «rare: …» (4 finales)

### 4.4 Uso y telemetría

- [x] `Quantity = {value:number|null,quality:"measured"|"estimated"|"derived"|"unknown",source?}`; null sii `unknown` — `K/board.ts:8-22` → `contracts` · DATA, USE
- [x] `UsageSummary`: `inputTokens,outputTokens,cacheReadTokens,cacheWriteTokens,reasoningTokens,costUsd,durationMs?` — `C/board/project-records.ts:42-54` → `boarddata/project_records` · DATA
- [x] Desconocido nunca es cero; agregados de subagentes excluidos — `C/board/project-records.ts:14-23` → `boarddata/project_records` · DATA, BT usage/telemetry «a project without usage is unknown…»
- [x] Coste `measured`/`pi`, o `estimated`/`litellm` si algún evento es estimado o sin precio; `Number(x.toFixed(12))` — `C/board/project-records.ts:25-40` → `boarddata/project_records` · DATA
- [x] `durationMs` `derived`, solo por intento terminado — `C/board/project-records.ts:66-72`, `:112` → `boarddata/project_records` · DATA
- [x] TelemetryView `{range:{from,to},groupBy,rows,totals,unpriced:{events,tokens|null},cache,daily,price_sources}` — `K/telemetry.ts:184-198`, `C/usage/telemetry.ts:228-243`, `:360-366` → `usage/telemetry` · DATA, USE
- [x] Fila: `{entity:{id,label,kind,color|null},tasks,n,firstPass:{accepted,total},costToAcceptance:{…Quantity,base,repair,median},costPerAcceptedTask,tokens,cacheRead,cacheShare,repairs,spawns,share:{cost,tokens}}` — `K/telemetry.ts:44-111`, `C/usage/telemetry.ts:54-100`, `:326-336` → `usage/telemetry` · DATA, USE
- [x] `totals` = mismas métricas + `coordination:{cost,tokens,spawns}`; el coordinador no suma en los totales — `C/usage/telemetry.ts:199-210` → `usage/telemetry` · USE, BT usage/telemetry «the coordinator is its own entity…»
- [x] Fila `coordination` en las tres agrupaciones si hay uso o spawns del coordinador, con `color:null` y `share:{cost:null,tokens:null}` — `C/usage/telemetry.ts:341-357`, `:386-387` → `usage/telemetry` · USE, BT usage/telemetry
- [x] Orden: estrategias canónicas, sin estrategia, coordinación; en las demás, coste descendente, null al final, etiqueta por unidades de código — `C/usage/telemetry.ts:373-402` → `usage/telemetry` · USE (3 agrupaciones, 4 semillas), DATA
- [x] Etiquetas `none`/`(no strategy)`, `(unknown)`, `(no profile)` — `C/usage/telemetry.ts:266-274`, `C/usage/telemetry-labels.ts:2-5` → `usage/telemetry` · USE, SRV «rare: the rest»
- [x] Color 1–5 por orden alfabético; con más de 5 entidades, hash FNV-1a del id — `C/domain/telemetry.ts:25-31` → `domain/telemetry` · USE, DATA
- [x] `cache.contexts[]` por modo: `{mode,tasks,n,firstPass,costToAcceptance,costPerAcceptedTask,tokens,cacheRead,cacheShare,attempts:{newWork,repair}}` — `C/usage/telemetry-cache.ts:44-89` → `usage/telemetry_cache` · USE, BT usage/telemetry «contexts and models carry…»
- [x] `cache.models[]` `{id,tokens,cacheRead,cacheShare,unpriced}` por lectura de caché descendente e id — `C/usage/telemetry-cache.ts:93-118` → `usage/telemetry_cache` · USE, BT usage/telemetry
- [x] `cache.totals` `{tokens,cacheRead,cacheShare,savings,unpriced|null}`; ahorro = (tarifa entrada − tarifa caché) × tokens — `C/usage/telemetry.ts:235-239`, `C/usage/telemetry-metrics.ts:100-126` → `usage/telemetry_metrics` · USE
- [x] `daily[]` `{date:"YYYY-MM-DD",workers,coordination}` por día UTC, solo días con eventos — `C/usage/telemetry-cache.ts:121-142` → `usage/telemetry_cache` · USE, BT usage/telemetry «…the days add up»
- [x] `range` sin uso = instante de la petición (por eso se neutraliza en el ETag) — `C/usage/telemetry.ts:216-217` → `usage/telemetry` · BT usage/telemetry «a project without usage…», BT board/routes «the board's ETag…»
- [x] Todos los cocientes, medianas y ahorros pasan por `toFixed(12)` — `C/usage/telemetry-metrics.ts:91`, `:122`, `:137`, `:143`, `:148` → `usage/telemetry_metrics` · USE, BT domain/js_semantics

### 4.5 Cachés e invalidación

- [x] Caché de telemetría y registros por proyecto (`""` = todos), solo en `nf serve` — `C/board/board-cache.ts:59-94`, `C/board/project-records.ts:124-137` → `boarddata/board_cache` · BT boarddata/board_view «a kept page equals a fresh one…»
- [x] Generación = `<conexión>:<PRAGMA data_version>:<total_changes()>` — `C/persistence/store-generation.persistence.ts:15-31` → `store/generation` · BT boarddata/board_view «…from any connection»
- [x] La telemetría se invalida también si cambian las tarifas de los modelos usados, o la hora si el rango es vacío — `C/board/board-cache.ts:47-53`, `:69-76` → `boarddata/board_cache` · TS serve-background «prices each sync…», BT boarddata/board_view
- [x] El resto se lee en cada petición: avisos, buzón, config de proyecto, precios, sync, liveness y títulos de T3 — `C/board/board-data.ts:99-123`, `S/serve.ts:168-177` → `boarddata/board_data` · DATA «after writes», SRV «rare: a project config that is not valid»
- [x] Cede el turno entre pasos largos para que health conteste — `C/board/board-cache.ts:77-88`, `C/board/project-records.ts:90-96` → `board/server` · medida del punto de `/api/health`: 3 ms como mucho; aquí cada petición va en su tarea
- [x] Un store que falló al abrirse se reabre en la siguiente petición — `L/context.ts` (`store`), `T/serve-background.test.ts:591` → `cli/context` · TS serve-background «a store that failed to open is opened again…»
- [ ] Hasta 3 proyectos y 8 tareas a la vez — `C/board/board-data.ts:26`, `C/board/board-view.ts:49` → no aplica: detalle interno; Blood reparte proyectos y tareas entre los núcleos

### 4.6 Ubicación, enlaces y pull requests

- [x] Etapas por defecto `branch/Branch/info`, `pr/PR/warning`, `merged/Merged/success`; con config, `branch`, `pr` y las del proyecto (sin `merged`) — `C/board/code-location.ts:25-44`, `:329-333` → `boarddata/code_location` · DATA, TS board «the snapshot carries the stages…», BT boarddata/location «the stages are branch, pr and merged…»
- [x] Config `$NF_HOME/projects/<prefijo>.yaml`: `defaultBranch`, `stages`, `t3DeepLinks`, `ui.themes`, `ui.review`; inválida → la petición entera falla con 500 — `C/system/project-config.ts:24-45`, `:194-222`, `S/serve.ts:378` → `sources/project_config` · SYS, SRV «rare: a project config that is not valid» (500)
- [x] `location: {stage,href?}`: la etapa más avanzada entre los intentos — `C/board/code-location.ts:263-298`, `:346-357` → `boarddata/code_location` · DATA, BT boarddata/location «the furthest environment…»
- [x] Rama por defecto: configurada → `origin/HEAD` → `main` → `master` — `C/board/code-location.ts:139-155` → `boarddata/code_location` · DATA, GIT, BT sources/git_repos
- [x] Contención: `for-each-ref`, `rev-list --end-of-options <ref>`, `tag --list <glob> --contains <c> --sort=-v:refname` — `C/board/code-location.ts:70-134` → `boarddata/code_location` · DATA, BT boarddata/location «…by tag»
- [x] Squash merge: PR `MERGED` cuya base es la rama de la etapa — `C/board/code-location.ts:245`, `:286` → `boarddata/code_location` · DATA (`feat/squash`), BT boarddata/location
- [x] `links: {kind,href,label,state?}`: PR `#N` o `PR`; rama con su nombre; commit a 7 caracteres; sin duplicar tipo+href — `C/board/code-location.ts:300-327`, `:358-360` → `boarddata/code_location` · DATA, SRV «gh: answers»
- [x] Solo remotos de github.com generan enlaces — `C/domain/pull-request.ts:44-75` → `domain/pull_request` · DATA, BT domain/pull_request «GitHub remotes name their repository»
- [x] `gh --version` una vez por fuente — `C/board/pull-request-source.ts:125-134` → `boarddata/pull_requests` · SRV «gh: answers» (llamadas comparadas), DATA «gh calls»
- [x] `gh auth token --user <owner>` → `GH_TOKEN` por llamada; guardado para todo el proceso — `C/board/pull-request-source.ts:107-108`, `:136-153` → `boarddata/pull_requests` · DATA «gh calls» (con la ficha de cada llamada); con respuesta vacía Blood vuelve a preguntar: hueco 53
- [x] `gh pr list --repo <o>/<n> --state all --limit 100 --json number,url,state,isDraft,baseRefName,headRefName,mergedAt` — `C/board/pull-request-source.ts:155-172` → `boarddata/pull_requests` · SRV «gh: answers», DATA «gh calls»
- [x] PR fuera del lote: `gh pr view <href> --json state,isDraft,baseRefName` — `C/board/pull-request-source.ts:181-194` → `boarddata/pull_requests` · DATA «gh calls», BT boarddata/pull_requests «an href older than the batch…»
- [x] 4 s y 8 MiB por llamada; cualquier fallo → `null`, nunca error — `C/board/pull-request-source.ts:30`, `:83-105`, `:119` → `boarddata/pull_requests` · SRV «gh: takes a minute», «gh: says 9 MiB»
- [x] `draft` solo si está abierto; varios PR de una rama → gana el número mayor — `C/board/pull-request-source.ts:59-81` → `boarddata/pull_requests` · DATA (#5 y #4 de `feat/open`), BT boarddata/pull_requests «one query per repository…»
- [x] Caché de 5 min que sirve lo viejo mientras calienta el reemplazo repitiendo las preguntas recordadas, 8 a la vez, un solo refresco — `C/board/location-cache.ts:8-9`, `:54-192` → `boarddata/location_cache` · BT boarddata/location_cache «an old answer is served until one refresh…»
- [x] Solo caduca si alguien preguntó pasado el TTL: sin visitas no se llama a `gh` — `C/board/location-cache.ts:73`, `:119`, `:181` → `boarddata/location_cache` · BT boarddata/location_cache «…a question nobody asked is not»
- [x] El recálculo de `uiChange` usa las mismas respuestas de git cacheadas — `C/board/board-view.ts:339` → `boarddata/board_view` · BT boarddata/location_cache «git answers are kept too…», DATA

### 4.7 Aprobar, rechazar y `shown`

- [x] La página calcula `shown`: clave del último intento, último commit del último intento con commits, `updatedAt` — `B/src/board-data.ts:197-205` → `view/task_review` · BT page/detail «Approve says what the page showed…», web/check/real.mjs
- [x] El servidor recalcula y compara las tres por igualdad exacta DENTRO de la transacción — `C/board/board-decision.ts:37-58`, `:70-72` → `boarddata/board_decision` · DATA «accept BX-009 {"updatedAt":…», «{"commit":…», TS serve
- [x] Obsoleta: `task_changed`, `<KEY> changed after the board showed it; nothing was recorded, look at it again`; ni evento ni aviso — `C/board/board-decision.ts:51-55` → `boarddata/board_decision` · DATA «accept BX-009 {"commit":"abc"}», BT boarddata/board_decision
- [x] Decisión, evento y aviso se confirman juntos o ninguno — `C/board/board-decision.ts:64-114` → `boarddata/board_decision` · BT boarddata/board_decision «…whose notice cannot be written, records nothing», DATA rows
- [x] Aceptar: actor `user`, `approvedByUser:true`, temas de la config, `uiChange` medido fuera de la transacción — `S/serve-write.ts:228-245` → `board/routes` · DATA writes y rows, TS serve
- [x] Comentario recortado; vacío = sin comentario — `C/board/board-decision.ts:73` → `boarddata/board_decision` · DATA «accept bx-010 {"comment":…», «reject BX-011 {"comment":"   "}»
- [x] Una persona aprueba también los criterios que piden su aprobación, con evidencia `approved by the user`, solo en diseño (`personApproved`) — `C/persistence/task-transitions.persistence.ts:230-262`, `:345` → `store/task_transitions` · DATA «accept BX-012 {}», WRK, BT domain/approval
- [x] 409 `<KEY>: <de> -> done is not allowed…` — `C/persistence/task-transitions.persistence.ts:190-198` → `store/task_transitions` · DATA «accept BX-009 {}» (repetida)
- [x] 409 `<KEY> is a UI task; acceptance is missing a dark screenshot on <A> (…)` — `C/persistence/task-transitions.persistence.ts:111-134` → `store/task_acceptance` · DATA «accept BX-003 {}», TS ui
- [x] 409 `<KEY>: cannot be done; acceptance not passing: #1 unverified` — `C/persistence/task-transitions.persistence.ts:235-242` → `store/task_acceptance` · DATA writes, CLI, BT store/task_transitions
- [x] 409 por hijas abiertas, revisión que pide cambios o intento vivo (`attempt <A> is still <estado>; finish or reconcile it first`) — `C/persistence/task-transitions.persistence.ts:152-165`, `:217-227` → `store/task_transitions` · DATA «accept BX-001 {}», CLI, WRK
- [x] Aceptar fija `accepted_first_pass`, borra la nota de rechazo y registra `ui_change` y `accept` — `C/persistence/task-transitions.persistence.ts:263-298` → `store/task_transitions` · DATA rows «accept BX-009 {}»
- [x] Rechazar sin comentario: 400 `rejection comment must not be empty` — `C/persistence/task-transitions.persistence.ts:361`, `C/board/board-decision.ts:102` → `store/task_transitions` · DATA «reject BX-011 {}»
- [x] Rechazar fuera de `review`: 409 `<KEY> is <estado>; only a task in review can be rejected` — `C/persistence/task-transitions.persistence.ts:363-368` → `store/task_transitions` · DATA «reject BX-013 {"comment":"no"}»
- [x] Rechazar: estado `working`, `decision_needed` = comentario, evento `review_rejected` — `C/persistence/task-transitions.persistence.ts:369-376` → `store/task_transitions` · DATA «reject BX-011 {"comment":"Fix…» y rows

### 4.8 Avisos al coordinador

- [x] Texto `<KEY> approved on the board.` / `<KEY> approved on the board: <c>` / `<KEY> rejected on the board: <c>` — `C/board/board-decision.ts:31-35` → `boarddata/board_decision` · DATA (texto en la tabla), BT boarddata/board_decision «a decision writes its event and the text…»
- [x] Destino: coordinador del último intento si sigue registrado → hilo registrado más nuevo → `projects.coordinator_thread_id` → `no_coordinator` — `C/persistence/coordinator-notices.persistence.ts:71-88` → `store/coordinator_notices` · BT boarddata/board_decision «the notice goes to the attempt's coordinator…», DATA
- [x] Un aviso por evento de decisión — `C/persistence/coordinator-notices.persistence.ts:111-115` → `store/coordinator_notices` · DATA rows, TS serve «notifies on an approve and a reject, once per decision»
- [x] Estados `pending,sending,sent,failed,no_coordinator,expired`; errores `t3_missing,server_not_running,unreachable,thread_not_found,rejected`; entrega `started,queued` — `K/notice.ts:7-37` → `contracts` · DATA, WRK `deliver_notice`
- [x] Reserva por UPDATE condicional: un solo emisor gana — `C/persistence/coordinator-notices.persistence.ts:143-150` → `store/coordinator_notices` · BT store/coordinators «a notice goes out once, is claimed by one sender…»
- [x] Antes de CADA envío busca el texto exacto en `orchestration_v2_projection_messages` (`role='user'`, `created_at >=` el del aviso); si está, `sent` sin reenviar — `C/coordination/coordinator-notifier.ts:256-298`, `C/sources/t3-messages.ts:36-58` → `sources/t3_messages`, `work/coordinator_notifier` · WRK `deliver_notice`, SRC, BT sources/t3 «a landed message is the user's…»
- [x] Mensaje ya llegado: se marca `sent` con `delivery:"started"` y los ids de T3, sin reservar la fila — `C/coordination/coordinator-notifier.ts:290-297` → `work/coordinator_notifier` · WRK `deliver_notice`
- [x] Envío: `t3 thread send --json <hilo> -`, texto por stdin UTF-8, 15 s, stdout ≤64 KiB, stderr ≤4.096 caracteres — `C/coordination/coordinator-notifier.ts:26-28`, `:157-210`, `:279-287` → `work/coordinator_notifier` · WRK `deliver_notice`, `deliver_message`; el tope de stderr cambia: hueco 54
- [x] Lanzador `NF_T3_CLI` → `T3CODE_CLI_PATH` → `~/.t3/bin/t3[.cmd]`; `.cmd` por `cmd.exe /d /s /c` — `C/coordination/coordinator-notifier.ts:85-109` → `work/coordinator_notifier` · WRK, DATA «t3 calls»
- [x] Respuesta `{threadId,messageId,runId?,delivery?}`; código 0 sin JSON → `rejected` — `C/coordination/coordinator-notifier.ts:30-36`, `:132-146` → `work/coordinator_notifier` · WRK, BT work/coordination «t3 gets the text on its stdin…»
- [x] stderr → tipo de error con las regex tal cual; lo no reconocido es `unreachable` — `C/coordination/coordinator-notifier.ts:43-52`, `:147-154` → `work/coordinator_notifier` · BT work/coordination «each failure text of t3 has its own kind…», WRK
- [x] Hilo no registrado: `thread_not_found`, `'<hilo>' is not a coordinator thread of the project` — `C/coordination/coordinator-notifier.ts:300-307` → `work/coordinator_notifier` · WRK, BT work/coordination «a notice goes only to a registered coordinator…»
- [x] `t3_missing` y `server_not_running` no gastan intento y esperan 30 s — `C/coordination/notice-drain.ts:20`, `:31-34`, `C/persistence/coordinator-notices.persistence.ts:40` → `work/notice_drain` · WRK `drain_notices`
- [x] Resto: 1, 2, 4, 8 min; máximo 5 intentos automáticos — `C/coordination/notice-drain.ts:14-17`, `:31-34`, `:48-49` → `work/notice_drain` · WRK `drain_notices`, `outbox_wait`
- [x] Caduca a las 24 h (`expired`) — `C/coordination/notice-drain.ts:10`, `:85-88` → `work/notice_drain` · WRK, BT work/coordination «…expires after a day», TS serve
- [x] La caducidad se mira antes que nada: un aviso `sending` viejo de más de 24 h también pasa a `expired` — `C/coordination/notice-drain.ts:84-88` → `work/notice_drain` · WRK `drain_notices`
- [x] `sending` de más de 60 s se recupera como `unreachable` — `C/coordination/notice-drain.ts:12`, `:89-94` → `work/notice_drain` · WRK `drain_notices`, BT store/coordinators «…is reclaimed when it stalls»
- [x] `thread_not_found` y `rejected` esperan a una persona — `C/coordination/notice-drain.ts:44-46` → `work/notice_drain` · WRK `drain_notices`

### 4.9 Buzón y respuestas

- [x] `inbox.questions`: las que esperan y las cerradas en 24 h — `C/board/inbox-view.ts:21`, `:135-147` → `boarddata/inbox_view` · DATA, SRV «rare: the inbox»
- [x] QuestionView `{id,key,project,thread,title,context?,options:[{id,label,detail?}],recommended?,recommendationReason?,blocks:[{id,title?}],state,answer?:{option?,text?},closeReason?,message?,askedAt,closedAt?}` — `C/board/inbox-view.ts:44-84`, `K/question.ts:98-129` → `boarddata/inbox_view` · SRV «rare: the inbox», DATA
- [x] `inbox.messages`: sin entregar o de 24 h, `{id,thread,state,delivery,reason,createdAt}` — `C/board/inbox-view.ts:86-93`, `:145` → `boarddata/inbox_view` · SRV «rare: the inbox», DATA
- [x] `inbox.coordinators`: `{thread,project,title,href?}`, uno por proyecto e hilo — `C/board/inbox-view.ts:152-180` → `boarddata/inbox_view` · SRV «rare: the inbox», DATA
- [x] Título: el de T3 → el guardado al preguntar → `Coordinator, opened 5 Dec` → `Coordinator, asked 5 Dec` → `Coordinator <hilo>`; fecha `en-GB`, día y mes corto, en la zona de la máquina — `C/board/inbox-view.ts:95-115` → `boarddata/inbox_view` · SRV «rare: the inbox» (los cinco casos y los doce meses, con `Sept`)
- [x] `inbox.waiting: {PREFIJO:n}`: preguntas en espera + mensajes `failed` salvo `thread_not_found`; solo > 0; de TODOS los proyectos — `C/board/inbox-view.ts:181-193` → `boarddata/inbox_view` · SRV «rare: the inbox», DATA
- [x] Todas las respuestas de un envío en una transacción; cada una se acepta o rechaza por separado — `C/coordination/questions.ts:258-289` → `work/questions` · DATA «answers of three threads», WRK `answer_on_board`
- [x] Un mensaje por máquina, proyecto e hilo, ordenado por `seq` — `C/coordination/questions.ts:290-311` → `work/questions` · WRK `answer_on_board`, BT work/coordination «the board's answers become one message per thread…»
- [x] Formato: `1 answer from the board.` / `N answers from the board.`, `n. <título> (<clave>) → <opción o texto>`, `Note: <texto>` con 3 espacios de sangría — `C/coordination/questions.ts:198-217` → `work/questions` · WRK `answer_on_board`, DATA «t3 calls»
- [x] Rechazos: `<K> was asked on machine <M>, not this one (<m>); answer it on that machine's board`, `<K>: pick an option or write an answer`, `<K>: '<o>' is not one of its options` — `C/coordination/questions.ts:227-245` → `work/questions` · WRK `answer_on_board`, DATA «an option it does not have»
- [x] Ya cerrada: `<K> was already answered on the board|answered in chat|withdrawn[ by the <rol>] at <fecha>` — `C/persistence/questions.persistence.ts:256-286` → `store/questions` · DATA «the same answers again», WRK
- [x] Los mensajes no caducan ni tienen tope de intentos — `C/coordination/message-drain.ts:20-33` → `work/message_drain` · WRK `drain_messages`
- [x] Mensaje a un hilo con id no válido: `thread_not_found`, `'<hilo>' is not a T3 thread id` — `C/coordination/coordinator-notifier.ts:325-331` → `work/coordinator_notifier` · WRK `deliver_message`
- [x] Solo la máquina que preguntó envía — `C/coordination/coordinator-notifier.ts:314`, `C/persistence/questions.persistence.ts:431-438` → `store/questions` · BT store/questions «a message is sent once and only by the machine that holds it», TS serve

### 4.10 Adjuntos e imágenes

- [x] AttachmentView `{id,name,kind:"image"|"file",src,srcDark?,thumbnail?,thumbnailDark?,alt,href?,attempt}` — `K/board.ts:121-135`, `C/board/attachment-view.ts:119-158`, `:207` → `boarddata/attachment_view` · DATA, SRV «board: screenshots»
- [x] Servido: `src` = `href` = `/artifacts/<id>`; sin miniaturas y sin usar sharp — `C/board/attachment-view.ts:75-82` → `boarddata/attachment_view` · DATA
- [x] Foto estática: `src` = `href` = `file://…` + `thumbnail` como data URI — `C/board/attachment-view.ts:63-73` → `boarddata/attachment_view` · SRV «board: screenshots», TS board
- [x] Capturas claras y oscuras del mismo nombre se unen dentro de un intento; gana la primera de cada tema — `C/board/attachment-view.ts:89-105`, `:160-192` → `boarddata/attachment_view` · DATA, TS board «a ui task carries the UI label and its paired screenshots»
- [x] Fichero ausente: `kind:"file"`, sin `href` — `C/board/attachment-view.ts:107-117`, `:143-158` → `boarddata/attachment_view` · SRV «files: …», TS board «a missing attachment file is a named file placeholder…»
- [x] Solo se reducen png, jpg, jpeg, webp, gif existentes — `C/board/attachment-view.ts:41` → `boarddata/attachment_view` · SRV «thumbnails: drawing.svg»
- [ ] Llamada exacta: `sharp(path,{failOn:"none"}).rotate()` → `metadata()` → `resize({width:min(meta.width,320),withoutEnlargement:true})` → `jpeg({quality:72})` → `data:image/jpeg;base64,` — `C/board/attachment-view.ts:48-52`, `:60` → no aplica: no hay `sharp`; el resultado, sí comprobado: mismo tamaño y menos de 0,6 niveles de 255 (SRV «thumbnails: …», hueco 6)
- [x] `.rotate()` sin ángulo aplica la orientación EXIF; `meta.width` es el ancho ANTES de girar — `C/board/attachment-view.ts:48-51` → `boarddata/orientation` · SRV «thumbnails: turned-1.jpg» … «turned-8.jpg», «narrow-turned.jpg»
- [x] Solo se fija el ancho: el alto sale proporcional; sin ancho conocido usa 320 — `C/board/attachment-view.ts:50-52` → `boarddata/attachment_view` · SRV «thumbnails: tall.png», «small.png», «wide.png», BT boarddata/attachment_view
- [x] Animados: no se pide `animated`/`pages`, así que por defecto de sharp entra solo el primer fotograma; en vivo se sirve el original animado — `C/board/attachment-view.ts:48` → `boarddata/attachment_view` · SRV «thumbnails: moving.gif», «moving.webp»
- [x] Transparencia: sin `flatten`, el JPEG queda con el fondo por defecto de sharp (negro) — `C/board/attachment-view.ts:52` → `boarddata/attachment_view` · SRV «thumbnails: clear.png», «exact.webp»
- [ ] No se piden metadatos, `mozjpeg`, progresivo ni submuestreo: valen los defectos de sharp — `C/board/attachment-view.ts:52` → no aplica: son opciones de `sharp`; se compara la imagen que resulta
- [x] Presupuesto: 8 MiB de bytes JPEG (antes de base64) por proyecto; la que no cabe se omite y se sigue con las siguientes — `C/board/attachment-view.ts:12`, `:58-59`, `C/board/board-view.ts:313` → `boarddata/attachment_view` · SRV «thumbnails: noise-10.png» … «noise-25.png», «last.png»
- [x] Imagen indescifrable → sin miniatura, conserva el enlace — `C/board/attachment-view.ts:42-58` → `boarddata/attachment_view` · SRV «thumbnails: text.png», BT boarddata/attachment_view «a file that is no image…»; un PNG dañado, hueco 38
- [ ] sharp se carga solo al usarse (su binario queda bloqueado en Windows y estorbaría a `npm i -g`) — `C/board/attachment-view.ts:45-47` → no aplica: no se carga ninguna biblioteca nativa
- [ ] Versión actual de la librería: `sharp` 0.35.5, dependencia de core — `packages/core/package.json:13` → no aplica: no hay `sharp`

---

## 5. Construcción de la página

- [ ] Plantilla con marcadores `nf-board-style`, `nf-board-appearance`, `nf-board-data`, `nf-board-script`; título `NF board`, icono `data:,`, `<noscript>` — `B/src/index.html` → no aplica: la plantilla es la de Blood (`web/page/index.html`)
- [ ] `build.mjs`: Tailwind compilado; fuentes geist y geist-mono en base64 `data:font/woff2` — `B/scripts/build.mjs:27-61` → no aplica: la página de Blood no usa Tailwind
- [ ] JS: `bun build src/main.tsx --target=browser --production --minify --define=process.env.NODE_ENV="production"`, un único fichero — `B/scripts/build.mjs:70-92` → no aplica: la página de Blood no se empaqueta con Bun
- [ ] `</script` se escapa como `<\/script`; `<script type="module">` inline; script de apariencia antes de pintar — `B/scripts/build.mjs:95-108` → no aplica: la página de Blood la monta `web/build.mjs`
- [ ] Comprobaciones: sin script/estilo/asset externo, sin unidades `vh`, marcador presente, sin React de desarrollo — `B/scripts/page-checks.mjs:4-38` → no aplica: comprobaciones de la página de React
- [ ] Salida `B/dist/index.html` — `B/scripts/build.mjs:25`, `:119-120` → no aplica: la salida es `target/web`
- [ ] `install-registry.mjs` reinstala componentes de Eskais UI con versión fijada (desarrollo, no ejecución) — `B/scripts/install-registry.mjs:11-105` → no aplica: componentes de React
- [ ] `contract.ts` solo comprueba tipos entre `@nf/contracts` y Eskais UI — `B/src/contract.ts:13-19` → no aplica: tipos de React
- [ ] Checkout: recompila si falta o si `src/**`, `package.json` o `components.json` son más nuevos — `C/system/board-bundle.ts:13-63`, `:79-93` → no aplica: la página de Blood no se recompila sola
- [ ] Errores `board_build_failed` (`the board bundle is missing|is older than … and 'bun run board:build' failed: <3 últimas líneas>`) y `board_not_built` — `C/system/board-bundle.ts:67-72`, `:95-131` → no aplica: igual que la anterior
- [ ] npm: `dist/board/index.html`; si falla, `reinstall @p.otero/nf-stack` — `L/board-page.ts:6-19`, `C/system/board-bundle.ts:150-151` → no aplica: el paquete npm lleva `bin/nf.exe`
- [x] Datos: reemplaza la primera `<!-- nf-board-data -->` por un `<script type="application/json">`, con función de reemplazo (los `$` no se interpretan) — `C/system/board-page.ts:4`, `:53-67` → `sources/board_page` · BT sources/system «page data cannot close its script element», BT board/server, TS board
- [x] Todo `<` del JSON sale como `\u003c` — `C/system/board-page.ts:54-55` → `sources/board_page` · BT sources/system «page data cannot close its script element»
- [x] En vivo: `id="board-source"`, `{kind:"live",api:"/api/board",actions:"/api/tasks",token}` — `C/system/board-page.ts:40-51`, `:65-67`, `S/serve.ts:345-350` → `board/server` · BT board/server «the live page carries its source once…», WIRE `/`
- [x] Foto: `id="board-data"` con el documento completo — `C/system/board-page.ts:49`, `:60-62` → `cli/commands/board` · CMD «board: the page of every kind of task», TS board
- [ ] La página en modo foto falla con `nf board: the page is missing its board data or root element.` si el JSON no valida — `B/src/main.tsx:10-15` → no aplica: es la página de React
- [x] La página deriva las demás rutas quitando `/api/board` de `api` — `B/src/board-data.ts:267-284` → `web/page/server.js` · BT view/reads «the source of a live page», web/check/live.mjs
- [ ] Preferencias en `localStorage`: `nf-board.color-scheme`, `nf-board.density`, `nf-board.theme` — `B/src/board-appearance.ts` → `page/state` · la página de Blood guarda `color-scheme` y `density` igual (web/check/live.mjs), pero no tiene los temas de `nf-board.theme`

### 5.1 `nf board` frente a la página servida

- [x] Un solo proyecto (el del cwd o `--project`), nunca todos — `S/board.ts:19`, `:36` → `cli/commands/board` · CMD «board: over a folder», «no project here», «no such project»
- [x] Salida por defecto `$NF_HOME/boards/<nombre de proyecto>-<YYYYMMDDTHHMMSSZ>.html|json`; crea carpetas — `S/board.ts:12-14`, `:23-24`, `:47` → `cli/commands/board` · CMD «board: under its own name», «tasks under its own name»
- [x] Imprime la ruta, o JSON `{path,tasks,bytes}` — `S/board.ts:50` → `cli/commands/board` · CMD «board: …»
- [x] `--json-only`: solo el array de tareas, sangrado a 2 y `\n` final, SIN `notice` — `S/board.ts:27-32` → `cli/commands/board` · CMD «board: only the tasks»
- [x] `--json-only` también genera miniaturas (no pasa `artifactBase`) — `S/board.ts:29`, `C/board/attachment-view.ts:171` → `cli/commands/board` · SRV «thumbnails: board»
- [x] Sin token, sondeo, escrituras ni pestaña Git; `sync` = `{lastRunAt,running:false,error:null,skipped:null}` — `C/board/board-data.ts:123`, `B/src/board-data.ts:136-151` → `boarddata/board_data` · CMD «board: the page of every kind of task», BT page/telemetry «a page saved as a file shows the last sync…»
- [x] Sin cachés: cada `nf board` consulta git y `gh` — `S/board.ts:35-41`, `C/board/code-location.ts:175-181` → `cli/commands/board` · SRV «gh: …» (cada orden vuelve a preguntar a `gh`)
- [x] El HTML se abre desde `file://` sin red; en `serve` siempre es la página viva — `B/scripts/page-checks.mjs:1-3` → `cli/board_page.blood` · TS board «writes one self-contained snapshot…»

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

- [ ] Total del alcance pedido: 135 tests, más 6 de `page-checks` — recuento de declaraciones `test(` en los ficheros de la tabla → no aplica: es un recuento; el resultado de cada fichero está en `parity.md`
- [ ] Vecinos que fijan comportamiento usado por el servidor: `location-cache` 5, `location` 28, `pull-request-source` 8, `notice-drain` 12, `outbox` 4, `coordinator-notices` 16, `coordinator-notifier` 14, `questions` 19, `sync-scheduler` 6, `git-api` 17, `git-version-probe` 1, `attachments` 16, `telemetry` 10 — `U/<nombre>.test.ts` → no aplica: es un recuento; esos tests repiten sus operaciones contra Blood (WRK, DATA, GIT)
- [x] `T/fake-tailscale.ts`: CLI falsa con estado en `state.json` y llamadas en `calls.jsonl`; dueño e invitado con ids 9007199254740993 y …992 para cazar el redondeo a double — `T/fake-tailscale.ts:9-84` → `cli/fixtures/compare-serve.mjs` · SRV y TS serve-private usan esa misma CLI falsa
- [x] `job object`: solo Windows, usa PowerShell y `TerminateJobObject` — `T/serve-background.test.ts:203-222`, `:345` → `board/launch` · TS serve-background, en Windows
- [x] El tope de escritura en tablero ocupado se mide: < 2.500 ms de más — `T/serve-private.test.ts:818-857` → `board/background` · TS serve-private «a board too busy to answer keeps its entry…»

### 6.1 Comportamiento sin test localizado en los ficheros de esta tabla

- [x] 413 en los POST, 400 de cuerpo mal formado en `/api/answers`, `GET /api/questions` completo (filtros, búsqueda, `before`) — sin caso en `T/serve.test.ts:282-1843` → `board/routes` · WIRE size, body; DATA «/api/questions…»
- [x] 503 de dueño desconocido — `S/serve-access.ts:97-98`, sin caso en `T/serve-private.test.ts` → `board/admission` · BT board/admission «the tailnet address opens only…»
- [x] Expiración de la caché del dueño (60 s / 10 s) — `S/serve-access.ts:14-15` → `board/tailnet` · BT board/tailnet «a known owner is asked for again after a minute…»
- [x] `If-None-Match: *` y `x-gzip` — `S/serve-http.ts:6-14`, `:59-62` → `board/message` · WIRE etag `*`, gzip `x-gzip`
- [x] Miniaturas de EXIF girado, GIF animado, transparencia y presupuesto de 8 MiB — `C/board/attachment-view.ts:37-61` → `boarddata/attachment_view` · SRV «thumbnails: …» (41 imágenes)

---

## Riesgos para el port

- [x] **ETag y orden de claves.** El ETag es el sha256 del JSON exacto. Otro orden de claves, `null` en vez de omisión u otro formato de número cambian el valor. No rompe a la página, pero sí a quien compare las dos versiones byte a byte — `S/serve.ts:113-127` → `board/source` · DATA (cuerpos iguales byte a byte), BT board/health
- [x] **Números.** `toFixed(12)`, sumas en double en el orden de las filas y la impresión corta de JS deben coincidir para tener paridad — `C/usage/telemetry-metrics.ts:91-148` → `domain/js_number` · USE, BT domain/js_semantics
- [x] **Lanzamiento en Windows.** Sin WMI (o una salida equivalente del job object) el tablero muere con el agente. Un `CreateProcess` separado no basta — `S/serve-launch.ts:44-61`, `:92-97` → `board/launch` · TS serve-background (el test del job object)
- [x] **Convivencia de versiones.** El servidor TypeScript y el nuevo comparten `server.json`, `/api/health` y la comparación de versiones. Con versión menor o igual, el nuevo reutilizará al viejo sin reemplazarlo — `S/serve-bind.ts:57-97` → `board/bind` · COX
- [x] **Huella de código.** `codeStamp` recorre los ficheros JS. Un binario compilado necesita otra definición, y en Windows un `.exe` en uso no se puede sobrescribir, así que «se actualiza y se reinicia solo» puede no llegar a pasar — `L/nf-code.ts:13-45` → `board/launch` · TS serve-background «restarts when its code changed…», COX; el `.exe` en uso se renombra antes: hueco 50
- [x] **UserID de 64 bits.** Leerlo como double elige a otra persona y le abre el tablero — `S/serve-tailscale.ts:167-176` → `board/tailscale` · BT board/tailscale «the owner is told apart…», TS serve-private
- [x] **Admisión.** Debe ir antes que cualquier ruta, con `Host` exacto y la regla de cabeceras reenviadas. Una librería HTTP que normalice `Host`, fusione cabeceras repetidas o admita conexiones por `::1` cambia la seguridad — `S/serve-access.ts:78-102` → `board/admission` · WIRE host, forwarded
- [x] **Escritura con doble comprobación de origen.** `Origin` permitido y además igual a `Host`; es fácil portar solo la mitad — `S/serve-write.ts:92-103` → `board/admission` · WIRE csrf
- [x] **Comandos `.cmd`.** Tailscale y t3 pasan por `cmd.exe` con citado manual. El texto de la persona va por stdin y nunca por argumentos: mantenerlo evita inyección — `C/coordination/coordinator-notifier.ts:102-109`, `S/serve-tailscale.ts:94-98` → `board/tailscale`, `work/coordinator_notifier` · SRV, WRK (las dos CLI falsas son `.cmd`)
- [x] **Envío único.** La búsqueda del mensaje ya llegado y la reserva por UPDATE evitan avisos dobles; ambas dependen de tablas privadas de T3 y del texto exacto — `C/coordination/coordinator-notifier.ts:256-298` → `work/coordinator_notifier` · WRK, BT sources/t3 «a landed message is the user's…»
- [x] **Health bajo carga.** Si construir el tablero bloquea al servidor, otra orden lo ve `silent` y solo el registro reciente evita darlo por ajeno — `C/board/board-cache.ts:77-88`, `S/serve-background.ts:148-168` → `board/server` · medida del punto de `/api/health`: 3 ms como mucho
- [x] **Generación del store.** `data_version` y `total_changes()` son por conexión. Con un pool, la caché puede servir datos viejos — `C/persistence/store-generation.persistence.ts:15-31` → `store/generation` · BT store/open «the generation moves with this connection's writes…», BT boarddata/board_view
- [x] **sharp.** EXIF, primer fotograma, fondo de la transparencia, calidad 72 y presupuesto dependen de libvips; otra librería no dará los mismos bytes ni el mismo corte por presupuesto. Hay que acordar tolerancia — `C/board/attachment-view.ts:48-59` → `boarddata/attachment_view` · SRV «thumbnails: …»: mismo tamaño, menos de 0,6 niveles de 255 y el mismo corte de presupuesto
- [x] **Log como protocolo.** `--background` busca en `serve.log` la PRIMERA línea con `pid N private access `: cambiar el texto o reutilizar un pid altera el resultado — `S/serve-tailnet.ts:115-125` → `board/tailnet` · TS serve-private «after stop, --background republishes…», «--background returns while…»
- [x] **Fechas y zona.** Hacen falta la zona IANA de Windows y el formato `en-GB` (`5 Dec`; la abreviatura de algún mes puede cambiar según la versión de ICU) — `C/board/inbox-view.ts:95-98`, `C/board/board-data.ts:21-23` → `boarddata/time_zone`, `boarddata/inbox_view` · SRV «rare: the inbox» (los doce meses), DATA
- [x] **Búsqueda y orden de texto.** `LOWER` de SQLite solo cubre ASCII; los órdenes de JS son por unidades UTF-16 — `C/persistence/questions.persistence.ts:221-226`, `C/domain/telemetry.ts:25-26` → `store/questions`, `domain/telemetry` · DATA «/api/questions?search=…» (`ñ`), USE
- [x] **Regex de JS.** `SESSION_VARIABLE` usa lookahead negativo; un motor sin él necesita código equivalente — `S/serve-launch.ts:22` → `board/launch` · BT board/background «the launched server loses the session's variables…»
- [x] **Señales en Windows.** Matar el proceso allí no ejecuta el cierre ordenado: la entrada de Tailscale queda y la limpia la siguiente orden — `S/serve-bind.ts:99-107`, `S/serve-background.ts:317-333` → `board/background` · TS serve-private «the next command removes an entry a crash left…»
- [x] **Rarezas a decidir (copiar o corregir).** `/api/board?project=` da 404 y `/api/questions?project=` da todo; `/api/sync` no exige `application/json`; health y questions no llevan `Cache-Control`; no hay `Range` para vídeo; una config de proyecto inválida tumba todo `/api/board` — `S/serve.ts:158-167`, `S/serve-answers.ts:192-195`, `S/serve-sync.ts:23-36`, `S/serve.ts:217`, `C/board/board-view.ts:299` → `board/routes` · DATA «/api/questions?project=», WIRE `?project=`, SRV «files: part of one», «rare: a project config…» (copiadas todas)
- [x] **413 a medio leer.** El servidor pausa la petición y responde sin consumir el resto; otra librería puede cortar la conexión antes de que el cliente lea el 413 — `S/serve-write.ts:114-125` → `board/routes` · WIRE size (el cliente lee el 413)
- [x] **Página estricta.** El navegador rechaza el documento completo si falta una clave del sobre: probar siempre la página real contra el servidor nuevo — `B/src/board-data.ts:80-96` → `view/board_data` · web/check/real.mjs: la página de Blood contra `nf serve`; BT view/reads «a board and its failures»
