# Paridad de integraciones de `nf` (port 1:1 a Blood)

Rutas relativas a `packages/core/src/` salvo prefijo `cli/` (= `packages/cli/src/`), `contracts/` (= `packages/contracts/src/`), `test/` (= `packages/core/test/`), `skills/` o `scripts/` (raíz del repo). Mensajes e identificadores verbatim. `…` dentro de SQL = lista `IN (?, ?, …)`. `v2_X` abrevia la tabla `orchestration_v2_projection_X`.

Tras la flecha de cada punto va el código de Blood (rutas desde `blood/`) y lo que lo comprueba. Los nombres entre «» son los del caso o el test.

- **BT** `paquete/fichero`: test de Blood, `<fichero>_tests.blood`. **TS** `nombre`: test de TypeScript de `packages/cli/test` ejecutado contra `nf.exe` con `blood/cli/fixtures/on-blood.ts`.
- **WIRE** y **DATA**: `board/fixtures/compare.mjs`, las respuestas HTTP de los dos servidores; DATA son lecturas y escrituras sobre un home inventado, con las filas de la base.
- **CMD**: `cli/fixtures/compare-commands.mjs`. **SRV**: `cli/fixtures/compare-serve.mjs`. **LIN**: `cli/fixtures/compare-cli.mjs`. **CLI**: `cli/fixtures/compare-tests.mjs`. **COX**: `cli/fixtures/coexist.mjs`.
- **SRC**, **GIT**, **SYS**, **POL**: `sources/fixtures/compare-{sources,git,system,policy}.mjs`. **USE**: `usage/fixtures/compare-usage.mjs`. **WRK**: `work/fixtures/compare-tests.mjs`.

Sin marcar quedan los puntos que no aplican a un programa nativo y los que cambia una decisión: `hueco N` es la fila N de [parity.md](../parity.md#huecos-de-blood).

## 1. T3 Code

### 1.1 Localización y apertura
- [x] BD de T3: `NF_T3_STATE` no vacío, si no `~/.t3/userdata/statev2.sqlite` (`system/home.ts:36`) → `sources/home` · SYS (`home`, con y sin variables), SRV «sources: T3 only», TS smoke
- [x] Tarifas LiteLLM cacheadas por T3: `NF_PRICES` no vacío, si no `~/.t3/userdata/usage-model-rates.json` (`system/home.ts:42`) → `sources/home` · SYS (`home`), TS policy, route
- [x] CLI de T3: `NF_T3_CLI`, luego `T3CODE_CLI_PATH`, si no `~/.t3/bin/t3` (`t3.cmd` en win32) (`coordination/coordinator-notifier.ts:85-100`) → `work/coordinator_notifier` · WRK (coordinator-notifier), TS serve, serve-background
- [x] `.cmd`/`.bat` (sin distinguir mayúsculas) en win32 se trata como batch (`coordination/coordinator-notifier.ts:99`) → `work/coordinator_notifier` · WRK (coordinator-notifier), BT work/coordination «t3 gets the text on its stdin…»
- [x] BD ausente → `source_missing` `source database not found: <file>` (`sources/read-source.ts:30-35`) → `sources/read_source` · SRC, USE, BT sources/t3 «a missing, foreign or incomplete source…»
- [x] Conexión readonly, con scope, `PRAGMA query_only = ON`, todas las lecturas en una transacción (`sources/read-source.ts:36-43`) → `sources/read_source` · BT sources/t3 «the source is read while another connection writes, and never written»
- [x] Reintento solo ante LockTimeoutError / SQLITE_BUSY: exponencial desde 100 ms, 3 veces (`sources/read-source.ts:12-19,45-51`) → `sources/read_source` · BT sources/t3 «a source locked by its writer is retried before it is reported busy»
- [x] Nunca copia, hace checkpoint ni escribe la BD de T3 (`sources/read-source.ts:26-52`) → `sources/read_source` · BT sources/t3 «…and never written»
- [x] Existencia de tabla: `SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?` (`sources/t3-liveness.ts:107`, `sources/t3-source.ts:134-138`) → `sources/t3_source`, `sources/t3_liveness` · SRC (cada tabla quitada por turno)
- [x] Tolerancia de versiones: no se comprueba versión de T3; se decide por presencia de tabla y por fila decodificable (solo la clave debe ser texto) (`sources/t3-source.ts:140,174,228,233`, `sources/t3-liveness.ts:264-269`) → `sources/t3_source`, `sources/t3_liveness` · SRC (`odd-t3.mjs`: tablas y columnas que faltan, filas de otro tipo)
- [x] DDL exacto de las tablas T3 que usan los tests (`test/t3-state.ts:6-55`) → `board/fixtures/data-home.mjs` · es una ayuda de los tests TS; DATA la usa tal cual (`test/t3-state.ts`) y SRC crea las mismas tablas

### 1.2 Lectura de consumo (`readT3(file, withTurns, prices)`)
- [x] `SELECT provider_thread_id, thread_id, provider, provider_instance_id, payload_json FROM orchestration_v2_projection_provider_threads ORDER BY provider_thread_id` (`sources/t3-source.ts:146`) → `sources/t3_source` · SRC, USE
- [x] Tabla obligatoria: `source_schema` `<file> has no <table> table` (`sources/t3-source.ts:125,141`) → `sources/t3_source` · SRC, BT sources/t3 «a missing, foreign or incomplete source…»
- [x] Fila malformada se cuenta; sin `thread_id` se salta sin contar (`sources/t3-source.ts:149-156`) → `sources/t3_source` · SRC, USE
- [x] `payload.nativeThreadRef.nativeId` = id de sesión nativa (`sources/t3-source.ts:154`) → `sources/t3_source` · SRC, USE, BT usage/sync
- [x] Hilos `pi` (provider sin mayúsculas): mapa basename en minúsculas de `nativeId` (corta por `/` y `\`) → `{thread_id, is_subagent}`; gana el primero (`sources/t3-source.ts:119-123,164-168`) → `sources/t3_source` · SRC, USE, BT usage/sync «both sources are read once…»
- [x] `SELECT subagent_id, thread_id, run_id, provider, child_thread_id, origin, started_at, completed_at, payload_json FROM orchestration_v2_projection_subagents ORDER BY subagent_id` (opcional) (`sources/t3-source.ts:174-177`) → `sources/t3_source` · SRC, USE
- [x] `origin`: `app_owned`→app_owned, `provider_native`→native, otro→malformada (`sources/t3-source.ts:187-192`) → `sources/t3_source` · SRC, USE, BT usage/sync
- [x] Spawn exige padre, `started_at` válido y, si app_owned, hijo; si no, malformada (`sources/t3-source.ts:196`) → `sources/t3_source` · SRC, USE
- [x] El hijo se añade a `subagentThreads` antes de validar el resto de la fila (`sources/t3-source.ts:184-185`) → `sources/t3_source` · SRC (`subagentThreads` va en la respuesta comparada)
- [x] Clave `t3:subagent:<subagent_id>`; modelo `payload.model`; hijo null en nativos (`sources/t3-source.ts:201-211`) → `sources/t3_source` · SRC, BT usage/sync «a spawn is recorded once…»
- [x] `is_subagent` de ficheros Pi se recalcula tras leer subagentes (`sources/t3-source.ts:218-220`) → `sources/t3_source` · SRC, BT usage/sync
- [x] `SELECT attempt_id, run_id FROM orchestration_v2_projection_run_attempts WHERE attempt_id IS NOT NULL AND run_id IS NOT NULL` (opcional) (`sources/t3-source.ts:233-240`) → `sources/t3_source` · SRC, USE
- [x] `SELECT provider_turn_id, thread_id, provider_thread_id, run_attempt_id, status, started_at, completed_at, payload_json FROM orchestration_v2_projection_provider_turns ORDER BY provider_turn_id` (obligatoria si `withTurns`) (`sources/t3-source.ts:228,244-246`) → `sources/t3_source` · SRC, USE
- [x] Hilo del turno: `row.thread_id` ?? hilo del provider thread ?? null (`sources/t3-source.ts:253-255`) → `sources/t3_source` · SRC, USE
- [x] Turnos de Pi se saltan (se leen del JSONL) (`sources/t3-source.ts:257`) → `sources/t3_source` · SRC, BT sources/t3 «turns become events, Pi and local commands do not…»
- [x] `turnTokenUsage.localCommand === true` se salta (`sources/t3-source.ts:262`) → `sources/t3_source` · SRC, BT sources/t3 «turns become events, Pi and local commands do not…»
- [x] Payload no parseable se cuenta pero el turno sigue como `unavailable` (`sources/t3-source.ts:258-265`) → `sources/t3_source` · SRC, USE, BT sources/t3
- [x] `ts` = `completed_at` ?? `started_at` en ISO UTC; sin ninguno → `undated`, se salta (`sources/t3-source.ts:267-271`) → `sources/t3_source` · SRC, USE
- [x] Modelo: `payload.model` ?? `turnTokenUsage.models[0]` (`sources/t3-source.ts:272-273`) → `sources/t3_source` · SRC, USE
- [x] `run_id` vía `run_attempt_id`→run_attempts; `turn_id` = `nativeTurnRef.nativeId` ?? `provider_turn_id` (`sources/t3-source.ts:275-282`) → `sources/t3_source` · SRC, USE, TS smoke
- [x] Tokens: `inputTokens` incluye `cachedInputTokens` y `cacheCreationTokens`; no cacheado = entrada − lectura − escritura; negativo → 0 y estado `partial` (`sources/t3-source.ts:88-117,266`) → `sources/t3_source` · SRC, BT sources/t3 «uncached input leaves the cache out and never goes below zero»
- [x] Componentes de caché ausentes valen 0 solo si se conoce `inputTokens`; si no, quedan null (`sources/t3-source.ts:92-106`) → `sources/t3_source` · SRC, USE, BT usage/sync «costs are estimated, and what has no price or no count stays unknown»
- [x] Evento `t3:turn:<provider_turn_id>` (`sources/t3-source.ts:294`) → `sources/t3_source` · SRC, CLI, BT sources/t3
- [x] Evento agregado `t3:sub:<provider_turn_id>` de `otherUsage` si entrada u salida > 0: coste null/`unknown`, caché y reasoning null, `is_subagent` true, hereda `usage_status` del turno (`sources/t3-source.ts:299-318`) → `sources/t3_source` · SRC, USE, BT sources/t3 «…other usage stays unpriced»
- [x] Avisos: `T3: N malformed subagent rows were skipped` (`sources/t3-source.ts:214`) → `sources/t3_source` · SRC, USE
- [x] `T3 subagent projection is missing; subagent flags may be incomplete` (`sources/t3-source.ts:216`) → `sources/t3_source` · SRC
- [x] `T3: N malformed rows were skipped` (`sources/t3-source.ts:224`) → `sources/t3_source` · SRC, USE, BT sources/t3
- [x] `T3: N unparseable turn payloads` (`sources/t3-source.ts:321`) → `sources/t3_source` · SRC, USE, BT usage/sync
- [x] `T3: N turns without a timestamp were skipped` (`sources/t3-source.ts:322`) → `sources/t3_source` · SRC, USE, BT sources/t3

### 1.3 Delegaciones y envíos
- [x] `SELECT thread_id, deleted_at FROM orchestration_v2_projection_threads WHERE thread_id LIKE '%delegate-task%'` (`sources/t3-liveness.ts:152`) → `sources/t3_delegations` · SRC (`delegations`)
- [x] Client request id = `decodeURIComponent` de lo que sigue al primer `:delegate-task:`; hilo no borrado preferido (`sources/t3-liveness.ts:104,117,161`) → `sources/t3_delegations`, `domain/js_uri` · SRC, BT domain/js_uri «URI components decode like Node», BT sources/t3 «sends and dispatches are found…»
- [x] `SELECT thread_id, child_thread_id, payload_json FROM orchestration_v2_projection_subagents WHERE thread_id IN (…)`; hijo debe empezar por `thread:delegated-task:`; brief = `payload.prompt` ?? `""` (`sources/t3-liveness.ts:103,169-179`) → `sources/t3_delegations` · SRC, WRK (liveness)
- [x] Sin ids ni padres no se consulta nada; `subagent_projection` indica si la tabla existe (`sources/t3-liveness.ts:134-189`) → `sources/t3_delegations` · SRC, BT sources/t3
- [x] `SELECT message_id, thread_id, run_id FROM orchestration_v2_projection_messages WHERE message_id IN (SELECT message_id FROM orchestration_v2_projection_messages WHERE message_id LIKE '%:thread-send:%') ORDER BY created_at` (`sources/t3-liveness.ts:218`) → `sources/t3_delegations` · SRC (`sent`)
- [x] Id de envío = decode tras el **último** `:thread-send:`; exige `run_id`; gana el más antiguo; indecodificable ignorado; tabla ausente → vacío (`sources/t3-liveness.ts:195-231`) → `sources/t3_delegations` · SRC (`sent`), BT sources/t3 «sends and dispatches are found…»

### 1.4 Actividad de hilos
- [x] `threads` y `runs` obligatorias (`source_schema`); lista vacía de ids → vacío (`sources/t3-liveness.ts:255-269`) → `sources/t3_liveness` · SRC (`activity`), WRK
- [x] `SELECT thread_id, deleted_at, archived_at FROM orchestration_v2_projection_threads WHERE thread_id IN (…)` (`sources/t3-liveness.ts:274`) → `sources/t3_liveness` · SRC (`activity`)
- [x] `SELECT run_id, thread_id, ordinal, status, requested_at, completed_at FROM orchestration_v2_projection_runs WHERE thread_id IN (…) ORDER BY requested_at, ordinal`; `requested_at` inválido → malformada; status por defecto `unknown` (`sources/t3-liveness.ts:289`) → `sources/t3_liveness` · SRC (`activity`)
- [x] `SELECT thread_id, run_id, MAX(updated_at) AS ts FROM orchestration_v2_projection_turn_items WHERE thread_id IN (…) AND run_id IS NOT NULL GROUP BY thread_id, run_id`, fuente `turn item` (`sources/t3-liveness.ts:331`) → `sources/t3_liveness` · SRC (`activity`), WRK (liveness)
- [x] `SELECT n.thread_id AS thread_id, n.run_id AS run_id, MAX(COALESCE(pt.completed_at, pt.started_at)) AS ts FROM v2_provider_turns pt JOIN v2_nodes n ON n.node_id = pt.node_id WHERE n.thread_id IN (…) AND n.run_id IS NOT NULL AND pt.thread_id IN (…) GROUP BY n.thread_id, n.run_id`, fuente `provider turn` (`sources/t3-liveness.ts:356`) → `sources/t3_liveness` · SRC (`activity`), WRK (liveness)
- [x] Mensajes: `MAX(updated_at)` por `thread_id, run_id` en `v2_messages`, fuente `message`, sin aviso si falta la tabla (`sources/t3-liveness.ts:380`) → `sources/t3_liveness` · SRC (`activity`), también sin la tabla
- [x] `SELECT rr.runtime_request_id, rr.thread_id, n.run_id AS run_id, rr.kind, rr.status, rr.created_at FROM v2_runtime_requests rr LEFT JOIN v2_nodes n ON n.node_id = rr.node_id WHERE rr.thread_id IN (…) AND rr.resolved_at IS NULL ORDER BY rr.created_at`; sin tabla nodes `NULL AS run_id`; primera por hilo; kind por defecto `request` (`sources/t3-liveness.ts:400-408`) → `sources/t3_liveness` · SRC (`activity`, con y sin tabla de nodos), WRK (liveness)
- [x] `SELECT thread_id, run_id, payload_json FROM v2_turn_items WHERE type = 'error' AND thread_id IN (…) ORDER BY updated_at DESC`: el más nuevo por run, `payload.failure.{class,message}` (`sources/t3-liveness.ts:429`) → `sources/t3_liveness` · SRC (`activity`), BT sources/t3 «the newest activity and the newest error of a run win»
- [x] Una actividad posterior sustituye solo si es estrictamente mayor (`sources/t3-liveness.ts:244-247`) → `sources/t3_liveness` · BT sources/t3 «the newest activity and the newest error of a run win», SRC
- [x] `T3 turn item projection is missing; stall detection is coarser` (`sources/t3-liveness.ts:346`) → `sources/t3_liveness` · SRC
- [x] `T3 provider turn or node projection is missing; stall detection is coarser` (`sources/t3-liveness.ts:375`) → `sources/t3_liveness` · SRC, BT sources/t3
- [x] `T3 runtime request projection is missing; waiting attempts cannot be told` (`sources/t3-liveness.ts:424`) → `sources/t3_liveness` · SRC, BT sources/t3
- [x] `T3: N malformed liveness rows were skipped` (`sources/t3-liveness.ts:461`) → `sources/t3_liveness` · SRC, BT sources/t3

### 1.5 Otras lecturas de T3
- [x] Mensajes de usuario: `SELECT message_id, run_id, payload_json FROM v2_messages WHERE thread_id=? AND role='user' AND created_at >= ? ORDER BY created_at, message_id`; compara `payload.text` exacto (`sources/t3-messages.ts:36-59`) → `sources/t3_messages` · SRC (`landed`), BT sources/t3 «a landed message is the user's…»
- [x] Proyectos: `SELECT workspace_root, deleted_at FROM projection_projects`, solo `deleted_at` null; cualquier error → `[]` (`sources/t3-projects.ts:17-34`) → `sources/t3_projects` · SRC (`roots`, también sin base), DATA «/api/git»
- [x] Títulos: `SELECT thread_id, title, created_at FROM v2_threads WHERE thread_id IN (…)`; título con trim no vacío (`sources/t3-threads.ts:27-49`) → `sources/t3_threads` · SRC (`titles`), DATA «/api/questions»

### 1.6 Envío al coordinador por la CLI de T3
- [x] argv `thread send --json <thread> -`, texto por stdin UTF-8 (`coordination/coordinator-notifier.ts:185,282`) → `work/coordinator_notifier` · WRK (el T3 falso escribe argv y entrada byte a byte), DATA «t3 calls», BT work/coordination «t3 gets the text on its stdin…»
- [x] Batch: `process.env.ComSpec ?? "cmd.exe"` con `/d /s /c ""<path>" <argv unido por espacios>"` y `windowsVerbatimArguments` (`coordination/coordinator-notifier.ts:102-109`) → `work/coordinator_notifier` · WRK (coordinator-notifier), BT work/coordination «t3 gets the text on its stdin…»; `ComSpec` leído en los dos
- [x] stdio en pipes, `windowsHide`, hereda el env del proceso nf (`coordination/coordinator-notifier.ts:163-167`) → `work/coordinator_notifier` · WRK (tuberías y entorno del T3 falso), TS serve; sin ventana: Blood la oculta cuando ninguna salida se hereda, visto con SRV «process: git gets no window»
- [x] Timeout 15 000 ms → `child.kill` y `t3 did not answer within N ms` (unreachable) (`coordination/coordinator-notifier.ts:26,125,180`) → `work/coordinator_notifier` · WRK (coordinator-notifier: plazo corto), BT work/coordination «the outbox sends when a try is due…»; los 15.000 ms, leídos
- [x] stdout ≤ 64 KiB, stderr ≤ 4096 caracteres (`coordination/coordinator-notifier.ts:27-28`) → `work/coordinator_notifier` · salida: 64 KiB en los dos (leído); errores: la versión de TypeScript deja de leer a partir de 4.096 caracteres y conserva el primer trozo entero, Blood corta en 64 KiB. Solo se usa la primera línea (hueco 54), WRK
- [x] CLI inexistente → `t3_missing` `<path> was not found` (`coordination/coordinator-notifier.ts:118-124,219`) → `work/coordinator_notifier` · WRK, BT work/coordination, TS serve
- [x] Respuesta JSON `{threadId, messageId, runId?, delivery?}`; `delivery` `queued` → queued, otro → started (`coordination/coordinator-notifier.ts:30-35,113`) → `work/coordinator_notifier` · WRK, DATA «t3 calls», BT work/coordination «t3 gets the text on its stdin…»
- [x] Exit 0 sin JSON → rejected con la primera línea de stdout o `t3 printed no JSON result` (`coordination/coordinator-notifier.ts:133-139`) → `work/coordinator_notifier` · WRK (coordinator-notifier)
- [x] stderr `^No running T3 Code server uses ` → server_not_running (`coordination/coordinator-notifier.ts:43-52`) → `work/coordinator_notifier` · BT work/coordination «each failure text of t3 has its own kind…», WRK
- [x] stderr `^T3 Code has moved or been removed\.` → t3_missing (`coordination/coordinator-notifier.ts:43-52`) → `work/coordinator_notifier` · BT work/coordination «each failure text of t3 has its own kind…», WRK
- [x] stderr `^Could not reach the T3 Code server ` → unreachable (`coordination/coordinator-notifier.ts:43-52`) → `work/coordinator_notifier` · BT work/coordination «each failure text of t3 has its own kind…», WRK
- [x] stderr `^Thread \S+ (?:was not found|is deleted)\b` (i) → thread_not_found (`coordination/coordinator-notifier.ts:43-52`) → `work/coordinator_notifier` · BT work/coordination «each failure text of t3 has its own kind…», WRK
- [x] stderr → rejected: `The message is empty.`, `'…' is not a thread id.`, `Thread X is archived`, `Thread X is waiting on `, `The server refused the (arguments|request): `, `This T3 Code server has no X tool.` (`coordination/coordinator-notifier.ts:43-52`) → `work/coordinator_notifier` · BT work/coordination «…only a definite refusal is one», WRK
- [x] Por defecto unreachable: primera línea de stderr o `t3 exited with N|no status` (`coordination/coordinator-notifier.ts:147-154`) → `work/coordinator_notifier` · WRK; un código mayor que 255 sale recortado (hueco 32)
- [x] Antes de **cada** envío comprueba en la BD si el mensaje ya llegó (errores → null); si está, lo marca enviado sin reenviar; luego claim (`coordination/coordinator-notifier.ts:263-269,290,315`) → `work/outbox`, `work/notice_drain` · WRK (coordinator-notifier, outbox), BT work/coordination «the outbox sends when a try is due…»; corregido en este repaso: con la base de T3 ilegible se envía, como en la TS
- [x] Destinatario debe seguir registrado: `'x' is not a coordinator thread of the project` (`coordination/coordinator-notifier.ts:305`) → `work/coordinator_notifier` · WRK, BT work/coordination «a notice goes only to a registered coordinator…»
- [x] Solo envía mensajes de esta máquina (`coordination/coordinator-notifier.ts:314`) → `work/outbox` · WRK (notice-drain), BT store/questions «a message is sent once and only by the machine that holds it»
- [x] Id de hilo `^[A-Za-z0-9:_-]+$`; si no, `'x' is not a T3 thread id` (única defensa del argv sin escapar) (`domain/validate.ts:28`, `coordination/coordinator-notifier.ts:329`) → `domain/validate` · BT domain/validate «thread ids», WRK

### 1.7 Enlaces a hilos
- [x] Parse `^t3-thread:\/\/v2\/([^/?#]+)\/([^/?#]+)\/?$` (i) + `decodeURIComponent`; indecodificable → null (`domain/thread-link.ts:1-30`) → `domain/thread_link` · BT domain/thread_link «thread links name their environment and thread»
- [x] Deep link `t3code://threads/<environment>/<encodeURIComponent(thread_id)>` si `t3DeepLinks` y hay hilo y entorno (`board/attempt-presentation.ts:53-77`) → `boarddata/attempt_presentation` · DATA «/api/board», BT boarddata/board_view «a thread links by its attempt's environment…», TS board
- [x] Entorno: `attempt.environment_id` → el del enlace → `project.coordinator_environment_id` (`board/attempt-presentation.ts:53-77`) → `boarddata/attempt_presentation` · BT boarddata/board_view «a thread links by its attempt's environment, its link's or its project's, unless turned off»
- [x] Si no, enlace grabado salvo esquema `t3-thread` (`board/attempt-presentation.ts:53-77`) → `boarddata/attempt_presentation` · BT boarddata/board_view «a thread links by its attempt's environment…», DATA «/api/board»

### 1.8 Reglas de liveness
- [x] Defaults: stall 20 min, dispatch timeout 15 min (`contracts/attempt.ts:70,73`) → `contracts/attempt` · LIN (`help reconcile`), WRK (liveness)
- [x] Estados fallidos: `cancelled`, `interrupted`, `rolled_back`, `failed` (`domain/liveness.ts:57-61`) → `domain/liveness` · BT domain/liveness «run failures get a class», WRK
- [x] Patrones de fallo en orden quota → throttled → auth → context_exhausted → availability → failed (`domain/liveness.ts:67-91`) → `domain/liveness` · BT domain/liveness «run failures get a class» (respuestas grabadas de la TS)
- [x] Run del intento: `run_id` exacto; si no, el último; en reuse, el último con `requested_at` ≥ `started_at` (`domain/liveness.ts:99-114`) → `domain/liveness` · BT domain/liveness «the run that speaks for an attempt», WRK (reuse)
- [x] Edad: `N minute(s)`, ≥ 60 → `N hour(s)` (floor) (`domain/liveness.ts:118-128`) → `domain/liveness` · BT domain/liveness «a thread is judged like the TS», WRK
- [x] running/stalled: ahora − (`last_activity` ?? `requested_at`) > stall; evidencia `run N status; last <source> X ago` / `no turn item, provider turn or message for X since it was requested` (`domain/liveness.ts:130-168`) → `domain/liveness` · BT domain/liveness «a thread is judged like the TS», WRK
- [x] Razones `No activity for X; run N still open`, `Run N is S; last <source> X ago`, `Run N is S; no activity for X` (`domain/liveness.ts:130-168`) → `domain/liveness` · BT domain/liveness «a thread is judged like the TS», WRK
- [x] Pendiente: `T3 has not created the delegated thread for client request X yet`; `Sent just now|X ago; T3 has not started it yet` / `Sent; T3 has not started it yet` (`domain/liveness.ts:175-200`) → `domain/liveness` · BT domain/liveness «a dispatch waits, then is lost», WRK, TS reconcile
- [x] Dispatch caducado: espera > timeout·60000 (`domain/liveness.ts:203`) → `domain/liveness` · BT domain/liveness «a dispatch waits, then is lost»
- [x] Textos stale: `no T3 thread X after the attempt started at S (dispatch timeout Nm)`, `No conversation X after it started; the dispatch is lost`, `no T3 thread and an unreadable start time (dispatch timeout Nm)`, `No conversation was ever recorded for this attempt` (`domain/liveness.ts:212-236`) → `domain/liveness` · BT domain/liveness «a dispatch waits, then is lost», WRK, TS reconcile
- [x] Orden de `classifyThread`: sin hilo → missing; borrado → missing; sin run → running; waiting_input; completed; fallido; running/stalled (`domain/liveness.ts:243-358`) → `domain/liveness` · BT domain/liveness «a thread is judged like the TS»
- [x] missing: `the attempt has no T3 thread id`/`No conversation is recorded for this attempt`; `thread X is not in T3`/`Its conversation is no longer in T3`; `thread X was deleted N minutes ago`/`Its conversation was deleted X ago` (`domain/liveness.ts:243-358`) → `domain/liveness` · BT domain/liveness «a thread is judged like the TS», WRK
- [x] sin run: `T3 has not recorded the run for this attempt yet`, `no run requested since the attempt started at S`, `thread X has no runs yet`; razones `T3 has not recorded this attempt's run yet`, `T3 has not started this send yet`, `Its conversation has no runs yet` (`domain/liveness.ts:243-358`) → `domain/liveness` · BT domain/liveness «a thread is judged like the TS», WRK
- [x] waiting_input si `request.run_id` es null o el mismo run: `<kind> request <id> has been unresolved since <ts>` / `Waiting for <kind con _→espacio> for X` (`domain/liveness.ts:243-358`) → `domain/liveness` · BT domain/liveness «a thread is judged like the TS», WRK
- [x] finished_ok: `run N completed at T` / `Run N completed X ago` (`domain/liveness.ts:243-358`) → `domain/liveness` · BT domain/liveness «a thread is judged like the TS», WRK
- [x] finished_failed: `run N S at T: <mensaje|no error message>` / `Run N S X ago` (`domain/liveness.ts:243-358`) → `domain/liveness` · BT domain/liveness «a thread is judged like the TS», WRK
- [x] Ordinal ausente → `?`; hora null → `an unknown time` (`domain/liveness.ts:243-358`) → `domain/liveness` · BT domain/liveness «a thread is judged like the TS»
- [x] Enlace de dispatch solo para `delegate_task` sin hilo y con `client_request_id` (`attempts/delegated-bindings.ts:12-22`) → `work/delegated_bindings` · WRK (liveness), TS reconcile
- [x] Binding: id exacto no reclamado; si no, hijo único bajo su coordinador cuyo brief nombra la clave como token completo y no nombra otra (`attempts/delegated-bindings.ts:25-86`) → `work/delegated_bindings` · WRK (liveness), BT work/attempts «a key is named only as a whole word»
- [x] `readSentRuns` fija hilo y run exacto del intento por `client_request_id` (`attempts/attempt-liveness.ts:165-178`) → `work/attempt_liveness` · WRK (liveness, reuse), SRC (`sent`)
- [x] La caducidad se decide aunque T3 no sea legible; el resto queda con liveness null (`attempts/attempt-liveness.ts:225-245`) → `work/attempt_liveness` · WRK (liveness), BT work/attempts «liveness reads T3, and only apply records what it says»
- [x] `T3 subagent projection is missing; a dispatched attempt cannot bind to its delegated thread` (`attempts/attempt-liveness.ts:195`) → `work/attempt_liveness` · WRK (liveness)
- [x] `bestEffort`: `T3 state unavailable: …`, evidencia `the T3 state database could not be read`, razón `T3's state database could not be read` (`attempts/attempt-liveness.ts:204,258-259`) → `work/attempt_liveness` · WRK (liveness), CLI
- [x] `--apply`: missing→`unknown`, finished_failed→`failed` (clase de T3), stale_dispatch→`failed` `dispatch_lost`, dispatching con hilo vivo→`active` (`attempts/attempt-liveness.ts:53-111,325-357`) → `work/attempt_liveness` · WRK (liveness), TS reconcile
- [x] `--apply` guarda el hilo enlazado aunque no cambie el estado; actor coordinator; nunca marca éxito ni toca la tarea (`attempts/attempt-liveness.ts:308-335`) → `work/attempt_liveness` · WRK (liveness, con las filas del store), BT work/attempts «liveness reads T3, and only apply records what it says»
- [x] `delegatedThreadBinding`: misma lógica en solo lectura para un intento, excluyendo hilos de otros intentos (`attempts/attempt-liveness.ts:292-306`) → `work/attempt_liveness` · WRK (liveness)
- [x] Campos de `AttemptLivenessView` y del informe (`attempts/attempt-liveness.ts:246-261,371-379`) → `work/attempt_liveness`, `contracts/attempt` · WRK, CLI (`reconcile --json`), BT contracts/samples

### 1.9 `t3.json` del proyecto
- [x] `<root>/t3.json`; `$schema` `https://t3.codes/schema/t3.json` se añade primero si falta (`system/t3-project-file.ts:12-13,100`) → `sources/t3_project_file` · SYS (`t3`), TS t3
- [x] Script `{name "Board", command "nf serve"|"nf serve --port N", icon "play", previewUrl "http://localhost:<port>/?project=<prefix>", autoOpenPreview true, runOnWorktreeCreate false}` (`system/t3-project-file.ts:68-75`) → `sources/t3_project_file` · SYS (`t3`), TS t3
- [x] Iconos admitidos `play|test|lint|configure|build|debug` (`system/t3-project-file.ts:17`) → `sources/t3_project_file` · SYS (`t3`)
- [x] Sustituye en su sitio la entrada del mismo nombre o la añade al final; conserva claves desconocidas (`system/t3-project-file.ts:90`) → `sources/t3_project_file` · SYS (`t3`), BT sources/system «t3.json gains the board script once and keeps its other keys»
- [x] `JSON.stringify(…, null, 2) + "\n"`; no reescribe si es igual; escritura no atómica (`system/t3-project-file.ts:130-132`) → `sources/t3_project_file` · SYS (`t3`, fichero byte a byte), TS t3
- [x] `invalid_t3_project_file` `invalid <file>:\n  json: …` / `expected a JSON object`; `t3_project_file_unreadable` `<file> cannot be read: …`; `t3_project_file_unwritable` (`system/t3-project-file.ts:81,111,135`) → `sources/t3_project_file` · SYS (`t3`); con JSON roto cambia el detalle del analizador (hueco 49)
- [x] Salida CLI `nf t3 init: created|updated|unchanged <file>` (`cli/commands/t3.ts:8-33`) → `cli/commands/ops` · TS t3, CLI

### 1.10 Capabilities del orquestador
- [x] Payload `{providers:[{providerInstanceId, displayName?, models?:[{id, label?, options?:[{id, values?, default?}]}], canRunChildTask?, constraints?}]}`; campos desconocidos ignorados (`sources/orchestrator-capabilities.ts:13-37`) → `sources/orchestrator_capabilities` · SRC (`capabilities`)
- [x] `displayName` y `label` admiten null; valores de opción string/boolean/número finito (`sources/orchestrator-capabilities.ts:13-33`) → `sources/orchestrator_capabilities` · SRC (`capabilities`)
- [x] `canRunChildTask` por defecto false; `/disabled/i` en `constraints` → `disabled` (`sources/orchestrator-capabilities.ts:42,54-68`) → `sources/orchestrator_capabilities` · SRC (`capabilities`), USE
- [x] `invalid_catalog` `<source> is not valid JSON; pipe the orchestrator_capabilities result to 'nf policy check'` (`sources/orchestrator-capabilities.ts:80-83`) → `sources/orchestrator_capabilities` · SRC (`capabilities`), CLI
- [x] `invalid_catalog` `invalid catalog from <source>:\n  …` (`sources/orchestrator-capabilities.ts:87-90`) → `sources/orchestrator_capabilities` · SRC (`capabilities`), CLI
- [x] Forma guardada `Catalog {environment_id, checked_at, providers:[{provider_instance_id, display_name, can_run_child_task, disabled, constraints, models:[{id, label, options:[{id, values, default?}]}]}]}` (`contracts/policy.ts:244-280`) → `sources/orchestrator_capabilities`, `contracts/policy` · SRC (`capabilities`), USE (filas de `catalog_snapshots`)
- [x] Fusión: modelos, opciones y valores se acumulan; el estado de la instancia es el más nuevo (`domain/policy.ts:68-156`) → `domain/policy` · BT domain/policy «catalogs merge like the TS», USE
- [x] Tabla `catalog_snapshots`; JSON corrupto → `corrupt_store` (`persistence/policy.persistence.ts:28-87`) → `store/policy` · BT store/policy «a catalog is replaced per environment and an unreadable one is refused», USE

## 2. Sincronización de consumo

### 2.1 Orquestación
- [x] Raíz de Pi: `NF_PI_SESSIONS` ?? `~/.pi/agent/sessions` (`cli/commands/sync.ts:24`, `cli/commands/serve.ts:355`) → `sources/home`, `cli/commands/ops` · SRV «sources: Pi only», TS smoke
- [x] Fuentes `t3|pi|all`; `invalid --source 'x' (t3|pi|all)`; formato de texto de `nf sync` (`cli/commands/sync.ts:24-61`) → `cli/commands/ops` · LIN, CLI, BT cli/stats_text
- [x] T3 se lee siempre, aun con `--source pi`, para mapear ficheros a hilos (`usage/usage-sync.ts:104-108`) → `usage/sync` · USE, CLI
- [x] Orden de resultados: t3, luego pi (`usage/usage-sync.ts:174-201`) → `usage/sync` · USE, BT usage/sync
- [x] Todo el apply en una transacción del store; dry-run sin transacción ni escrituras (`usage/usage-sync.ts:210`) → `usage/sync` · USE (filas iguales tras cada pasada), BT usage/sync «a dry run counts and writes nothing»
- [x] Orden: spawns → eventos (por fuente) → reatribuir spawns → reatribuir eventos → backfill coordinadores → backfill entornos → `sync_state` (`usage/usage-sync.ts:126-206`) → `usage/sync` · USE (filas de todas las tablas tras cada pasada)
- [x] Hijos planificados desde la fuente pisan los guardados, para que dry-run vea lo mismo (`usage/usage-sync.ts:121-124`) → `usage/sync` · USE (`--dry-run` y después la pasada real)
- [x] Cursor = `ts` máximo de los eventos, solo informativo: cada pasada relee todo (`usage/usage-sync.ts:57-61,167`) → `usage/sync` · USE, BT store/usage «a source keeps the last pass it recorded»
- [x] Estado por fuente: `ok`, `partial` si hay avisos, `failed` si error (contadores a 0, cursor null) (`usage/usage-sync.ts:63-80,157`) → `usage/sync` · USE, BT usage/sync
- [x] `T3 thread mapping unavailable: …` cuando solo se pide Pi y T3 falla (`usage/usage-sync.ts:188`) → `usage/sync` · USE
- [x] `source_unavailable` si falla la única fuente pedida o todas; `no usage source available` (`usage/usage-sync.ts:229-237`) → `usage/sync` · USE, BT usage/sync «a missing source fails alone, and refuses the sync when it is the only one»
- [x] Ese error se lanza **después** del commit: `sync_state` ya quedó `failed` (`usage/usage-sync.ts:206-237`) → `usage/sync` · USE (fila `failed` de `sync_state` tras el error), BT usage/sync
- [x] Forma de `SyncResult` (`dry_run, price_date, price_sources, sources, seen, inserted, updated, skipped, attributed, coordination, unattributed, spawns, warnings`) (`usage/usage-sync.ts:214-228`) → `contracts/usage` · USE, CLI (`sync --json`), BT contracts/samples

### 2.2 Persistencia y dedupe
- [x] Clave única `source_key`; existente se actualiza en su sitio con el mismo id, nuevo recibe ULID (`persistence/usage.persistence.ts:150-209`) → `store/usage` · USE, BT store/usage «a sync writes an event once, updates it in place…»
- [x] 18 campos comparados para decidir `skipped` (`persistence/usage.persistence.ts:47-74`) → `store/usage` · USE, BT usage/sync «a stored row is corrected in place»
- [x] Un cambio solo de atribución no cuenta como `updated`: lo aplica `reattributeEvents` (`persistence/usage.persistence.ts:173-183,224-252`) → `store/usage` · USE
- [x] En dry-run una clave nueva repetida no entra en `existing` (`persistence/usage.persistence.ts:184-206`) → `store/usage` · USE (`--dry-run`), BT usage/sync «a dry run counts and writes nothing»
- [x] `INSERT INTO sync_state … ON CONFLICT (source) DO UPDATE SET …` (`persistence/usage.persistence.ts:254-277`) → `store/usage` · USE, BT store/usage «a source keeps the last pass it recorded»
- [x] `SELECT source, cursor, last_run_at, last_status, last_error, inserted, updated, skipped FROM sync_state ORDER BY source` (`persistence/usage.persistence.ts:291-296`) → `store/usage` · USE, DATA «a telemetry sync»
- [x] Spawns: 8 campos comparados + `attempt_id`; ULID nuevo o update por id (`persistence/subagent.persistence.ts:24-38,82-131`) → `store/usage` · USE, BT usage/sync «a spawn is recorded once, on the attempt whose window it started in»

### 2.3 Atribución
- [x] Coordinadores = `projects.coordinator_thread_id` ∪ `coordinator_threads` ∪ extra (`persistence/usage.persistence.ts:100-113`) → `store/usage` · USE, WRK (coordinators)
- [x] Ventanas por hilo ordenadas por inicio y luego `id.localeCompare`; fechas ilegibles se descartan (`persistence/usage.persistence.ts:114-132`) → `store/usage` · USE, BT domain/attribution
- [x] Hilo coordinador → `coordination`; si no, última ventana que contiene `ts` (inclusiva) → `attempt`; si no, `unattributed` (`domain/attribution.ts:26-61`) → `domain/attribution` · BT domain/attribution «an event goes to the attempt whose window holds it», USE
- [x] `attributeParent`: solo no atribuidos en hilos que no alojan ningún intento (`domain/attribution.ts:52`) → `domain/attribution` · USE, BT usage/sync «an attempt that owns a child thread keeps its usage»
- [x] Hijo app_owned → intento cuya ventana lo lanzó (`persistence/subagent.persistence.ts:68-79,170-181`) → `store/usage` · USE, BT usage/sync
- [x] Spawns reatribuidos en cada pasada (`persistence/subagent.persistence.ts:134-152`) → `usage/sync` · USE, BT usage/sync «a thread recorded after the attempt ended takes its usage on the next sync»
- [x] Registrar un coordinador reasigna sus turnos: `attempt_id = NULL, parent_attempt_id = NULL, bucket = 'coordination'` (`persistence/usage.persistence.ts:215-221`, `persistence/coordinators.persistence.ts:151-171`) → `store/coordinators` · WRK (coordinators), BT store/coordinators «a new coordinator thread takes its stored turns…»
- [x] Backfill de coordinador: turno más cercano con `ts <= inicio` (`ts DESC, id DESC`), si no el primero posterior (`ts, id`), si no el hilo único con modelo null; nunca pisa un valor grabado (`persistence/coordinators.persistence.ts:47-133`) → `store/coordinator_backfill` · USE, WRK (coordinators), BT store/migrate «an attempt goes to the coordinator whose turn was closest before it, else to the first after it»

### 2.4 Pi JSONL
- [x] Recorrido recursivo de `.jsonl`; directorios ilegibles ignorados; orden por unidades de código (`sources/pi-source.ts:45-62`) → `sources/pi_source` · SRC (`pi`), BT usage/sync
- [x] Cabecera = primera línea dentro de 64 KiB; `id` y `parentSession` (`sources/pi-source.ts:64-94`) → `sources/pi_source` · SRC (`pi`)
- [x] Orden padres primero por profundidad, con guardia de ciclos; padre ausente → profundidad 1; empate por `localeCompare` en minúsculas (`sources/pi-source.ts:95-114`) → `sources/pi_source` · SRC (`pi`), USE, BT sources/prices «a fork's replayed entries count for its parent»
- [x] Hilo por basename en minúsculas del fichero (`sources/pi-source.ts:130`) → `sources/pi_source` · SRC (`pi`), USE
- [x] Divide por `\n`; en blanco se salta; no-JSON → malformada; JSON no objeto se ignora sin contar (`sources/pi-source.ts:150-155`) → `sources/pi_source` · SRC (`pi`)
- [x] Un fichero de sesión ilegible cuenta como una entrada malformada y sigue (`sources/pi-source.ts:141-146`) → `sources/pi_source` · SRC (`pi`)
- [x] Solo `type "message"` con `message.role "assistant"` (`sources/pi-source.ts:156-158`) → `sources/pi_source` · SRC (`pi`)
- [x] Orden de comprobaciones: timestamp (undated) → clave (malformada) → duplicado (`sources/pi-source.ts:158-190`) → `sources/pi_source` · SRC (`pi`), USE
- [x] Clave `pi:r:<responseId>`; si no, `pi:e:<entryId>:<ts>` (`sources/pi-source.ts:177-185`) → `sources/pi_source` · SRC (`pi`), USE
- [x] `usage {input, output, cacheRead, cacheWrite, reasoning, cost.total}` (`sources/pi-source.ts:158-205`) → `sources/pi_source` · SRC (`pi`), USE
- [x] Coste `reported` si `cost.total` > 0 (`price_source "pi"`, fecha null); uso `unavailable` → `unknown`; si no, estimación (`sources/pi-source.ts:194-205`) → `sources/pi_source` · SRC (`pi`), USE, BT usage/sync
- [x] `run_id` null, `turn_id` = id de entrada, `provider` = `message.provider` (`sources/pi-source.ts:194-225`) → `sources/pi_source` · SRC (`pi`), USE
- [x] `Pi: N malformed entries were skipped`, `Pi: N assistant entries without a timestamp were skipped` (`sources/pi-source.ts:227-229`) → `sources/pi_source` · SRC (`pi`), USE, BT sources/prices
- [x] `source_missing` `Pi sessions directory not found: <root>`; otros → `source_unavailable` (`sources/pi-source.ts:252`) → `sources/pi_source` · SRC (`pi`), USE, DATA «a telemetry sync»

### 2.5 Normalización
- [x] `tokenCount`: finito ≥ 0, truncado; si no null (`domain/usage.ts:34`) → `domain/usage` · BT domain/usage «fields of an untrusted record», SRC
- [x] `money`: finito ≥ 0 (`domain/usage.ts:38`) → `domain/usage` · BT domain/usage «fields of an untrusted record», SRC
- [x] `utcTimestamp`: `Date.parse` → `toISOString` (`domain/usage.ts:43`) → `domain/usage`, `domain/js_date` · BT domain/usage «timestamps become UTC ISO text», BT domain/js_semantics «dates parse and print like Node»
- [x] `textId`: string con trim no vacío (`domain/usage.ts:53`) → `domain/usage` · BT domain/usage «fields of an untrusted record», SRC
- [x] `usageStatus`: el declarado gana; 0 conocidos→unavailable, 4→complete, resto→partial (`domain/usage.ts:68-79`) → `domain/usage` · BT domain/usage «usage is complete, partial or unavailable», SRC
- [x] `canonicalModelId`: prueba sufijos desde el último segmento, gana el primero conocido (`domain/usage.ts:97-104`); `modelAliases` (`domain/usage.ts:107`) → `domain/usage` · BT domain/usage «model ids group without T3's provider prefixes», USE

### 2.6 Precios
- [x] `priceKeys`: trim, minúsculas, quita `[...]` final; `[tras la primera /, completo]` (`domain/prices.ts:35-43`) → `domain/prices` · BT domain/prices «price keys follow T3's lookup order»
- [x] `priceSourceText`: `source date` unidos por ` · ` (`domain/prices.ts:55`) → `domain/prices` · BT domain/prices «price layers print in order»
- [x] `estimateCost`: modelo, tarifa, entrada o salida null → `unknown`; tokens de caché > 0 sin tarifa → `unknown`; `toFixed(12)`; `price_date` = fecha de la capa (`domain/prices.ts:64-89`) → `domain/prices` · BT domain/prices «costs are estimated like the TS», USE
- [x] Calidad de coste: `reported` | `estimated` | `unknown` (`domain/prices.ts:64-89`, `sources/pi-source.ts:194-205`) → `domain/prices`, `sources/pi_source` · USE, BT usage/sync «costs are estimated…»
- [x] LiteLLM: `document` o raíz; array → tabla vacía; fecha `fetchedAtMs` o mtime (`sources/prices.ts:22-60`) → `sources/prices` · SRC (`prices`), USE
- [x] Campos `input_cost_per_token`, `output_cost_per_token`, `cache_read_input_token_cost`, `cache_creation_input_token_cost` (`sources/prices.ts:22-27`) → `sources/prices` · SRC (`prices`), USE
- [x] `price file not readable: <f>`, `price file is not valid JSON: <f>` (`sources/prices.ts:46,49`) → `sources/prices` · SRC (`prices`), BT sources/prices
- [x] Una capa solo responde si tiene entrada y salida (`sources/prices.ts:81`) → `sources/prices` · SRC (`prices`)
- [x] Manual (`prices` de policy.yaml): `per_m / 1e6`, claves ordenadas, gana el primer alias, caché null (`sources/prices.ts:87-101`) → `sources/prices` · SRC (`prices`), BT sources/prices
- [x] Cadena litellm → openrouter (id `openrouter` de traits, caché null) → manual (`sources/prices.ts:152-163`) → `sources/prices` · SRC (`prices`), BT sources/prices «LiteLLM answers first, then OpenRouter, then the policy»
- [x] `price_date` del resultado = fecha de LiteLLM; la de OpenRouter es `fetched_at.slice(0,10)`; manual null (`sources/prices.ts:104,136-163`) → `sources/prices` · SRC (`prices`), USE
- [x] policy.yaml inválido solo pierde los precios manuales (`cli/prices.ts:15-17`) → `cli/prices` · CLI, CMD «policy with an unknown alias: propose»
- [x] OpenRouter: `GET https://openrouter.ai/api/v1/models`, cabecera `accept: application/json`, sin auth ni timeout (`sources/openrouter-prices.ts:9,95-105`) → `sources/openrouter_fetch` · `sources/fixtures/compare-openrouter.mjs` (5 de 5: la misma petición y el mismo catálogo); sin plazo en los dos: `ClientFetchConfig.default()`, leído
- [x] Edad máxima 7 días (`sources/openrouter-prices.ts:12,107-110`) → `sources/openrouter_prices` · BT sources/prices «the catalog is fetched when missing or a week old, and never offline»
- [x] Descarta ids con `:batch` y no finitos; un `pricing` no numérico invalida toda la respuesta (`sources/openrouter-prices.ts:28-68`) → `sources/openrouter_prices` · BT sources/prices «the catalog drops batch variants and rejects another payload», SRC
- [x] Caché `$NF_HOME/openrouter-models.json` `{fetched_at, models:{id:{input,output}}}` + `\n`, vía `.tmp` + rename (`sources/openrouter-prices.ts:46-48,84-89`) → `sources/openrouter_prices` · BT sources/prices «the catalog is fetched when missing…»; `.tmp` y cambio de nombre, leído en `sources/files`
- [x] Caché ilegible o malformada = ausente (`sources/openrouter-prices.ts:72-82`) → `sources/openrouter_prices` · SRC (15 cachés rotas)
- [x] `NF_OFFLINE` no vacío = solo caché; con caché vieja no avisa (`cli/prices.ts:6`, `sources/openrouter-prices.ts:132-139`) → `cli/prices`, `sources/openrouter_prices` · SRC, CLI, BT sources/prices «…never offline»
- [x] `openrouter prices unavailable: <file> not cached and NF_OFFLINE is set`; `openrouter prices unavailable: …`; `openrouter prices stale (<fetched_at>): …` (`sources/openrouter-prices.ts:135-152`) → `sources/openrouter_prices` · SRC, CLI, BT sources/prices «a failed refresh keeps the old catalog and says so»
- [x] `price_catalog_unavailable` `OpenRouter catalog: HTTP N|<error>`; `bad_price_catalog` `<url>: not the models JSON nf expects` (`sources/openrouter-prices.ts:50-60,91-104`) → `sources/openrouter_prices`, `sources/openrouter_fetch` · BT sources/prices «the catalog drops batch variants and rejects another payload», «a failed refresh…», SRC
- [x] `board` y `serve` usan solo precios cacheados (`cli/prices.ts:40`) → `usage/prices` · DATA «/api/board» y SRV (sin caché ni red), CMD «board: the page of every kind of task»; leído: solo `sync` y `policy` piden el catálogo

### 2.7 Scheduler y estado
- [x] Single-flight: una petición durante una pasada se une y recibe el mismo resultado (`usage/sync-scheduler.ts:91-123`) → `usage/scheduler` · BT usage/scheduler «two requests share one pass»
- [x] Sin fuentes: `skipped` `no T3 or Pi usage source is readable`; disponible si existe la BD de T3 **o** la raíz de Pi (`usage/sync-scheduler.ts:27,55-57,92-96,187-189`) → `usage/scheduler` · BT usage/scheduler «without a source a pass is skipped quietly…», SRV «sources: T3 only», «sources: Pi only»
- [x] Primera pasada inmediata y luego espaciada desde el final (`Schedule.spaced`); null = apagado (`usage/sync-scheduler.ts:133-136`) → `usage/scheduler` · BT usage/scheduler «the interval repeats, and a slow pass holds off the next one»
- [x] Watcher cada 10 000 ms sobre `latestAttemptEnd`; línea base al arrancar; sincroniza si cambia (`usage/sync-scheduler.ts:25,125-145`) → `usage/scheduler` · BT usage/scheduler «an attempt that ends starts one pass, and an unchanged store none», «the newest end of an attempt…»
- [x] Nunca lanza: `ok|failed|skipped` con `at`; interrupción libera el in-flight (`usage/sync-scheduler.ts:64-77,114-121`) → `usage/scheduler` · BT usage/scheduler «a pass that fails answers with its message, and stays as the last one»
- [x] Los precios se releen en cada pasada (`usage/sync-scheduler.ts:161-186`) → `usage/scheduler`, `usage/prices` · BT usage/scheduler «every pass reads the prices again»
- [x] `SyncView {lastRunAt = máximo last_run_at, running, error, skipped}` (`usage/sync-status.ts:18-37`) → `usage/sync_status` · DATA «/api/board», BT contracts/samples

## 3. Estadísticas y telemetría

### 3.1 `nf stats`
- [x] `costSummary`: suma de costes conocidos, null si ninguno; calidad `unknown` si nada tiene precio, `estimated` si alguno es estimado o desconocido, si no `reported`; contadores; `toFixed(12)` (`usage/usage-stats.ts:53-80`) → `usage/cost` · USE, CLI
- [x] `tokenSum`: null si ninguna fila conoce el campo (`usage/usage-stats.ts:83`) → `usage/cost` · USE, CLI
- [x] `priceSources`: únicos y ordenados de filas con precio (`usage/usage-stats.ts:93`) → `usage/cost` · USE, CLI
- [x] Totales: columnas de tokens excluyen `t3:sub:`; `aggregate {events, input, output}` aparte; coste y eventos sobre todo; `subagent_events` (`usage/usage-stats.ts:100-118`) → `usage/stats`, `usage/cost` · USE, CLI, BT usage/sync «the stats of what was synced»
- [x] Clave de grupo: task/attempt → key o bucket; model `(unknown)`; profile `(no profile)` o bucket; month `ts.slice(0,7)` (`usage/usage-stats.ts:120-130`) → `usage/stats` · USE, CLI
- [x] Orden: normales, coordination, unattributed; dentro `localeCompare` (`usage/usage-stats.ts:132,282-286`) → `usage/stats` · USE, BT domain/js_semantics «localeCompare orders like Node's root collation»; idioma de la máquina: hueco 15
- [x] Alias de modelo fusionan filas; modelos solo con spawns tienen fila vacía (`usage/usage-stats.ts:233-258`) → `usage/stats` · USE, BT usage/stats «one row per model joins route-prefixed spawns with bare token rows»
- [x] Suma de spawns por fila y total (`usage/usage-stats.ts:260-270,294`) → `usage/stats` · USE
- [x] Tiempo de pared solo `--by task` y con exactamente una tarea en la fila (`usage/usage-stats.ts:185-193`) → `usage/stats`, `usage/wall_time` · USE, BT usage/stats «wall time, and the part spent on blocked routes…»
- [x] `invalid group 'x' (one of …)`; `no_project` `stats need a project or --all-projects` (`usage/usage-stats.ts:202,215`) → `usage/stats` · USE, LIN, BT usage/stats
- [x] `taskUsage`: intentos con filas propias, subagentes por kind/model con uso del hijo, `cost_to_acceptance` = coste total, `done` (`usage/usage-stats.ts:330-374`) → `usage/stats` · USE, DATA «/api/task», CLI (`task show`)
- [x] SQL base de eventos con `COALESCE` de intento propio y padre (`persistence/usage-queries.persistence.ts:315-351`) → `store/usage_queries` · USE, BT store/usage «the stats read tasks, attempts, repairs and decisions of their scope»
- [x] Ámbito proyecto: intentos propios, padres y coordinación de sus hilos (`persistence/usage-queries.persistence.ts:333-344`) → `store/usage_queries` · USE
- [x] SQL de spawns por intento, modelo, estrategia, contexto y coordinador (`persistence/subagent.persistence.ts:183-306`) → `store/subagent`, `store/usage_queries` · USE, CLI

### 3.2 Tiempo de pared
- [x] `wall_ms` = max(último fin o ahora, aceptación) − min(inicio) (`usage/route-block-time.ts:127-156`) → `usage/wall_time` · USE, BT usage/stats «wall time, and the part spent on blocked routes…»
- [x] Sin spans válidos o fin < inicio → todo null (`UNKNOWN_WALL_TIME`) (`usage/route-block-time.ts:25,140,145`) → `usage/wall_time` · USE
- [x] Algún intento sin ruta → `blocked_on_route_ms` y `wall_ms_excluding_blocks` null, nunca 0 (`usage/route-block-time.ts:146-148`) → `usage/wall_time` · USE, BT usage/stats «wall time, and the part spent on blocked routes…»
- [x] Bloqueado = unión de bloqueos de las rutas usadas (provider + modelo canónico) recortada a la ventana (`usage/route-block-time.ts:73-120`) → `usage/wall_time` · USE, BT usage/stats «wall time, and the part spent on blocked routes…»
- [x] Rutas = fallbacks + modelo pedido + modelo ejecutado; fallback malformado se omite (`usage/route-block-time.ts:36-71`) → `usage/wall_time` · USE
- [x] Aceptación = `MAX(created_at)` con `to_status = 'done'` (`persistence/usage-queries.persistence.ts:304-313`) → `store/usage_queries` · USE

### 3.3 Comparaciones
- [x] Estrategia: `first_pass_rate` = first_pass / n, null si n = 0; coste solo de tareas `done`; orden STRATEGIES, null, coordination (`usage/usage-comparisons.ts:84-134`) → `usage/comparisons` · USE, WRK (strategy), CLI
- [x] Fila de coordinación solo con hilos y (costes o spawns); nunca con `--all-projects` (`usage/usage-comparisons.ts:61-77`) → `usage/comparisons` · USE, CLI
- [x] Contexto: tareas `COUNT(DISTINCT)` (una tarea puede salir en varias filas), orden CONTEXT_MODES (`usage/usage-comparisons.ts:142-187`, `persistence/usage-queries.persistence.ts:183-224`) → `usage/comparisons` · USE, WRK (context), CLI
- [x] Coordinador: tareas, aceptadas, repairs, `human_interventions`, coste de coordinación y de workers (`usage/usage-comparisons.ts:297-399`, `persistence/coordinators.persistence.ts:209-281`) → `usage/coordinator_stats` · USE, WRK (coordinators), CLI
- [x] `cost_per_accepted` = conocido(coord + worker) / aceptadas, `toFixed(12)`; null si 0 aceptadas o ningún coste conocido (`usage/usage-comparisons.ts:253-264`) → `usage/coordinator_stats` · USE, CLI
- [x] Desglose por perfil con coordinación vacía; nulls al final, `localeCompare` (`usage/usage-comparisons.ts:236,382-388`) → `usage/coordinator_stats` · USE, CLI
- [x] Review: última decisión por `MAX(id)`; indecodificable → `no_decision`; repairs/n/first_pass/rate por rama (`usage/review-stats.ts:24-132`, `persistence/usage-queries.persistence.ts:242-277`) → `usage/review_stats` · USE, BT usage/stats «each task's latest decision counts once under its rule…»
- [x] Orden de reglas: REVIEW_RULE, desconocidas alfabéticas, `no_decision` al final (`usage/review-stats.ts:31-38,129`) → `usage/review_stats` · USE, BT usage/stats «each task's latest decision counts once under its rule…»

### 3.4 Telemetría del board
- [x] Eventos aceptados = de tareas `done`; base/repair según `attempt_repair_of` (`usage/telemetry.ts:54-100`) → `usage/telemetry` · USE, BT usage/telemetry «the totals are the ones of the stats…»
- [x] Mediana de las sumas de coste por tarea; `costPerAcceptedTask` = coste / nº done (`usage/telemetry.ts:54-100`) → `usage/telemetry_metrics` · USE, DATA «/api/board»
- [x] Repairs = intentos repair distintos con eventos; `firstPass {accepted, total}` (`usage/telemetry.ts:54-100`) → `usage/telemetry` · USE, BT usage/telemetry
- [x] Totales excluyen coordinación; bloque `coordination {cost, tokens, spawns}` aparte (`usage/telemetry.ts:189-210`) → `usage/telemetry` · USE, BT usage/telemetry «the coordinator is its own entity and stays out of the tasks' totals»
- [x] Rango = min/max `ts`; si no hay, `at`; si no, epoch 0 (`usage/telemetry.ts:212-217`) → `usage/telemetry` · USE (con filas, sin filas y sin hora)
- [x] `unpriced {events, tokens}` (`usage/telemetry.ts:218,231`) → `usage/telemetry` · USE, DATA «/api/board»
- [x] Filas agrupadas; coordinador desde `attempt.coordinator_model`; fila COORDINATION con color null (`usage/telemetry.ts:248-367`) → `usage/telemetry` · USE, BT usage/telemetry «the coordinator is its own entity…»
- [x] Orden: rango de estrategia, coste desc (null al final), etiqueta por unidades de código (`usage/telemetry.ts:373-384`) → `usage/telemetry` · USE
- [x] Share null para coordinación (`usage/telemetry.ts:386-395`) → `usage/telemetry` · USE
- [x] Etiquetas `none`, `(no profile)`, `(unknown)`, `(no strategy)`, `KEY · title` (`usage/telemetry-labels.ts:2-5`) → `usage/telemetry_inputs` · USE, BT usage/telemetry «a project without usage is unknown, and tasks and profiles carry their names»
- [x] `costQuantity`: reported → `measured`/`pi`; si no → `estimated`/`litellm` **siempre**, aunque el precio venga de otra capa (`usage/telemetry-metrics.ts:24`) → `usage/telemetry_metrics` · USE, DATA «/api/board»
- [x] Tokens `measured` sin agregados (`usage/telemetry-metrics.ts:54-87`) → `usage/telemetry_metrics` · USE
- [x] `cacheShare` = cacheRead / (input + cacheRead + cacheWrite), `toFixed(12)`; null si ≤ 0 (`usage/telemetry-metrics.ts:89`) → `usage/telemetry_metrics` · USE, BT usage/telemetry
- [x] `cacheSavings` = Σ (tarifa input − cache_read) · tokens; cuenta eventos/tokens sin precio (`usage/telemetry-metrics.ts:100-126`) → `usage/telemetry_metrics` · USE
- [x] Mediana, `perAccepted` y share como `derived` (`usage/telemetry-metrics.ts:129-146`) → `usage/telemetry_metrics` · USE, DATA «/api/board»
- [x] Caché por contexto en orden fresh, reuse, fork, compact; se omite sin intentos ni eventos; `attempts {newWork, repair}` (`usage/telemetry-cache.ts:22-90`) → `usage/telemetry_cache` · USE, BT usage/telemetry «contexts and models carry the cache totals of the stats, and the days add up»
- [x] Caché por modelo: cacheRead desc (null = −1), luego id (`usage/telemetry-cache.ts:93-118`) → `usage/telemetry_cache` · USE, BT usage/telemetry «contexts and models carry…»
- [x] Serie diaria por día UTC `ts.slice(0,10)`: workers / coordination (`usage/telemetry-cache.ts:121-142`) → `usage/telemetry_cache` · USE, BT usage/telemetry «…the days add up»
- [x] Color FNV-1a 32 bits sobre unidades UTF-16 (`Math.imul`, `>>> 0`), `% TELEMETRY_COLORS + 1`; si caben en la paleta, numeración ordenada (`domain/telemetry.ts:4-31`) → `domain/telemetry` · BT domain/telemetry «an id keeps its hashed colour», «the entities of a view get colours», USE

## 4. Policy

### 4.1 YAML y validación
- [x] `$NF_HOME/policy.yaml` (`policy/policy-file.ts:19`) → `sources/policy_file` · POL (`home`), CLI
- [x] Lectura con `yaml.parse` simple (`policy/policy-file.ts:172`); error `yaml: <primera línea>` (`policy/policy-file.ts:167`) → `sources/yaml_value`, `sources/policy_file` · POL (`parse`), CMD «policy written by hand: show»; con YAML roto cambia el detalle del analizador (hueco 49)
- [x] `invalid policy <src>:\n  <issue>\n  …` (`policy/policy-file.ts:23-27`) → `sources/policy_file` · POL (`parse`), TS policy
- [x] Si falla el decode completo se valida por secciones; `<key>: Missing key`; `prices` y `limits` no están en la lista y usan los issues globales (`policy/policy-file.ts:29-69,179-192`) → `sources/policy_file` · POL (`parse`), BT sources/policy «one line per offending path, and each rule the shape cannot express»
- [x] Formato de ruta `a.b[0].c: message`; segmento numérico → `[n]`, también en claves de mapa numéricas (`domain/schema-errors.ts:6-16`) → `contracts/schema` · POL (`parse`), BT contracts/issues
- [x] `profiles: must define at least one profile`; `profiles.X: must list at least one candidate` (`policy/policy-file.ts:81-157`) → `sources/policy_file` · POL (`parse`), BT sources/policy
- [x] `profiles.X[i]` o `profiles.X.candidates[i]: duplicate route k` (`policy/policy-file.ts:81-157`) → `sources/policy_file` · POL (`parse`), BT sources/policy
- [x] `profiles.X.max_input_per_m|max_output_per_m: must be a price above 0, got v`; `profiles.X.models[i]: must not be empty` (`policy/policy-file.ts:81-157`) → `sources/policy_file` · POL (`parse`)
- [x] `disabled[i]: expected provider:model, got 'x'` (`policy/policy-file.ts:81-157`) → `sources/policy_file` · POL (`parse`), BT sources/policy
- [x] `review_gate.sample_rate: must be between 0 and 1, got v` / `required when review_gate.default is sample` (`policy/policy-file.ts:81-157`) → `sources/policy_file` · POL (`parse`), BT sources/policy
- [x] `review_gate.always_when.diff_lines_over|never_when.diff_lines_under: must be 0 or more, got v` (`policy/policy-file.ts:81-157`) → `sources/policy_file` · POL (`parse`)
- [x] `review_gate.ignore_paths|note_paths|always_when.paths[i]: must not be empty` (`policy/policy-file.ts:81-157`) → `sources/policy_file` · POL (`parse`), BT sources/policy
- [x] `limits.max_writers|max_reviews: must be a cap of at least 1, got v`; `limits.per_route['k']: expected provider:model, got 'k'` / `must be a cap of at least 1, got v` (`policy/policy-file.ts:81-157`) → `sources/policy_file` · POL (`parse`), BT sources/policy, TS limits
- [x] Perfil como lista simple se normaliza a `{candidates}` (`policy/policy-file.ts:160`) → `sources/policy_file` · POL (`parse`), CMD «policy written by hand: show»
- [x] Esquema completo: `version` 1, `max_repair_cycles` y `reasoning_escalations` enteros, minutos ≥ 1, opciones string/boolean/finito (`contracts/policy.ts:1-184`) → `contracts/policy` · POL (`parse`), BT contracts/issues
- [x] `no_policy` `<file> not found; run 'nf policy propose --init' to create it from the catalog` (`policy/policy-file.ts:202`) → `sources/policy_file` · POL, USE, BT sources/policy «a missing policy names the command that creates it…»
- [x] `no_template` `policy template F cannot be read` / `policy template F is missing from this nf checkout` (`policy/policy-file.ts:221,238`) → `sources/policy_file` · USE, BT sources/policy
- [x] `ensurePolicyFile`: mkdir + copia byte a byte (`policy/policy-file.ts:229-245`) → `sources/policy_file` · USE, TS policy
- [x] `parseRouteRef`: divide en el primer `:`, ambas partes no vacías; `routeKey` `provider:model` (`contracts/policy.ts:232-243`) → `domain/policy` · BT domain/policy «the routes a policy lists», POL (`parse`)
- [x] Rasgos YAML de la plantilla: comentarios de cabecera y de fin de línea, mapas de bloque, candidatos `- { provider: pi, … }`, `[ review ]` con espacios, `[]`, `{}`; **sin** anclas, alias, tags, multidocumento ni escalares de bloque (`skills/nf-meta/references/policy.example.yaml:1`) → `sources/yaml_value`, `sources/yaml_spans` · POL (parte de la plantilla real), BT sources/policy «apply edits the lists in place…»
- [x] Plantilla en `defaultSkillsDir()/nf-meta/references/policy.example.yaml` (`cli/commands/policy.ts:36`) → `sources/skills`, `sources/policy_file` · TS policy, USE; la plantilla sale de `skills/`, junto al ejecutable (hueco 16)

### 4.2 Traits
- [x] `model-traits.yaml` junto al fuente y copiado en dist: version 1, perfiles `[bounded, reasoning, lookup, review, frontier]`, limit 6, 15 entradas (`policy/model-traits.ts:42`, `policy/model-traits.yaml:9-13`) → `sources/model_traits` · SRC (`traits`, con el fichero real)
- [x] Entrada `{pattern, family, openrouter?, reasoning, reasoning_options, context_window, profiles{rank, options?, max?}}` (`policy/model-traits.yaml:16-25`) → `sources/model_traits` · SRC (`traits`)
- [x] Glob `*`→`.*`, anclado, sin mayúsculas, gana la primera (`policy/model-traits.ts:73-82`) → `sources/model_traits` · BT sources/prices «a wildcard stands for any run of characters», SRC, POL (`plan`)
- [x] `profiles: duplicate profile name`; `limit: must be 1 or more`; `models[i].pattern: must not be empty`; `models[i].openrouter: must not name a batch variant` (`policy/model-traits.ts:51-71`) → `sources/model_traits` · SRC (`traits`), BT sources/prices «a traits table names what is wrong with it»
- [x] `models[i].profiles.N: not a declared profile`; `….rank: must be 1 or more`; `models[i].profiles.N: option 'x' is not in reasoning_options` (`policy/model-traits.ts:51-71`) → `sources/model_traits` · SRC (`traits`)
- [x] `invalid_traits` `invalid model traits <file>:\n  …`; `file cannot be read`; `yaml: <mensaje completo>` (a diferencia de policy, no solo la primera línea) (`policy/model-traits.ts:85-103`) → `sources/model_traits` · SRC (`traits`), BT sources/prices; con YAML roto cambia el detalle del analizador (hueco 49)

### 4.3 Ranking y plan
- [x] `compareText` por unidades de código (`policy/policy-ranking.ts:8`) → `sources/policy_ranking` · POL (`plan`), BT domain/js_semantics «sort orders by UTF-16 units»
- [x] Precio `$a/$b per M (source)`, `toFixed(4)` sin ceros finales; `price unknown`; puntuación entrada + salida o ∞ (`policy/policy-ranking.ts:15,30`) → `sources/policy_ranking` · POL (`plan`), USE
- [x] `over cap > max input $x/M, max output $y/M`; `price unknown > capped profile needs a models allow-list` (`policy/policy-ranking.ts:49-63`) → `sources/policy_ranking` · POL (`plan`), BT sources/policy «a capped profile refuses dearer models and those without a price»
- [x] Solo providers habilitados que ejecutan hijos (`policy/policy-ranking.ts:87`) → `sources/policy_ranking` · POL (`plan`)
- [x] Opciones filtradas por valores del catálogo con igualdad estricta (`policy/policy-ranking.ts:108`) → `sources/policy_ranking` · POL (`plan`)
- [x] `rank N · family · price`; `unclassified in model traits · …`; `no <profile> rank in model traits · …` (`policy/policy-ranking.ts:126`) → `sources/policy_ranking` · POL (`plan`), BT sources/policy
- [x] Ausencia de provider o hueco de catálogo (`policy/policy-ranking.ts:138-147`) → `sources/policy_ranking` · POL (`plan`), BT sources/policy «a candidate without its provider is removed…»
- [x] Orden rank, precio, family, provider, model; UNRANKED = `MAX_SAFE_INTEGER` (`policy/policy-ranking.ts:156`) → `sources/policy_ranking` · POL (`plan`)
- [x] Acciones `add/keep/reorder/remove/unavailable/over_cap` (`policy/policy-plan.ts:20`) → `sources/policy_plan` · POL (`plan`)
- [x] Existentes: `already disabled in policy`; pinned → keep `pinned · info · cap · broken: reason`; provider ausente → remove; hueco → unavailable + `disabled_add`; tope → over_cap (`policy/policy-plan.ts:90-133`) → `sources/policy_plan` · POL (`plan`), BT sources/policy «a candidate without its provider is removed, unless it is pinned or the last»
- [x] Altas: omite disabled, existentes, bloqueadas, sin fit y fuera de `models` (`policy/policy-plan.ts:147-184`) → `sources/policy_plan` · POL (`plan`), BT usage/policy «a proposal is written beside the policy and leaves out a blocked route»
- [x] Conserva orden (`policy/policy-plan.ts:198`); `--reorder` añade ` · moved from a to b` (`policy/policy-plan.ts:214-255`) → `sources/policy_plan` · POL (`plan`, con y sin `--reorder`), BT sources/policy «a proposal keeps the user's order…»
- [x] Capacidad = limit − escritos; si se quitarían todos → unavailable + disable (`policy/policy-plan.ts:262-269`) → `sources/policy_plan` · POL (`plan`)
- [x] Rechazos en orden: `disabled in policy`, `excluded by --exclude`, `route blocked (R, no reset|until X)`, `provider 'x' not in E catalog`, `provider 'x' disabled in E catalog`, `provider 'x' cannot run child tasks`, `model not in E catalog`, `option|max_options 'x' not offered`, `option 'x' value <JSON> not accepted`, `cap · price` (`domain/policy.ts:203-267`) → `domain/policy` · BT domain/policy «candidates are refused with the TS reasons», USE
- [x] Drift (`domain/policy.ts:290-308`); edad `just now|Nm ago|Nh ago (<48)|Nd ago|unknown` (`domain/policy.ts:311`); stale > 24 h o ilegible (`domain/policy.ts:327`) → `domain/policy` · BT domain/policy «drift tells missing routes…», «ages are compact», «a catalog goes stale after a day»
- [x] `probeDue`: solo quota con `probe_after` ≤ ahora (`domain/policy.ts:188`) → `domain/policy` · BT usage/route_block «a probe that fails opens the next window…», USE

### 4.4 Propuesta y diff
- [x] Propuesta versión 2 en `$NF_HOME/policy.proposal.json`, `JSON.stringify(…, null, 2) + "\n"`, no atómica (`policy/policy-ops.ts:399-407`) → `sources/policy_proposal`, `usage/policy_ops` · USE, CMD «policy held: apply», BT usage/policy «a proposal is written beside the policy…»
- [x] `policy_hash` = SHA-256 hex del texto decodificado UTF-8; null sin fichero (`policy/policy-proposal.ts:74`) → `sources/policy_file` · POL, CMD «policy with a byte order mark: propose», «policy held: apply»
- [x] `candidateData` = JSON `[provider, model, options ?? null, max_options ?? null, pinned === true]`; importa el orden de claves (`policy/policy-proposal.ts:79`) → `sources/policy_proposal` · POL (`plan`, `apply`), BT sources/policy
- [x] Acción de perfil `create/update/unchanged` (`policy/policy-proposal.ts:88`); orden traits y luego el resto (`policy/policy-proposal.ts:117`); perfil sin candidatos se omite (`policy/policy-proposal.ts:152`) → `sources/policy_proposal` · POL (`plan`)
- [x] `summary.over_cap` = candidatos + altas rechazadas (`policy/policy-proposal.ts:176`) → `sources/policy_proposal` · POL (`plan`), BT sources/policy «a capped profile refuses dearer models…»
- [x] `no model traits entry · add one to packages/core/src/policy/model-traits.yaml`, ordenado (`policy/policy-proposal.ts:167-174`) → `sources/policy_proposal` · POL (`plan`), USE
- [x] Diff: `policy proposal · <file> · catalog <env>`, `<profile> · <action>`, marcas `+ = ~ - ! x`, `  <mark> <provider> <model> (opt=val,…)  <reason>` (`cli/format.ts:296-342`) → `cli/policy_text` · TS policy, CMD «policy written by hand: propose», CLI
- [x] `over cap · never added to that profile`; `unclassified · never added automatically; add a model traits entry to rank them`; `disabled add: …` (`cli/format.ts:296-342`) → `cli/policy_text` · BT cli/format, CLI, CMD «policy held: propose»
- [x] Resumen `N profiles · N add · N reorder · N remove · N unavailable · N over cap · N disabled` / `no changes`; `saved F · review the diff, then run nf policy apply` / `saved F · nothing to apply` (`cli/format.ts:296-342`) → `cli/policy_text` · TS policy, BT cli/format, CMD «policy written by hand: propose»
- [x] `applied F · … · backup B|created` (`cli/format.ts:344`) → `cli/policy_text` · TS policy, CMD «policy held: apply once it is free»
- [x] Resto de textos: candidato 229, policy 236, limits 245, reglas 260, check 274, status 288 (exit 3 si no ok), resolve 353, bloqueos 384-408 (`cli/format.ts:229-408`) → `cli/policy_text`, `cli/route_text` · CLI, BT cli/format, TS policy, route

### 4.5 Apply
- [x] `invalid_proposal` `invalid proposal <src>:\n  not valid JSON|issues` (`policy/policy-apply.ts:106-188`) → `sources/policy_apply` · POL (`apply`), BT sources/policy «apply refuses a proposal that is broken, foreign, stale…»
- [x] `foreign_proposal` `proposal S targets A, not B`, igualdad de `resolve` sensible a mayúsculas (`policy/policy-apply.ts:106-188`) → `sources/policy_apply` · POL (`apply`), BT sources/policy
- [x] `policy_stale` `<file> changed since the proposal was made; run 'nf policy propose' again` (`policy/policy-apply.ts:106-188`) → `sources/policy_apply` · POL (`apply`), TS policy
- [x] `disabled_add: expected provider:model, got 'x'` dentro de `invalid_proposal` (`policy/policy-apply.ts:160-165`) → `sources/policy_apply` · POL (`apply`)
- [x] `pinned_conflict` `proposal would change the pinned candidate P[i] (k) in F; unpin it or edit the policy by hand` (`policy/policy-apply.ts:79`) → `sources/policy_apply` · POL (`apply`), BT sources/policy «…against a pinned candidate»
- [x] Escritura sobre `parseDocument` (conserva comentarios, claves desconocidas y líneas en blanco); primer error → `yaml: …` (`policy/policy-apply.ts:150`) → `sources/policy_edit`, `sources/yaml_spans` · POL (`apply`), BT sources/policy «apply edits the lists in place and keeps the rest of the text»; Blood deja los comentarios en su línea y la de TypeScript los mueve (hueco 9)
- [x] Solo reemplaza la secuencia de candidatos de perfiles cambiados; cada candidato en flow map, claves provider, model, options, max_options, pinned (`policy/policy-apply.ts:25-66`) → `sources/policy_edit` · POL (`apply`), CMD «policy held: apply once it is free»
- [x] Solo traslada `comment/commentBefore/spaceBefore` de la secuencia: **se pierden los comentarios de cada candidato** (`policy/policy-apply.ts:44-50`) → `sources/policy_edit` · POL (`apply`), BT sources/policy «lists are replaced in every style, with the comments YAML gives to the list»
- [x] Solo si hay `disabled_add`: `disabled` se reemplaza por lista fusionada simple (pierde estilo flow y comentarios) (`policy/policy-apply.ts:166-170`) → `sources/policy_edit` · POL (`apply`), CMD «policy held: apply once it is free»
- [x] `toString({ lineWidth: 0 })`: sin plegado de líneas (`policy/policy-apply.ts:172`); se revalida antes de escribir (`policy/policy-apply.ts:172-175`) → `sources/policy_edit`, `sources/policy_apply` · POL (`apply`: el texto es el mismo salvo blancos, hueco 9); la revalidación, leída
- [x] Backup `policy.yaml.bak-<YYYYMMDDTHHMMSSZ>`, colisión `-2`, `-3`; copyFile (`policy/policy-apply.ts:84`) → `sources/policy_apply` · POL (`apply`), CMD «policy held: apply once it is free» (segunda copia en el mismo segundo), TS policy
- [x] Escritura `.tmp` + rename, sin permisos explícitos; sin fichero previo la base es la plantilla (`policy/policy-apply.ts:175-180`) → `sources/policy_apply`, `sources/files` · CMD «policy held: apply» (quedan la copia y el `.tmp`, como en la TS), POL (`apply` sin fichero previo)

### 4.6 Operaciones
- [x] `check` carga la policy antes de fusionar el catálogo (`policy/policy-ops.ts:74`); `status` ok/stale/never (`policy/policy-ops.ts:107`) → `usage/policy_ops` · USE, BT usage/policy «a check merges the catalog of its environment…», «only a recent check of this machine makes the status fresh»
- [x] `delegateTarget {providerInstanceId, model, options:[{id, value}], environmentId solo si no es local}` (`policy/policy-ops.ts:143`) → `usage/policy_ops` · USE, CLI (`policy resolve --json`)
- [x] `unknown_profile` `profile 'p' is not in the policy (a|b)` (`policy/policy-ops.ts:172`) → `usage/policy_ops` · USE, BT usage/policy «a resolution refuses what it cannot answer»
- [x] `approval_required` `profile 'p' needs the user's approval: ask the user, then rerun 'nf policy resolve p --approved'` (`policy/policy-ops.ts:177`) → `usage/policy_ops` · USE, BT usage/policy «a cap skips the dearer model, and a guarded profile waits for the user»
- [x] `no_catalog` `no cached catalog for 'E'; run orchestrator_capabilities and pipe it to 'nf policy check --env E'` (`policy/policy-ops.ts:183`) → `usage/policy_ops` · USE, CLI
- [x] `--exclude takes provider:model, got 'x'` (`policy/policy-ops.ts:191`) → `usage/policy_ops` · LIN, CLI, BT usage/policy
- [x] Perfil del intento: explícito → en review kind y luego tarea; si no, tarea y luego kind (`policy/policy-ops.ts:257-269`) → `usage/policy_ops` · USE, BT usage/policy «an attempt takes its route from its own profile, its task's or its kind's»
- [x] `this machine has no policy`, `no --profile and the task has none`, `every route of profile 'p' is blocked, disabled, over its price cap or absent from the catalog` y formas cortas (`policy/policy-ops.ts:272-283`) → `usage/policy_ops` · USE, TS attempt-route
- [x] `policy_exists` `<file> already exists; run 'nf policy propose' to review the diff instead`; `--init` no deja propuesta ni backup (`policy/policy-ops.ts:434`) → `usage/policy_ops` · USE, TS policy, BT usage/policy «a machine without a policy gets one from the template, once»
- [x] CLI: `no_proposal` `<file> not found; run 'nf policy propose' first (or pass --file)`; `no eligible candidate for profile 'p' (tried …)`; `bad_catalog` `<file> cannot be read`; stdin ausente (`cli/commands/policy.ts:65-199`) → `cli/commands/policy` · CLI, LIN, CMD «policy written by hand: resolve»

### 4.7 Bloqueos de ruta y reset de cuota
- [x] Defaults 60 min bloqueo / 45 min probe; policy ilegible → defaults (`policy/route-block.ts:23-27`) → `usage/route_block` · USE, BT usage/route_block «without a usable reset the policy says how long the block lasts»
- [x] Bloqueo automático en failed + quota; `ends_at` = reset o ahora + bloqueo; `probe_after` = max(bloqueo + probe, reset), solo para quota (`policy/route-block.ts:38,62-104`) → `usage/route_block` · USE, BT usage/route_block «a quota failure blocks the route until the reset its provider names»
- [x] `no active block on R; only a blocked route can be probed`; `R is blocked as X, not quota; only a quota block can be probed`; ok elimina, fallo reabre la ventana (`policy/route-block.ts:116-159`) → `usage/route_block` · USE, BT usage/route_block «only a route blocked for quota can be probed», TS route
- [x] Un bloqueo auto no pisa uno manual abierto (devuelve null); uno nuevo cierra los abiertos (`persistence/policy.persistence.ts:94-131`) → `store/policy` · USE, BT store/policy «a manual block stands over an automatic one…»
- [x] Listados con orden fijo y clave del intento; quitar cierra (`ends_at = at`), no borra (`persistence/policy.persistence.ts:134-184`) → `store/policy` · USE, TS route
- [x] `route_probes` y `setRouteBlockProbeAfter` (`persistence/policy.persistence.ts:187-226`); textos de `nf route` (`cli/commands/route.ts:29-71`) → `store/policy`, `cli/route_text` · USE, TS route, CLI
- [x] Patrones de detección de cuota (`domain/quota-reset.ts:4-20`); vendor = prefijo del modelo o provider (`domain/quota-reset.ts:23`); tope 35 días (`domain/quota-reset.ts:38`) → `domain/quota_reset` · BT domain/quota_reset «quota failures are told from throttling», «the vendor of a route», «provider resets are read like the TS»
- [x] z.ai: hora sin zona = UTC+8; zonas declaradas con horas ≤ 14 (`domain/quota-reset.ts:41-94`) → `domain/quota_reset` · BT domain/quota_reset «provider resets are read like the TS», «a stated zone keeps its offset»
- [x] ISO y duraciones con unidades (`domain/quota-reset.ts:97-137`); un instante declarado gana a una duración (`domain/quota-reset.ts:143`) → `domain/quota_reset` · BT domain/quota_reset «provider resets are read like the TS»
- [x] Reglas zai (`zai|z-ai|zhipu` o código 1308) y openai (`openai|openai-codex|codex`) (`domain/quota-reset.ts:162`); primer instante futuro (`domain/quota-reset.ts:176`); caída a la siguiente regla (`domain/quota-reset.ts:190-207`) → `domain/quota_reset` · BT domain/quota_reset «provider resets are read like the TS», USE

### 4.8 Review gate
- [x] Lockfiles, directorios de build y extensiones de módulo ignorados (`domain/review-gate.ts:25-42`) → `domain/review_gate` · BT domain/review_gate «paths are told apart», WRK (review-decision)
- [x] Muestra: primeros 32 bits de SHA-256 de la clave con trim y mayúsculas / 2^32 < `sample_rate` (`domain/review-gate.ts:138`) → `domain/review_gate` · BT domain/review_gate «the sample bucket of a key»
- [x] Regex de especificadores de registro para `manifest_changed: non_registry` (`domain/review-gate.ts:144-152`) → `domain/review_gate` · BT domain/review_gate «manifest changes beyond the registry name their fields»
- [x] Orden always → never → default (`domain/review-gate.ts:361`); textos de razón (`domain/review-gate.ts:227-359`); colisiones por `localeCompare` (`domain/review-gate.ts:128`) → `domain/review_gate` · BT domain/review_gate «always_when applies its rules in order», «never_when and the default come after», «files that answer one specifier collide»
- [x] `lockfile_changed: true|created_too`; `manifest_changed: any|non_registry`; forma de `ReviewDecision` (`contracts/policy.ts:60-156`) → `domain/review_gate`, `contracts/policy` · POL (`parse`), BT domain/review_gate, TS review

## 5. Git

### 5.1 Ejecutor
- [x] Prefijo `git --no-optional-locks -c core.quotepath=false -c core.fsmonitor=false -c color.ui=never -c log.showSignature=false -c diff.noprefix=false -c diff.mnemonicPrefix=false -c diff.relative=false <args>` (`git/git-read.ts:10-26`) → `sources/git_read` · SRV «git: …» (`fake-git.cs` anota cada orden entera)
- [x] Env: `GIT_OPTIONAL_LOCKS=0 GIT_TERMINAL_PROMPT=0 GIT_PAGER=cat PAGER=cat LC_ALL=C`; borra `GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`, `GIT_COMMON_DIR` (`git/git-read.ts:28-41`) → `sources/git_read` · SRV «git: …» (`fake-git.cs` anota también el entorno)
- [x] Timeout 30 000 ms; máximo 64 MiB: al pasarse mata, corta y **da éxito** (`git/git-read.ts:43-44`) → `sources/git_read` · SRV «git: …» (un git de más de 30 s y otro de 80 MiB)
- [x] stderr ≤ 4096; `git_failed` `git <args> failed in <cwd>: <primera línea stderr | exit N>`; `okCodes` por comando (`git/git-read.ts:58-62,113`) → `sources/git_read` · BT sources/git_read «a failed read names the command, the folder and git's first line», GIT; el límite de 4.096, leído
- [x] `gitText` quita un solo `\n` final (`git/git-read.ts:121`); `gitTextOrNull` vía servicio sustituible `GitTextReads` (`git/git-read.ts:134-140`); `nulFields` (`git/git-read.ts:143`) → `sources/git_read` · BT sources/git_read, GIT; `GitTextReads` es una pieza interna de la TS: aquí lo hace la capacidad `Git`

### 5.2 Ramas
- [x] Formato `%(refname:short)%00%(objectname)%00%(upstream)%00%(upstream:short)%00%(upstream:track,nobracket)%00%(committerdate:iso-strict)%00%(authorname)%00%(HEAD)` (`git/git-branches.ts:16`) → `sources/git_branches` · GIT (`branches`), SRV «git: …»
- [x] `%00%(ahead-behind:<sha>)` con git ≥ 2.41.0 (`git/git-branches.ts:15-21,110`) → `sources/git_branches` · GIT (`branches`, `branches-old`), BT sources/git_parse «knows which git versions have the ahead-behind atom»
- [x] `git --version` cacheado por proceso; un fallo se olvida y se vuelve a preguntar (`git/git-branches.ts:23-32`) → `sources/git_read` · BT sources/git_read «git is asked for its version again after a failure, and once it answers no more»
- [x] `for-each-ref --sort=-committerdate --count=200 <fmt> refs/heads` y `for-each-ref --format=%(refname)%00%(objectname)` (`git/git-branches.ts:109-121`) → `sources/git_branches` · GIT (`branches`), SRV «git: …»
- [x] Alternativa por rama para git viejo, concurrencia 4 (`git/git-branches.ts:141-175`) → `sources/git_branches` · GIT (`branches-old`), BT sources/git_repos «branches read in a batch match the reads one by one»
- [x] Track: `""`→0, `ahead N`, `behind N` (lado ausente 0), otro→null; `gone`→upstream null (`git/git-branches.ts:102-107,130`) → `sources/git_branches` · GIT (`branches`), BT sources/git_repos

### 5.3 Historia
- [x] `validRef`: ≤ 256, sin `-` inicial, sin `..`, rechaza `/[\s:\\?*[\]\p{Cc}]/u` (`git/git-history.ts:26`); SHA 40 o 64 hex (`git/git-history.ts:33`) → `sources/git_history` · BT sources/git_parse «refs that could be options, ranges or paths are refused», GIT
- [x] `rev-parse --verify --quiet --end-of-options <ref>^{commit}` (`git/git-history.ts:41`) → `sources/git_history` · GIT, SRV «git: …»
- [x] `invalid_value` `'x' is not a branch, tag or commit`; `not_found` `'x' is not a commit here` (`git/git-history.ts:41-80`) → `sources/git_history` · GIT, DATA «/api/git»
- [x] Rama por defecto: configurada → `symbolic-ref --quiet refs/remotes/origin/HEAD` → main → master; local y luego `origin/` (`git/git-history.ts:81-105`) → `sources/git_history` · GIT (`info`), BT sources/git_repos
- [x] `rev-list --left-right --count --end-of-options A...B --` (`git/git-history.ts:108`) → `sources/git_history` · GIT (`info`, `compare`)
- [x] `rev-list [--count] [--not --remotes --not] --end-of-options <sha> ^<excl> --` (`git/git-history.ts:123`) → `sources/git_history` · GIT (`info`, `log`), SRV «git: …»
- [x] `log --topo-order --shortstat <FMT> --skip=N --max-count=limit+1 [--branches --remotes --tags] --end-of-options <shas> --` + `rev-list --count …` (`git/git-history.ts:160-208`) → `sources/git_history` · GIT (`log`), SRV «git: …»
- [x] Página 100 por defecto, máx. 500; cursor = nº de commits saltados, `^\d{1,9}$` (`git/git-history.ts:160-208`) → `sources/git_history` · GIT (`log`), DATA «/api/git/log»
- [x] `cursor 'x' is not one this log returned`; `limit must be a whole number from 1 to 500` (`git/git-history.ts:160-208`) → `sources/git_history` · GIT (`log`), DATA «/api/git/log»
- [x] Commit: `log -1 --shortstat …` (`git/git-history.ts:210`); `diff-tree -r --root --no-commit-id <sha>` / `diff-tree -r A B` (`git/git-history.ts:229`) → `sources/git_history` · GIT (`commit`), BT sources/git_repos «the history has pages and a commit shows its change against its first parent»
- [x] `ls-tree -r --name-only -z <sha>` máx. 4 MiB; última ruta descartada si se cortó (`git/git-history.ts:245-252`) → `sources/git_history` · GIT (`commit`), SRV «limits: a tree of 4 MiB»
- [x] Comparación: `merge-base A B` (ok 0,1); `log … --max-count=301 --end-of-options A..B --`, límite 300; diff desde mergeBase ?? base (`git/git-history.ts:265-307`) → `sources/git_history` · GIT (`compare`), SRV «limits: 301 commits apart»

### 5.4 Diff y status
- [x] `--no-color --no-ext-diff --no-textconv --find-renames --src-prefix=a/ --dst-prefix=b/` (`git/git-diff.ts:16`) → `sources/git_diff` · GIT, SRV «git: …»
- [x] Letras A M D R C T U; otra → `unknown` (`git/git-diff.ts:6`) → `sources/git_diff` · BT sources/git_parse «name-status and numstat keep renames, binary files and unknown letters», GIT
- [x] Tres lecturas paralelas `--name-status -z`, `--numstat -z`, `--patch`; binario `-` → null (`git/git-diff.ts:103`) → `sources/git_diff` · GIT (`commit`, `compare`, `worktree`), BT sources/git_parse
- [x] `--format=\x1e%H%x00%P%x00%an%x00%ae%x00%aI%x00%D%x00%s%x00%b%x00` (`git/git-diff.ts:129`); parse de shortstat (`git/git-diff.ts:131-176`) → `sources/git_diff` · GIT (`log`), BT sources/git_parse «commits keep their body and count nothing for a merge»
- [x] Patch recortado en frontera `diff --git `: 2 MiB / 300 ficheros, `truncated: true` (`git/git-diff.ts:76-97`, `contracts/git.ts:18`) → `sources/git_diff` · BT sources/git_parse «a patch is cut at a file boundary», SRV «limits: …», GIT
- [x] `status --porcelain=v2 --branch -z --untracked-files=all`; `(initial)`/`(detached)` → null; `branch.ab`; tipo 2 consume un campo extra; `!` ignorado (`git/git-status.ts:19-57`) → `sources/git_status` · BT sources/git_parse «status fields read the branch, its distance and every changed path», GIT (`worktree`)

### 5.5 Worktrees y repos
- [x] `worktree list --porcelain`; el primero es el principal (`git/git-worktree.ts:34-71`); `'x' is not a worktree of this repository` (`git/git-worktree.ts:88`) → `sources/git_worktree` · GIT (`worktrees`, `worktree-at`), BT sources/git_parse «worktrees keep their branch, lock and lost folder»
- [x] Cambios: `diff --cached`, `diff` y, por fichero sin seguimiento, `diff <FLAGS> --no-index -- /dev/null <path>` (ok 0,1) (`git/git-worktree.ts:94-175`) → `sources/git_worktree` · GIT (`worktree`), BT sources/git_repos «changes are read without touching the index…»
- [x] Límite 2000 sin seguimiento, lotes de 8; desaparecido no cuenta; `\nBinary files ` → conteos null; rutas `\`→`/` (`git/git-worktree.ts:94-175`) → `sources/git_worktree` · GIT (`worktree`), SRV «limits: 2,003 new files»
- [x] `config --get-regexp ^remote\..*\.url$` (`git/git-repos.ts:15`) → `sources/git_repos` · GIT (`repos`)
- [x] `symbolic-ref --quiet HEAD` + `for-each-ref --format=%(refname)%00%(upstream:remotename) <ref>`; concurrencia 4; repo que falla se omite (`git/git-repos.ts:51-70`) → `sources/git_repos` · GIT (`repos`, `info`)
- [x] `check-attr -z linguist-generated -- <paths>` en lotes de 100 (`git/git-attributes.ts:4-29`) → `sources/git_attributes` · GIT (`generated`)
- [x] Búsqueda de repos: profundidad 4, 5000 directorios, omite `node_modules bower_components vendor dist build target out coverage venv __pycache__` y ocultos (`git/git-workspace.ts:9-22,42-65`) → `sources/git_workspace` · GIT (`repos`), SRV «folders: repositories» (5.000 carpetas)
- [x] Raíz = proyecto T3 más cercano que contiene el repo (`git/git-workspace.ts:34`); id relativo o `.` (`git/git-workspace.ts:68`); `realpathSync.native` (`git/git-workspace.ts:74`) → `sources/git_workspace` · GIT (`root`), BT sources/git_repos «prefers the T3 project at the checkout, then the closest one containing it»
- [x] `rev-parse --path-format=absolute --git-common-dir`, `rev-parse --show-toplevel` (`git/git-workspace.ts:74-140`) → `sources/git_workspace` · GIT (`resolve-repo`, `worktree-repo`)
- [x] `repo_outside_workspace` `repository 'x' is outside the project's workspace`; `repository 'x' does not exist`; `'x' is not the top level of a git repository`; `'x' is not a git worktree` (`git/git-workspace.ts:74-140`) → `sources/git_workspace` · GIT, DATA «/api/git», BT sources/git_repos «a repository outside the workspace is refused, also through a .git file»

### 5.6 API y usos
- [x] `project 'x' is not registered (known: …|none)` (`git/git-api.ts:54`); `task 'x' is not recorded` (`git/git-api.ts:140`); `task 'x' has no worktree on this machine` (`git/git-api.ts:197`); `pass project and repo, or task` (`git/git-api.ts:206`) → `boarddata/git_api` · DATA «/api/git», BT boarddata/git_api «a read names what is missing»
- [x] `for-each-ref --format=%(refname)%00%(upstream)%00%(upstream:short)%00%(upstream:remotename)%00%(upstream:track,nobracket) <ref>` (`git/git-api.ts:244`) → `sources/git_task_branch` · SRV «limits: the branch of a task», «git: …»
- [x] Rama de tarea: `log … --max-count=201 … ^<base> --`, `config --get remote.<r>.url`, flag pushed, PR por gh (`git/git-api.ts:267-334`) → `sources/git_task_branch`, `boarddata/git_api` · SRV «limits: the branch of a task», BT boarddata/git_api «a task's branch comes from its attempt's worktree, else from the repository», SRV «git: …»
- [x] `system/git.ts` usa `execFileSync` con env normal y **sin timeout**: `rev-parse --path-format=absolute --git-common-dir`, `rev-parse --is-bare-repository`, `config --get remote.origin.url` (`system/git.ts:12-38`) → `sources/git_project` · SYS (`project`), GIT; sin plazo ni entorno propio, leído
- [x] `normalizePath`/`pathKey` en minúsculas en win32 (`system/git.ts:41-50`) → `sources/path` · SYS (`project`), GIT (`root`)
- [x] `-c core.quotepath=false diff --no-renames --numstat <base>..<ref>` y `--name-status --diff-filter=A`, separado por tabuladores, no `-z` (`system/git.ts:65-101`) → `sources/git_project` · GIT (`changed`), WRK (review-decision)
- [x] `ls-tree -r -z --name-only <ref> -- <pathspecs>` (`system/git.ts:104`) → `sources/git_project` · GIT (`tree`)
- [x] `rev-parse --verify --quiet <ref>^{commit}` (`attempts/change-range.ts:9`); `merge-base <a> <b>` = contención si devuelve `a` (`attempts/change-range.ts:14-22`) → `work/change_range` · WRK (review-decision, ui-review)
- [x] Base del cambio: propia, heredada de la cadena, y retroceso por intentos contenidos hasta la última integración (`attempts/change-range.ts:30-168`) → `work/change_range` · WRK (review-decision, ui-review)
- [x] `K recorded base B, which git cannot resolve in R`; `K recorded C but no base` (`attempts/change-range.ts:89,139`) → `work/change_range` · WRK (review-decision)
- [x] `cannot resolve commit|branch X recorded by K in R`; `K recorded C but its branch B is at T`; `K recorded C but also D, which is ahead of it` (`attempts/change-range.ts:214,222,240,245`) → `work/change_range` · WRK (review-decision)
- [x] `merge-base --all <head> <tips…>`; varias líneas → null; null si main contiene un commit de la tarea (`attempts/merged-main.ts:12-35`) → `work/merged_main` · WRK (review-decision, ui-review: squash y cherry-pick)
- [x] `show <rev>:<path>`, `ls-tree <rev> -- <path>` (`attempts/review-decision.ts:196,198`); rutas en lotes de 200 (`attempts/review-decision.ts:163`); mensajes (`attempts/review-decision.ts:89-153,181,235,244`) → `work/review_decision` · WRK (review-decision), TS review
- [x] `rev-list --first-parent --reverse <base>..<head>` (`attempts/work-record.ts:81`); `rev-parse --show-toplevel` (`attempts/work-record.ts:182`) → `work/work_record` · WRK (deliver), TS deliver
- [x] Textos de cambio de UI no medido (`attempts/ui-change.ts:26-44`) → `work/ui_change` · WRK (ui-review), TS ui
- [x] Sonda del board: `for-each-ref --format=%(refname)%00%(objectname) refs/heads refs/remotes`; `rev-parse --verify --quiet <name>`; `rev-list --end-of-options <ref>` (`board/code-location.ts:76-114`) → `boarddata/git_answers` · BT boarddata/location, DATA «/api/board», SRV «git: …»
- [x] `tag --list <pat> --contains <commit> --sort=-v:refname` (primer tag) (`board/code-location.ts:121-133,249`); `symbolic-ref --quiet --short refs/remotes/origin/HEAD` (`board/code-location.ts:144`) → `boarddata/git_answers` · BT boarddata/location «the furthest environment that holds the code wins, by branch, by pull request or by tag», SRV «git: …»
- [x] Ubicación: última etapa configurada que contiene el head → pr → branch; sin etapas merged → pr → branch; entre intentos gana la más avanzada (`board/code-location.ts:231-298,340-364`) → `boarddata/code_location` · BT boarddata/location «code goes from its branch…», «the stages are branch, pr and merged…», DATA «/api/board»
- [x] Respuestas memoizadas por build (`board/effect-memo.ts:12`); caché de ubicación TTL 5 min, concurrencia 8, sirve lo viejo mientras refresca (`board/location-cache.ts:54-192`) → `boarddata/git_answers`, `boarddata/location_cache` · BT boarddata/location_cache «an old answer is served until one refresh reads its replacement», «git answers are kept too…»
- [x] `nf clean`: `worktree list --porcelain`, `rev-parse --path-format=absolute --git-common-dir`, `ls-tree --name-only HEAD`; los worktrees sueltos solo se listan (`cli/clean-plan.ts:160-239`) → `cli/clean_plan` · TS clean, CLI, BT cli/clean

## 6. Sistema

### 6.1 Home, ids y store
- [x] `NF_HOME` no vacío, si no `~/.nf` (`system/home.ts:7`); `nf.db` (`system/home.ts:12`); `backups/` (`system/home.ts:17`) → `sources/home` · SYS (`home`), CMD, LIN
- [x] `NF_BACKUP_KEEP` entero ≥ 1, si no 10 sin error (`system/home.ts:22-34`) → `sources/home` · SYS (`home`), TS smoke
- [x] `utcNow` ISO con ms; `utcStamp` `YYYYMMDDTHHMMSSZ` (`system/home.ts:47-57`) → `store/backup`, `domain/js_date` · BT domain/js_semantics «dates parse and print like Node», BT store/backup, CMD «board: under its own name»
- [x] `$NF_HOME/machine-id`: ULID + `\n`, creación exclusiva `wx`, relee si pierde la carrera (`domain/ids.ts:57-78`); ULID Crockford monótono (`domain/ids.ts:33-50`) → `store/machine_id`, `domain/ids` · BT store/machine_id «the machine id is created once and read back», BT domain/ids «ulids match the TS ones, also inside one millisecond»; en esta rama se quitó una carrera al crear el store dos procesos a la vez
- [x] `removeFile` usa unlink e ignora ENOENT (bug de `rmSync` con no-ASCII en Windows) (`system/files.ts:7`) → `sources/files` · TS smoke (copia y adjunto borrados en una carpeta con `ñ`), BT sources/system «an artifact is hashed, never overwritten…»
- [x] Versión leída de la cabecera SQLite (64 bytes, offset 60, BE) antes de abrir; más nueva → rechaza sin tocar (`persistence/sqlite-layer.ts:18-49,83-84`) → `store/open` · BT store/open «a store from a newer nf is refused without touching it», «a newer version that is still in the write-ahead log…»
- [x] WAL, busy 5 s, `BEGIN IMMEDIATE`, `foreign_keys = ON`, `synchronous = NORMAL`, mkdir del directorio (`persistence/sqlite-layer.ts:65-87`) → `store/open` · BT store/open «a fresh store reaches the latest version…», TS busy
- [x] stderr `nf: backed up store schema vN to F; migrating to vM` (`persistence/sqlite-layer.ts:57-64`) → `store/open` · BT store/open «the copy before a migration holds the schema the store had, and the line names it», TS smoke
- [x] Backups `VACUUM INTO` `nf-<stamp>.db` / `nf-pre-v<N>-<stamp>.db`, colisión `-1`, `-2` (`persistence/backup.persistence.ts:68-131`) → `store/backup` · BT store/backup, BT store/open, TS smoke
- [x] Poda: `keep` más nuevos por sello del nombre; nunca el recién escrito ni el último pre-migración; nombres ajenos intactos (`persistence/backup.persistence.ts:16-66`) → `store/backup` · BT store/backup «nf backup keeps the newest backups and never prunes other files», «the newest copy taken before a migration survives pruning»
- [x] `backup_failed` `cannot write a backup into D: …` / `cannot copy the store to F: …` / `…; the store was not migrated` (`persistence/backup.persistence.ts:82-116`) → `store/backup` · BT store/open «a store that cannot be backed up is not migrated», TS smoke

### 6.2 GitHub CLI
- [x] `gh --version` una vez por fuente (`board/pull-request-source.ts:125-134`) → `boarddata/pull_requests` · DATA «gh calls», SRV «gh: …»
- [x] `gh auth token --user <owner>` → env `GH_TOKEN` solo en esa llamada; cacheado por proceso (`board/pull-request-source.ts:98,107-153`) → `boarddata/pull_requests` · DATA «gh calls», BT boarddata/pull_requests «without gh, an account or a readable answer there are no facts»; una respuesta vacía se vuelve a preguntar más veces que en la TS (hueco 53)
- [x] `gh pr list --repo o/n --state all --limit 100 --json number,url,state,isDraft,baseRefName,headRefName,mergedAt` (`board/pull-request-source.ts:155-176`) → `boarddata/pull_requests` · DATA «gh calls», BT boarddata/pull_requests «one query per repository answers every href and branch of it, the newest first»
- [x] `gh pr view <href> --json state,isDraft,baseRefName` si no está en el lote (`board/pull-request-source.ts:181-207`) → `boarddata/pull_requests` · DATA «gh calls», BT boarddata/pull_requests «an href older than the batch costs one lookup»
- [x] Sin shell, 4000 ms, 8 MiB, `windowsHide`; todo fallo → null silencioso (`board/pull-request-source.ts:83-105,119`) → `boarddata/pull_requests` · SRV «gh: …» (un gh de más de 4 s y otro que no acaba de escribir), BT boarddata/pull_requests «without gh…»
- [x] OPEN + draft → draft; por rama gana el PR de número mayor (`board/pull-request-source.ts:59-81`) → `boarddata/pull_requests` · BT boarddata/pull_requests «one query per repository…», DATA «/api/board»

### 6.3 `nf setup`
- [x] `git --version`, `gh --version` por `spawnSync` (`system/setup.ts:67`); parse del mínimo de Node (`system/setup.ts:52-64`) → `sources/setup` · CMD «setup: a new machine», «setup: no git»; sin la fila de Node: el ejecutable no lo usa (hueco 55)
- [x] `Node X or newer is required (found Y); install it from https://nodejs.org and open a new terminal`; `git is required; install it from https://git-scm.com and open a new terminal` (`system/setup.ts:74-91`) → `sources/setup` · CMD «setup: no git»; el aviso de Node no aplica: el ejecutable no lo usa
- [x] Se invoca a sí mismo con `process.execPath` + `argv[1]` (`cli/commands/setup.ts:28`) → `cli/commands/setup` · CMD «setup: a new machine», BT sources/system «nf is asked about itself through its own command»; el ejecutable es él mismo, sin `argv[1]`
- [x] `--version` (`nf --version failed: …`); `status --json` (no registrado: `is not registered|not inside a registered Git project`; `nf status failed: …`; `nf status --json printed no JSON: …`) (`system/setup.ts:99-222`) → `sources/setup` · CMD «setup: a new machine», «setup: a registered project with a policy», «setup: a store that is not one»; los fallos de `--version` y de JSON, leídos
- [x] `policy status` solo si existe policy.yaml; 0 ok, 3 stale; `nf policy status failed: …` (`system/setup.ts:99-222`) → `sources/setup` · CMD «setup: a registered project with a policy», «setup: a stale policy», «setup: an invalid policy»
- [x] `serve --port 0`, listo con `^nf serve: (http:\/\/localhost:\d+\/)` (m); `nf serve did not answer within 30000ms`; `nf serve exited with code N\n…` (`system/setup.ts:99-222`) → `cli/commands/setup` · CMD «setup: a new machine», «setup: an invalid machine config»; el plazo de 30 s, leído
- [ ] `GET /api/health` 5 s; app `nf` y `nfHome` igual por `resolve`; `/api/health answered N`, `/api/health did not answer for nf`, `/api/health serves NF_HOME X, expected Y`; para con `child.kill` (`system/setup.ts:99-222`) → `cli/commands/setup` · hueco 55: la comprobación, el plazo y dos de los tres mensajes son iguales (CMD «setup: a new machine»), pero con un estado de error dice `did not answer for nf` y no `answered N`

### 6.4 Skills
- [x] Origen `../skills` junto al bundle, si no `skills/` del checkout (`system/skills.ts:43-48`); directorios `nf-*` con `SKILL.md`, ordenados (`system/skills.ts:74`) → `sources/skills` · SYS (`skills`), TS skills; las skills van junto al ejecutable (hueco 16)
- [x] Frontmatter `/^---\r?\n([\s\S]*?)^---(?:\r?\n|$)/m`, sin BOM, YAML `strict: true` (`system/skills.ts:86-103`) → `sources/skills` · SYS (`front`), BT sources/system «a frontmatter is read between its fences»
- [x] `<n>: SKILL.md has no frontmatter`, `… frontmatter does not parse: …`, `… frontmatter is not a mapping`; valida todo antes de enlazar (`system/skills.ts:86-103`) → `sources/skills` · SYS (`skills`, `front`); con YAML roto cambia el detalle del analizador (hueco 49)
- [x] Destinos `~/.agents/skills/<n>` y `~/.claude/skills/<n>` (`system/skills.ts:116-131`) → `sources/skills` · CMD «setup: a new machine» (los enlaces que quedan), SYS (`link`)
- [x] win32: `junction`; POSIX: symlink `dir` (`system/skills.ts:116,131`); compara realpath en minúsculas en win32 (`system/skills.ts:66`) → `sources/skills` · SYS (`link`), CMD «setup: a new machine»; la rama de Linux y macOS, solo leída: aquí no hay binario
- [x] Acciones `created|linked|replaced|skipped|would-create|would-replace` (`system/skills.ts:122-173`) → `sources/skills` · SYS (`link`), BT sources/system «linking skills is repeatable and never deletes a real folder»
- [x] Notas `already linked`, `points elsewhere (W); use --force`, `was W`, `exists as a real folder; use --force to move it aside`, `real folder moved aside`, `previous folder kept at A` (`system/skills.ts:122-173`) → `sources/skills` · SYS (`link`), CMD «setup: a skill target that is a real folder»
- [x] `--force`: unlink del enlace o rename de carpeta real a `<target>.bak-<stamp>`; nunca borra contenido (`system/skills.ts:122-173`) → `sources/skills` · SYS (`link`), CMD «setup: then forced»

### 6.5 Artifacts
- [x] MIME: png, jpg/jpeg, webp, gif, webm, mp4, `.mov` `video/quicktime`, `.mkv` `video/x-matroska`; otro → undefined (`system/artifacts.ts:8-22`) → `sources/artifacts` · SRV «files: a.mov», «files: a.mkv», «files: a.svg», SYS (`artifact`)
- [x] Máximo 15 MiB: `artifact_too_large` `<f> is X MB; attachments are capped at 15.0 MB`; `artifact_unreadable` `<f> cannot be read` (`system/artifacts.ts:30-49`) → `sources/artifacts` · SYS (`artifact`), WRK (attachments)
- [x] SHA-256 hex de los bytes; no se sobrescribe; escritura no atómica (`system/artifacts.ts:43-56`) → `sources/artifacts` · SYS (`artifact`), BT sources/system «an artifact is hashed, never overwritten, and a missing one says so»
- [x] Ruta `$NF_HOME/artifacts/<slug proyecto>/<task>/<attempt>/<slug>-<sha 12><ext>` (`domain/attachment.ts:19-28`) → `domain/attachment` · BT domain/attachment «where an attempt's files go», «a copy is named by its content», WRK (attachments)
- [x] Slug: trim, minúsculas, `[^A-Za-z0-9._-]+`→`-`, sin `-`/`.` en bordes, vacío → `attachment` (`domain/attachment.ts:4-17`) → `domain/attachment` · BT domain/attachment «a copy is named by its content», SYS
- [x] Tipos screenshot/recording/file, temas light/dark; reglas y mensajes (`attempts/attach-artifact.ts:34-75`) → `work/attach_artifact` · WRK (attachments), TS ui
- [x] Detach borra solo dentro de `$NF_HOME/artifacts` (`attempts/detach-artifact.ts:17-41`) → `work/detach_artifact` · WRK (attachments), BT work/attempts «an artifact is copied under a name of its content, and detached with or without its file»
- [x] Miniaturas con `sharp` cargado bajo demanda: 320 px, rotate, JPEG q72, data URI, presupuesto 8 MiB, fallo → enlace `file://` (`board/attachment-view.ts:9-61`) → `boarddata/attachment_view` · SRV «thumbnails: …» (49 imágenes), BT boarddata/attachment_view; sin `sharp`: el JPEG es equivalente, no igual byte a byte (hueco 7)

### 6.6 Board
- [ ] Frescura por mtime de package.json, components.json, `src/**` frente a `dist/index.html`; igual = fresco (`system/board-bundle.ts:17-64`) → no aplica: la página de Blood sale de `node blood/web/build.mjs` y no se recompila sola
- [ ] `spawnSync("bun", ["run", "board:build"])` en la raíz, `windowsHide` (`system/board-bundle.ts:89`); `board_build_failed`, `board_not_built` (`system/board-bundle.ts:95-151`) → no aplica: no hay página de React que compilar; sin página, `board_not_built` con la orden de Blood (SYS)
- [x] Marcador `<!-- nf-board-data -->` → `<script type="application/json" id="board-data|board-source">`, `<`→`\u003c`, solo la primera aparición (`system/board-page.ts:4-67`) → `sources/board_page`, `board/server` · SYS (`page`), BT sources/system «page data cannot close its script element», BT board/server «the live page carries its source once and cannot be closed by it»
- [x] `$NF_HOME/boards/<project>-<stamp>.html|json`, no atómico (`cli/commands/board.ts:24-49`) → `cli/commands/board` · CMD «board: under its own name», «board: tasks under its own name»
- [x] Zona IANA de la máquina, `|| "UTC"` (`board/board-data.ts:22`); `Intl.DateTimeFormat("en-GB", {day: "numeric", month: "short", timeZone})` → `Coordinator, opened 5 Dec` / `Coordinator, asked …` (`board/inbox-view.ts:96`) → `boarddata/board_data`, `boarddata/inbox_view` · DATA «/api/questions», SRV «rare: …» (los doce meses, con `Sept`)

### 6.7 Configuración
- [x] `$NF_HOME/config.yaml`: `sync.intervalMinutes` 10 (0 = off), `serve.autoStart` null; documento null = `{}` (`system/machine-config.ts:19-106`) → `sources/machine_config` · SYS (`machine`), BT sources/system «the machine config sets the interval…»
- [x] `invalid_machine_config` `invalid machine config <f>:\n  …`; `k: unknown key (one of sync|serve)`, `sync.k…`, `serve.k…`, `sync.intervalMinutes: must not be negative`, `cannot be read: …` (`system/machine-config.ts:19-106`) → `sources/machine_config` · SYS (`machine`), CMD «setup: an invalid machine config»
- [x] `$NF_HOME/projects/<prefix>.yaml` y defaults (`system/project-config.ts:35`) → `sources/project_config` · SYS (`project`), BT sources/system «the project config keeps its stages in order…»
- [x] Etapas: id `^[a-z][a-z0-9_-]{0,31}$`; reservados branch/pr/merged/none; orden = orden de claves del YAML (`system/project-config.ts:65-157`) → `sources/project_config` · SYS (`project`), BT sources/system
- [x] `stages.X: stage ids are lowercase letters, digits, '-' and '_'`; `'X' is a built-in stage`; `set exactly one of branch and tag`; `.label: must not be empty`; `branch|tag V is already used by stages.Y` (`system/project-config.ts:65-157`) → `sources/project_config` · SYS (`project`)
- [x] `K: unknown key (one of t3DeepLinks|defaultBranch|stages|ui)`; `defaultBranch: must not be empty`; `ui.themes: list at least one theme|duplicate theme` (`system/project-config.ts:65-157`) → `sources/project_config` · SYS (`project`)
- [x] `ui.review.K: unknown key (one of paths|maxChangedLines|maxChangedFiles|newScreens|themeOrTokens)`; `ui.review.paths: list at least one path glob|a path glob must not be empty`; `ui.review.maxChangedLines|maxChangedFiles: must not be negative` (`system/project-config.ts:65-157`) → `sources/project_config` · SYS (`project`), BT contracts/issues
- [x] `ui.review` por defecto: `**`, 150 líneas, 6 ficheros, human/human (`domain/ui-change.ts:19`) → `domain/ui_change` · SYS (`project`), BT domain/ui_change «a UI change is small or large»
- [x] Pantallas `.tsx .jsx .vue .svelte` y palabras (`domain/ui-change.ts:27-41`); tema `**/*theme*.css`, `**/*tokens*.css`, `**/globals.css`, `**/themes/**` en minúsculas (`domain/ui-change.ts:42,81`); textos (`domain/ui-change.ts:84-129`) → `domain/ui_change` · BT domain/ui_change «a UI change is small or large», «an unmeasured change is large», WRK (ui-review)
- [x] Globs ordenados con `!` sobre `path.matchesGlob`; lista `a, b, c and N more` con límite 3 (`domain/path-globs.ts:4-20`) → `domain/path_globs`, `domain/glob` · BT domain/path_globs «ordered globs include and exclude», «long lists are cut», BT domain/js_semantics «globs match like node:path on Windows»

### 6.8 Procesos y ficheros de la CLI (fuera del ámbito estricto)
- [x] Tailscale: `NF_TAILSCALE_CLI`, PATH, rutas de instalación (`cli/commands/serve-tailscale.ts:53-90`) → `board/tailscale` · BT board/tailscale «the command is looked for in the path and then where installers put it», TS serve-private
- [x] `status --json`, `serve status --json` 10 s (`NF_TAILSCALE_STATUS_MS`); `serve --bg --http=P http://<host>:P`, `serve --http=P off` 30 s (`NF_TAILSCALE_CHANGE_MS`); 1 MiB; batch por cmd.exe; mensajes (`cli/commands/serve-tailscale.ts:77-366`) → `board/tailscale` · TS serve-private, SRV «private: …», BT board/tailscale; 1 MiB y los plazos por defecto, leídos
- [x] `UserID` conservado como texto fuente (excede 2^53) (`cli/commands/serve-tailscale.ts:170`) → `board/tailscale` · BT board/tailscale «the owner is told apart by an id a double cannot hold», TS serve-private
- [x] Lanzamiento en Windows por PowerShell/WMI fuera del job, 15 s, env `NF_LAUNCH_COMMAND`/`NF_LAUNCH_DIRECTORY` (`cli/commands/serve-launch.ts:49-90`) → `board/launch` · SRV «process: background» (padre y línea del proceso), BT board/background «without PowerShell the server is started directly…»; los 15 s, leídos
- [x] Spawn detached `serve --background-server=<codeStamp> --port=N` (`cli/commands/serve-launch.ts:98-119`); `serve --background --unless-stopped --port=N` (`cli/commands/serve-launch.ts:125-145`) → `board/launch` · SRV «process: its command line», TS serve-background
- [x] Quita del env las variables de sesión y resuelve las de ruta (`cli/commands/serve-launch.ts:16-33`) → `board/launch` · BT board/background «the launched server loses the session's variables and gets absolute paths», TS serve-background
- [x] `$NF_HOME/serve/`: `server.json`, `stopped`, `starting` (`wx`, caduca a 2 min), `serve.log` (128 KiB, conserva la mitad nueva), `private.json`, `tailnet.json`, `private-retry.json`; JSON sin salto final, no atómico (`cli/commands/serve-state.ts:64-238`) → `board/state` · BT board/state, TS serve-state, SRV «starting: …»
- [ ] `codeStamp` = sha256 de ruta/tamaño/mtime (`cli/nf-code.ts:42`) → no aplica: no hay ficheros JavaScript que firmar. Hace lo mismo con el ejecutable: ruta, tamaño y fecha (hueco 50, BT board/background «a background server leaves when it is stopped, replaced, updated or uninstalled»)
- [x] `nf clean` borra backups (+ `-shm`/`-wal`), boards y adjuntos solo dentro del NF_HOME real (`cli/clean-plan.ts:28-42,106-160,259`) → `cli/clean_plan` · TS clean, BT cli/clean, CLI
- [ ] `setup.mjs`: `bun --version`, `git --version`, `git rev-parse --show-toplevel`, `bun install`, `bun run board:build`, `bun link`, `nf setup`; busca `.exe/.cmd/.bat` en PATH (`scripts/setup.mjs:1`) → no aplica en este repaso: `scripts/setup.mjs` prepara un checkout con Bun; el de Blood está en la lista «Skills, npm y CI» de `parity.md`
- [x] Permisos: ningún fichero escrito fija modo explícito en este ámbito (`policy/policy-apply.ts:175-180`, `sources/openrouter-prices.ts:84-89`) → `sources/files`, `sources/policy_apply` · buscado en todo `blood/`: ninguna escritura fija permisos; CMD «policy held: apply»

## 7. Tests (`packages/core/test`)

51 ficheros, 673 declaraciones estáticas; los bucles generan más ejecuciones (quota-reset: 9 casos acotados + 17 de zona; ui-review: un test × 2 para squash/cherry-pick). Solo contados por lectura, **no ejecutados**.

| Hecho | Fichero `*.test.ts` | Tests | Qué fija |
|---|---|---:|---|
| - [x] | attachments | 16 | copia con hash en el nombre, límites, pares de tema, miniatura 320 px, detach, evidencia de UI → `work/attach_artifact`, `boarddata/attachment_view` · WRK (el propio fichero, repetido con Blood), SRV «thumbnails: …» |
| - [x] | attempt-guards | 19 | puertas de revisión y dependencias, auditoría de override → `store/attempt_guards` · WRK (el propio fichero), BT store/attempts |
| - [x] | attempt-verdicts | 26 | veredicto ligado a intento y commit, resultados obsoletos → `store/attempts` · WRK (el propio fichero), BT store/attempts |
| - [ ] | board-bundle | 3 | rebuild si falta o está viejo, error de build → no aplica: recompilar la página de React |
| - [x] | board-cache | 5 | build cacheado idéntico byte a byte al fresco → `boarddata/board_view` · BT boarddata/board_view «a kept page equals a fresh one as the store changes, from any connection», DATA «unchanged» |
| - [x] | board-decision | 9 | aprobar/rechazar, ruta del aviso y rollback → `boarddata/board_decision` · BT boarddata/board_decision, DATA «accept BX-009 {"commit":"abc"}» |
| - [x] | board | 9 | vistas, calidad de consumo, liveness, contrato → `boarddata/board_view` · BT boarddata/board_view, DATA «/api/board», BT contracts/samples |
| - [x] | brief-lint | 7 | líneas de prohibición en briefs → `domain/brief_lint` · BT domain/brief_lint «a worker brief is checked against its source», TS brief-lint |
| - [x] | compat | 8 | migraciones desde v2/v3/v4/v11/v13/v14 (golden `nf-v2.db`) → `store/migrate` · BT store/migrate «every older version reaches the latest one», «a v5 store gets prefixes…», TS golden |
| - [x] | context | 3 | stats por contexto → `usage/comparisons` · WRK (el propio fichero), USE |
| - [x] | coordinator-notices | 16 | claim, requeue, expiración → `store/coordinators` · BT store/coordinators «a notice goes out once, is claimed by one sender and is reclaimed when it stalls»; el propio fichero, grabado y repetido (`parity.md`, suites del store) |
| - [x] | coordinator-notifier | 14 | argv/stdin byte a byte (`&\|"%^`), mapeo de errores, timeout ya entregado, sin doble envío → `work/coordinator_notifier` · WRK (el propio fichero), BT work/coordination |
| - [x] | coordinators | 16 | modelo de coordinador, backfills, stats → `store/coordinators`, `usage/coordinator_stats` · WRK (el propio fichero), USE |
| - [x] | design-task | 9 | aprobación por persona → `store/task_transitions` · TS design, BT store/task_transitions «a parent closes with its children, a design task with a person…» |
| - [x] | files | 3 | borrado con nombres no ASCII → `sources/files` · TS smoke, BT sources/system «an artifact is hashed, never overwritten…» |
| - [x] | git-api | 17 | repos, ramas, log, diff, worktrees, límites, nombres que parecen opciones → `boarddata/git_api` · DATA «/api/git», GIT, BT sources/git_repos, BT boarddata/git_api |
| - [x] | git-version-probe | 1 | sonda fallida se repite → `sources/git_read` · BT sources/git_read «git is asked for its version again after a failure…» |
| - [x] | limits | 10 | topes y override → `store/attempt_guards` · WRK (el propio fichero), TS limits |
| - [x] | liveness | 28 | clasificación, `--apply`, bindings → `work/attempt_liveness`, `domain/liveness` · WRK (el propio fichero), BT domain/liveness, TS reconcile |
| - [x] | location-cache | 5 | sirve lo viejo mientras refresca → `boarddata/location_cache` · BT boarddata/location_cache «an old answer is served until one refresh reads its replacement» |
| - [x] | location | 28 | etapas, enlaces GitHub, validación de config de proyecto, deep links → `boarddata/code_location` · BT boarddata/location, SYS (`project`), DATA «/api/board» |
| - [x] | machine-config | 6 | defaults y validación → `sources/machine_config` · SYS (`machine`), BT sources/system |
| - [x] | migration-backup | 10 | backup previo a migrar y poda → `store/backup`, `store/open` · BT store/backup, BT store/open |
| - [x] | notice-drain | 12 | backoff, reintento, expiración → `work/notice_drain` · WRK (el propio fichero), BT work/coordination «a notice goes only to a registered coordinator, and expires after a day» |
| - [x] | ops | 11 | import v1, export, backup, enlace de skills (junction/dry/force), worktree→principal → `store/import`, `store/backup`, `sources/skills` · BT store/import, BT store/backup, SYS (`link`), TS smoke |
| - [x] | outbox | 4 | temporizador y backoff → `work/outbox` · WRK (el propio fichero), BT work/coordination «the outbox sends when a try is due…» |
| - [x] | parent-accept | 20 | reglas de cierre de padres → `store/task_transitions` · WRK (el propio fichero), BT store/task_transitions «a parent closes with its children…» |
| - [x] | policy-proposal | 22 | traits, propose, apply (comentarios, claves desconocidas, pinned, dos backups en un segundo, stale/foreign), bajas, init → `sources/policy_proposal`, `sources/policy_apply` · POL (`plan`, `apply`), BT sources/policy, TS policy |
| - [x] | policy | 28 | mensajes de validación, fusión de catálogo, resolve, status, migración v3, precios manuales → `sources/policy_file`, `usage/policy_ops` · POL (`parse`), USE, BT usage/policy, BT domain/policy, TS policy |
| - [x] | prefix | 5 | derivación del prefijo → `domain/keys` · BT domain/keys «names give the documented prefix», «a taken prefix grows, then takes a number» |
| - [x] | prices | 9 | mapa OpenRouter, cadena, caché 7 días, offline, stale → `sources/prices`, `sources/openrouter_prices` · SRC (`prices`), BT sources/prices |
| - [x] | pull-request-source | 8 | lotes, tokens y fallos de gh → `boarddata/pull_requests` · BT boarddata/pull_requests, DATA «gh calls», SRV «gh: …» |
| - [x] | questions | 19 | preguntas y respuestas del inbox → `work/questions`, `store/questions` · WRK (el propio fichero), DATA «answers of three threads», BT store/questions |
| - [x] | quota-reset | 14 | detección y parseo de resets y zonas → `domain/quota_reset` · BT domain/quota_reset (respuestas grabadas de la TS) |
| - [x] | reuse | 7 | reglas de reutilización de hilo → `store/attempts` · WRK (el propio fichero), TS reuse, BT store/attempts «a reuse continues a finished attempt…» |
| - [x] | review-decision | 49 | resolución de rango, base y head → `work/review_decision`, `work/change_range` · WRK (el propio fichero), TS review |
| - [x] | review-gate | 22 | reglas, muestreo, globs, esquema → `domain/review_gate` · BT domain/review_gate, TS review, POL (`parse`) |
| - [x] | review-stats | 5 | desglose por regla → `usage/review_stats` · USE, BT usage/stats «each task's latest decision counts once under its rule…» |
| - [x] | route-blocks | 14 | bloqueos automáticos, historial, probes → `usage/route_block` · USE, BT usage/route_block, TS route |
| - [x] | skills | 1 | el frontmatter parsea → `sources/skills` · SYS (`skills`, con las cinco skills reales), TS skills |
| - [x] | stats | 3 | alias de modelo, tiempo de pared → `usage/stats`, `usage/wall_time` · USE, BT usage/stats |
| - [x] | store | 41 | ULID, machine-id, ciclo de vida de tareas → `store` · BT domain/ids, BT store/machine_id, BT store/tasks; el propio fichero, grabado y repetido (`parity.md`, suites del store) |
| - [x] | strategy | 4 | stats por estrategia → `usage/comparisons` · WRK (el propio fichero), USE |
| - [x] | sync-scheduler | 6 | single-flight, intervalo, watcher → `usage/scheduler` · BT usage/scheduler (los seis casos) |
| - [x] | sync | 21 | ingesta T3/Pi, dedupe, tokens, costes, dry run, spawns, stats → `usage/sync` · USE, SRC, BT usage/sync |
| - [x] | task-brief | 8 | brief de tarea → `store/task_brief`, `cli/task_text` · TS task-brief, CLI |
| - [x] | task-loops | 14 | ciclos de dependencias/padres → `store/tasks` · BT store/tasks «a loop of parent and needs links is refused and named»; el propio fichero, grabado y repetido (`parity.md`, suites del store) |
| - [x] | telemetry | 10 | totales = stats, coordinación aparte, colores, caché, diario → `usage/telemetry` · USE, BT usage/telemetry, BT domain/telemetry |
| - [x] | thread-link | 9 | enlaces v2 y backfill de entorno → `domain/thread_link` · BT domain/thread_link, USE (entornos rellenados) |
| - [x] | ui-review | 37 | tamaño pequeño/grande, `ui.review`, rangos → `work/ui_change` · WRK (el propio fichero), TS ui |
| - [x] | update-command | 2 | mensaje npm frente a checkout → `store/version` · BT store/open (los dos mensajes) |

- [ ] Los tests corren con `bun:test` (`describe/expect/test`), no con el runner de Node (`test/task-loops.test.ts:1`) → no aplica: los tests de Blood corren con `blood test`; los de TypeScript siguen con `bun:test` y se repiten contra el ejecutable con `on-blood.ts`
- [ ] Ayudantes: `fakeGh`, `litellmRates`, `pricesOf`, `openStore`, `fixture` (`test/helpers.ts:1`) → no aplica: son ayudas de los tests TS
- [ ] T3 falso: `.cmd` en win32, script sh 0755 en POSIX, env `NF_FAKE_T3_CONFIG`/`NF_FAKE_T3_LOG` (`test/fake-t3.ts:1`) → no aplica: es una ayuda de los tests TS; WRK la usa tal cual con el ejecutable
- [ ] BD T3 sintética (`test/t3-state.ts:6-55`); soporte de board (`test/board-store.ts:1`, `test/board-bench.ts:1`) → no aplica: es una ayuda de los tests TS; SRC y DATA crean la misma base
- [ ] Fixtures: `gen-v2.mjs`, `nf-v2.db`, `nf-v2.golden.json`, `nf-v2.machine-id`, `openrouter-models.json`, `t3-capabilities-{frontier,local,search,unknown,vps}.json`, `tasks-v1.json` (`test/fixtures/gen-v2.mjs:1`) → no aplica: son datos de los tests TS; `nf-v2.db`, los catálogos y `tasks-v1.json` se usan también con Blood

## Riesgos para el port

### YAML
- [x] `parseDocument` + `toString({lineWidth: 0})` debe conservar comentarios, líneas en blanco, claves desconocidas y estilo flow con espacios `{ }`/`[ ]`; exige una librería con árbol concreto (`policy/policy-apply.ts:150,172`) → `sources/policy_edit`, `sources/yaml_spans` · POL (`apply`), BT sources/policy «apply edits the lists in place and keeps the rest of the text» (hueco 9)
- [x] La pérdida de comentarios por candidato y en `disabled` es el comportamiento actual: decidir si se replica (`policy/policy-apply.ts:44-50,166-170`) → `sources/policy_edit` · se replica: POL (`apply`), BT sources/policy «lists are replaced in every style…»
- [x] Escalares core de YAML 1.2 (`no`/`on` son strings) y primera línea de los errores de la librería `yaml` (`policy/policy-file.ts:167,172`) → `sources/yaml_value` · CMD «policy written by hand: show» (`no` y `on` son texto), POL (`parse`); la primera línea de los errores cambia (hueco 49)
- [x] Los usuarios pueden usar anclas/alias en su policy aunque la plantilla no los tenga; la librería actual los acepta al leer (`policy/policy-file.ts:172`) → `sources/yaml_value` · CMD «policy written by hand: show», «policy written by hand: propose», «policy with an unknown alias: show»

### Textos y JSON
- [x] Los mensajes de issues vienen del formateador de Effect Schema (`Missing key`, `Expected …`), no del repo (`domain/schema-errors.ts:3`) → `contracts/schema` · POL (`parse`), BT contracts/issues
- [x] `JSON.stringify`: orden de claves, espaciado y escapes en `candidateData`, propuesta, `t3.json` y `--json` (`policy/policy-proposal.ts:79`, `system/t3-project-file.ts:130`) → `domain/js_text`, `contracts/json` · BT domain/js_semantics «JSON text is written like Node», SYS (`t3`), USE, CLI
- [x] JS reordena claves de objeto que parecen enteros (perfiles, `per_route`, opciones) (`contracts/policy.ts:16,180`) → `contracts/json` · CMD «policy written by hand: show» (perfiles `2` y `10`), BT domain/js_semantics «JSON documents are read and written like Node»
- [x] Hash sobre texto decodificado UTF-8: BOM y CRLF cuentan, bytes inválidos se sustituyen (`policy/policy-proposal.ts:74`) → `sources/policy_file` · CMD «policy with a byte order mark: propose», «policy with Windows line ends: propose», «policy with a byte that is not UTF-8: propose»
- [x] `toFixed(12)`/`toFixed(4)`/`toFixed(1)` y conversión número→texto de JS (`domain/prices.ts:64-89`, `policy/policy-ranking.ts:15`, `system/artifacts.ts:33`) → `domain/js_number` · BT domain/js_semantics «numbers print and round like Node»
- [x] Hash de color, cortes y límites de longitud en unidades UTF-16 (`domain/telemetry.ts:4-31`) → `domain/js_text`, `domain/telemetry` · BT domain/js_semantics «text is measured and cut in UTF-16 units», BT domain/telemetry «an id keeps its hashed colour»

### Fechas, orden e Intl
- [x] `Date.parse` es laxo (acepta formatos no ISO y hora local); `toISOString` siempre con ms (`domain/usage.ts:43`) → `domain/js_date`, `usage/clock` · BT domain/js_semantics «dates parse and print like Node», `usage/fixtures/compare-instants.mjs` (35.976 fechas); las formas sueltas como `Jan 2 2026` se rechazan (hueco 14)
- [x] `localeCompare` (ICU, locale de la máquina) en stats, Pi, atribución, colisiones y review, frente a unidades de código en policy, telemetría y ficheros (`usage/usage-stats.ts:132`, `sources/pi-source.ts:95-114`, `policy/policy-ranking.ts:8`) → `domain/js_text` · BT domain/js_semantics «localeCompare orders like Node's root collation»; el orden del idioma de la máquina, no (hueco 15)
- [x] `ts` se compara como texto en SQL y cursor: depende de ISO UTC normalizado (`usage/usage-sync.ts:57-61`, `persistence/coordinators.persistence.ts:47-70`) → `store/usage`, `usage/sync` · USE
- [x] Mes corto en-GB (`Sept`) y detección de zona IANA en Windows (`board/inbox-view.ts:96`, `board/board-data.ts:22`) → `boarddata/inbox_view`, `boarddata/board_data` · SRV «rare: …» (los doce meses), DATA «/api/board» (zona)
- [x] z.ai sin zona se interpreta en UTC+8 (`domain/quota-reset.ts:41-94`) → `domain/quota_reset` · BT domain/quota_reset «provider resets are read like the TS»

### Globs y regex
- [ ] `path.matchesGlob` (minimatch de Node): dotfiles, `**`, llaves; en Windows `\` es separador y puede cambiar el trato de mayúsculas. Fijar con pruebas en ambos sistemas (`domain/path-globs.ts:4`) → `domain/glob` · comprobado en Windows (BT domain/js_semantics «globs match like node:path on Windows»); en Linux, donde cambian `\` y las mayúsculas, falta: aquí no hay binario
- [x] El glob de traits es otro dialecto: solo `*`, que cruza `/`, sin mayúsculas (`policy/model-traits.ts:73-82`) → `sources/model_traits` · BT sources/prices «a wildcard stands for any run of characters»
- [x] Regex con `\p{Cc}`, `m`, `gi` + `matchAll` y lookaheads (`git/git-history.ts:26`, `domain/quota-reset.ts:41-137`) → `sources/git_history`, `domain/quota_reset` · BT sources/git_parse «refs that could be options, ranges or paths are refused», BT domain/quota_reset

### Procesos en Windows
- [x] `t3.cmd` exige cmd.exe con comillas verbatim y argv sin escapar; la única defensa es la regex del id de hilo (`coordination/coordinator-notifier.ts:102-109`, `domain/validate.ts:28`) → `work/coordinator_notifier` · WRK (coordinator-notifier), BT domain/validate «thread ids»
- [x] `bun`, `gh` y `git` se lanzan sin shell: un shim `.cmd` no se encuentra y `gh` falla en silencio (null) (`system/board-bundle.ts:89`, `board/pull-request-source.ts:83-105`) → `boarddata/pull_requests`, `sources/git_read` · BT boarddata/pull_requests «without gh…», BT sources/git_read (`spawn git ENOENT`); que un `.cmd` no se encuentre, leído: se lanzan por nombre y sin cmd.exe
- [x] `child.kill` = TerminateProcess: no mata a los hijos de cmd.exe, así que tras un timeout el envío puede completarse; por eso se comprueba la BD antes de reenviar (`coordination/coordinator-notifier.ts:180,263-269`) → `work/outbox` · WRK (coordinator-notifier: plazo pasado y mensaje ya entregado), BT work/coordination
- [x] Cortar a 64 KiB / 4096 puede partir un carácter UTF-8 (`coordination/coordinator-notifier.ts:27-28`) → `work/coordinator_notifier` · el corte existe en los dos, en otro punto para los errores (hueco 54); solo se usa la primera línea, WRK
- [x] Lanzamiento en segundo plano por WMI para salir del job (`cli/commands/serve-launch.ts:49-90`) → `board/launch` · SRV «process: background», «process: git gets no window»
- [x] `execFileSync git` sin timeout ni env saneado en `system/git.ts`, distinto del ejecutor de `git/` (`system/git.ts:12-38`, `git/git-read.ts:10-44`) → `sources/git_project` · leído: dos caminos distintos, como en la TS; SYS (`project`), SRV «git: …»

### Sistema de ficheros
- [x] Junction frente a symlink; `readlink`/`realpath` con prefijo `\\?\`; `realpathSync.native` (`system/skills.ts:66,116,131`, `git/git-workspace.ts:74`) → `sources/skills`, `sources/git_workspace` · SYS (`link`), GIT (`resolve-repo`), CMD «setup: a new machine»
- [x] Comparación de rutas sin mayúsculas solo en win32, pero `foreign_proposal` compara con mayúsculas (`system/git.ts:41-50`, `policy/policy-apply.ts:106-188`) → `sources/path`, `sources/policy_apply` · POL (`apply` con otra carpeta), SYS (`project`)
- [x] rename sobre un fichero existente o abierto en Windows (`policy/policy-apply.ts:175-180`, `sources/openrouter-prices.ts:84-89`) → `sources/files` · CMD «policy held: apply», «policy held: apply once it is free»
- [x] Escrituras no atómicas: propuesta, artifacts, estado de serve, `t3.json`, boards (`policy/policy-ops.ts:399-407`, `system/artifacts.ts:52-56`) → `sources/policy_proposal`, `sources/artifacts`, `board/state` · leído: las mismas escrituras directas; SYS (`t3`, `artifact`), BT board/state «a record that is not one reads as none, and a half-written one still names this process»

### Dependencias externas
- [x] Tablas `orchestration_v2_projection_*`, formato de los ids (`:delegate-task:`, `:thread-send:`, `thread:delegated-task:`) y frases de stderr de T3 no son contratos documentados y no hay control de versión (`sources/t3-liveness.ts:103-117,195`, `coordination/coordinator-notifier.ts:43-52`) → `sources/t3_source`, `sources/t3_liveness`, `sources/t3_delegations` · SRC (tablas, columnas e ids que faltan o cambian), BT work/coordination «each failure text of t3 has its own kind…»; sigue siendo un riesgo, igual que en la TS
- [x] Lectura de una BD WAL viva: readonly + `query_only` + reintento de busy; nunca abrir en escritura (`sources/read-source.ts:36-51`) → `sources/read_source` · BT sources/t3 «the source is read while another connection writes, and never written», «a source locked by its writer is retried…»
- [x] `fetch` a OpenRouter sin timeout: un servidor colgado bloquea `nf sync` (`sources/openrouter-prices.ts:95-105`) → `sources/openrouter_fetch` · leído: tampoco pone plazo. Se conserva la rareza
- [x] Un precio no numérico de OpenRouter invalida todo el catálogo (`sources/openrouter-prices.ts:28-61`) → `sources/openrouter_prices` · BT sources/prices «the catalog drops batch variants and rejects another payload», SRC
- [x] Miniaturas dependen de `sharp` (libvips); el port necesita equivalente o el enlace de reserva (`board/attachment-view.ts:9-61`) → `boarddata/attachment_view` · SRV «thumbnails: …», BT boarddata/attachment_view «a file that is no image gives no thumbnail»; con `pkg/image`, sin `sharp`
- [x] `model-traits.yaml` y la plantilla de policy se localizan junto al bundle: definir cómo viajan en Blood (`policy/model-traits.ts:42`, `cli/commands/policy.ts:36`) → `sources/model_traits`, `sources/skills` · SRC (`traits`), TS policy; viajan en la carpeta del paquete (hueco 16)
