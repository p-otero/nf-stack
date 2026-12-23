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
- [ ] BD de T3: `NF_T3_STATE` no vacío, si no `~/.t3/userdata/statev2.sqlite` (`system/home.ts:36`)
- [ ] Tarifas LiteLLM cacheadas por T3: `NF_PRICES` no vacío, si no `~/.t3/userdata/usage-model-rates.json` (`system/home.ts:42`)
- [ ] CLI de T3: `NF_T3_CLI`, luego `T3CODE_CLI_PATH`, si no `~/.t3/bin/t3` (`t3.cmd` en win32) (`coordination/coordinator-notifier.ts:85-100`)
- [ ] `.cmd`/`.bat` (sin distinguir mayúsculas) en win32 se trata como batch (`coordination/coordinator-notifier.ts:99`)
- [ ] BD ausente → `source_missing` `source database not found: <file>` (`sources/read-source.ts:30-35`)
- [ ] Conexión readonly, con scope, `PRAGMA query_only = ON`, todas las lecturas en una transacción (`sources/read-source.ts:36-43`)
- [ ] Reintento solo ante LockTimeoutError / SQLITE_BUSY: exponencial desde 100 ms, 3 veces (`sources/read-source.ts:12-19,45-51`)
- [ ] Nunca copia, hace checkpoint ni escribe la BD de T3 (`sources/read-source.ts:26-52`)
- [ ] Existencia de tabla: `SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?` (`sources/t3-liveness.ts:107`, `sources/t3-source.ts:134-138`)
- [ ] Tolerancia de versiones: no se comprueba versión de T3; se decide por presencia de tabla y por fila decodificable (solo la clave debe ser texto) (`sources/t3-source.ts:140,174,228,233`, `sources/t3-liveness.ts:264-269`)
- [ ] DDL exacto de las tablas T3 que usan los tests (`test/t3-state.ts:6-55`)

### 1.2 Lectura de consumo (`readT3(file, withTurns, prices)`)
- [ ] `SELECT provider_thread_id, thread_id, provider, provider_instance_id, payload_json FROM orchestration_v2_projection_provider_threads ORDER BY provider_thread_id` (`sources/t3-source.ts:146`)
- [ ] Tabla obligatoria: `source_schema` `<file> has no <table> table` (`sources/t3-source.ts:125,141`)
- [ ] Fila malformada se cuenta; sin `thread_id` se salta sin contar (`sources/t3-source.ts:149-156`)
- [ ] `payload.nativeThreadRef.nativeId` = id de sesión nativa (`sources/t3-source.ts:154`)
- [ ] Hilos `pi` (provider sin mayúsculas): mapa basename en minúsculas de `nativeId` (corta por `/` y `\`) → `{thread_id, is_subagent}`; gana el primero (`sources/t3-source.ts:119-123,164-168`)
- [ ] `SELECT subagent_id, thread_id, run_id, provider, child_thread_id, origin, started_at, completed_at, payload_json FROM orchestration_v2_projection_subagents ORDER BY subagent_id` (opcional) (`sources/t3-source.ts:174-177`)
- [ ] `origin`: `app_owned`→app_owned, `provider_native`→native, otro→malformada (`sources/t3-source.ts:187-192`)
- [ ] Spawn exige padre, `started_at` válido y, si app_owned, hijo; si no, malformada (`sources/t3-source.ts:196`)
- [ ] El hijo se añade a `subagentThreads` antes de validar el resto de la fila (`sources/t3-source.ts:184-185`)
- [ ] Clave `t3:subagent:<subagent_id>`; modelo `payload.model`; hijo null en nativos (`sources/t3-source.ts:201-211`)
- [ ] `is_subagent` de ficheros Pi se recalcula tras leer subagentes (`sources/t3-source.ts:218-220`)
- [ ] `SELECT attempt_id, run_id FROM orchestration_v2_projection_run_attempts WHERE attempt_id IS NOT NULL AND run_id IS NOT NULL` (opcional) (`sources/t3-source.ts:233-240`)
- [ ] `SELECT provider_turn_id, thread_id, provider_thread_id, run_attempt_id, status, started_at, completed_at, payload_json FROM orchestration_v2_projection_provider_turns ORDER BY provider_turn_id` (obligatoria si `withTurns`) (`sources/t3-source.ts:228,244-246`)
- [ ] Hilo del turno: `row.thread_id` ?? hilo del provider thread ?? null (`sources/t3-source.ts:253-255`)
- [ ] Turnos de Pi se saltan (se leen del JSONL) (`sources/t3-source.ts:257`)
- [ ] `turnTokenUsage.localCommand === true` se salta (`sources/t3-source.ts:262`)
- [ ] Payload no parseable se cuenta pero el turno sigue como `unavailable` (`sources/t3-source.ts:258-265`)
- [ ] `ts` = `completed_at` ?? `started_at` en ISO UTC; sin ninguno → `undated`, se salta (`sources/t3-source.ts:267-271`)
- [ ] Modelo: `payload.model` ?? `turnTokenUsage.models[0]` (`sources/t3-source.ts:272-273`)
- [ ] `run_id` vía `run_attempt_id`→run_attempts; `turn_id` = `nativeTurnRef.nativeId` ?? `provider_turn_id` (`sources/t3-source.ts:275-282`)
- [ ] Tokens: `inputTokens` incluye `cachedInputTokens` y `cacheCreationTokens`; no cacheado = entrada − lectura − escritura; negativo → 0 y estado `partial` (`sources/t3-source.ts:88-117,266`)
- [ ] Componentes de caché ausentes valen 0 solo si se conoce `inputTokens`; si no, quedan null (`sources/t3-source.ts:92-106`)
- [ ] Evento `t3:turn:<provider_turn_id>` (`sources/t3-source.ts:294`)
- [ ] Evento agregado `t3:sub:<provider_turn_id>` de `otherUsage` si entrada u salida > 0: coste null/`unknown`, caché y reasoning null, `is_subagent` true, hereda `usage_status` del turno (`sources/t3-source.ts:299-318`)
- [ ] Avisos: `T3: N malformed subagent rows were skipped` (`sources/t3-source.ts:214`)
- [ ] `T3 subagent projection is missing; subagent flags may be incomplete` (`sources/t3-source.ts:216`)
- [ ] `T3: N malformed rows were skipped` (`sources/t3-source.ts:224`)
- [ ] `T3: N unparseable turn payloads` (`sources/t3-source.ts:321`)
- [ ] `T3: N turns without a timestamp were skipped` (`sources/t3-source.ts:322`)

### 1.3 Delegaciones y envíos
- [ ] `SELECT thread_id, deleted_at FROM orchestration_v2_projection_threads WHERE thread_id LIKE '%delegate-task%'` (`sources/t3-liveness.ts:152`)
- [ ] Client request id = `decodeURIComponent` de lo que sigue al primer `:delegate-task:`; hilo no borrado preferido (`sources/t3-liveness.ts:104,117,161`)
- [ ] `SELECT thread_id, child_thread_id, payload_json FROM orchestration_v2_projection_subagents WHERE thread_id IN (…)`; hijo debe empezar por `thread:delegated-task:`; brief = `payload.prompt` ?? `""` (`sources/t3-liveness.ts:103,169-179`)
- [ ] Sin ids ni padres no se consulta nada; `subagent_projection` indica si la tabla existe (`sources/t3-liveness.ts:134-189`)
- [ ] `SELECT message_id, thread_id, run_id FROM orchestration_v2_projection_messages WHERE message_id IN (SELECT message_id FROM orchestration_v2_projection_messages WHERE message_id LIKE '%:thread-send:%') ORDER BY created_at` (`sources/t3-liveness.ts:218`)
- [ ] Id de envío = decode tras el **último** `:thread-send:`; exige `run_id`; gana el más antiguo; indecodificable ignorado; tabla ausente → vacío (`sources/t3-liveness.ts:195-231`)

### 1.4 Actividad de hilos
- [ ] `threads` y `runs` obligatorias (`source_schema`); lista vacía de ids → vacío (`sources/t3-liveness.ts:255-269`)
- [ ] `SELECT thread_id, deleted_at, archived_at FROM orchestration_v2_projection_threads WHERE thread_id IN (…)` (`sources/t3-liveness.ts:274`)
- [ ] `SELECT run_id, thread_id, ordinal, status, requested_at, completed_at FROM orchestration_v2_projection_runs WHERE thread_id IN (…) ORDER BY requested_at, ordinal`; `requested_at` inválido → malformada; status por defecto `unknown` (`sources/t3-liveness.ts:289`)
- [ ] `SELECT thread_id, run_id, MAX(updated_at) AS ts FROM orchestration_v2_projection_turn_items WHERE thread_id IN (…) AND run_id IS NOT NULL GROUP BY thread_id, run_id`, fuente `turn item` (`sources/t3-liveness.ts:331`)
- [ ] `SELECT n.thread_id AS thread_id, n.run_id AS run_id, MAX(COALESCE(pt.completed_at, pt.started_at)) AS ts FROM v2_provider_turns pt JOIN v2_nodes n ON n.node_id = pt.node_id WHERE n.thread_id IN (…) AND n.run_id IS NOT NULL AND pt.thread_id IN (…) GROUP BY n.thread_id, n.run_id`, fuente `provider turn` (`sources/t3-liveness.ts:356`)
- [ ] Mensajes: `MAX(updated_at)` por `thread_id, run_id` en `v2_messages`, fuente `message`, sin aviso si falta la tabla (`sources/t3-liveness.ts:380`)
- [ ] `SELECT rr.runtime_request_id, rr.thread_id, n.run_id AS run_id, rr.kind, rr.status, rr.created_at FROM v2_runtime_requests rr LEFT JOIN v2_nodes n ON n.node_id = rr.node_id WHERE rr.thread_id IN (…) AND rr.resolved_at IS NULL ORDER BY rr.created_at`; sin tabla nodes `NULL AS run_id`; primera por hilo; kind por defecto `request` (`sources/t3-liveness.ts:400-408`)
- [ ] `SELECT thread_id, run_id, payload_json FROM v2_turn_items WHERE type = 'error' AND thread_id IN (…) ORDER BY updated_at DESC`: el más nuevo por run, `payload.failure.{class,message}` (`sources/t3-liveness.ts:429`)
- [ ] Una actividad posterior sustituye solo si es estrictamente mayor (`sources/t3-liveness.ts:244-247`)
- [ ] `T3 turn item projection is missing; stall detection is coarser` (`sources/t3-liveness.ts:346`)
- [ ] `T3 provider turn or node projection is missing; stall detection is coarser` (`sources/t3-liveness.ts:375`)
- [ ] `T3 runtime request projection is missing; waiting attempts cannot be told` (`sources/t3-liveness.ts:424`)
- [ ] `T3: N malformed liveness rows were skipped` (`sources/t3-liveness.ts:461`)

### 1.5 Otras lecturas de T3
- [ ] Mensajes de usuario: `SELECT message_id, run_id, payload_json FROM v2_messages WHERE thread_id=? AND role='user' AND created_at >= ? ORDER BY created_at, message_id`; compara `payload.text` exacto (`sources/t3-messages.ts:36-59`)
- [ ] Proyectos: `SELECT workspace_root, deleted_at FROM projection_projects`, solo `deleted_at` null; cualquier error → `[]` (`sources/t3-projects.ts:17-34`)
- [ ] Títulos: `SELECT thread_id, title, created_at FROM v2_threads WHERE thread_id IN (…)`; título con trim no vacío (`sources/t3-threads.ts:27-49`)

### 1.6 Envío al coordinador por la CLI de T3
- [ ] argv `thread send --json <thread> -`, texto por stdin UTF-8 (`coordination/coordinator-notifier.ts:185,282`)
- [ ] Batch: `process.env.ComSpec ?? "cmd.exe"` con `/d /s /c ""<path>" <argv unido por espacios>"` y `windowsVerbatimArguments` (`coordination/coordinator-notifier.ts:102-109`)
- [ ] stdio en pipes, `windowsHide`, hereda el env del proceso nf (`coordination/coordinator-notifier.ts:163-167`)
- [ ] Timeout 15 000 ms → `child.kill` y `t3 did not answer within N ms` (unreachable) (`coordination/coordinator-notifier.ts:26,125,180`)
- [ ] stdout ≤ 64 KiB, stderr ≤ 4096 caracteres (`coordination/coordinator-notifier.ts:27-28`)
- [ ] CLI inexistente → `t3_missing` `<path> was not found` (`coordination/coordinator-notifier.ts:118-124,219`)
- [ ] Respuesta JSON `{threadId, messageId, runId?, delivery?}`; `delivery` `queued` → queued, otro → started (`coordination/coordinator-notifier.ts:30-35,113`)
- [ ] Exit 0 sin JSON → rejected con la primera línea de stdout o `t3 printed no JSON result` (`coordination/coordinator-notifier.ts:133-139`)
- [ ] stderr `^No running T3 Code server uses ` → server_not_running (`coordination/coordinator-notifier.ts:43-52`)
- [ ] stderr `^T3 Code has moved or been removed\.` → t3_missing (`coordination/coordinator-notifier.ts:43-52`)
- [ ] stderr `^Could not reach the T3 Code server ` → unreachable (`coordination/coordinator-notifier.ts:43-52`)
- [ ] stderr `^Thread \S+ (?:was not found|is deleted)\b` (i) → thread_not_found (`coordination/coordinator-notifier.ts:43-52`)
- [ ] stderr → rejected: `The message is empty.`, `'…' is not a thread id.`, `Thread X is archived`, `Thread X is waiting on `, `The server refused the (arguments|request): `, `This T3 Code server has no X tool.` (`coordination/coordinator-notifier.ts:43-52`)
- [ ] Por defecto unreachable: primera línea de stderr o `t3 exited with N|no status` (`coordination/coordinator-notifier.ts:147-154`)
- [ ] Antes de **cada** envío comprueba en la BD si el mensaje ya llegó (errores → null); si está, lo marca enviado sin reenviar; luego claim (`coordination/coordinator-notifier.ts:263-269,290,315`)
- [ ] Destinatario debe seguir registrado: `'x' is not a coordinator thread of the project` (`coordination/coordinator-notifier.ts:305`)
- [ ] Solo envía mensajes de esta máquina (`coordination/coordinator-notifier.ts:314`)
- [ ] Id de hilo `^[A-Za-z0-9:_-]+$`; si no, `'x' is not a T3 thread id` (única defensa del argv sin escapar) (`domain/validate.ts:28`, `coordination/coordinator-notifier.ts:329`)

### 1.7 Enlaces a hilos
- [ ] Parse `^t3-thread:\/\/v2\/([^/?#]+)\/([^/?#]+)\/?$` (i) + `decodeURIComponent`; indecodificable → null (`domain/thread-link.ts:1-30`)
- [ ] Deep link `t3code://threads/<environment>/<encodeURIComponent(thread_id)>` si `t3DeepLinks` y hay hilo y entorno (`board/attempt-presentation.ts:53-77`)
- [ ] Entorno: `attempt.environment_id` → el del enlace → `project.coordinator_environment_id` (`board/attempt-presentation.ts:53-77`)
- [ ] Si no, enlace grabado salvo esquema `t3-thread` (`board/attempt-presentation.ts:53-77`)

### 1.8 Reglas de liveness
- [ ] Defaults: stall 20 min, dispatch timeout 15 min (`contracts/attempt.ts:70,73`)
- [ ] Estados fallidos: `cancelled`, `interrupted`, `rolled_back`, `failed` (`domain/liveness.ts:57-61`)
- [ ] Patrones de fallo en orden quota → throttled → auth → context_exhausted → availability → failed (`domain/liveness.ts:67-91`)
- [ ] Run del intento: `run_id` exacto; si no, el último; en reuse, el último con `requested_at` ≥ `started_at` (`domain/liveness.ts:99-114`)
- [ ] Edad: `N minute(s)`, ≥ 60 → `N hour(s)` (floor) (`domain/liveness.ts:118-128`)
- [ ] running/stalled: ahora − (`last_activity` ?? `requested_at`) > stall; evidencia `run N status; last <source> X ago` / `no turn item, provider turn or message for X since it was requested` (`domain/liveness.ts:130-168`)
- [ ] Razones `No activity for X; run N still open`, `Run N is S; last <source> X ago`, `Run N is S; no activity for X` (`domain/liveness.ts:130-168`)
- [ ] Pendiente: `T3 has not created the delegated thread for client request X yet`; `Sent just now|X ago; T3 has not started it yet` / `Sent; T3 has not started it yet` (`domain/liveness.ts:175-200`)
- [ ] Dispatch caducado: espera > timeout·60000 (`domain/liveness.ts:203`)
- [ ] Textos stale: `no T3 thread X after the attempt started at S (dispatch timeout Nm)`, `No conversation X after it started; the dispatch is lost`, `no T3 thread and an unreadable start time (dispatch timeout Nm)`, `No conversation was ever recorded for this attempt` (`domain/liveness.ts:212-236`)
- [ ] Orden de `classifyThread`: sin hilo → missing; borrado → missing; sin run → running; waiting_input; completed; fallido; running/stalled (`domain/liveness.ts:243-358`)
- [ ] missing: `the attempt has no T3 thread id`/`No conversation is recorded for this attempt`; `thread X is not in T3`/`Its conversation is no longer in T3`; `thread X was deleted N minutes ago`/`Its conversation was deleted X ago` (`domain/liveness.ts:243-358`)
- [ ] sin run: `T3 has not recorded the run for this attempt yet`, `no run requested since the attempt started at S`, `thread X has no runs yet`; razones `T3 has not recorded this attempt's run yet`, `T3 has not started this send yet`, `Its conversation has no runs yet` (`domain/liveness.ts:243-358`)
- [ ] waiting_input si `request.run_id` es null o el mismo run: `<kind> request <id> has been unresolved since <ts>` / `Waiting for <kind con _→espacio> for X` (`domain/liveness.ts:243-358`)
- [ ] finished_ok: `run N completed at T` / `Run N completed X ago` (`domain/liveness.ts:243-358`)
- [ ] finished_failed: `run N S at T: <mensaje|no error message>` / `Run N S X ago` (`domain/liveness.ts:243-358`)
- [ ] Ordinal ausente → `?`; hora null → `an unknown time` (`domain/liveness.ts:243-358`)
- [ ] Enlace de dispatch solo para `delegate_task` sin hilo y con `client_request_id` (`attempts/delegated-bindings.ts:12-22`)
- [ ] Binding: id exacto no reclamado; si no, hijo único bajo su coordinador cuyo brief nombra la clave como token completo y no nombra otra (`attempts/delegated-bindings.ts:25-86`)
- [ ] `readSentRuns` fija hilo y run exacto del intento por `client_request_id` (`attempts/attempt-liveness.ts:165-178`)
- [ ] La caducidad se decide aunque T3 no sea legible; el resto queda con liveness null (`attempts/attempt-liveness.ts:225-245`)
- [ ] `T3 subagent projection is missing; a dispatched attempt cannot bind to its delegated thread` (`attempts/attempt-liveness.ts:195`)
- [ ] `bestEffort`: `T3 state unavailable: …`, evidencia `the T3 state database could not be read`, razón `T3's state database could not be read` (`attempts/attempt-liveness.ts:204,258-259`)
- [ ] `--apply`: missing→`unknown`, finished_failed→`failed` (clase de T3), stale_dispatch→`failed` `dispatch_lost`, dispatching con hilo vivo→`active` (`attempts/attempt-liveness.ts:53-111,325-357`)
- [ ] `--apply` guarda el hilo enlazado aunque no cambie el estado; actor coordinator; nunca marca éxito ni toca la tarea (`attempts/attempt-liveness.ts:308-335`)
- [ ] `delegatedThreadBinding`: misma lógica en solo lectura para un intento, excluyendo hilos de otros intentos (`attempts/attempt-liveness.ts:292-306`)
- [ ] Campos de `AttemptLivenessView` y del informe (`attempts/attempt-liveness.ts:246-261,371-379`)

### 1.9 `t3.json` del proyecto
- [ ] `<root>/t3.json`; `$schema` `https://t3.codes/schema/t3.json` se añade primero si falta (`system/t3-project-file.ts:12-13,100`)
- [ ] Script `{name "Board", command "nf serve"|"nf serve --port N", icon "play", previewUrl "http://localhost:<port>/?project=<prefix>", autoOpenPreview true, runOnWorktreeCreate false}` (`system/t3-project-file.ts:68-75`)
- [ ] Iconos admitidos `play|test|lint|configure|build|debug` (`system/t3-project-file.ts:17`)
- [ ] Sustituye en su sitio la entrada del mismo nombre o la añade al final; conserva claves desconocidas (`system/t3-project-file.ts:90`)
- [ ] `JSON.stringify(…, null, 2) + "\n"`; no reescribe si es igual; escritura no atómica (`system/t3-project-file.ts:130-132`)
- [ ] `invalid_t3_project_file` `invalid <file>:\n  json: …` / `expected a JSON object`; `t3_project_file_unreadable` `<file> cannot be read: …`; `t3_project_file_unwritable` (`system/t3-project-file.ts:81,111,135`)
- [ ] Salida CLI `nf t3 init: created|updated|unchanged <file>` (`cli/commands/t3.ts:8-33`)

### 1.10 Capabilities del orquestador
- [ ] Payload `{providers:[{providerInstanceId, displayName?, models?:[{id, label?, options?:[{id, values?, default?}]}], canRunChildTask?, constraints?}]}`; campos desconocidos ignorados (`sources/orchestrator-capabilities.ts:13-37`)
- [ ] `displayName` y `label` admiten null; valores de opción string/boolean/número finito (`sources/orchestrator-capabilities.ts:13-33`)
- [ ] `canRunChildTask` por defecto false; `/disabled/i` en `constraints` → `disabled` (`sources/orchestrator-capabilities.ts:42,54-68`)
- [ ] `invalid_catalog` `<source> is not valid JSON; pipe the orchestrator_capabilities result to 'nf policy check'` (`sources/orchestrator-capabilities.ts:80-83`)
- [ ] `invalid_catalog` `invalid catalog from <source>:\n  …` (`sources/orchestrator-capabilities.ts:87-90`)
- [ ] Forma guardada `Catalog {environment_id, checked_at, providers:[{provider_instance_id, display_name, can_run_child_task, disabled, constraints, models:[{id, label, options:[{id, values, default?}]}]}]}` (`contracts/policy.ts:244-280`)
- [ ] Fusión: modelos, opciones y valores se acumulan; el estado de la instancia es el más nuevo (`domain/policy.ts:68-156`)
- [ ] Tabla `catalog_snapshots`; JSON corrupto → `corrupt_store` (`persistence/policy.persistence.ts:28-87`)

## 2. Sincronización de consumo

### 2.1 Orquestación
- [ ] Raíz de Pi: `NF_PI_SESSIONS` ?? `~/.pi/agent/sessions` (`cli/commands/sync.ts:24`, `cli/commands/serve.ts:355`)
- [ ] Fuentes `t3|pi|all`; `invalid --source 'x' (t3|pi|all)`; formato de texto de `nf sync` (`cli/commands/sync.ts:24-61`)
- [ ] T3 se lee siempre, aun con `--source pi`, para mapear ficheros a hilos (`usage/usage-sync.ts:104-108`)
- [ ] Orden de resultados: t3, luego pi (`usage/usage-sync.ts:174-201`)
- [ ] Todo el apply en una transacción del store; dry-run sin transacción ni escrituras (`usage/usage-sync.ts:210`)
- [ ] Orden: spawns → eventos (por fuente) → reatribuir spawns → reatribuir eventos → backfill coordinadores → backfill entornos → `sync_state` (`usage/usage-sync.ts:126-206`)
- [ ] Hijos planificados desde la fuente pisan los guardados, para que dry-run vea lo mismo (`usage/usage-sync.ts:121-124`)
- [ ] Cursor = `ts` máximo de los eventos, solo informativo: cada pasada relee todo (`usage/usage-sync.ts:57-61,167`)
- [ ] Estado por fuente: `ok`, `partial` si hay avisos, `failed` si error (contadores a 0, cursor null) (`usage/usage-sync.ts:63-80,157`)
- [ ] `T3 thread mapping unavailable: …` cuando solo se pide Pi y T3 falla (`usage/usage-sync.ts:188`)
- [ ] `source_unavailable` si falla la única fuente pedida o todas; `no usage source available` (`usage/usage-sync.ts:229-237`)
- [ ] Ese error se lanza **después** del commit: `sync_state` ya quedó `failed` (`usage/usage-sync.ts:206-237`)
- [ ] Forma de `SyncResult` (`dry_run, price_date, price_sources, sources, seen, inserted, updated, skipped, attributed, coordination, unattributed, spawns, warnings`) (`usage/usage-sync.ts:214-228`)

### 2.2 Persistencia y dedupe
- [ ] Clave única `source_key`; existente se actualiza en su sitio con el mismo id, nuevo recibe ULID (`persistence/usage.persistence.ts:150-209`)
- [ ] 18 campos comparados para decidir `skipped` (`persistence/usage.persistence.ts:47-74`)
- [ ] Un cambio solo de atribución no cuenta como `updated`: lo aplica `reattributeEvents` (`persistence/usage.persistence.ts:173-183,224-252`)
- [ ] En dry-run una clave nueva repetida no entra en `existing` (`persistence/usage.persistence.ts:184-206`)
- [ ] `INSERT INTO sync_state … ON CONFLICT (source) DO UPDATE SET …` (`persistence/usage.persistence.ts:254-277`)
- [ ] `SELECT source, cursor, last_run_at, last_status, last_error, inserted, updated, skipped FROM sync_state ORDER BY source` (`persistence/usage.persistence.ts:291-296`)
- [ ] Spawns: 8 campos comparados + `attempt_id`; ULID nuevo o update por id (`persistence/subagent.persistence.ts:24-38,82-131`)

### 2.3 Atribución
- [ ] Coordinadores = `projects.coordinator_thread_id` ∪ `coordinator_threads` ∪ extra (`persistence/usage.persistence.ts:100-113`)
- [ ] Ventanas por hilo ordenadas por inicio y luego `id.localeCompare`; fechas ilegibles se descartan (`persistence/usage.persistence.ts:114-132`)
- [ ] Hilo coordinador → `coordination`; si no, última ventana que contiene `ts` (inclusiva) → `attempt`; si no, `unattributed` (`domain/attribution.ts:26-61`)
- [ ] `attributeParent`: solo no atribuidos en hilos que no alojan ningún intento (`domain/attribution.ts:52`)
- [ ] Hijo app_owned → intento cuya ventana lo lanzó (`persistence/subagent.persistence.ts:68-79,170-181`)
- [ ] Spawns reatribuidos en cada pasada (`persistence/subagent.persistence.ts:134-152`)
- [ ] Registrar un coordinador reasigna sus turnos: `attempt_id = NULL, parent_attempt_id = NULL, bucket = 'coordination'` (`persistence/usage.persistence.ts:215-221`, `persistence/coordinators.persistence.ts:151-171`)
- [ ] Backfill de coordinador: turno más cercano con `ts <= inicio` (`ts DESC, id DESC`), si no el primero posterior (`ts, id`), si no el hilo único con modelo null; nunca pisa un valor grabado (`persistence/coordinators.persistence.ts:47-133`)

### 2.4 Pi JSONL
- [ ] Recorrido recursivo de `.jsonl`; directorios ilegibles ignorados; orden por unidades de código (`sources/pi-source.ts:45-62`)
- [ ] Cabecera = primera línea dentro de 64 KiB; `id` y `parentSession` (`sources/pi-source.ts:64-94`)
- [ ] Orden padres primero por profundidad, con guardia de ciclos; padre ausente → profundidad 1; empate por `localeCompare` en minúsculas (`sources/pi-source.ts:95-114`)
- [ ] Hilo por basename en minúsculas del fichero (`sources/pi-source.ts:130`)
- [ ] Divide por `\n`; en blanco se salta; no-JSON → malformada; JSON no objeto se ignora sin contar (`sources/pi-source.ts:150-155`)
- [ ] Un fichero de sesión ilegible cuenta como una entrada malformada y sigue (`sources/pi-source.ts:141-146`)
- [ ] Solo `type "message"` con `message.role "assistant"` (`sources/pi-source.ts:156-158`)
- [ ] Orden de comprobaciones: timestamp (undated) → clave (malformada) → duplicado (`sources/pi-source.ts:158-190`)
- [ ] Clave `pi:r:<responseId>`; si no, `pi:e:<entryId>:<ts>` (`sources/pi-source.ts:177-185`)
- [ ] `usage {input, output, cacheRead, cacheWrite, reasoning, cost.total}` (`sources/pi-source.ts:158-205`)
- [ ] Coste `reported` si `cost.total` > 0 (`price_source "pi"`, fecha null); uso `unavailable` → `unknown`; si no, estimación (`sources/pi-source.ts:194-205`)
- [ ] `run_id` null, `turn_id` = id de entrada, `provider` = `message.provider` (`sources/pi-source.ts:194-225`)
- [ ] `Pi: N malformed entries were skipped`, `Pi: N assistant entries without a timestamp were skipped` (`sources/pi-source.ts:227-229`)
- [ ] `source_missing` `Pi sessions directory not found: <root>`; otros → `source_unavailable` (`sources/pi-source.ts:252`)

### 2.5 Normalización
- [ ] `tokenCount`: finito ≥ 0, truncado; si no null (`domain/usage.ts:34`)
- [ ] `money`: finito ≥ 0 (`domain/usage.ts:38`)
- [ ] `utcTimestamp`: `Date.parse` → `toISOString` (`domain/usage.ts:43`)
- [ ] `textId`: string con trim no vacío (`domain/usage.ts:53`)
- [ ] `usageStatus`: el declarado gana; 0 conocidos→unavailable, 4→complete, resto→partial (`domain/usage.ts:68-79`)
- [ ] `canonicalModelId`: prueba sufijos desde el último segmento, gana el primero conocido (`domain/usage.ts:97-104`); `modelAliases` (`domain/usage.ts:107`)

### 2.6 Precios
- [ ] `priceKeys`: trim, minúsculas, quita `[...]` final; `[tras la primera /, completo]` (`domain/prices.ts:35-43`)
- [ ] `priceSourceText`: `source date` unidos por ` · ` (`domain/prices.ts:55`)
- [ ] `estimateCost`: modelo, tarifa, entrada o salida null → `unknown`; tokens de caché > 0 sin tarifa → `unknown`; `toFixed(12)`; `price_date` = fecha de la capa (`domain/prices.ts:64-89`)
- [ ] Calidad de coste: `reported` | `estimated` | `unknown` (`domain/prices.ts:64-89`, `sources/pi-source.ts:194-205`)
- [ ] LiteLLM: `document` o raíz; array → tabla vacía; fecha `fetchedAtMs` o mtime (`sources/prices.ts:22-60`)
- [ ] Campos `input_cost_per_token`, `output_cost_per_token`, `cache_read_input_token_cost`, `cache_creation_input_token_cost` (`sources/prices.ts:22-27`)
- [ ] `price file not readable: <f>`, `price file is not valid JSON: <f>` (`sources/prices.ts:46,49`)
- [ ] Una capa solo responde si tiene entrada y salida (`sources/prices.ts:81`)
- [ ] Manual (`prices` de policy.yaml): `per_m / 1e6`, claves ordenadas, gana el primer alias, caché null (`sources/prices.ts:87-101`)
- [ ] Cadena litellm → openrouter (id `openrouter` de traits, caché null) → manual (`sources/prices.ts:152-163`)
- [ ] `price_date` del resultado = fecha de LiteLLM; la de OpenRouter es `fetched_at.slice(0,10)`; manual null (`sources/prices.ts:104,136-163`)
- [ ] policy.yaml inválido solo pierde los precios manuales (`cli/prices.ts:15-17`)
- [ ] OpenRouter: `GET https://openrouter.ai/api/v1/models`, cabecera `accept: application/json`, sin auth ni timeout (`sources/openrouter-prices.ts:9,95-105`)
- [ ] Edad máxima 7 días (`sources/openrouter-prices.ts:12,107-110`)
- [ ] Descarta ids con `:batch` y no finitos; un `pricing` no numérico invalida toda la respuesta (`sources/openrouter-prices.ts:28-68`)
- [ ] Caché `$NF_HOME/openrouter-models.json` `{fetched_at, models:{id:{input,output}}}` + `\n`, vía `.tmp` + rename (`sources/openrouter-prices.ts:46-48,84-89`)
- [ ] Caché ilegible o malformada = ausente (`sources/openrouter-prices.ts:72-82`)
- [ ] `NF_OFFLINE` no vacío = solo caché; con caché vieja no avisa (`cli/prices.ts:6`, `sources/openrouter-prices.ts:132-139`)
- [ ] `openrouter prices unavailable: <file> not cached and NF_OFFLINE is set`; `openrouter prices unavailable: …`; `openrouter prices stale (<fetched_at>): …` (`sources/openrouter-prices.ts:135-152`)
- [ ] `price_catalog_unavailable` `OpenRouter catalog: HTTP N|<error>`; `bad_price_catalog` `<url>: not the models JSON nf expects` (`sources/openrouter-prices.ts:50-60,91-104`)
- [ ] `board` y `serve` usan solo precios cacheados (`cli/prices.ts:40`)

### 2.7 Scheduler y estado
- [ ] Single-flight: una petición durante una pasada se une y recibe el mismo resultado (`usage/sync-scheduler.ts:91-123`)
- [ ] Sin fuentes: `skipped` `no T3 or Pi usage source is readable`; disponible si existe la BD de T3 **o** la raíz de Pi (`usage/sync-scheduler.ts:27,55-57,92-96,187-189`)
- [ ] Primera pasada inmediata y luego espaciada desde el final (`Schedule.spaced`); null = apagado (`usage/sync-scheduler.ts:133-136`)
- [ ] Watcher cada 10 000 ms sobre `latestAttemptEnd`; línea base al arrancar; sincroniza si cambia (`usage/sync-scheduler.ts:25,125-145`)
- [ ] Nunca lanza: `ok|failed|skipped` con `at`; interrupción libera el in-flight (`usage/sync-scheduler.ts:64-77,114-121`)
- [ ] Los precios se releen en cada pasada (`usage/sync-scheduler.ts:161-186`)
- [ ] `SyncView {lastRunAt = máximo last_run_at, running, error, skipped}` (`usage/sync-status.ts:18-37`)

## 3. Estadísticas y telemetría

### 3.1 `nf stats`
- [ ] `costSummary`: suma de costes conocidos, null si ninguno; calidad `unknown` si nada tiene precio, `estimated` si alguno es estimado o desconocido, si no `reported`; contadores; `toFixed(12)` (`usage/usage-stats.ts:53-80`)
- [ ] `tokenSum`: null si ninguna fila conoce el campo (`usage/usage-stats.ts:83`)
- [ ] `priceSources`: únicos y ordenados de filas con precio (`usage/usage-stats.ts:93`)
- [ ] Totales: columnas de tokens excluyen `t3:sub:`; `aggregate {events, input, output}` aparte; coste y eventos sobre todo; `subagent_events` (`usage/usage-stats.ts:100-118`)
- [ ] Clave de grupo: task/attempt → key o bucket; model `(unknown)`; profile `(no profile)` o bucket; month `ts.slice(0,7)` (`usage/usage-stats.ts:120-130`)
- [ ] Orden: normales, coordination, unattributed; dentro `localeCompare` (`usage/usage-stats.ts:132,282-286`)
- [ ] Alias de modelo fusionan filas; modelos solo con spawns tienen fila vacía (`usage/usage-stats.ts:233-258`)
- [ ] Suma de spawns por fila y total (`usage/usage-stats.ts:260-270,294`)
- [ ] Tiempo de pared solo `--by task` y con exactamente una tarea en la fila (`usage/usage-stats.ts:185-193`)
- [ ] `invalid group 'x' (one of …)`; `no_project` `stats need a project or --all-projects` (`usage/usage-stats.ts:202,215`)
- [ ] `taskUsage`: intentos con filas propias, subagentes por kind/model con uso del hijo, `cost_to_acceptance` = coste total, `done` (`usage/usage-stats.ts:330-374`)
- [ ] SQL base de eventos con `COALESCE` de intento propio y padre (`persistence/usage-queries.persistence.ts:315-351`)
- [ ] Ámbito proyecto: intentos propios, padres y coordinación de sus hilos (`persistence/usage-queries.persistence.ts:333-344`)
- [ ] SQL de spawns por intento, modelo, estrategia, contexto y coordinador (`persistence/subagent.persistence.ts:183-306`)

### 3.2 Tiempo de pared
- [ ] `wall_ms` = max(último fin o ahora, aceptación) − min(inicio) (`usage/route-block-time.ts:127-156`)
- [ ] Sin spans válidos o fin < inicio → todo null (`UNKNOWN_WALL_TIME`) (`usage/route-block-time.ts:25,140,145`)
- [ ] Algún intento sin ruta → `blocked_on_route_ms` y `wall_ms_excluding_blocks` null, nunca 0 (`usage/route-block-time.ts:146-148`)
- [ ] Bloqueado = unión de bloqueos de las rutas usadas (provider + modelo canónico) recortada a la ventana (`usage/route-block-time.ts:73-120`)
- [ ] Rutas = fallbacks + modelo pedido + modelo ejecutado; fallback malformado se omite (`usage/route-block-time.ts:36-71`)
- [ ] Aceptación = `MAX(created_at)` con `to_status = 'done'` (`persistence/usage-queries.persistence.ts:304-313`)

### 3.3 Comparaciones
- [ ] Estrategia: `first_pass_rate` = first_pass / n, null si n = 0; coste solo de tareas `done`; orden STRATEGIES, null, coordination (`usage/usage-comparisons.ts:84-134`)
- [ ] Fila de coordinación solo con hilos y (costes o spawns); nunca con `--all-projects` (`usage/usage-comparisons.ts:61-77`)
- [ ] Contexto: tareas `COUNT(DISTINCT)` (una tarea puede salir en varias filas), orden CONTEXT_MODES (`usage/usage-comparisons.ts:142-187`, `persistence/usage-queries.persistence.ts:183-224`)
- [ ] Coordinador: tareas, aceptadas, repairs, `human_interventions`, coste de coordinación y de workers (`usage/usage-comparisons.ts:297-399`, `persistence/coordinators.persistence.ts:209-281`)
- [ ] `cost_per_accepted` = conocido(coord + worker) / aceptadas, `toFixed(12)`; null si 0 aceptadas o ningún coste conocido (`usage/usage-comparisons.ts:253-264`)
- [ ] Desglose por perfil con coordinación vacía; nulls al final, `localeCompare` (`usage/usage-comparisons.ts:236,382-388`)
- [ ] Review: última decisión por `MAX(id)`; indecodificable → `no_decision`; repairs/n/first_pass/rate por rama (`usage/review-stats.ts:24-132`, `persistence/usage-queries.persistence.ts:242-277`)
- [ ] Orden de reglas: REVIEW_RULE, desconocidas alfabéticas, `no_decision` al final (`usage/review-stats.ts:31-38,129`)

### 3.4 Telemetría del board
- [ ] Eventos aceptados = de tareas `done`; base/repair según `attempt_repair_of` (`usage/telemetry.ts:54-100`)
- [ ] Mediana de las sumas de coste por tarea; `costPerAcceptedTask` = coste / nº done (`usage/telemetry.ts:54-100`)
- [ ] Repairs = intentos repair distintos con eventos; `firstPass {accepted, total}` (`usage/telemetry.ts:54-100`)
- [ ] Totales excluyen coordinación; bloque `coordination {cost, tokens, spawns}` aparte (`usage/telemetry.ts:189-210`)
- [ ] Rango = min/max `ts`; si no hay, `at`; si no, epoch 0 (`usage/telemetry.ts:212-217`)
- [ ] `unpriced {events, tokens}` (`usage/telemetry.ts:218,231`)
- [ ] Filas agrupadas; coordinador desde `attempt.coordinator_model`; fila COORDINATION con color null (`usage/telemetry.ts:248-367`)
- [ ] Orden: rango de estrategia, coste desc (null al final), etiqueta por unidades de código (`usage/telemetry.ts:373-384`)
- [ ] Share null para coordinación (`usage/telemetry.ts:386-395`)
- [ ] Etiquetas `none`, `(no profile)`, `(unknown)`, `(no strategy)`, `KEY · title` (`usage/telemetry-labels.ts:2-5`)
- [ ] `costQuantity`: reported → `measured`/`pi`; si no → `estimated`/`litellm` **siempre**, aunque el precio venga de otra capa (`usage/telemetry-metrics.ts:24`)
- [ ] Tokens `measured` sin agregados (`usage/telemetry-metrics.ts:54-87`)
- [ ] `cacheShare` = cacheRead / (input + cacheRead + cacheWrite), `toFixed(12)`; null si ≤ 0 (`usage/telemetry-metrics.ts:89`)
- [ ] `cacheSavings` = Σ (tarifa input − cache_read) · tokens; cuenta eventos/tokens sin precio (`usage/telemetry-metrics.ts:100-126`)
- [ ] Mediana, `perAccepted` y share como `derived` (`usage/telemetry-metrics.ts:129-146`)
- [ ] Caché por contexto en orden fresh, reuse, fork, compact; se omite sin intentos ni eventos; `attempts {newWork, repair}` (`usage/telemetry-cache.ts:22-90`)
- [ ] Caché por modelo: cacheRead desc (null = −1), luego id (`usage/telemetry-cache.ts:93-118`)
- [ ] Serie diaria por día UTC `ts.slice(0,10)`: workers / coordination (`usage/telemetry-cache.ts:121-142`)
- [ ] Color FNV-1a 32 bits sobre unidades UTF-16 (`Math.imul`, `>>> 0`), `% TELEMETRY_COLORS + 1`; si caben en la paleta, numeración ordenada (`domain/telemetry.ts:4-31`)

## 4. Policy

### 4.1 YAML y validación
- [ ] `$NF_HOME/policy.yaml` (`policy/policy-file.ts:19`)
- [ ] Lectura con `yaml.parse` simple (`policy/policy-file.ts:172`); error `yaml: <primera línea>` (`policy/policy-file.ts:167`)
- [ ] `invalid policy <src>:\n  <issue>\n  …` (`policy/policy-file.ts:23-27`)
- [ ] Si falla el decode completo se valida por secciones; `<key>: Missing key`; `prices` y `limits` no están en la lista y usan los issues globales (`policy/policy-file.ts:29-69,179-192`)
- [ ] Formato de ruta `a.b[0].c: message`; segmento numérico → `[n]`, también en claves de mapa numéricas (`domain/schema-errors.ts:6-16`)
- [ ] `profiles: must define at least one profile`; `profiles.X: must list at least one candidate` (`policy/policy-file.ts:81-157`)
- [ ] `profiles.X[i]` o `profiles.X.candidates[i]: duplicate route k` (`policy/policy-file.ts:81-157`)
- [ ] `profiles.X.max_input_per_m|max_output_per_m: must be a price above 0, got v`; `profiles.X.models[i]: must not be empty` (`policy/policy-file.ts:81-157`)
- [ ] `disabled[i]: expected provider:model, got 'x'` (`policy/policy-file.ts:81-157`)
- [ ] `review_gate.sample_rate: must be between 0 and 1, got v` / `required when review_gate.default is sample` (`policy/policy-file.ts:81-157`)
- [ ] `review_gate.always_when.diff_lines_over|never_when.diff_lines_under: must be 0 or more, got v` (`policy/policy-file.ts:81-157`)
- [ ] `review_gate.ignore_paths|note_paths|always_when.paths[i]: must not be empty` (`policy/policy-file.ts:81-157`)
- [ ] `limits.max_writers|max_reviews: must be a cap of at least 1, got v`; `limits.per_route['k']: expected provider:model, got 'k'` / `must be a cap of at least 1, got v` (`policy/policy-file.ts:81-157`)
- [ ] Perfil como lista simple se normaliza a `{candidates}` (`policy/policy-file.ts:160`)
- [ ] Esquema completo: `version` 1, `max_repair_cycles` y `reasoning_escalations` enteros, minutos ≥ 1, opciones string/boolean/finito (`contracts/policy.ts:1-184`)
- [ ] `no_policy` `<file> not found; run 'nf policy propose --init' to create it from the catalog` (`policy/policy-file.ts:202`)
- [ ] `no_template` `policy template F cannot be read` / `policy template F is missing from this nf checkout` (`policy/policy-file.ts:221,238`)
- [ ] `ensurePolicyFile`: mkdir + copia byte a byte (`policy/policy-file.ts:229-245`)
- [ ] `parseRouteRef`: divide en el primer `:`, ambas partes no vacías; `routeKey` `provider:model` (`contracts/policy.ts:232-243`)
- [ ] Rasgos YAML de la plantilla: comentarios de cabecera y de fin de línea, mapas de bloque, candidatos `- { provider: pi, … }`, `[ review ]` con espacios, `[]`, `{}`; **sin** anclas, alias, tags, multidocumento ni escalares de bloque (`skills/nf-meta/references/policy.example.yaml:1`)
- [ ] Plantilla en `defaultSkillsDir()/nf-meta/references/policy.example.yaml` (`cli/commands/policy.ts:36`)

### 4.2 Traits
- [ ] `model-traits.yaml` junto al fuente y copiado en dist: version 1, perfiles `[bounded, reasoning, lookup, review, frontier]`, limit 6, 15 entradas (`policy/model-traits.ts:42`, `policy/model-traits.yaml:9-13`)
- [ ] Entrada `{pattern, family, openrouter?, reasoning, reasoning_options, context_window, profiles{rank, options?, max?}}` (`policy/model-traits.yaml:16-25`)
- [ ] Glob `*`→`.*`, anclado, sin mayúsculas, gana la primera (`policy/model-traits.ts:73-82`)
- [ ] `profiles: duplicate profile name`; `limit: must be 1 or more`; `models[i].pattern: must not be empty`; `models[i].openrouter: must not name a batch variant` (`policy/model-traits.ts:51-71`)
- [ ] `models[i].profiles.N: not a declared profile`; `….rank: must be 1 or more`; `models[i].profiles.N: option 'x' is not in reasoning_options` (`policy/model-traits.ts:51-71`)
- [ ] `invalid_traits` `invalid model traits <file>:\n  …`; `file cannot be read`; `yaml: <mensaje completo>` (a diferencia de policy, no solo la primera línea) (`policy/model-traits.ts:85-103`)

### 4.3 Ranking y plan
- [ ] `compareText` por unidades de código (`policy/policy-ranking.ts:8`)
- [ ] Precio `$a/$b per M (source)`, `toFixed(4)` sin ceros finales; `price unknown`; puntuación entrada + salida o ∞ (`policy/policy-ranking.ts:15,30`)
- [ ] `over cap > max input $x/M, max output $y/M`; `price unknown > capped profile needs a models allow-list` (`policy/policy-ranking.ts:49-63`)
- [ ] Solo providers habilitados que ejecutan hijos (`policy/policy-ranking.ts:87`)
- [ ] Opciones filtradas por valores del catálogo con igualdad estricta (`policy/policy-ranking.ts:108`)
- [ ] `rank N · family · price`; `unclassified in model traits · …`; `no <profile> rank in model traits · …` (`policy/policy-ranking.ts:126`)
- [ ] Ausencia de provider o hueco de catálogo (`policy/policy-ranking.ts:138-147`)
- [ ] Orden rank, precio, family, provider, model; UNRANKED = `MAX_SAFE_INTEGER` (`policy/policy-ranking.ts:156`)
- [ ] Acciones `add/keep/reorder/remove/unavailable/over_cap` (`policy/policy-plan.ts:20`)
- [ ] Existentes: `already disabled in policy`; pinned → keep `pinned · info · cap · broken: reason`; provider ausente → remove; hueco → unavailable + `disabled_add`; tope → over_cap (`policy/policy-plan.ts:90-133`)
- [ ] Altas: omite disabled, existentes, bloqueadas, sin fit y fuera de `models` (`policy/policy-plan.ts:147-184`)
- [ ] Conserva orden (`policy/policy-plan.ts:198`); `--reorder` añade ` · moved from a to b` (`policy/policy-plan.ts:214-255`)
- [ ] Capacidad = limit − escritos; si se quitarían todos → unavailable + disable (`policy/policy-plan.ts:262-269`)
- [ ] Rechazos en orden: `disabled in policy`, `excluded by --exclude`, `route blocked (R, no reset|until X)`, `provider 'x' not in E catalog`, `provider 'x' disabled in E catalog`, `provider 'x' cannot run child tasks`, `model not in E catalog`, `option|max_options 'x' not offered`, `option 'x' value <JSON> not accepted`, `cap · price` (`domain/policy.ts:203-267`)
- [ ] Drift (`domain/policy.ts:290-308`); edad `just now|Nm ago|Nh ago (<48)|Nd ago|unknown` (`domain/policy.ts:311`); stale > 24 h o ilegible (`domain/policy.ts:327`)
- [ ] `probeDue`: solo quota con `probe_after` ≤ ahora (`domain/policy.ts:188`)

### 4.4 Propuesta y diff
- [ ] Propuesta versión 2 en `$NF_HOME/policy.proposal.json`, `JSON.stringify(…, null, 2) + "\n"`, no atómica (`policy/policy-ops.ts:399-407`)
- [ ] `policy_hash` = SHA-256 hex del texto decodificado UTF-8; null sin fichero (`policy/policy-proposal.ts:74`)
- [ ] `candidateData` = JSON `[provider, model, options ?? null, max_options ?? null, pinned === true]`; importa el orden de claves (`policy/policy-proposal.ts:79`)
- [ ] Acción de perfil `create/update/unchanged` (`policy/policy-proposal.ts:88`); orden traits y luego el resto (`policy/policy-proposal.ts:117`); perfil sin candidatos se omite (`policy/policy-proposal.ts:152`)
- [ ] `summary.over_cap` = candidatos + altas rechazadas (`policy/policy-proposal.ts:176`)
- [ ] `no model traits entry · add one to packages/core/src/policy/model-traits.yaml`, ordenado (`policy/policy-proposal.ts:167-174`)
- [ ] Diff: `policy proposal · <file> · catalog <env>`, `<profile> · <action>`, marcas `+ = ~ - ! x`, `  <mark> <provider> <model> (opt=val,…)  <reason>` (`cli/format.ts:296-342`)
- [ ] `over cap · never added to that profile`; `unclassified · never added automatically; add a model traits entry to rank them`; `disabled add: …` (`cli/format.ts:296-342`)
- [ ] Resumen `N profiles · N add · N reorder · N remove · N unavailable · N over cap · N disabled` / `no changes`; `saved F · review the diff, then run nf policy apply` / `saved F · nothing to apply` (`cli/format.ts:296-342`)
- [ ] `applied F · … · backup B|created` (`cli/format.ts:344`)
- [ ] Resto de textos: candidato 229, policy 236, limits 245, reglas 260, check 274, status 288 (exit 3 si no ok), resolve 353, bloqueos 384-408 (`cli/format.ts:229-408`)

### 4.5 Apply
- [ ] `invalid_proposal` `invalid proposal <src>:\n  not valid JSON|issues` (`policy/policy-apply.ts:106-188`)
- [ ] `foreign_proposal` `proposal S targets A, not B`, igualdad de `resolve` sensible a mayúsculas (`policy/policy-apply.ts:106-188`)
- [ ] `policy_stale` `<file> changed since the proposal was made; run 'nf policy propose' again` (`policy/policy-apply.ts:106-188`)
- [ ] `disabled_add: expected provider:model, got 'x'` dentro de `invalid_proposal` (`policy/policy-apply.ts:160-165`)
- [ ] `pinned_conflict` `proposal would change the pinned candidate P[i] (k) in F; unpin it or edit the policy by hand` (`policy/policy-apply.ts:79`)
- [ ] Escritura sobre `parseDocument` (conserva comentarios, claves desconocidas y líneas en blanco); primer error → `yaml: …` (`policy/policy-apply.ts:150`)
- [ ] Solo reemplaza la secuencia de candidatos de perfiles cambiados; cada candidato en flow map, claves provider, model, options, max_options, pinned (`policy/policy-apply.ts:25-66`)
- [ ] Solo traslada `comment/commentBefore/spaceBefore` de la secuencia: **se pierden los comentarios de cada candidato** (`policy/policy-apply.ts:44-50`)
- [ ] Solo si hay `disabled_add`: `disabled` se reemplaza por lista fusionada simple (pierde estilo flow y comentarios) (`policy/policy-apply.ts:166-170`)
- [ ] `toString({ lineWidth: 0 })`: sin plegado de líneas (`policy/policy-apply.ts:172`); se revalida antes de escribir (`policy/policy-apply.ts:172-175`)
- [ ] Backup `policy.yaml.bak-<YYYYMMDDTHHMMSSZ>`, colisión `-2`, `-3`; copyFile (`policy/policy-apply.ts:84`)
- [ ] Escritura `.tmp` + rename, sin permisos explícitos; sin fichero previo la base es la plantilla (`policy/policy-apply.ts:175-180`)

### 4.6 Operaciones
- [ ] `check` carga la policy antes de fusionar el catálogo (`policy/policy-ops.ts:74`); `status` ok/stale/never (`policy/policy-ops.ts:107`)
- [ ] `delegateTarget {providerInstanceId, model, options:[{id, value}], environmentId solo si no es local}` (`policy/policy-ops.ts:143`)
- [ ] `unknown_profile` `profile 'p' is not in the policy (a|b)` (`policy/policy-ops.ts:172`)
- [ ] `approval_required` `profile 'p' needs the user's approval: ask the user, then rerun 'nf policy resolve p --approved'` (`policy/policy-ops.ts:177`)
- [ ] `no_catalog` `no cached catalog for 'E'; run orchestrator_capabilities and pipe it to 'nf policy check --env E'` (`policy/policy-ops.ts:183`)
- [ ] `--exclude takes provider:model, got 'x'` (`policy/policy-ops.ts:191`)
- [ ] Perfil del intento: explícito → en review kind y luego tarea; si no, tarea y luego kind (`policy/policy-ops.ts:257-269`)
- [ ] `this machine has no policy`, `no --profile and the task has none`, `every route of profile 'p' is blocked, disabled, over its price cap or absent from the catalog` y formas cortas (`policy/policy-ops.ts:272-283`)
- [ ] `policy_exists` `<file> already exists; run 'nf policy propose' to review the diff instead`; `--init` no deja propuesta ni backup (`policy/policy-ops.ts:434`)
- [ ] CLI: `no_proposal` `<file> not found; run 'nf policy propose' first (or pass --file)`; `no eligible candidate for profile 'p' (tried …)`; `bad_catalog` `<file> cannot be read`; stdin ausente (`cli/commands/policy.ts:65-199`)

### 4.7 Bloqueos de ruta y reset de cuota
- [ ] Defaults 60 min bloqueo / 45 min probe; policy ilegible → defaults (`policy/route-block.ts:23-27`)
- [ ] Bloqueo automático en failed + quota; `ends_at` = reset o ahora + bloqueo; `probe_after` = max(bloqueo + probe, reset), solo para quota (`policy/route-block.ts:38,62-104`)
- [ ] `no active block on R; only a blocked route can be probed`; `R is blocked as X, not quota; only a quota block can be probed`; ok elimina, fallo reabre la ventana (`policy/route-block.ts:116-159`)
- [ ] Un bloqueo auto no pisa uno manual abierto (devuelve null); uno nuevo cierra los abiertos (`persistence/policy.persistence.ts:94-131`)
- [ ] Listados con orden fijo y clave del intento; quitar cierra (`ends_at = at`), no borra (`persistence/policy.persistence.ts:134-184`)
- [ ] `route_probes` y `setRouteBlockProbeAfter` (`persistence/policy.persistence.ts:187-226`); textos de `nf route` (`cli/commands/route.ts:29-71`)
- [ ] Patrones de detección de cuota (`domain/quota-reset.ts:4-20`); vendor = prefijo del modelo o provider (`domain/quota-reset.ts:23`); tope 35 días (`domain/quota-reset.ts:38`)
- [ ] z.ai: hora sin zona = UTC+8; zonas declaradas con horas ≤ 14 (`domain/quota-reset.ts:41-94`)
- [ ] ISO y duraciones con unidades (`domain/quota-reset.ts:97-137`); un instante declarado gana a una duración (`domain/quota-reset.ts:143`)
- [ ] Reglas zai (`zai|z-ai|zhipu` o código 1308) y openai (`openai|openai-codex|codex`) (`domain/quota-reset.ts:162`); primer instante futuro (`domain/quota-reset.ts:176`); caída a la siguiente regla (`domain/quota-reset.ts:190-207`)

### 4.8 Review gate
- [ ] Lockfiles, directorios de build y extensiones de módulo ignorados (`domain/review-gate.ts:25-42`)
- [ ] Muestra: primeros 32 bits de SHA-256 de la clave con trim y mayúsculas / 2^32 < `sample_rate` (`domain/review-gate.ts:138`)
- [ ] Regex de especificadores de registro para `manifest_changed: non_registry` (`domain/review-gate.ts:144-152`)
- [ ] Orden always → never → default (`domain/review-gate.ts:361`); textos de razón (`domain/review-gate.ts:227-359`); colisiones por `localeCompare` (`domain/review-gate.ts:128`)
- [ ] `lockfile_changed: true|created_too`; `manifest_changed: any|non_registry`; forma de `ReviewDecision` (`contracts/policy.ts:60-156`)

## 5. Git

### 5.1 Ejecutor
- [ ] Prefijo `git --no-optional-locks -c core.quotepath=false -c core.fsmonitor=false -c color.ui=never -c log.showSignature=false -c diff.noprefix=false -c diff.mnemonicPrefix=false -c diff.relative=false <args>` (`git/git-read.ts:10-26`)
- [ ] Env: `GIT_OPTIONAL_LOCKS=0 GIT_TERMINAL_PROMPT=0 GIT_PAGER=cat PAGER=cat LC_ALL=C`; borra `GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`, `GIT_COMMON_DIR` (`git/git-read.ts:28-41`)
- [ ] Timeout 30 000 ms; máximo 64 MiB: al pasarse mata, corta y **da éxito** (`git/git-read.ts:43-44`)
- [ ] stderr ≤ 4096; `git_failed` `git <args> failed in <cwd>: <primera línea stderr | exit N>`; `okCodes` por comando (`git/git-read.ts:58-62,113`)
- [ ] `gitText` quita un solo `\n` final (`git/git-read.ts:121`); `gitTextOrNull` vía servicio sustituible `GitTextReads` (`git/git-read.ts:134-140`); `nulFields` (`git/git-read.ts:143`)

### 5.2 Ramas
- [ ] Formato `%(refname:short)%00%(objectname)%00%(upstream)%00%(upstream:short)%00%(upstream:track,nobracket)%00%(committerdate:iso-strict)%00%(authorname)%00%(HEAD)` (`git/git-branches.ts:16`)
- [ ] `%00%(ahead-behind:<sha>)` con git ≥ 2.41.0 (`git/git-branches.ts:15-21,110`)
- [ ] `git --version` cacheado por proceso; un fallo se olvida y se vuelve a preguntar (`git/git-branches.ts:23-32`)
- [ ] `for-each-ref --sort=-committerdate --count=200 <fmt> refs/heads` y `for-each-ref --format=%(refname)%00%(objectname)` (`git/git-branches.ts:109-121`)
- [ ] Alternativa por rama para git viejo, concurrencia 4 (`git/git-branches.ts:141-175`)
- [ ] Track: `""`→0, `ahead N`, `behind N` (lado ausente 0), otro→null; `gone`→upstream null (`git/git-branches.ts:102-107,130`)

### 5.3 Historia
- [ ] `validRef`: ≤ 256, sin `-` inicial, sin `..`, rechaza `/[\s:\\?*[\]\p{Cc}]/u` (`git/git-history.ts:26`); SHA 40 o 64 hex (`git/git-history.ts:33`)
- [ ] `rev-parse --verify --quiet --end-of-options <ref>^{commit}` (`git/git-history.ts:41`)
- [ ] `invalid_value` `'x' is not a branch, tag or commit`; `not_found` `'x' is not a commit here` (`git/git-history.ts:41-80`)
- [ ] Rama por defecto: configurada → `symbolic-ref --quiet refs/remotes/origin/HEAD` → main → master; local y luego `origin/` (`git/git-history.ts:81-105`)
- [ ] `rev-list --left-right --count --end-of-options A...B --` (`git/git-history.ts:108`)
- [ ] `rev-list [--count] [--not --remotes --not] --end-of-options <sha> ^<excl> --` (`git/git-history.ts:123`)
- [ ] `log --topo-order --shortstat <FMT> --skip=N --max-count=limit+1 [--branches --remotes --tags] --end-of-options <shas> --` + `rev-list --count …` (`git/git-history.ts:160-208`)
- [ ] Página 100 por defecto, máx. 500; cursor = nº de commits saltados, `^\d{1,9}$` (`git/git-history.ts:160-208`)
- [ ] `cursor 'x' is not one this log returned`; `limit must be a whole number from 1 to 500` (`git/git-history.ts:160-208`)
- [ ] Commit: `log -1 --shortstat …` (`git/git-history.ts:210`); `diff-tree -r --root --no-commit-id <sha>` / `diff-tree -r A B` (`git/git-history.ts:229`)
- [ ] `ls-tree -r --name-only -z <sha>` máx. 4 MiB; última ruta descartada si se cortó (`git/git-history.ts:245-252`)
- [ ] Comparación: `merge-base A B` (ok 0,1); `log … --max-count=301 --end-of-options A..B --`, límite 300; diff desde mergeBase ?? base (`git/git-history.ts:265-307`)

### 5.4 Diff y status
- [ ] `--no-color --no-ext-diff --no-textconv --find-renames --src-prefix=a/ --dst-prefix=b/` (`git/git-diff.ts:16`)
- [ ] Letras A M D R C T U; otra → `unknown` (`git/git-diff.ts:6`)
- [ ] Tres lecturas paralelas `--name-status -z`, `--numstat -z`, `--patch`; binario `-` → null (`git/git-diff.ts:103`)
- [ ] `--format=\x1e%H%x00%P%x00%an%x00%ae%x00%aI%x00%D%x00%s%x00%b%x00` (`git/git-diff.ts:129`); parse de shortstat (`git/git-diff.ts:131-176`)
- [ ] Patch recortado en frontera `diff --git `: 2 MiB / 300 ficheros, `truncated: true` (`git/git-diff.ts:76-97`, `contracts/git.ts:18`)
- [ ] `status --porcelain=v2 --branch -z --untracked-files=all`; `(initial)`/`(detached)` → null; `branch.ab`; tipo 2 consume un campo extra; `!` ignorado (`git/git-status.ts:19-57`)

### 5.5 Worktrees y repos
- [ ] `worktree list --porcelain`; el primero es el principal (`git/git-worktree.ts:34-71`); `'x' is not a worktree of this repository` (`git/git-worktree.ts:88`)
- [ ] Cambios: `diff --cached`, `diff` y, por fichero sin seguimiento, `diff <FLAGS> --no-index -- /dev/null <path>` (ok 0,1) (`git/git-worktree.ts:94-175`)
- [ ] Límite 2000 sin seguimiento, lotes de 8; desaparecido no cuenta; `\nBinary files ` → conteos null; rutas `\`→`/` (`git/git-worktree.ts:94-175`)
- [ ] `config --get-regexp ^remote\..*\.url$` (`git/git-repos.ts:15`)
- [ ] `symbolic-ref --quiet HEAD` + `for-each-ref --format=%(refname)%00%(upstream:remotename) <ref>`; concurrencia 4; repo que falla se omite (`git/git-repos.ts:51-70`)
- [ ] `check-attr -z linguist-generated -- <paths>` en lotes de 100 (`git/git-attributes.ts:4-29`)
- [ ] Búsqueda de repos: profundidad 4, 5000 directorios, omite `node_modules bower_components vendor dist build target out coverage venv __pycache__` y ocultos (`git/git-workspace.ts:9-22,42-65`)
- [ ] Raíz = proyecto T3 más cercano que contiene el repo (`git/git-workspace.ts:34`); id relativo o `.` (`git/git-workspace.ts:68`); `realpathSync.native` (`git/git-workspace.ts:74`)
- [ ] `rev-parse --path-format=absolute --git-common-dir`, `rev-parse --show-toplevel` (`git/git-workspace.ts:74-140`)
- [ ] `repo_outside_workspace` `repository 'x' is outside the project's workspace`; `repository 'x' does not exist`; `'x' is not the top level of a git repository`; `'x' is not a git worktree` (`git/git-workspace.ts:74-140`)

### 5.6 API y usos
- [ ] `project 'x' is not registered (known: …|none)` (`git/git-api.ts:54`); `task 'x' is not recorded` (`git/git-api.ts:140`); `task 'x' has no worktree on this machine` (`git/git-api.ts:197`); `pass project and repo, or task` (`git/git-api.ts:206`)
- [ ] `for-each-ref --format=%(refname)%00%(upstream)%00%(upstream:short)%00%(upstream:remotename)%00%(upstream:track,nobracket) <ref>` (`git/git-api.ts:244`)
- [ ] Rama de tarea: `log … --max-count=201 … ^<base> --`, `config --get remote.<r>.url`, flag pushed, PR por gh (`git/git-api.ts:267-334`)
- [ ] `system/git.ts` usa `execFileSync` con env normal y **sin timeout**: `rev-parse --path-format=absolute --git-common-dir`, `rev-parse --is-bare-repository`, `config --get remote.origin.url` (`system/git.ts:12-38`)
- [ ] `normalizePath`/`pathKey` en minúsculas en win32 (`system/git.ts:41-50`)
- [ ] `-c core.quotepath=false diff --no-renames --numstat <base>..<ref>` y `--name-status --diff-filter=A`, separado por tabuladores, no `-z` (`system/git.ts:65-101`)
- [ ] `ls-tree -r -z --name-only <ref> -- <pathspecs>` (`system/git.ts:104`)
- [ ] `rev-parse --verify --quiet <ref>^{commit}` (`attempts/change-range.ts:9`); `merge-base <a> <b>` = contención si devuelve `a` (`attempts/change-range.ts:14-22`)
- [ ] Base del cambio: propia, heredada de la cadena, y retroceso por intentos contenidos hasta la última integración (`attempts/change-range.ts:30-168`)
- [ ] `K recorded base B, which git cannot resolve in R`; `K recorded C but no base` (`attempts/change-range.ts:89,139`)
- [ ] `cannot resolve commit|branch X recorded by K in R`; `K recorded C but its branch B is at T`; `K recorded C but also D, which is ahead of it` (`attempts/change-range.ts:214,222,240,245`)
- [ ] `merge-base --all <head> <tips…>`; varias líneas → null; null si main contiene un commit de la tarea (`attempts/merged-main.ts:12-35`)
- [ ] `show <rev>:<path>`, `ls-tree <rev> -- <path>` (`attempts/review-decision.ts:196,198`); rutas en lotes de 200 (`attempts/review-decision.ts:163`); mensajes (`attempts/review-decision.ts:89-153,181,235,244`)
- [ ] `rev-list --first-parent --reverse <base>..<head>` (`attempts/work-record.ts:81`); `rev-parse --show-toplevel` (`attempts/work-record.ts:182`)
- [ ] Textos de cambio de UI no medido (`attempts/ui-change.ts:26-44`)
- [ ] Sonda del board: `for-each-ref --format=%(refname)%00%(objectname) refs/heads refs/remotes`; `rev-parse --verify --quiet <name>`; `rev-list --end-of-options <ref>` (`board/code-location.ts:76-114`)
- [ ] `tag --list <pat> --contains <commit> --sort=-v:refname` (primer tag) (`board/code-location.ts:121-133,249`); `symbolic-ref --quiet --short refs/remotes/origin/HEAD` (`board/code-location.ts:144`)
- [ ] Ubicación: última etapa configurada que contiene el head → pr → branch; sin etapas merged → pr → branch; entre intentos gana la más avanzada (`board/code-location.ts:231-298,340-364`)
- [ ] Respuestas memoizadas por build (`board/effect-memo.ts:12`); caché de ubicación TTL 5 min, concurrencia 8, sirve lo viejo mientras refresca (`board/location-cache.ts:54-192`)
- [ ] `nf clean`: `worktree list --porcelain`, `rev-parse --path-format=absolute --git-common-dir`, `ls-tree --name-only HEAD`; los worktrees sueltos solo se listan (`cli/clean-plan.ts:160-239`)

## 6. Sistema

### 6.1 Home, ids y store
- [ ] `NF_HOME` no vacío, si no `~/.nf` (`system/home.ts:7`); `nf.db` (`system/home.ts:12`); `backups/` (`system/home.ts:17`)
- [ ] `NF_BACKUP_KEEP` entero ≥ 1, si no 10 sin error (`system/home.ts:22-34`)
- [ ] `utcNow` ISO con ms; `utcStamp` `YYYYMMDDTHHMMSSZ` (`system/home.ts:47-57`)
- [ ] `$NF_HOME/machine-id`: ULID + `\n`, creación exclusiva `wx`, relee si pierde la carrera (`domain/ids.ts:57-78`); ULID Crockford monótono (`domain/ids.ts:33-50`)
- [ ] `removeFile` usa unlink e ignora ENOENT (bug de `rmSync` con no-ASCII en Windows) (`system/files.ts:7`)
- [ ] Versión leída de la cabecera SQLite (64 bytes, offset 60, BE) antes de abrir; más nueva → rechaza sin tocar (`persistence/sqlite-layer.ts:18-49,83-84`)
- [ ] WAL, busy 5 s, `BEGIN IMMEDIATE`, `foreign_keys = ON`, `synchronous = NORMAL`, mkdir del directorio (`persistence/sqlite-layer.ts:65-87`)
- [ ] stderr `nf: backed up store schema vN to F; migrating to vM` (`persistence/sqlite-layer.ts:57-64`)
- [ ] Backups `VACUUM INTO` `nf-<stamp>.db` / `nf-pre-v<N>-<stamp>.db`, colisión `-1`, `-2` (`persistence/backup.persistence.ts:68-131`)
- [ ] Poda: `keep` más nuevos por sello del nombre; nunca el recién escrito ni el último pre-migración; nombres ajenos intactos (`persistence/backup.persistence.ts:16-66`)
- [ ] `backup_failed` `cannot write a backup into D: …` / `cannot copy the store to F: …` / `…; the store was not migrated` (`persistence/backup.persistence.ts:82-116`)

### 6.2 GitHub CLI
- [ ] `gh --version` una vez por fuente (`board/pull-request-source.ts:125-134`)
- [ ] `gh auth token --user <owner>` → env `GH_TOKEN` solo en esa llamada; cacheado por proceso (`board/pull-request-source.ts:98,107-153`)
- [ ] `gh pr list --repo o/n --state all --limit 100 --json number,url,state,isDraft,baseRefName,headRefName,mergedAt` (`board/pull-request-source.ts:155-176`)
- [ ] `gh pr view <href> --json state,isDraft,baseRefName` si no está en el lote (`board/pull-request-source.ts:181-207`)
- [ ] Sin shell, 4000 ms, 8 MiB, `windowsHide`; todo fallo → null silencioso (`board/pull-request-source.ts:83-105,119`)
- [ ] OPEN + draft → draft; por rama gana el PR de número mayor (`board/pull-request-source.ts:59-81`)

### 6.3 `nf setup`
- [ ] `git --version`, `gh --version` por `spawnSync` (`system/setup.ts:67`); parse del mínimo de Node (`system/setup.ts:52-64`)
- [ ] `Node X or newer is required (found Y); install it from https://nodejs.org and open a new terminal`; `git is required; install it from https://git-scm.com and open a new terminal` (`system/setup.ts:74-91`)
- [ ] Se invoca a sí mismo con `process.execPath` + `argv[1]` (`cli/commands/setup.ts:28`)
- [ ] `--version` (`nf --version failed: …`); `status --json` (no registrado: `is not registered|not inside a registered Git project`; `nf status failed: …`; `nf status --json printed no JSON: …`) (`system/setup.ts:99-222`)
- [ ] `policy status` solo si existe policy.yaml; 0 ok, 3 stale; `nf policy status failed: …` (`system/setup.ts:99-222`)
- [ ] `serve --port 0`, listo con `^nf serve: (http:\/\/localhost:\d+\/)` (m); `nf serve did not answer within 30000ms`; `nf serve exited with code N\n…` (`system/setup.ts:99-222`)
- [ ] `GET /api/health` 5 s; app `nf` y `nfHome` igual por `resolve`; `/api/health answered N`, `/api/health did not answer for nf`, `/api/health serves NF_HOME X, expected Y`; para con `child.kill` (`system/setup.ts:99-222`)

### 6.4 Skills
- [ ] Origen `../skills` junto al bundle, si no `skills/` del checkout (`system/skills.ts:43-48`); directorios `nf-*` con `SKILL.md`, ordenados (`system/skills.ts:74`)
- [ ] Frontmatter `/^---\r?\n([\s\S]*?)^---(?:\r?\n|$)/m`, sin BOM, YAML `strict: true` (`system/skills.ts:86-103`)
- [ ] `<n>: SKILL.md has no frontmatter`, `… frontmatter does not parse: …`, `… frontmatter is not a mapping`; valida todo antes de enlazar (`system/skills.ts:86-103`)
- [ ] Destinos `~/.agents/skills/<n>` y `~/.claude/skills/<n>` (`system/skills.ts:116-131`)
- [ ] win32: `junction`; POSIX: symlink `dir` (`system/skills.ts:116,131`); compara realpath en minúsculas en win32 (`system/skills.ts:66`)
- [ ] Acciones `created|linked|replaced|skipped|would-create|would-replace` (`system/skills.ts:122-173`)
- [ ] Notas `already linked`, `points elsewhere (W); use --force`, `was W`, `exists as a real folder; use --force to move it aside`, `real folder moved aside`, `previous folder kept at A` (`system/skills.ts:122-173`)
- [ ] `--force`: unlink del enlace o rename de carpeta real a `<target>.bak-<stamp>`; nunca borra contenido (`system/skills.ts:122-173`)

### 6.5 Artifacts
- [ ] MIME: png, jpg/jpeg, webp, gif, webm, mp4, `.mov` `video/quicktime`, `.mkv` `video/x-matroska`; otro → undefined (`system/artifacts.ts:8-22`)
- [ ] Máximo 15 MiB: `artifact_too_large` `<f> is X MB; attachments are capped at 15.0 MB`; `artifact_unreadable` `<f> cannot be read` (`system/artifacts.ts:30-49`)
- [ ] SHA-256 hex de los bytes; no se sobrescribe; escritura no atómica (`system/artifacts.ts:43-56`)
- [ ] Ruta `$NF_HOME/artifacts/<slug proyecto>/<task>/<attempt>/<slug>-<sha 12><ext>` (`domain/attachment.ts:19-28`)
- [ ] Slug: trim, minúsculas, `[^A-Za-z0-9._-]+`→`-`, sin `-`/`.` en bordes, vacío → `attachment` (`domain/attachment.ts:4-17`)
- [ ] Tipos screenshot/recording/file, temas light/dark; reglas y mensajes (`attempts/attach-artifact.ts:34-75`)
- [ ] Detach borra solo dentro de `$NF_HOME/artifacts` (`attempts/detach-artifact.ts:17-41`)
- [ ] Miniaturas con `sharp` cargado bajo demanda: 320 px, rotate, JPEG q72, data URI, presupuesto 8 MiB, fallo → enlace `file://` (`board/attachment-view.ts:9-61`)

### 6.6 Board
- [ ] Frescura por mtime de package.json, components.json, `src/**` frente a `dist/index.html`; igual = fresco (`system/board-bundle.ts:17-64`)
- [ ] `spawnSync("bun", ["run", "board:build"])` en la raíz, `windowsHide` (`system/board-bundle.ts:89`); `board_build_failed`, `board_not_built` (`system/board-bundle.ts:95-151`)
- [ ] Marcador `<!-- nf-board-data -->` → `<script type="application/json" id="board-data|board-source">`, `<`→`\u003c`, solo la primera aparición (`system/board-page.ts:4-67`)
- [ ] `$NF_HOME/boards/<project>-<stamp>.html|json`, no atómico (`cli/commands/board.ts:24-49`)
- [ ] Zona IANA de la máquina, `|| "UTC"` (`board/board-data.ts:22`); `Intl.DateTimeFormat("en-GB", {day: "numeric", month: "short", timeZone})` → `Coordinator, opened 5 Dec` / `Coordinator, asked …` (`board/inbox-view.ts:96`)

### 6.7 Configuración
- [ ] `$NF_HOME/config.yaml`: `sync.intervalMinutes` 10 (0 = off), `serve.autoStart` null; documento null = `{}` (`system/machine-config.ts:19-106`)
- [ ] `invalid_machine_config` `invalid machine config <f>:\n  …`; `k: unknown key (one of sync|serve)`, `sync.k…`, `serve.k…`, `sync.intervalMinutes: must not be negative`, `cannot be read: …` (`system/machine-config.ts:19-106`)
- [ ] `$NF_HOME/projects/<prefix>.yaml` y defaults (`system/project-config.ts:35`)
- [ ] Etapas: id `^[a-z][a-z0-9_-]{0,31}$`; reservados branch/pr/merged/none; orden = orden de claves del YAML (`system/project-config.ts:65-157`)
- [ ] `stages.X: stage ids are lowercase letters, digits, '-' and '_'`; `'X' is a built-in stage`; `set exactly one of branch and tag`; `.label: must not be empty`; `branch|tag V is already used by stages.Y` (`system/project-config.ts:65-157`)
- [ ] `K: unknown key (one of t3DeepLinks|defaultBranch|stages|ui)`; `defaultBranch: must not be empty`; `ui.themes: list at least one theme|duplicate theme` (`system/project-config.ts:65-157`)
- [ ] `ui.review.K: unknown key (one of paths|maxChangedLines|maxChangedFiles|newScreens|themeOrTokens)`; `ui.review.paths: list at least one path glob|a path glob must not be empty`; `ui.review.maxChangedLines|maxChangedFiles: must not be negative` (`system/project-config.ts:65-157`)
- [ ] `ui.review` por defecto: `**`, 150 líneas, 6 ficheros, human/human (`domain/ui-change.ts:19`)
- [ ] Pantallas `.tsx .jsx .vue .svelte` y palabras (`domain/ui-change.ts:27-41`); tema `**/*theme*.css`, `**/*tokens*.css`, `**/globals.css`, `**/themes/**` en minúsculas (`domain/ui-change.ts:42,81`); textos (`domain/ui-change.ts:84-129`)
- [ ] Globs ordenados con `!` sobre `path.matchesGlob`; lista `a, b, c and N more` con límite 3 (`domain/path-globs.ts:4-20`)

### 6.8 Procesos y ficheros de la CLI (fuera del ámbito estricto)
- [ ] Tailscale: `NF_TAILSCALE_CLI`, PATH, rutas de instalación (`cli/commands/serve-tailscale.ts:53-90`)
- [ ] `status --json`, `serve status --json` 10 s (`NF_TAILSCALE_STATUS_MS`); `serve --bg --http=P http://<host>:P`, `serve --http=P off` 30 s (`NF_TAILSCALE_CHANGE_MS`); 1 MiB; batch por cmd.exe; mensajes (`cli/commands/serve-tailscale.ts:77-366`)
- [ ] `UserID` conservado como texto fuente (excede 2^53) (`cli/commands/serve-tailscale.ts:170`)
- [ ] Lanzamiento en Windows por PowerShell/WMI fuera del job, 15 s, env `NF_LAUNCH_COMMAND`/`NF_LAUNCH_DIRECTORY` (`cli/commands/serve-launch.ts:49-90`)
- [ ] Spawn detached `serve --background-server=<codeStamp> --port=N` (`cli/commands/serve-launch.ts:98-119`); `serve --background --unless-stopped --port=N` (`cli/commands/serve-launch.ts:125-145`)
- [ ] Quita del env las variables de sesión y resuelve las de ruta (`cli/commands/serve-launch.ts:16-33`)
- [ ] `$NF_HOME/serve/`: `server.json`, `stopped`, `starting` (`wx`, caduca a 2 min), `serve.log` (128 KiB, conserva la mitad nueva), `private.json`, `tailnet.json`, `private-retry.json`; JSON sin salto final, no atómico (`cli/commands/serve-state.ts:64-238`)
- [ ] `codeStamp` = sha256 de ruta/tamaño/mtime (`cli/nf-code.ts:42`)
- [ ] `nf clean` borra backups (+ `-shm`/`-wal`), boards y adjuntos solo dentro del NF_HOME real (`cli/clean-plan.ts:28-42,106-160,259`)
- [ ] `setup.mjs`: `bun --version`, `git --version`, `git rev-parse --show-toplevel`, `bun install`, `bun run board:build`, `bun link`, `nf setup`; busca `.exe/.cmd/.bat` en PATH (`scripts/setup.mjs:1`)
- [ ] Permisos: ningún fichero escrito fija modo explícito en este ámbito (`policy/policy-apply.ts:175-180`, `sources/openrouter-prices.ts:84-89`)

## 7. Tests (`packages/core/test`)

51 ficheros, 673 declaraciones estáticas; los bucles generan más ejecuciones (quota-reset: 9 casos acotados + 17 de zona; ui-review: un test × 2 para squash/cherry-pick). Solo contados por lectura, **no ejecutados**.

| Hecho | Fichero `*.test.ts` | Tests | Qué fija |
|---|---|---:|---|
| - [ ] | attachments | 16 | copia con hash en el nombre, límites, pares de tema, miniatura 320 px, detach, evidencia de UI |
| - [ ] | attempt-guards | 19 | puertas de revisión y dependencias, auditoría de override |
| - [ ] | attempt-verdicts | 26 | veredicto ligado a intento y commit, resultados obsoletos |
| - [ ] | board-bundle | 3 | rebuild si falta o está viejo, error de build |
| - [ ] | board-cache | 5 | build cacheado idéntico byte a byte al fresco |
| - [ ] | board-decision | 9 | aprobar/rechazar, ruta del aviso y rollback |
| - [ ] | board | 9 | vistas, calidad de consumo, liveness, contrato |
| - [ ] | brief-lint | 7 | líneas de prohibición en briefs |
| - [ ] | compat | 8 | migraciones desde v2/v3/v4/v11/v13/v14 (golden `nf-v2.db`) |
| - [ ] | context | 3 | stats por contexto |
| - [ ] | coordinator-notices | 16 | claim, requeue, expiración |
| - [ ] | coordinator-notifier | 14 | argv/stdin byte a byte (`&\|"%^`), mapeo de errores, timeout ya entregado, sin doble envío |
| - [ ] | coordinators | 16 | modelo de coordinador, backfills, stats |
| - [ ] | design-task | 9 | aprobación por persona |
| - [ ] | files | 3 | borrado con nombres no ASCII |
| - [ ] | git-api | 17 | repos, ramas, log, diff, worktrees, límites, nombres que parecen opciones |
| - [ ] | git-version-probe | 1 | sonda fallida se repite |
| - [ ] | limits | 10 | topes y override |
| - [ ] | liveness | 28 | clasificación, `--apply`, bindings |
| - [ ] | location-cache | 5 | sirve lo viejo mientras refresca |
| - [ ] | location | 28 | etapas, enlaces GitHub, validación de config de proyecto, deep links |
| - [ ] | machine-config | 6 | defaults y validación |
| - [ ] | migration-backup | 10 | backup previo a migrar y poda |
| - [ ] | notice-drain | 12 | backoff, reintento, expiración |
| - [ ] | ops | 11 | import v1, export, backup, enlace de skills (junction/dry/force), worktree→principal |
| - [ ] | outbox | 4 | temporizador y backoff |
| - [ ] | parent-accept | 20 | reglas de cierre de padres |
| - [ ] | policy-proposal | 22 | traits, propose, apply (comentarios, claves desconocidas, pinned, dos backups en un segundo, stale/foreign), bajas, init |
| - [ ] | policy | 28 | mensajes de validación, fusión de catálogo, resolve, status, migración v3, precios manuales |
| - [ ] | prefix | 5 | derivación del prefijo |
| - [ ] | prices | 9 | mapa OpenRouter, cadena, caché 7 días, offline, stale |
| - [ ] | pull-request-source | 8 | lotes, tokens y fallos de gh |
| - [ ] | questions | 19 | preguntas y respuestas del inbox |
| - [ ] | quota-reset | 14 | detección y parseo de resets y zonas |
| - [ ] | reuse | 7 | reglas de reutilización de hilo |
| - [ ] | review-decision | 49 | resolución de rango, base y head |
| - [ ] | review-gate | 22 | reglas, muestreo, globs, esquema |
| - [ ] | review-stats | 5 | desglose por regla |
| - [ ] | route-blocks | 14 | bloqueos automáticos, historial, probes |
| - [ ] | skills | 1 | el frontmatter parsea |
| - [ ] | stats | 3 | alias de modelo, tiempo de pared |
| - [ ] | store | 41 | ULID, machine-id, ciclo de vida de tareas |
| - [ ] | strategy | 4 | stats por estrategia |
| - [ ] | sync-scheduler | 6 | single-flight, intervalo, watcher |
| - [ ] | sync | 21 | ingesta T3/Pi, dedupe, tokens, costes, dry run, spawns, stats |
| - [ ] | task-brief | 8 | brief de tarea |
| - [ ] | task-loops | 14 | ciclos de dependencias/padres |
| - [ ] | telemetry | 10 | totales = stats, coordinación aparte, colores, caché, diario |
| - [ ] | thread-link | 9 | enlaces v2 y backfill de entorno |
| - [ ] | ui-review | 37 | tamaño pequeño/grande, `ui.review`, rangos |
| - [ ] | update-command | 2 | mensaje npm frente a checkout |

- [ ] Los tests corren con `bun:test` (`describe/expect/test`), no con el runner de Node (`test/task-loops.test.ts:1`)
- [ ] Ayudantes: `fakeGh`, `litellmRates`, `pricesOf`, `openStore`, `fixture` (`test/helpers.ts:1`)
- [ ] T3 falso: `.cmd` en win32, script sh 0755 en POSIX, env `NF_FAKE_T3_CONFIG`/`NF_FAKE_T3_LOG` (`test/fake-t3.ts:1`)
- [ ] BD T3 sintética (`test/t3-state.ts:6-55`); soporte de board (`test/board-store.ts:1`, `test/board-bench.ts:1`)
- [ ] Fixtures: `gen-v2.mjs`, `nf-v2.db`, `nf-v2.golden.json`, `nf-v2.machine-id`, `openrouter-models.json`, `t3-capabilities-{frontier,local,search,unknown,vps}.json`, `tasks-v1.json` (`test/fixtures/gen-v2.mjs:1`)

## Riesgos para el port

### YAML
- [ ] `parseDocument` + `toString({lineWidth: 0})` debe conservar comentarios, líneas en blanco, claves desconocidas y estilo flow con espacios `{ }`/`[ ]`; exige una librería con árbol concreto (`policy/policy-apply.ts:150,172`)
- [ ] La pérdida de comentarios por candidato y en `disabled` es el comportamiento actual: decidir si se replica (`policy/policy-apply.ts:44-50,166-170`)
- [ ] Escalares core de YAML 1.2 (`no`/`on` son strings) y primera línea de los errores de la librería `yaml` (`policy/policy-file.ts:167,172`)
- [ ] Los usuarios pueden usar anclas/alias en su policy aunque la plantilla no los tenga; la librería actual los acepta al leer (`policy/policy-file.ts:172`)

### Textos y JSON
- [ ] Los mensajes de issues vienen del formateador de Effect Schema (`Missing key`, `Expected …`), no del repo (`domain/schema-errors.ts:3`)
- [ ] `JSON.stringify`: orden de claves, espaciado y escapes en `candidateData`, propuesta, `t3.json` y `--json` (`policy/policy-proposal.ts:79`, `system/t3-project-file.ts:130`)
- [ ] JS reordena claves de objeto que parecen enteros (perfiles, `per_route`, opciones) (`contracts/policy.ts:16,180`)
- [ ] Hash sobre texto decodificado UTF-8: BOM y CRLF cuentan, bytes inválidos se sustituyen (`policy/policy-proposal.ts:74`)
- [ ] `toFixed(12)`/`toFixed(4)`/`toFixed(1)` y conversión número→texto de JS (`domain/prices.ts:64-89`, `policy/policy-ranking.ts:15`, `system/artifacts.ts:33`)
- [ ] Hash de color, cortes y límites de longitud en unidades UTF-16 (`domain/telemetry.ts:4-31`)

### Fechas, orden e Intl
- [ ] `Date.parse` es laxo (acepta formatos no ISO y hora local); `toISOString` siempre con ms (`domain/usage.ts:43`)
- [ ] `localeCompare` (ICU, locale de la máquina) en stats, Pi, atribución, colisiones y review, frente a unidades de código en policy, telemetría y ficheros (`usage/usage-stats.ts:132`, `sources/pi-source.ts:95-114`, `policy/policy-ranking.ts:8`)
- [ ] `ts` se compara como texto en SQL y cursor: depende de ISO UTC normalizado (`usage/usage-sync.ts:57-61`, `persistence/coordinators.persistence.ts:47-70`)
- [ ] Mes corto en-GB (`Sept`) y detección de zona IANA en Windows (`board/inbox-view.ts:96`, `board/board-data.ts:22`)
- [ ] z.ai sin zona se interpreta en UTC+8 (`domain/quota-reset.ts:41-94`)

### Globs y regex
- [ ] `path.matchesGlob` (minimatch de Node): dotfiles, `**`, llaves; en Windows `\` es separador y puede cambiar el trato de mayúsculas. Fijar con pruebas en ambos sistemas (`domain/path-globs.ts:4`)
- [ ] El glob de traits es otro dialecto: solo `*`, que cruza `/`, sin mayúsculas (`policy/model-traits.ts:73-82`)
- [ ] Regex con `\p{Cc}`, `m`, `gi` + `matchAll` y lookaheads (`git/git-history.ts:26`, `domain/quota-reset.ts:41-137`)

### Procesos en Windows
- [ ] `t3.cmd` exige cmd.exe con comillas verbatim y argv sin escapar; la única defensa es la regex del id de hilo (`coordination/coordinator-notifier.ts:102-109`, `domain/validate.ts:28`)
- [ ] `bun`, `gh` y `git` se lanzan sin shell: un shim `.cmd` no se encuentra y `gh` falla en silencio (null) (`system/board-bundle.ts:89`, `board/pull-request-source.ts:83-105`)
- [ ] `child.kill` = TerminateProcess: no mata a los hijos de cmd.exe, así que tras un timeout el envío puede completarse; por eso se comprueba la BD antes de reenviar (`coordination/coordinator-notifier.ts:180,263-269`)
- [ ] Cortar a 64 KiB / 4096 puede partir un carácter UTF-8 (`coordination/coordinator-notifier.ts:27-28`)
- [ ] Lanzamiento en segundo plano por WMI para salir del job (`cli/commands/serve-launch.ts:49-90`)
- [ ] `execFileSync git` sin timeout ni env saneado en `system/git.ts`, distinto del ejecutor de `git/` (`system/git.ts:12-38`, `git/git-read.ts:10-44`)

### Sistema de ficheros
- [ ] Junction frente a symlink; `readlink`/`realpath` con prefijo `\\?\`; `realpathSync.native` (`system/skills.ts:66,116,131`, `git/git-workspace.ts:74`)
- [ ] Comparación de rutas sin mayúsculas solo en win32, pero `foreign_proposal` compara con mayúsculas (`system/git.ts:41-50`, `policy/policy-apply.ts:106-188`)
- [ ] rename sobre un fichero existente o abierto en Windows (`policy/policy-apply.ts:175-180`, `sources/openrouter-prices.ts:84-89`)
- [ ] Escrituras no atómicas: propuesta, artifacts, estado de serve, `t3.json`, boards (`policy/policy-ops.ts:399-407`, `system/artifacts.ts:52-56`)

### Dependencias externas
- [ ] Tablas `orchestration_v2_projection_*`, formato de los ids (`:delegate-task:`, `:thread-send:`, `thread:delegated-task:`) y frases de stderr de T3 no son contratos documentados y no hay control de versión (`sources/t3-liveness.ts:103-117,195`, `coordination/coordinator-notifier.ts:43-52`)
- [ ] Lectura de una BD WAL viva: readonly + `query_only` + reintento de busy; nunca abrir en escritura (`sources/read-source.ts:36-51`)
- [ ] `fetch` a OpenRouter sin timeout: un servidor colgado bloquea `nf sync` (`sources/openrouter-prices.ts:95-105`)
- [ ] Un precio no numérico de OpenRouter invalida todo el catálogo (`sources/openrouter-prices.ts:28-61`)
- [ ] Miniaturas dependen de `sharp` (libvips); el port necesita equivalente o el enlace de reserva (`board/attachment-view.ts:9-61`)
- [ ] `model-traits.yaml` y la plantilla de policy se localizan junto al bundle: definir cómo viajan en Blood (`policy/model-traits.ts:42`, `cli/commands/policy.ts:36`)
