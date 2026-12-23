# Inventario de paridad: CLI `nf` (0.7.1)

Rutas abreviadas: `cli/` = `packages/cli/src/`, `core/` = `packages/core/src/`, `contracts/` = `packages/contracts/src/`, `test/` = `packages/cli/test/`.
Convenciones: `<K>` = clave de tarea (`NF-001`), `<A>` = clave de intento (`NF-001-A1`). Flags: sin marca = string, `[b]` = booleana, `[m]` = repetible, `[req]` = obligatoria. `usage` = UsageError (exit 2, sin código); el resto de errores se da como `código` + mensaje (exit 1).
Inventario hecho solo por lectura: no se ha ejecutado `nf` ni ningún test. `nf serve` solo se lista (lo cubre otro lector).

## 1. Global

### 1.1 Lanzador y distribución
- [ ] El lanzador del checkout importa `../src/main.ts` (Node ejecuta TS directamente) y hace `process.exitCode = await main(process.argv.slice(2))` — `packages/cli/bin/nf.js:1-11` — **no aplica**: es un lanzador JavaScript; `nf` pasa a ser el propio ejecutable
- [ ] El lanzador npm hace lo mismo con `../dist/main.js`; paquete `@p.otero/nf-stack`, bin `nf`, engines `>=24.13`, dependencia externa `sharp` — `packages/nf/bin/nf.js:1-11`, `packages/nf/package.json` — **no aplica**: es un lanzador JavaScript. Cómo apuntará `bin` al ejecutable se decide en la parte de npm de [parity.md](../parity.md)
- [ ] Ambos parchean `process.emitWarning` y ocultan solo los avisos que empiezan por `SQLite is an experimental`; los demás salen — `packages/cli/bin/nf.js:1-11` — **no aplica**: es un aviso de Node; el binario no lo carga
- [ ] El lanzador NO comprueba la versión de Node; solo lo hace `nf setup` — `core/system/setup.ts:80-97` — **no aplica**: un binario nativo no necesita Node
- [ ] Usa `exitCode`, no `process.exit`: stdout se vacía antes de salir — `packages/cli/bin/nf.js:11` — **no aplica**: es el modo de salir de Node. Blood también entrega la salida entera antes de acabar: las comparaciones leen por tubería salidas largas
- [ ] El paquete lleva `dist/main.js`, `dist/model-traits.yaml`, `dist/board/index.html`, `skills/nf-*`, LICENSE, README, THIRD-PARTY — `packages/nf/scripts/build.mjs:33-81` — **no aplica**: es el contenido del paquete npm, que está en la lista de [parity.md](../parity.md)
- [ ] Los recursos se localizan relativos al propio módulo (`import.meta.url`), con rama checkout y rama paquete — `cli/board-page.ts:6-19`, `core/system/skills.ts:43-48`, `cli/nf-code.ts:13-45` — **sin marcar**: desde el checkout, comprobado: el binario sube de carpeta hasta la que contiene `skills/nf-meta`. Desde un paquete npm de Blood, sin probar, porque aún no existe
- [x] La versión sale del `package.json` vecino — `cli/version.ts:19` — en Blood es una constante; la comparación de `--version` falla si no coincide

### 1.2 Entrada, salida y códigos de salida
- [x] Sin comando: índice de ayuda por **stdout** y **exit 2** — `cli/main.ts:91-94`
- [x] `--version`, `-v`, `version` (primer argumento): `nf <version>`, exit 0 — `cli/main.ts:95-98`
- [x] `help`, `--help`, `-h` como primer argumento: ayuda — `cli/main.ts:99-101`
- [x] `--help`/`-h` en cualquier hueco donde cabe un nombre de opción (nunca como valor de otra opción) muestra la página de las palabras restantes — `cli/main.ts:76-81,102-104`
- [x] Comando desconocido: usage `unknown command 'x'` — `cli/main.ts:106`
- [x] Exit 0 = éxito; 1 = NfError, store ocupado o error interno; 2 = uso o sin comando; 3 = `policy status` no ok; 4 = `brief lint` con restricciones añadidas — `cli/main.ts:112-138`, `cli/commands/policy.ts:163-169`, `cli/commands/brief.ts:32-61`
- [x] ExitStatus: el comando ya imprimió su salida y solo fija el código — `cli/main.ts:117`
- [x] UsageError: stderr `nf: <mensaje> (see 'nf help')\n` — `cli/main.ts:118-121`
- [x] NfError: stderr `nf: <mensaje>\n`; el `code` **no se imprime nunca**, tampoco con `--json` (los errores siempre son texto plano) — `cli/main.ts:122-125`
- [x] SQLite ocupado/bloqueado: `nf: the store is busy with another nf command; run the command again\n` (`store_busy`) — `cli/main.ts:126-133`
- [x] Cualquier otro fallo: `nf: internal error: <texto>\n`, exit 1; con `NF_DEBUG` no vacío añade la causa completa — `cli/main.ts:135-138` — salvo la pila de `NF_DEBUG` (1.4)
- [x] Texto de error: SqlError usa `reason.cause.message`, si no `reason.message`; Error usa `message`; el resto `String(x)` — `core/domain/errors.ts:8-18`
- [x] stdout = resultado; stderr = errores, `note: …`, `warning: …` y el aviso de migración — `cli/context.ts:71-82,111`
- [x] Salida de texto: siempre `texto + "\n"` — `cli/context.ts:111`
- [x] `--json`: una sola línea `JSON.stringify(datos)` + `\n`, sin indentar y sin escapar no-ASCII — `cli/context.ts:122`
- [x] stdin: `null` si es TTY; si no, se lee entero hasta EOF en UTF-8, solo cuando un comando lo pide — `cli/main.ts:17-22`
- [x] No hay colores ANSI en ninguna salida — `cli/format.ts:1-428`, `cli/stats-text.ts:1-404`

### 1.3 Parseo de argumentos (`args.ts`)
- [x] Base: `node:util.parseArgs` en modo `strict` con `allowPositionals` — `cli/args.ts:188-201`
- [x] Opciones comunes a todos los comandos: `--json`[b], `--project`, `--actor`, `--help`[b] — `cli/args.ts:33-38`
- [x] Formas válidas `--opt valor` y `--opt=valor`; opciones y posicionales mezclados en cualquier orden — `cli/args.ts:157-201`
- [x] Tras `--` todo es posicional — `cli/args.ts:157-181`
- [x] Repetidas: `[m]` acumula en orden; el resto se queda con la última — `cli/args.ts:188-201`
- [x] Booleanas: solo presencia; sin `--no-x` genérico (`--no-ui` es una opción propia); `--b=valor` falla con `Option '--b' does not take an argument` — `cli/args.ts:188-201`
- [x] No hay flags cortas definidas; `-x` es opción desconocida (salvo `-h`/`-v` tratadas en main) — `cli/args.ts:188-201`, `cli/main.ts:95-101`
- [x] Si a una opción string le sigue una palabra con **un solo** guion inicial (`--goal -x`, `--context -`), se reescribe como `--opt=-x`; una palabra con `--` sigue fallando — `cli/args.ts:157-181`
- [x] Mensajes de error = primera línea del mensaje de Node: `Unknown option '--x'…` (con positionals permitidos Node añade `. To specify a positional argument starting with a '-', …`), `Option '--x <value>' argument missing`, `Option '--x' argument is ambiguous.`; reserva `bad arguments` — `cli/args.ts:188-201`
- [x] NO hay sugerencias de "quizá quisiste decir" — `cli/args.ts:188-201`
- [x] Posicionales de más (máximo 1 por defecto): usage `unexpected argument '<x>'` — `cli/args.ts:202-204`
- [x] usage `missing --x` si falta una opción obligatoria — `cli/args.ts:84`
- [x] usage `missing <label>` si falta un posicional (p. ej. `missing <task>`) — `cli/args.ts:105`
- [x] Enteros: `/^\d+$/`; usage `--x must be a number` (rechaza negativos, decimales y espacios) — `cli/args.ts:90`
- [x] JSON: usage `--x is not valid JSON` — `cli/args.ts:47`
- [x] `--override` exige `--reason` no vacío tras trim: usage `--override needs --reason` — `cli/args.ts:109-113`
- [x] `--actor`: usage `invalid actor 'x' (one of coordinator|worker|reviewer|user|system)` — `cli/args.ts:119`
- [x] Puerto: conversión `Number()`; usage `--port needs a number from <min> to 65535, not '<x>'` — `cli/args.ts:126-137`
- [x] `--json` y `--project` se detectan además por barrido previo de todo argv: `--json` vale en cualquier sitio, **incluso tras `--`**; `--project X` toma la palabra siguiente salvo que empiece por `--`; gana la última — `cli/context.ts:26-35`
- [x] Subcomando desconocido: usage `unknown <grupo> command '<sub>' (<a|b|c>)`; sin subcomando sale con `''` — `cli/context.ts:133-144`
- [x] Orden de comandos (índice y mensajes): init, project, coordinator, question, status, task, attempt, brief, import, sync, stats, board, serve, t3, policy, review, route, backup, clean, skills, setup — `cli/dispatch.ts:26-48`
- [x] Flags aceptadas pero ocultas en la ayuda: `attempt update` diff-location, add-check; `serve` unless-stopped, background-server; `task add`/`task set` design-ref, source; `task approve` approved-by-user — `cli/command-specs.ts:254-260`

### 1.4 Variables de entorno
- [x] `NF_HOME` (vacía = sin definir; por defecto `~/.nf`) — `core/system/home.ts:7`
- [x] `NF_BACKUP_KEEP` (entero ≥ 1; si no, 10) — `core/system/home.ts:29`
- [x] `NF_T3_STATE` (def. `~/.t3/userdata/statev2.sqlite`, solo lectura) — `core/system/home.ts:36`
- [x] `NF_PRICES` (def. `~/.t3/userdata/usage-model-rates.json`, solo lectura) — `core/system/home.ts:42`
- [x] `NF_OFFLINE` (no vacía = no descargar precios) — `cli/prices.ts:6`
- [x] `NF_PI_SESSIONS` (por defecto `~/.pi/agent/sessions`; usa `??`, la cadena vacía cuenta) — `cli/commands/sync.ts:24`
- [x] `NF_PROJECT` (id, nombre o ruta; la usa si no hay `--project`) — `cli/context.ts:86`
- [ ] `NF_DEBUG` (causa completa del error interno) — `cli/main.ts:137` — **sin marcar**: diferencia conocida. El binario añade una línea `store_failed: <mensaje>`, pero no la pila, que es de JavaScript
- [x] `T3CODE_THREAD_ID` (hilo por defecto de `nf question`) — `cli/commands/question.ts:70,128,144`
- [x] `NF_LAUNCH_COMMAND`, `NF_LAUNCH_DIRECTORY`, `SystemRoot` y el filtrado de `T3CODE_*`/`T3_ACP_*`/`CLAUDE*`/`CODEX_*`/`AI_AGENT` al lanzar el servidor — `cli/commands/serve-launch.ts:22`
- [ ] `NF_TEST_NODE`: solo tests, elige el ejecutable Node que lanza la CLI — `test/golden.test.ts` — **no aplica**: elige el Node de los tests TS

### 1.5 NF_HOME, store y migraciones visibles
- [x] Contenido de NF_HOME: `nf.db`, `machine-id`, `config.yaml`, `policy.yaml`, `policy.proposal.json`, `policy.yaml.bak-<sello>[-n]`, `projects/<PREFIJO>.yaml`, `backups/`, `boards/`, `artifacts/<proyecto>/<tarea>/`, caché de precios de OpenRouter — `core/system/home.ts:7-50`
- [x] `machine-id`: ULID + `\n`, creado con exclusión (`wx`); si pierde la carrera usa el del ganador; contenido no válido = se regenera — `core/domain/ids.ts:57-78`
- [x] ULID monótono: mismo ms o reloj hacia atrás incrementa los 80 bits aleatorios — `core/domain/ids.ts:33-50`
- [x] El store se abre de forma perezosa: ayuda, versión y errores de uso no lo crean — `cli/context.ts:71-82`
- [x] Lee `user_version` de la cabecera del fichero (offset 60) **antes** de abrir — `core/persistence/sqlite-layer.ts:33-86`
- [x] Versión futura: `store_too_new` `store schema v<c> is newer than this nf (v<L>); update nf with '<cmd>'` (`npm i -g @p.otero/nf-stack@latest`, o `git pull && bun install` + ` in its checkout`) — `core/persistence/migrations.ts:36-59`
- [x] Migración: copia previa y stderr `nf: backed up store schema v<v> to <file>; migrating to v<L>\n` — `core/persistence/sqlite-layer.ts:33-86`
- [x] `store_corrupt`: `no migration brings the store from v… to v…`; `migration to v<n> would leave foreign key violations` — `core/persistence/sqlite-layer.ts:33-86`
- [x] Conexión: WAL, busy timeout 5 s, `BEGIN IMMEDIATE`, foreign_keys ON, synchronous NORMAL — `core/persistence/sqlite-layer.ts:33-86`
- [x] Tras `attempt start`, `task add`, `task deliver` y `coordinator register` con éxito, arranca el tablero de fondo si está caído y `serve.autoStart` lo permite; nunca hace fallar ni esperar al comando — `cli/commands/serve-background.ts:427-455`
- [x] Avisos de ese arranque por stderr: `note: starting the live board at <url> ('nf serve stop' keeps it off)\n` o `note: the live board did not start last time, trying again (log: <log>)\n` — `cli/commands/serve-background.ts:444-448`

### 1.6 Resolución de proyecto
- [x] Orden: `--project` → `NF_PROJECT` → repositorio Git del cwd → proyecto registrado cuya ruta contiene el cwd — `cli/context.ts:84-109`
- [x] Referencia explícita: id → nombre exacto → ruta — `core/persistence/projects.persistence.ts:134-146`
- [x] `ambiguous` `project name '<ref>' is ambiguous; use its id`; `not_found` `project '<ref>' not found (run 'nf init' in the repo)` — `core/persistence/projects.persistence.ts:134-146`
- [x] En Git: por raíz; si no, único proyecto registrado con el mismo `remote_url` — `cli/context.ts:84-109`
- [x] `no_project` `<root> is not registered; run 'nf init' there (or pass --project)` — `cli/context.ts:84-109`
- [x] `no_project` `not inside a registered Git project; run 'nf init' in the repo or pass --project` — `cli/context.ts:84-109`
- [x] La raíz es el padre de `git rev-parse --path-format=absolute --git-common-dir` (un worktree enlazado resuelve al checkout principal; un repo bare es él mismo) — `core/system/git.ts:29-50`
- [x] Remoto: `git config --get remote.origin.url` — `core/system/git.ts:29-50`
- [x] Rutas: absolutas, con `/`, sin barra final; en win32 se comparan en minúsculas — `core/system/git.ts:29-50`

### 1.7 Claves y validación compartida
- [x] Formato `<PREFIJO>-%03d` e `-A<n>`; acepta sin distinguir mayúsculas `NF-18`, `T-18`, `t18` (alias `T-` del proyecto actual) — `core/domain/keys.ts:20-60`
- [x] `bad_key` `invalid task key 'x' (expected NF-001 or T-001)`; `invalid attempt key 'x' (expected <prefix>-001-A1 or T-001-A1)` — `core/domain/keys.ts:35,53`
- [x] `bad_prefix` `invalid project prefix 'x' (1-8 uppercase letters or digits)` — `core/domain/keys.ts:71`
- [x] Derivación del prefijo desde el nombre (`nf-stack`→NF, `oxlint-rules`→OXR, `demo`→DE); si choca, alarga letras y luego numera desde 2 — `core/domain/keys.ts:76-130`
- [x] `not_found` `task <K> not found`; `attempt <A> not found`; `project <id> not found` — `core/persistence/tasks.persistence.ts:163`, `core/persistence/attempts.persistence.ts:134`, `core/persistence/projects.persistence.ts:34`
- [x] Enums: `invalid_value` `invalid <what> '<v>' (one of a|b)` — `core/domain/validate.ts:9-21`
- [x] Textos obligatorios: `<what> must not be empty`; los opcionales se recortan y vacío = null — `core/domain/validate.ts:31`
- [x] Id de hilo T3: `/^[A-Za-z0-9:_-]+$/` — `core/domain/validate.ts:25-45`
- [x] Errores de esquema: una línea por fallo `a.b[0].c: <mensaje de Effect Schema>` — `core/domain/schema-errors.ts:6-16`
- [x] Fechas: `new Date(ms).toISOString()` (UTC, ms, `Z`) en todas las columnas — `core/persistence/task-store.persistence.ts:219`

### 1.8 Códigos de error (internos: no se imprimen, pero deciden exit y reintentos)
- [x] Creados en la capa CLI: `store_busy`, `no_project`, `no_git`, `unknown_profile`, `bad_catalog`, `no_proposal`, `no_candidate`, `brief_missing`, `bad_import`, `setup_failed`, `reuse_refused` (reenvuelto) — `cli/main.ts:126`, `cli/context.ts:84-109`, `cli/commands/*.ts`
- [x] De `serve`: `already_running`, `nf_home_mismatch`, `port_in_use`, `port_unavailable`, `serve_failed`, `serve_in_terminal`, `serve_stuck` — `cli/commands/serve*.ts`
- [x] De core, tareas: `acceptance_incomplete`, `acceptance_unverified`, `children_incomplete`, `cycle`, `design_needs_approval`, `illegal_transition`, `live_attempt`, `review_changes`, `ui_not_approved` — `core/persistence/task-transitions.persistence.ts:140-260`
- [x] De core, intentos: `base_required`, `branch_required`, `dependency_not_done`, `evidence_missing`, `head_required`, `illegal_state`, `integration_locked`, `live_writer`, `nothing_to_deliver`, `override_reason_required`, `reuse_refused`, `review_limit`, `review_required`, `route_limit`, `route_required`, `verdict_required`, `writer_limit` — `core/persistence/attempt-guards.persistence.ts:1-400`, `core/attempts/*.ts`
- [x] De core, política: `approval_required`, `foreign_proposal`, `invalid_catalog`, `invalid_policy`, `invalid_proposal`, `invalid_traits`, `no_catalog`, `no_policy`, `no_route_block`, `no_template`, `not_quota_block`, `pinned_conflict`, `policy_exists`, `policy_stale`, `unknown_profile` — `core/policy/*.ts`
- [x] De core, resto: `ambiguous`, `artifact_too_large`, `artifact_unreadable`, `backup_failed`, `bad_import`, `bad_key`, `bad_prefix`, `bad_price_catalog`, `board_build_failed`, `board_not_built`, `conflict`, `corrupt_store`, `git_failed`, `invalid_machine_config`, `invalid_project_config`, `invalid_t3_project_file`, `invalid_value`, `no_project`, `not_found`, `price_catalog_unavailable`, `repo_outside_workspace`, `source_missing`, `source_schema`, `source_unavailable`, `store_corrupt`, `store_too_new`, `t3_project_file_unreadable`, `t3_project_file_unwritable` — `core/**/*.ts`
- [x] Caso especial: `route_required` sale con **exit 2** en `attempt start`, no 1 — `cli/commands/attempt.ts:138-159`

### 1.9 Enums y formas (`contracts`)
- [x] TASK_STATUS `proposed|todo|working|review|blocked|done|cancelled` (este orden es el de `counts`) — `contracts/task.ts:3-11`
- [x] Transiciones: proposed→todo,cancelled; todo→working,cancelled; working→review,blocked,cancelled; review→done,working,cancelled; blocked→todo,cancelled; done y cancelled→∅ (solo `--reopen` a todo) — `core/domain/transitions.ts:7-18`
- [x] TASK_KIND `implementation|design`; ANALYSIS_MODE `review|autonomous`; STRATEGY `direct|plan|cheap|review|auto` — `contracts/task.ts:17-37`
- [x] ACCEPTANCE_RESULT `pass|fail|unverified`; ACTOR_ROLE `coordinator|worker|reviewer|user|system`; DEPENDENCY_KIND `parent|needs`; UI_CHANGE_SIZE `small|large` — `contracts/task.ts:39-56,91`
- [x] Formas Project, AcceptanceItem, Task, TaskEvent, ImportResult — `contracts/task.ts:61-153`
- [x] ATTEMPT_KIND `implementation|integration|research|design|review`; escriben implementation e integration; review nunca reutiliza hilo — `contracts/attempt.ts:4-22`
- [x] ATTEMPT_STATUS `dispatching|active|succeeded|failed|cancelled|superseded|unknown`; vivos dispatching, active, unknown; finales los otros cuatro — `contracts/attempt.ts:24-49`
- [x] ATTEMPT_LIVENESS `running|stalled|waiting_input|finished_ok|finished_failed|missing|stale_dispatch`; por defecto 20 min de parada y 15 de despacho — `contracts/attempt.ts:56-73`
- [x] ATTEMPT_FAILURE `quota|throttled|auth|availability|context_exhausted|cancelled|interrupted|rolled_back|failed|dispatch_lost` (la CLI admite texto libre) — `contracts/attempt.ts:79-91`
- [x] MECHANISM `delegate_task|t3_thread_launch|thread_send_reuse|fork|direct`; CONTEXT_MODE `fresh|fork|reuse|compact`; ATTEMPT_VERDICT `accept|changes`; REPORT_KIND `checkpoint|result`; CHECK_RESULT `pass|fail|not_run` — `contracts/attempt.ts:94-127`
- [x] ATTACHMENT_KIND `screenshot|recording|file`; tema `light|dark`; máximo 15 MiB; capturas `.png .jpg .jpeg .webp .gif`; vídeo `.webm .mp4 .mov .mkv` — `contracts/attempt.ts:132-151`
- [x] Formas AttemptCheck, Attempt, AttemptAttachment, Report, AttemptLivenessView/Change/Report, StatusSummary — `contracts/attempt.ts:155-313`
- [x] USAGE_SOURCE `t3|pi`; USAGE_STATUS `complete|partial|unavailable`; COST_QUALITY `reported|estimated|unknown`; USAGE_BUCKET `attempt|coordination|unattributed`; SYNC_STATUS `ok|partial|failed`; prefijo `t3:sub:`; `no_decision` — `contracts/usage.ts:7-82`
- [x] Formas de uso y stats (SyncResult, UsageStats, StrategyStats, ContextStats, CoordinatorStats, ReviewStats, TaskUsage) — `contracts/usage.ts:89-394`
- [x] POLICY_VERSION 1; `local` como entorno por defecto; REVIEW_GATE_DEFAULT `always|never|sample`; LOCKFILE_CHANGED `true|created_too`; MANIFEST_CHANGED `any|non_registry` — `contracts/policy.ts:7-77`
- [x] REVIEW_RULE, 11 valores en orden de evaluación: `always_when.{kinds,strategy,paths,manifest_changed,lockfile_changed,module_collision,diff_lines_over,unverified_acceptance}`, `never_when.{diff_lines_under,all_acceptance_by_command}`, `default` — `contracts/policy.ts:80-92`
- [x] ATTEMPT_LIMIT `max_writers|max_reviews|per_route|branch|integration|review_required|dependency_not_done|route_unresolved` (son las reglas que nombra `--override`) — `contracts/policy.ts:185-194`
- [x] Un perfil en `policy.yaml` puede ser lista de candidatos u objeto con `candidates`, `max_input_per_m`, `max_output_per_m`, `models`, `requires_approval` — `contracts/policy.ts:162-228`
- [x] Ruta `provider:model`: se parte por el **primer** `:`; ninguno de los lados vacío — `contracts/policy.ts:232-241`
- [x] ROUTE_BLOCK_REASON `quota|auth|availability|other`; SOURCE `manual|auto`; ROUTE_PROBE_RESULT `ok|fail`; formas RouteBlock y RouteProbe — `contracts/policy.ts:278-330` — los nombres, con `compare-words.mjs`
- [x] PRICE_SOURCE `litellm|openrouter|manual`; ManualPrice `input_per_m`, `output_per_m` — `contracts/prices.ts:4-28`
- [x] ProjectConfig: claves `t3DeepLinks`, `defaultBranch`, `stages`, `ui`; `ui.review` con `paths`, `maxChangedLines`, `maxChangedFiles`, `newScreens`, `themeOrTokens` (`human|coordinator`) — `contracts/project-config.ts:5-59`
- [x] QUESTION_STATE `waiting|answered|answered_in_chat|withdrawn`; COORDINATOR_MESSAGE_STATE `pending|sending|sent|failed`; forma Question — `contracts/question.ts:6-74`
- [x] SUBAGENT_KIND `app_owned|native`; forma SubagentSpawn — `contracts/subagent.ts:8-40`
- [x] Vistas del tablero: QUALITY, LIVENESS, TASK_LINK_KIND/STATE, LOCATION_STAGE — `contracts/board.ts:8-169`
- [x] Vistas de telemetría (agrupación `strategy|model|profile|task|coordinator`, 5 colores) — `contracts/telemetry.ts:9-198`
- [x] Git del visor: GIT_FILE_STATUS y límites de parche 2 MiB / 300 ficheros — `contracts/git.ts:1-60`
- [x] `config.yaml` de la máquina: `sync.intervalMinutes`, `serve.autoStart` — `contracts/machine-config.ts`
- [x] Avisos al coordinador (entrega, tipos de error) — `contracts/notice.ts`
- [x] NfError = `{code, message}` — `contracts/errors.ts`

## 2. Comandos

Todos aceptan además `--json`, `--project`, `--actor`, `--help`. Se indica el actor por defecto cuando importa.
Formas JSON reutilizadas (el orden es el de salida real):
- [x] **Task**: `id, project_id, key, title, goal, status, kind, profile, analysis_mode, strategy, ui, authorization, decision_needed, blocker, evidence, accepted_first_pass, human_interventions, source, design_ref, superseded_by, created_at, updated_at, acceptance[{position,text,result,evidence,attempt?,commit?,checked_at?,stale_since?}], depends_on[], dependencies[{key,kind}]` — `core/persistence/tasks.persistence.ts:123-149`
- [x] **TaskSummary**: `project?, key, title, status, kind, profile, strategy, ui, parents[], needs[], acceptance{total,pass}, blocker, decision_needed, updated_at`; blocker y decision vacíos (`""`, `[]`, `{}`, espacios) salen `null` — `cli/task-summary.ts:22-49`
- [x] **Attempt**: `id, task_id, task_key, key, kind, status, mechanism, environment_id, thread_id, thread_link, t3_task_id, client_request_id, provider_instance_id, model, options, executed_model, profile, strategy, coordinator_thread_id, coordinator_model, reason, fallbacks, context_mode, source_thread_id, repair_of, started_at, ended_at, base_commit, worktree, branch, pr_url?, commits[], diff_location, outcome, verdict?, reviewed_head?, failure_class, failure_detail, retry_at, last_verified, remaining, checks[{position,command,result,detail}]`; las `?` se omiten, no son null — `core/persistence/attempt-read.persistence.ts:17-60`
- [x] `reviewed_head` solo sale con veredicto; si no se registró, es el último commit del intento — `core/persistence/attempt-read.persistence.ts:16,53`
- [x] **Report**: `id, attempt_id, attempt_key, kind, body, created_at` — `core/persistence/reports.persistence.ts:41-48`
- [x] **Attachment** recién creado: `id, attempt_id, attempt_key, kind, theme, name, path, bytes, sha256, created_at`; ya existente, listado o borrado: `attempt_key` va **al final** — `core/persistence/attachments.persistence.ts:27-31,68-70,91-103`
- [x] **Question**: `id, key, project_id, seq, machine_id, environment_id, thread_id, thread_title, title, context, options[{id,label,detail}], recommended, recommendation_reason, state, answer_option, answer_text, closed_by, close_reason, message_id, asked_at, closed_at, updated_at, blocks[]` (blocks al final, distinto del esquema) — `core/persistence/questions.persistence.ts:58-61,84-89`

### nf init
- [x] Flags: `--name`, `--prefix`, `--coordinator-environment-id`, `--coordinator-thread-id`, `--coordinator-thread-link` — `cli/command-specs.ts:20-26`
- [x] Registra el checkout principal del cwd; JSON `{project{id,machine_id,name,prefix,root_path,remote_url,coordinator_environment_id,coordinator_thread_id,coordinator_thread_link,created_at},created}` — `cli/commands/project.ts:21-47`
- [x] Texto `registered|already registered <name> [<P>] (<root>)[ origin <url>]` — `cli/commands/project.ts:21-47`
- [x] Repetirlo conserva el nombre y actualiza remoto, campos de coordinador y prefijo — `core/persistence/projects.persistence.ts:85-132`
- [x] `no_git` `not inside a Git repository; run 'nf init' from the project checkout` — `cli/commands/project.ts:21-47`
- [x] `conflict` `a project named '<n>' already exists; pass --name`; `prefix <P> is already used by project '<n>'` — `core/persistence/projects.persistence.ts:67,110`

### nf project set
- [x] `--prefix`[req]; cambia el prefijo y reescribe las claves de tareas e intentos (mismo número, prefijo nuevo) — `cli/command-specs.ts:27`, `cli/commands/project.ts:49-55`
- [x] JSON Project; texto `<name>  prefix <P>` — `cli/commands/project.ts:49-55`

### nf coordinator register
- [x] `--thread` (por defecto el `coordinator_thread_id` del proyecto); admite `--project` suelto, sin valor — `cli/command-specs.ts:28`, `cli/commands/coordinator.ts:8-30`
- [x] usage `nf coordinator register needs --thread <id> (the project records no coordinator)` — `cli/commands/coordinator.ts:8-30`
- [x] JSON `{project:{id,prefix},thread,created,threads[]}` — `core/persistence/coordinators.persistence.ts:151-171`
- [x] Texto `registered|already registered <thread> for <name>` — `cli/commands/coordinator.ts:8-30`

### nf question ask
- [x] Flags: `--thread` (def. `$T3CODE_THREAD_ID`), `--environment-id`, `--title`[req], `--context` (`-` = stdin), `--option`[m] `etiqueta :: detalle`, `--recommend`, `--why`, `--blocks`[m] (admite comas) — `cli/command-specs.ts:29-38`, `cli/commands/question.ts:66-92`
- [x] `--option` se parte por el primer ` :: `; ids `o1`, `o2`…; `--recommend` admite número desde 1, id o etiqueta sin mayúsculas — `core/coordination/questions.ts:38-108`
- [x] JSON Question; texto `asked <key> for <thread_id>`; clave `<P>-Q<n>` — `cli/commands/question.ts:66-92`
- [x] usage `nf question ask needs --thread <id> (the asking T3 thread; $T3CODE_THREAD_ID is unset)`; `--context - reads the context from stdin; pipe it` — `cli/commands/question.ts:66-92`
- [x] `invalid_value`: `'<t>' is not a T3 thread id`; `question title must not be empty`; `option label must not be empty`; `option '<l>' is given twice` — `core/coordination/questions.ts:38-108`
- [x] `--recommend needs options to choose from`; `--recommend '<v>' is not one of the options (1-<n> or a label)`; `--why explains --recommend; give the recommended option too` — `core/coordination/questions.ts:38-108`

### nf question list
- [x] Flags: `--state` (def. `waiting`), `--all`[b], `--thread`, `--search` (todas las palabras, LIKE en título, contexto y respuesta), `--all-projects`[b] — `cli/command-specs.ts:39-45`, `cli/commands/question.ts:94-116`
- [x] usage `--all lists every state; drop --state or --all` — `cli/commands/question.ts:94-116`
- [x] JSON Question[] por `asked_at`, `id`; texto `no questions` si está vacío — `cli/commands/question.ts:94-116`
- [x] Línea `<key>  <waiting|answered on the board|answered in chat|withdrawn>  <title>[  blocks A,B]`, seguida de `  answer: <label>[ (<texto>)]` o `  reason: <motivo>` — `cli/commands/question.ts:46-53`

### nf question withdraw / answered
- [x] `withdraw <question>` `--reason`[req], `--force` (string: el motivo); texto `withdrew <key>`; JSON Question — `cli/command-specs.ts:46`, `cli/commands/question.ts:118-132`
- [x] `answered <question>` `--text`, `--option`, `--force`; texto `recorded <key> as answered in chat`; JSON Question — `cli/command-specs.ts:47-51`, `cli/commands/question.ts:134-148`
- [x] `<question>` = clave en cualquier caja, `Q2` o id — `core/persistence/questions.persistence.ts:180-193`
- [x] `an answer given in chat needs --text or --option`; opción no válida: mismo mensaje que `--recommend` con `--option` — `core/coordination/questions.ts:171`
- [x] `conflict` `<K> was asked by thread <a>, not <b>; only that thread closes it, or pass --force <reason>` — `core/coordination/questions.ts:128-133`
- [x] `conflict` `<K> was already <how>[ by the <role>] at <ts>` — `core/persistence/questions.persistence.ts:279-286`
- [x] `question <ref> not found`; `question <ref> is ambiguous; name it with its prefix` — `core/persistence/questions.persistence.ts:180-193`
- [x] Con `--force`, `close_reason` guarda `<why> (closed from thread <t>: <force>)` — `core/coordination/questions.ts:135`

### nf status
- [x] JSON `{project,home,policy_file,counts{7 estados},total,live_attempts[{key,task,kind,status,thread_id,started_at,liveness,last_activity_at}],ready[{key,title}],proposals[{key,title}]}` — `cli/commands/project.ts:61-84`
- [x] Liveness es "mejor esfuerzo": sin base de T3 el comando no falla — `cli/commands/project.ts:61-84`
- [x] Texto: `<name>  <root>` / `home  <home>  policy <file>` / `tasks <n>[: estado n, …]` (solo > 0) / `live attempts:` con `  <A>  <status> <kind>[ thread=…] liveness=<x|unknown>` o `live attempts: none` / `ready:` o `ready: none` / `awaiting approval:` solo si hay — `cli/format.ts:165-195`

### nf task add
- [x] Flags: `--title`[req], `--goal`[req], `--acceptance`[m][req ≥1], `--depends-on`[m], `--parent`, `--status` (`proposed|todo`, def. `todo`), `--profile`, `--analysis-mode`, `--strategy`, `--kind`, `--ui`[b], `--no-ui`[b], `--authorization`, `--source`, `--design-ref`, `--decision-needed`; actor def. coordinator — `cli/command-specs.ts:53-62`, `cli/commands/task.ts:49-74`
- [x] JSON Task; texto `taskLine` — `cli/commands/task.ts:49-74`
- [x] usage `pass either --ui or --no-ui` — `cli/commands/task.ts:25`
- [x] `at least one acceptance item is required`; `title|goal must not be empty`; enums con `invalid <what> …` — `core/persistence/tasks.persistence.ts:229-306`
- [x] Aviso stderr `warning: acceptance asks for a person's approval ("<texto>"); a design task (--kind design) is accepted with Approve on the board` cuando la regex de aprobación humana casa y la tarea no es de diseño — `cli/commands/task.ts:28-36`, `core/domain/approval.ts:1-16`
- [x] Con `--parent <K>` la tarea nueva lista a `<K>` en `depends_on` con arista `parent` (la dependencia va de la hija al padre) — `core/persistence/tasks.persistence.ts:256-299`

### nf task list
- [x] Flags `--status` (cadena vacía = sin filtro), `--all-projects`[b], `--full`[b] — `cli/command-specs.ts:63-67`, `cli/commands/task.ts:76-100`
- [x] JSON: TaskSummary[] (con `project` **primero** en `--all-projects`); con `--full`, Task[] (con `project` **al final**) — `cli/commands/task.ts:76-100`, `cli/task-summary.ts:22-26`
- [x] Texto: una `taskLine` por tarea, prefijo `<proyecto>/` con `--all-projects`; `no tasks` si no hay; orden proyecto, seq — `cli/commands/task.ts:76-100`

### nf task show
- [x] `<task>`, `--events`[b]; JSON Task + `attempts[]` + `events[{id,task_id,attempt_id,kind,actor_role,from_status,to_status,note,created_at}]` (solo con flag) + `ui_change` (solo si aplica) — `cli/commands/task.ts:102-130`
- [x] Texto `taskDetail` (ver §4) — `cli/format.ts:77-125`

### nf task next
- [x] Primera tarea `todo` con dependencias cumplidas; JSON Task o `null`; texto `taskLine` o `no ready tasks`; exit 0 en ambos — `cli/commands/task.ts:132-137`

### nf task set
- [x] Flags: `--status`, `--reason`, `--override`[b], `--reopen`[b], `--blocker` (JSON; `''` = quitar), `--decision-needed`, `--evidence`, `--superseded-by` (`''` = quitar), `--title`, `--goal`, `--acceptance`[m] (sustituye la lista), `--add-acceptance`[m], `--remove-acceptance`[m] (número), más los campos de `task add` — `cli/command-specs.ts:70-85`, `cli/commands/task.ts:139-217`
- [x] Todo en una transacción: o se aplica entero o nada — `cli/commands/task.ts:139-217`
- [x] usage `pass either --acceptance or --add-acceptance/--remove-acceptance, not both`; `--remove-acceptance needs an acceptance number, not 'x'`; `nothing to set (use --status, --blocker, --evidence, ...)` — `cli/commands/task.ts:139-217`
- [x] `--reopen` solo, sobre una cerrada, la lleva a `todo`; `--status done` pasa por las mismas comprobaciones que `accept` — `cli/commands/task.ts:139-217`
- [x] Encargo: `<K> is <s>; pass --reopen to edit its title, goal or acceptance` (illegal_transition); `<K> has no acceptance item #n`; `acceptance must keep at least one item`; `acceptance item must not be empty` — `core/persistence/task-brief.persistence.ts:69-149`
- [x] Los puntos de aceptación cuyo texto no cambia conservan resultado y evidencia; el cambio queda en eventos `update`/`acceptance` con JSON `antes->después` — `core/persistence/task-brief.persistence.ts:69-149`
- [x] `a task cannot supersede itself` — `core/persistence/tasks.persistence.ts:356`

### Errores de transición (task set, approve, accept, reject)
- [x] `illegal_transition` `<K>: <from> -> <to> is not allowed; allowed: a, b|none` o `…; reopen only on explicit request (--reopen, to todo)` — `core/persistence/task-transitions.persistence.ts:191-197`
- [x] `acceptance_unverified` `<K>: cannot move to review; acceptance unverified: #1 (texto), …; acceptance stale: #2 (texto; checked on <A>, before <A2> started)` — `core/persistence/task-transitions.persistence.ts:205`, `core/domain/acceptance.ts:11-52`
- [x] `<K>: --override needs a reason` — `core/persistence/task-transitions.persistence.ts:164,211`
- [x] `design_needs_approval` `<K> is a design task; a person accepts it: use Approve on the board or 'nf task accept <K> --approved-by-user'` — `core/persistence/task-transitions.persistence.ts:148`
- [x] `children_incomplete` `<K>: cannot be accepted from <s>; children not done: A (s), …` + pistas — `core/domain/transitions.ts:57-97`
- [x] Aceptar desde `todo`/`working` solo si es padre con todos los hijos `done`; sin aristas `parent` cuentan todos los dependientes (regla heredada) — `core/domain/transitions.ts:20-48`
- [x] `review_changes` `<K>: <A> asked for changes[ on <sha>] and nothing answers it; [repair it with 'nf attempt start <K> --repair-of <A>', ]review it again, or use --override --reason <text> to close it anyway` — `core/persistence/review-verdict.persistence.ts:94-100`
- [x] `ui_not_approved` `<K> is a UI task; acceptance is missing <a; b>`; partes: `an attempt with a screenshot per project theme (light, dark)`, `a <theme> screenshot on <A> (nf attempt attach …)`, `a person's approval (UI change: <texto>): use Approve on the board or 'nf task accept <K> --approved-by-user'` — `core/persistence/task-transitions.persistence.ts:111-134`
- [x] `live_attempt` `<K>: attempt <A> is still <s>; finish or reconcile it first` — `core/persistence/task-transitions.persistence.ts:222`
- [x] `acceptance_incomplete` `<K>: cannot be done; acceptance not passing: #1 fail, …`; `<K>: cannot be done; this call drops acceptance that is not passing: …; edit the list in a separate call` — `core/persistence/task-transitions.persistence.ts:238-250`
- [x] Varios rechazos a la vez se unen con `; ` — `core/persistence/task-transitions.persistence.ts:140-260`

### nf task approve / accept / reject / intervene / check
- [x] `approve <task>` `--reason`, `--evidence`, oculta `--approved-by-user`[b]; actor def. **user**; pide siempre la transición a todo (tipo de evento `approval`), así que también vale desde blocked; JSON Task, texto `taskLine` — `cli/command-specs.ts:86-90`, `cli/commands/task.ts:239-276`
- [x] `accept <task>` `--reason`, `--evidence`, `--approved-by-user`[b], `--override`[b]; actor def. coordinator; texto `taskLine` + `  first-pass=true|false|null` — `cli/command-specs.ts:91-96`, `cli/commands/task.ts:239-276`
- [x] `reject <task>` `--comment`[req]; actor def. user; review→working y `decision_needed` = comentario; `<K> is <s>; only a task in review can be rejected`; `rejection comment must not be empty` — `cli/command-specs.ts:97`, `cli/commands/task.ts:278-288`
- [x] La nota del rechazo se borra al responderse, salvo que otra decisión la haya sustituido — `core/persistence/task-acceptance.persistence.ts:76-80`
- [x] `intervene <task>` `--note`[req]; actor def. user; suma 1; texto `<K>  interventions <n>`; JSON Task — `cli/command-specs.ts:98`, `cli/commands/task.ts:290-301`
- [x] `check <task>` `--item`[req, entero], `--result`[req] `pass|fail|unverified`, `--evidence`; texto `<K> #<n> <result>`; JSON Task — `cli/command-specs.ts:99-103`, `cli/commands/task.ts:303-319`
- [x] `check` ata el resultado al intento y commit vigentes, y borra la marca de caducado — `core/persistence/task-acceptance.persistence.ts:42-68`
- [x] `<K> is <s>; reopen it before changing acceptance results`; `<K> has no acceptance item #n` — `core/persistence/task-transitions.persistence.ts:407,413`

### nf task depend
- [x] `<task>` `--on`[req], `--parent`[b], `--kind` `parent|needs` (def. `needs`; sobre una arista existente sin flag conserva su tipo) — `cli/command-specs.ts:104-108`, `cli/commands/task-depend.ts:10-35`
- [x] usage `--parent conflicts with --kind needs; pass one of them` — `cli/commands/task-depend.ts:10-35`
- [x] `cycle`: `<K> cannot depend on itself`; `dependency A -> B would create a cycle`; `<kind> link A -> B would close a loop where no task can finish: …` — `core/persistence/task-dependencies.persistence.ts:67-86`
- [x] JSON Task; texto `taskLine` — `cli/commands/task-depend.ts:10-35`

### nf task deliver
- [x] `<task>` `--pr` (URL, `12` o `#12`), `--pass` (`1,2` o `all`), `--attempt` — `cli/command-specs.ts:109-113`, `cli/commands/task-deliver.ts:27-40,124-128`
- [x] usage `--pass needs acceptance numbers such as 1,2, or all, not 'x'` — `cli/commands/task-deliver.ts:27-40`
- [x] usage `--pr needs a pull request URL, or a number and a GitHub origin remote` — `cli/pull-request.ts:15`, `core/domain/pull-request.ts:55-68`
- [x] Efecto: cierra el intento como succeeded, marca los puntos con la evidencia propuesta, mueve a review si todo está comprobado y registra la decisión de revisión — `core/attempts/deliver-task.ts:47-120`
- [x] JSON `{task,attempt,passed[],unverified[{position,text,proposed}],stale[{…,proposed}],decision|null,decision_error|null,next[]}` — `cli/commands/task-deliver.ts:164-174`
- [x] Texto, por líneas: `taskLine`; `<A>  <status>[  pr <url>]`; `passed: #1, #2`; `failing: #n texto`; `unverified: #n texto[  (proposed: …)]`; `stale: #n texto  (<result> <origen>)…`; `<K> stays in working until every acceptance item is checked`; `review decision: <…>` o `delivered, but the review decision was not recorded: <msg>`; `next: …` — `cli/commands/task-deliver.ts:97-120`
- [x] Pasos siguientes: con fallos → `nf attempt start <K> --repair-of <A>`; pendientes → `nf task check …` y repetir deliver; sin decisión → `nf review decide <K>[ --base <sha>][ --head <sha>]`; revisar → `nf attempt start <K> --kind review --mechanism delegate_task`; si no → `nf task accept <K>  (once the change is merged)` — `cli/commands/task-deliver.ts:73-95`
- [x] stderr `note: T3 names no thread for <A>; record it with 'nf attempt update <A> --thread-id <thread>'` y `note: <checkout> has n uncommitted change(s), which no recorded commit holds` — `cli/commands/task-deliver.ts:124-174`
- [x] Un fallo al decidir la revisión **no** cambia el exit (0) — `cli/commands/task-deliver.ts:124-174`
- [x] `<A> belongs to <T>`; `nothing_to_deliver` `<K> has no live or succeeded implementation attempt to deliver` — `core/attempts/deliver-task.ts:47-120`
- [x] `illegal_state`: `<A> is <s>; only a live or succeeded attempt is delivered`; `<A> is an integration, which lands work already delivered; finish it with 'nf attempt finish <A> --status succeeded'`; `<A> already integrated <K>; close it with 'nf task accept <K>'`; `<A> is a <kind> attempt; only an implementation is delivered`; `<A> is not the current work of <K>: <B> is <s>` — `core/attempts/deliver-task.ts:47-120`
- [x] `evidence_missing` `<A> proposed no evidence for acceptance #1 (texto); verify it and run '<cmd>' and '<cmd>', then deliver again with --pass all or without that number` — `core/attempts/deliver-task.ts:47-120`

### nf attempt start
- [x] `<task>` `--kind`[req], `--mechanism`[req], `--provider`, `--model`, `--options` (JSON), `--profile`, `--strategy`, `--coordinator-model`, `--reason`, `--context-mode` (def. `fresh`), `--source-thread`, `--repair-of`, `--branch`, `--override`[b], `--client-request-id`, `--base-commit`, `--environment-id` — `cli/command-specs.ts:114-132`, `cli/commands/attempt.ts:51-159`
- [x] JSON Attempt; texto `<A>  <client_request_id|—>`; id por defecto `<proyecto>-<A>`; idempotente por `--client-request-id` — `cli/commands/attempt.ts:51-159`
- [x] `--repair-of` vacío o sin valor: usage `--repair-of needs an attempt key such as NF-001-A1` — `cli/commands/attempt.ts:38-60`
- [x] `--repair-of` sin kind, mechanism, context-mode ni source-thread continúa el hilo original: hereda tipo, ruta, base y rama — `core/attempts/repair-start.ts:77-139`
- [x] stderr en ese caso `note: <A> continues <src> in thread <t>, from base <sha|—>` — `cli/commands/attempt.ts:138-159`
- [x] Errores de reparación: `<A> is still <s>; finish it first with 'nf attempt finish <A> --status <status>'`; `<A> already integrated its work, so its repair is a new change to review: pass --kind implementation, --mechanism and --base-commit`; `<A> records no thread to continue: record it with …`; `repair-of <x> not found (expected an attempt key such as <K>-A1)`; `repair-of <x> belongs to another task`; `base_required` — `core/attempts/repair-start.ts:77-139`
- [x] Los `reuse_refused` añaden `; to repair it in a new thread pass …` — `cli/commands/attempt.ts:138-147`
- [x] Sin `--provider`/`--model` ni reutilización, la ruta sale de la política: `--profile` > (review: perfil del tipo > el de la tarea; resto: el de la tarea > el del tipo) — `core/policy/policy-ops.ts:257-356`
- [x] Motivos de ruta sin resolver: `this machine has no policy`; `no --profile and the task has none`; `every route of profile 'p' is blocked, disabled, over its price cap or absent from the catalog`; `profile 'p' is not in the policy`; `profile 'p' needs the user's approval`; `no cached catalog for 'env'` — `core/policy/policy-ops.ts:257-356`
- [x] Orden de los guardas: ruta, escritores, revisiones, por ruta, rama, integración, revisión requerida, dependencias — `core/persistence/attempt-guards.persistence.ts:390-400`
- [x] Todos terminan en `use --override --reason <text> to bypass` — `core/persistence/attempt-guards.persistence.ts:100`
- [x] `route_required` `no route for this attempt (<why>): pass --provider and --model, or --profile with a free policy route; …`; `this attempt records no complete route[ (<A> ran none)]: pass --provider and --model; …` (**exit 2**) — `core/persistence/attempt-guards.persistence.ts:115,133`
- [x] `writer_limit` `max_writers <n>: <proyecto> already runs <k> live writer(s) (<keys>); …`; `review_limit` `max_reviews …`; `route_limit` `per_route <p:m> <n>: taken by <k> live attempt(s) (<keys>); …` — `core/persistence/attempt-guards.persistence.ts:151,176,198`
- [x] `branch_required` `an integration needs --branch: the target branch one live integration holds; …`; `integration_locked` `<branch> already has a live integration (<A>); finish it first, or …` — `core/persistence/attempt-guards.persistence.ts:209,227`
- [x] `review_required` (integrar sin revisión vigente; siete motivos distintos) — `core/persistence/attempt-guards.persistence.ts:268,282,332,337,342,347,351`
- [x] `dependency_not_done` `<K> waits on A (s), …; every explicit dependency must be done, or …` — `core/persistence/attempt-guards.persistence.ts:384`
- [x] `override_reason_required` `--override needs --reason <text>; it would bypass a, b` — `core/persistence/attempt-start.persistence.ts:198`
- [x] `live_writer` `<K> already has a writing attempt <A> (<s>); finish or reconcile it first` (no se salta con override) — `core/persistence/attempt-start.persistence.ts:245`
- [x] `illegal_state` `<K> is <s>; a <kind> attempt needs todo, working or review`; `<K> is cancelled` — `core/persistence/attempt-start.persistence.ts:103-109`
- [x] Reutilización: `an independent <kind> always runs in a new thread`; `policy never_reuse_for lists <kind>`; `reuse needs --source-thread of the finished attempt it continues`; `thread <t> is recorded on no attempt; …`; `thread <t> belongs to <K2>; reuse continues the same task`; `<A> is still <s> on thread <t>; finish it first`; `thread <t> ran <p>/<m>; reuse keeps the same provider and model` — `core/persistence/attempt-start.persistence.ts:131-169`
- [x] Un intento que escribe mueve la tarea todo/review→working y marca caducados los resultados ya comprobados — `core/persistence/attempt-start.persistence.ts:190-280`, `core/persistence/task-acceptance.persistence.ts:71-74`
- [x] Tarea UI: pista de capturas por stderr, **sin salto de línea final** — `cli/commands/attempt.ts:157`, `cli/format.ts:56-65`

### nf attempt update
- [x] `<attempt>` `--status` (`dispatching|active|unknown`), `--thread-id`, `--thread-link` (rellena environment_id si se puede leer), `--t3-task-id`, `--environment-id`, `--executed-model`, `--worktree`, `--branch`, `--pr` (`''` = quitar), `--add-fallback`[m JSON], `--add-commit`[m]; ocultas `--diff-location`, `--add-check`[m JSON] — `cli/command-specs.ts:133-147`, `cli/commands/attempt.ts:161-199`
- [x] usage `--add-check needs JSON like {"command":"bun test","result":"pass"}`; `invalid check result …` — `cli/commands/attempt.ts:161-199`, `core/persistence/attempts.persistence.ts:325`
- [x] `<A> is <s> (final); its status cannot change, the bookkeeping fields stay editable` — `core/persistence/attempts.persistence.ts:256`
- [x] JSON Attempt; texto `<A>  <status>` — `cli/commands/attempt.ts:161-199`

### nf attempt finish
- [x] `<attempt>` `--status`[req] `succeeded|failed|cancelled|superseded`, `--outcome`, `--verdict` `accept|changes`, `--reviewed-head`, `--failure-class`, `--failure-detail`, `--retry-at`, `--last-verified`, `--remaining`, `--override`[b], `--reason` — `cli/command-specs.ts:148-160`, `cli/commands/attempt.ts:201-236`
- [x] JSON Attempt; texto `<A>  <status>`; `<A> is already <s>` si ya es final — `cli/commands/attempt.ts:201-236`, `core/persistence/attempts.persistence.ts:352`
- [x] `<A>: only a review that ends succeeded records a verdict and its reviewed commit`; `verdict_required` `<A> is a review; say what it concluded with --verdict accept|changes and --reviewed-head <sha>, the commit it reviewed`; `the reviewed head must be a commit SHA of at least 7 characters, not 'x'` — `core/persistence/review-verdict.persistence.ts:36-47`
- [x] El último escritor con éxito mueve working→review si la aceptación está completa; si no, stderr `note: <K>: stays in working; <pendiente>` — `cli/commands/attempt.ts:201-236`
- [x] stderr `note: <A> names no reviewed commit, so it opens no integration; record it with 'nf attempt update <A> --add-commit <sha>'` — `cli/commands/attempt.ts:201-236`
- [x] Un fallo por cuota bloquea la ruta solo (origen `auto`); detecta clase `quota` o patrones del detalle y lee la hora de reinicio (zai en UTC+8 si no dice zona; OpenAI/Codex ISO o duración; máximo 35 días) — `core/domain/quota-reset.ts:1-207`

### nf attempt report
- [x] `<attempt>` `--kind`[req] `checkpoint|result`, `--file` (relativo al cwd del **proceso**) o stdin, `--check`[m] `<n>=<evidencia>`; actor def. worker — `cli/command-specs.ts:161-165`, `cli/commands/attempt-report.ts:9-71`
- [x] usage `--check needs <item>=<evidence>, such as "1=cmd: bun test", not 'x'`; `--check names item n twice; put all its evidence in one`; `cannot read --file x`; `no report body: pipe it on stdin or pass --file` — `cli/commands/attempt-report.ts:9-71`
- [x] Cuerpo: CRLF→LF y trim; `report body is empty`; `report body exceeds 524288 bytes` (bytes UTF-8) — `core/persistence/reports.persistence.ts:25-29`
- [x] Las evidencias quedan como propuesta; no cambian el resultado del punto — `core/attempts/work-record.ts:37-231`
- [x] Registra commits, rama y worktree del checkout del trabajador; lo que no puede leer sale por stderr como `note: …` — `core/attempts/work-record.ts:37-231`
- [x] JSON Report; texto `reported <kind> for <A>` — `cli/commands/attempt-report.ts:9-71`

### nf attempt reconcile
- [x] `--stall-minutes` (entero > 0, def. 20), `--apply`[b]; usage `--stall-minutes must be positive` — `cli/command-specs.ts:166`, `cli/commands/attempt.ts:243-260`
- [x] JSON `{project{id,name},applied,stall_minutes,dispatch_timeout_minutes,attempts[{attempt,task,status,liveness,thread_id,run_id,run_status,run_requested_at,last_activity_at,waiting_input,failure{class,message},evidence,reason,applied_status}],changes[{attempt,from,to,liveness}],warnings[]}` — `core/attempts/attempt-liveness.ts:371-380`, `contracts/attempt.ts:242-290`
- [x] Texto: cabecera `<name>  <root>  stall 20m  dispatch 15m  applied|read-only`, tres líneas por intento, avisos, cambios y `rerun with --apply to record them` — `cli/format.ts:197-227`
- [x] Las frases `evidence`/`reason` son salida visible: hay que portarlas literales — `core/domain/liveness.ts:116-358`, `core/attempts/attempt-liveness.ts:195,204,258`
- [x] `--apply`: finished_failed→failed con su clase; stale_dispatch→failed `dispatch_lost`; missing→unknown (sin efecto si ya lo es); asocia el hilo encontrado y pasa dispatching→active; stalled, waiting_input y finished_ok no cambian nada — `core/attempts/attempt-liveness.ts:53-111,325-357`
- [x] Sin base de T3 falla: `source_missing` `source database not found: <file>` — `core/sources/read-source.ts:33`

### nf attempt show / attach / detach
- [x] `show <attempt>` `--reports`[b], `--attachments`[b]; JSON Attempt + `reports[]` **siempre** + `attachments[]` solo con flag; texto `attemptDetail` y, con flag, `attachments:` con una línea por adjunto — `cli/command-specs.ts:167`, `cli/commands/attempt.ts:262-281`
- [x] `attach <attempt>` `--file`[req] (relativo al cwd del comando), `--kind` (def. `file`), `--theme`, `--name` (def. nombre del fichero); actor def. worker; copia a `artifacts/` con sha256 — `cli/command-specs.ts:168-173`, `cli/commands/attempt.ts:283-299`
- [x] Repetir el mismo adjunto (intento, tipo, nombre, ruta, tema) devuelve el existente — `core/persistence/attachments.persistence.ts:63-70`
- [x] `--kind <k> needs an image (<exts>); <file> is not one` (o `a video (…)`); `a screenshot needs --theme light|dark so each project theme captures the same screen`; `--theme x is not declared for this project (ui.themes: …); set it in <file>` — `core/attempts/attach-artifact.ts:35-73`
- [x] `artifact_unreadable` `<file> cannot be read`; `artifact_too_large` `<file> is x MB; attachments are capped at y MB` — `core/system/artifacts.ts:31-40`
- [x] Texto de attach: `attachmentLine` — `cli/format.ts:51-53`
- [x] `detach <attempt> <id|nombre>` `--delete-file`[b]; por nombre quita todos los temas; JSON Attachment[]; texto `detached <attachmentLine>` por fila — `cli/command-specs.ts:174`, `cli/commands/attempt.ts:301-316`
- [x] `<A> has no attachments`; `attachment '<ref>' is not on <A>; it has a, b` — `core/persistence/attachments.persistence.ts:134-142`

### nf brief lint
- [x] `<worker brief>` `--source`[req], `--attempt`; compara líneas de prohibición; **exit 4** si hay añadidas — `cli/command-specs.ts:175`, `cli/commands/brief.ts:32-61`
- [x] JSON `{source,worker,attempt,event_id,checked,added[{line,text}]}`; con `--attempt` guarda evento `brief_lint` y añade `recorded brief_lint on <A>` — `cli/commands/brief.ts:32-61`
- [x] Regla: patrón de prohibición (`never`, `do not`, `don't`, `must not`, `may not`, `forbidden`, `prohibited`, `no … beyond`) tras quitar viñetas, `>`/`#` y casillas; normaliza a minúsculas y letras/números Unicode; contenida en alguna línea de la fuente = citada — `core/domain/brief-lint.ts:1-53`
- [x] `brief_missing` `<path> cannot be read` — `cli/commands/brief.ts:32-61`

### nf import
- [x] `[path]` (def. `<root>/.nf/tasks.json`); idempotente por clave — `cli/command-specs.ts:176`, `cli/commands/ops.ts:14-38`
- [x] JSON `{file,schema_version,tasks_created,tasks_skipped,attempts_created,attempts_skipped,warnings[]}`; texto `imported <file> (schema v1)` / `tasks: n created, m skipped` / `attempts: …` / `warning: …` — `cli/commands/ops.ts:14-38`
- [x] `bad_import`: `<file> cannot be read`; `<file> not valid JSON` — `cli/commands/ops.ts:14-38`
- [x] `bad_import` de contenido: `tasks.json must be a JSON object`; `unsupported schema_version 'x' (expected 1 or 2)`; `tasks.json has no 'tasks' array`; `tasks[i] is not an object`; `tasks[i] has no id`; `tasks[i] has an invalid key 'k'`; `<K> has no title`; `<K> acceptance #n is empty`; `<K> attempts[i] is not an object`; `<K> depends on unknown task x` — `core/persistence/import.persistence.ts:64-117,133,167,337`
- [x] Avisos: `<A>: unknown mechanism 'x', recorded as delegate_task`; `<A>: no mechanism in source, recorded as delegate_task`; `<A>: repair_of x not found, dropped`; `<K>: superseded_by x not found, dropped` — `core/persistence/import.persistence.ts:238-239,325,348`

### nf sync
- [x] `--source` `t3|pi|all` (def. all), `--dry-run`[b], `--coordinator-thread`[m]; usage `invalid --source 'x' (t3|pi|all)` — `cli/command-specs.ts:177-181`, `cli/commands/sync.ts:11-32`
- [x] JSON `{dry_run,price_date,price_sources[],sources[{source,status,seen,duplicates,inserted,updated,skipped,attributed,coordination,unattributed,spawns,cursor,error,warnings[]}],seen,inserted,updated,skipped,attributed,coordination,unattributed,spawns,warnings[]}` — `contracts/usage.ts:131-168`, `core/usage/usage-sync.ts:200-239`
- [x] Texto: `<src>: n seen, n inserted|would insert, n updated, n skipped, n attributed, n coordination, n unattributed[, n replayed][, n spawns]` o `<src>: failed: <err>`; `total: …`; `prices: …`; `warning (<src>): …`; `warning: …` — `cli/commands/sync.ts:34-62`
- [x] Con una fuente caída y otra viva sale 0; si fallan todas las pedidas, `source_unavailable` — `core/usage/usage-sync.ts:229-237`
- [x] Avisos propios de cada fuente y de precios — `core/sources/pi-source.ts:227-229`, `core/sources/t3-source.ts:214-322`, `core/sources/openrouter-prices.ts:137-152`, `core/sources/prices.ts:46-49`

### nf stats
- [x] `nf stats` `--by` `task|attempt|model|profile|month|strategy|context|coordinator|review` (def. task), `--all-projects`[b], `--profile-breakdown`[b]; admite `--project` suelto — `cli/command-specs.ts:182-186`, `cli/commands/stats.ts:30-85`
- [x] usage: `invalid --by 'x' (task|…|review)`; `--profile-breakdown needs --by coordinator`; `unknown stats view 'x' (task)`; `nf stats task does not take --by`; `nf stats task does not take --profile-breakdown`; `nf stats task needs a single project` — `cli/commands/stats.ts:30-85`
- [x] `no_project` `stats need a project or --all-projects` — `core/usage/usage-stats.ts:215`, `core/usage/usage-comparisons.ts:98,155,312`, `core/usage/review-stats.ts:95`
- [x] JSON task/attempt/model/profile/month: `{by,all_projects,project{id,name}|null,rows[],totals,price_sources[],spawns}` (`price_sources` **antes** de `spawns`) — `core/usage/usage-stats.ts:271-298`
- [x] Fila: `key, spawns, [wall_ms, blocked_on_route_ms, wall_ms_excluding_blocks], events, subagent_events, aggregate{events,input_tokens,output_tokens}, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, reasoning_tokens, cost{value,quality,reported_events,estimated_events,unknown_events}` — `core/usage/usage-stats.ts:60-140`
- [x] Orden de filas por `localeCompare`; `coordination` y `unattributed` al final — `core/usage/usage-stats.ts:132-137,280-286`
- [x] `cost.value` redondeado con `Number(x.toFixed(12))` — `core/usage/usage-stats.ts:74`
- [x] `--by strategy`: filas `{strategy,[coordination],tasks,n,first_pass,first_pass_rate,cost_to_acceptance,spawns}` — `core/usage/usage-comparisons.ts:66-133`
- [x] `--by context`: filas `{context,tasks,n,first_pass,first_pass_rate,cost_to_acceptance,spawns}` — `core/usage/usage-comparisons.ts:179-235`
- [x] `--by coordinator`: `{by,all_projects,project,profile_breakdown,rows[{coordinator,[profile],tasks,accepted,n,first_pass,first_pass_rate,repairs,human_interventions,coordination_cost,worker_cost,cost_per_accepted_task}],price_sources}`; coordinador null al final — `core/usage/usage-comparisons.ts:237,275-397`
- [x] `--by review`: filas `{rule,decisions,reviewed,skipped,reviewed_outcome{repairs,n,first_pass,first_pass_rate},skipped_outcome{…}}`; orden de regla, luego `localeCompare`, `no_decision` al final — `core/usage/review-stats.ts:120-131`
- [x] `nf stats task <K>`: `{task{key,title,status},done,wall_ms,blocked_on_route_ms,wall_ms_excluding_blocks,attempts[{key,kind,status,started_at,ended_at,…totales,subagents{count,groups[{kind,model,count,usage}]}}],totals,cost_to_acceptance,price_sources}` — `core/usage/usage-stats.ts:350-373`
- [x] Textos: ver §4 — `cli/stats-text.ts:82-404`

### nf policy show / check / status
- [x] `show` `--profile`; crea `policy.yaml` desde la plantilla si falta y lo dice por stdout `created <file> from <plantilla>`; texto `home  …  policy …` + `policyText` — `cli/command-specs.ts:187`, `cli/commands/policy.ts:38-63`
- [x] `show` JSON `{home,file,created,policy}` o `{home,file,created,profile,…entrada}`; `unknown_profile` `profile 'x' is not in <file> (a|b)` — `cli/commands/policy.ts:38-63`
- [x] `check` `--file` (cwd del proceso) o stdin, `--env` (def. `local`); guarda el catálogo; usage `no catalog to check: pipe the orchestrator_capabilities JSON on stdin or pass --file` — `cli/command-specs.ts:188`, `cli/commands/policy.ts:83-99`
- [x] `check` JSON `{environment,checked_at,providers,models,environments[],drift{missing[{provider,model,profiles[]}],elsewhere[{route,environments[]}]}}` — `cli/commands/policy.ts:83-99`
- [x] `bad_catalog` `<file> cannot be read`; `invalid_catalog` `<src> is not valid JSON; pipe the orchestrator_capabilities result to 'nf policy check'` o `invalid catalog from <src>:\n  …` — `core/sources/orchestrator-capabilities.ts:80-89`
- [x] `status` JSON `{state ok|stale|never,environment,checked_at,age_ms,stale_after_ms,environments,drift}`; caduca a las 24 h; **exit 3** si no es `ok`, con la salida ya impresa — `cli/command-specs.ts:189`, `cli/commands/policy.ts:163-169`
- [x] `corrupt_store` `catalog snapshot for '<env>' is not readable; check again with 'nf policy check'` — `core/persistence/policy.persistence.ts:21-26`

### nf policy propose / apply / resolve
- [x] `propose` `--file`, `--env`, `--reorder`[b], `--init`[b]; escribe `policy.proposal.json` (2 espacios + `\n`) — `cli/command-specs.ts:190-195`, `cli/commands/policy.ts:101-139`
- [x] `propose` JSON `{version:2,environment,policy_file,policy_hash,profiles[{name,action create|update|unchanged,candidates[{provider,model,options?,max_options?,pinned?,action,reason}]}],disabled_add[],unclassified[{provider,model,reason}],over_cap[{profile,provider,model,price,reason}],summary{add,reorder,remove,unavailable,over_cap,disabled,changed_profiles},proposal_file}` — `cli/commands/policy.ts:101-139`
- [x] Frases `reason` de los candidatos (`pinned`, `broken: …`, `already disabled in policy`, `provider not in catalog`, ` · moved from a to b`, ranking) — `core/policy/policy-plan.ts:90-133,249-251`, `core/policy/policy-ranking.ts:30-134`
- [x] `propose --init`: JSON `{file,policy}`, texto `created <file>` + `policyText`; `policy_exists` `<file> already exists; run 'nf policy propose' to review the diff instead` — `cli/commands/policy.ts:101-139`
- [x] `apply` `--file` (def. la propuesta guardada); JSON `{file,backup|null,profiles[],disabled[],policy}`; copia previa `policy.yaml.bak-<sello>[-n]` — `cli/command-specs.ts:196`, `cli/commands/policy.ts:141-161`
- [x] `apply` conserva comentarios y orden del YAML, candidatos en estilo flow y sin partir líneas — `core/policy/policy-apply.ts:1-188`
- [x] `no_proposal` `<file> not found; run 'nf policy propose' first (or pass --file)`; `invalid_proposal`; `foreign_proposal` `proposal <src> targets <a>, not <b>`; `policy_stale` `<file> changed since the proposal was made; run 'nf policy propose' again` — `cli/commands/policy.ts:141-161`, `core/policy/policy-apply.ts:110-135`
- [x] `pinned_conflict` `proposal would change the pinned candidate <perfil>[<i>] (<ruta>) in <file>; unpin it or edit the policy by hand` — `core/policy/policy-apply.ts:76-82`
- [x] `resolve <profile>` `--env`, `--exclude`[m] `provider:model`, `--approved`[b]; usage `--exclude takes provider:model, got 'x'` — `cli/command-specs.ts:197-201`, `cli/commands/policy.ts:171-200`
- [x] `resolve` JSON `{profile,environment,eligible,price,verdicts[{candidate,eligible,reason,probe_due}],target{providerInstanceId,model,options[{id,value}],environmentId?}|null}` — `cli/commands/policy.ts:171-200`
- [x] Sin candidato: **imprime el resultado por stdout y además** falla `no_candidate` `no eligible candidate for profile 'x' (tried a, b)`, exit 1 — `cli/commands/policy.ts:171-200`
- [x] `unknown_profile` `profile 'x' is not in the policy (a|b)`; `approval_required` `profile 'x' needs the user's approval: ask the user, then rerun 'nf policy resolve x --approved'`; `no_catalog` `no cached catalog for 'env'; run orchestrator_capabilities and pipe it to 'nf policy check --env env'` — `core/policy/policy-ops.ts:169-184`
- [x] Motivos de descarte de candidatos (deshabilitado, bloqueado, tope de precio, modelo no permitido, ausente, opción no válida) — `core/domain/policy.ts:203-267`
- [x] Fichero de política: `no_policy` `<file> not found; run 'nf policy propose --init' to create it from the catalog`; `invalid_policy` `invalid policy <src>:\n  <ruta: msg>…`; `no_template` — `core/policy/policy-file.ts:23-206`

### nf review decide
- [x] `<task>` `--base`, `--head`; registra evento `review_decision` — `cli/command-specs.ts:202`, `cli/commands/review.ts:18-78`
- [x] JSON `{review,rule,reason,diff_lines,touched_note_paths[],base,head,module_collisions[{module,paths[]}]}` — `cli/commands/review.ts:18-78`, `contracts/policy.ts:145-155`
- [x] stderr `note: the branch contains main up to <sha>; to measure only its own change run 'nf review decide <K> --base <sha>[ --head h]'` y nota de cambios sin commit — `cli/commands/review.ts:18-78`
- [x] `base_required`: `<K> has no attempt with a base commit; pass --base`; `<A> has no base commit; pass --base`; `<A> recorded base x, which git cannot resolve in <root>; pass --base`; `<A> recorded <c> but no base; pass --base` — `core/attempts/review-decision.ts:73-246`
- [x] `head_required`: `no implementation or repair attempt to review; pass --head`; `cannot resolve …`; `<A> recorded x but its branch b is at y`; `<A> recorded x but also y, which is ahead of it`; `<A> has no commit, branch or worktree to review` — `core/attempts/review-decision.ts:73-246`
- [x] `git_failed` `git cannot diff b..h in <root>; check --base and --head`; `git cannot list the files of h in <root>` — `core/attempts/review-decision.ts:73-246`
- [x] Frases `reason` del gate (`no review_gate in the policy`, `default always`, `sampled in (0.1234 < 0.2)` con `toFixed(4)`, etc.) y muestreo por sha256 determinista — `core/domain/review-gate.ts:224-371`

### nf route block / probe-result / unblock / list
- [x] `block` `--provider`[req], `--model`[req], `--reason`[req] `quota|auth|availability|other`, `--reset-at` (ISO 8601, se guarda **tal cual se escribió**), `--evidence` — `cli/command-specs.ts:203-209`, `cli/commands/route.ts:22-51`
- [x] `invalid block reason 'x' …`; `--reset-at must be an ISO 8601 date, got 'x'` — `cli/commands/route.ts:22-51`
- [x] JSON `{provider_instance_id,model,reason,source,attempt,reset_at,ends_at,probe_after,evidence,blocked_at}`; por defecto 60 min de bloqueo por cuota y sonda a los 45 — `core/policy/route-block.ts:39-90`
- [x] `probe-result <ok|fail>` `--provider`[req], `--model`[req], `--note`; usage `missing <ok|fail>`; `invalid probe result …`; JSON `{provider_instance_id,model,result,note,probed_at,unblocked,probe_after}` — `cli/command-specs.ts:210-214`, `cli/commands/route.ts:86-106`
- [x] `no_route_block` `no active block on <r>; only a blocked route can be probed`; `not_quota_block` `<r> is blocked as <x>, not quota; only a quota block can be probed` — `core/policy/route-block.ts:129-138`
- [x] `unblock` `--provider` + `--model`, o `--all`[b]; usage `use --all alone, or --provider with --model`, `missing --provider/--model, or --all`; JSON filas quitadas; texto `no matching route block` o `unblocked <r>` — `cli/command-specs.ts:215-219`, `cli/commands/route.ts:53-72`
- [x] `list`: JSON RouteBlock[] + `probe_due`; texto `no route blocks` o `routeBlockLine` — `cli/command-specs.ts:220`, `cli/commands/route.ts:74-84`

### nf board
- [x] `--out` (relativo al cwd del **proceso**), `--json-only`[b]; def. `$NF_HOME/boards/<proyecto>-<YYYYMMDDTHHMMSSZ>.html|json`; ignora un posicional suelto — `cli/command-specs.ts:221`, `cli/commands/board.ts:16-51`
- [x] JSON `{path,tasks,bytes}`; texto = la ruta — `cli/commands/board.ts:16-51`
- [x] HTML autocontenido: página + snapshot incrustado (`renderBoardSource`) — `cli/commands/board.ts:16-51`
- [x] `board_not_built`, `board_build_failed` — `core/system/board-bundle.ts:100-126`

### nf serve (solo superficie)
- [x] `--port` (def. 4646, 0 = libre), `--background`[b], `--private` `on|off|status`; ocultas `--unless-stopped`[b], `--background-server` — `cli/command-specs.ts:222-228`, `cli/help/system.ts:17-48`
- [x] Subcomandos `status` y `stop`, sin flags propias — `cli/command-specs.ts:229-230`
- [x] usage `--private takes no --port or --background: it follows the board's port` — `cli/commands/serve.ts:329-333`
- [x] En primer plano: JSON `{url,port,reused}`; texto `nf serve: <url> (live board with review actions and telemetry sync, <host> only)` o `nf serve: already running at <url>` — `cli/commands/serve.ts:392-405`

### nf t3 init
- [x] `--port` 1-65535 (def. 4646); añade el script Board a `t3.json` del repo sin tocar lo demás — `cli/command-specs.ts:231`, `cli/commands/t3.ts:15-34`
- [x] JSON `{file,created,changed,script{name,command,icon,previewUrl,autoOpenPreview,runOnWorktreeCreate}}` — `cli/commands/t3.ts:15-34`
- [x] Texto `nf t3 init: created|updated|unchanged <file>` / `  Board: <cmd> (preview <url>)` / `Import it in T3 Code: project Actions settings -> Import scripts -> Import from t3.json (a thread's scripts menu lists it under From t3.json)` — `cli/commands/t3.ts:15-34`
- [x] JSON con 2 espacios y `$schema` primero; `invalid_t3_project_file`, `t3_project_file_unreadable`, `t3_project_file_unwritable` — `core/system/t3-project-file.ts:79-138`

### nf backup
- [x] Sin flags; copia `nf-<sello>[-n].db`; JSON `{file}`; texto = ruta — `cli/command-specs.ts:232`, `cli/commands/ops.ts:40-45`
- [x] Rotación según `NF_BACKUP_KEEP` — `core/persistence/backup.persistence.ts:40-60`
- [x] `backup_failed` `cannot write a backup into <dir>: …`; `cannot copy the store to <file>: …`; en migración añade `; the store was not migrated` — `core/persistence/backup.persistence.ts:76-119`

### nf clean
- [x] `--older-than` días (def. 30, ≥0), `--keep-backups` (def. 5, ≥1), `--keep-boards` (def. 10, ≥0), `--yes`[b]; usage `--x must be at least n` — `cli/command-specs.ts:233-238`, `cli/commands/clean.ts:174-205`
- [x] Sin `--yes` es simulacro: JSON `{dry_run:true,older_than_days,keep_backups,keep_boards,items[{kind,path,bytes,files,project?,task?,closed_at?,records?}],total_bytes}` — `cli/commands/clean.ts:160-169,225-243`
- [x] Con `--yes`: `{dry_run:false,…,items[+freed_bytes,failed],freed_bytes,detached_attachments,failed[]}` — `cli/commands/clean.ts:259-274`
- [x] Textos: `nothing to clean`; `nothing to delete`; `would free <s> in n item(s); nf clean --yes deletes them`; `n worktree folder(s) listed only; nf clean never deletes them`; `deleted n item(s), freed <s>; n attachment(s) detached from the store`; `could not delete <f>` — `cli/commands/clean.ts:228-287`
- [x] Los worktrees huérfanos solo se listan; nunca se borran — `cli/commands/clean.ts:216,258`
- [x] Reglas de qué se propone (adjuntos de tareas cerradas, copias, tableros por proyecto, worktrees) — `cli/clean-plan.ts:100-240`

### nf skills link
- [x] `--dry-run`[b], `--force`[b], `--home`; JSON `[{name,source,target,action,note?}]`, acción `created|linked|replaced|skipped|would-create|would-replace` — `cli/command-specs.ts:239-243`, `cli/commands/ops.ts:47-58`
- [x] Notas: `already linked`; `points elsewhere (<w>); use --force`; `was <w>`; `exists as a real folder; use --force to move it aside`; `real folder moved aside`; `previous folder kept at <x>` — `core/system/skills.ts:111-176`
- [ ] Enlaza con junction en Windows, symlink en el resto — `core/system/skills.ts:111-176` — **sin marcar**: en Windows, comprobado. El enlace simbólico de los demás sistemas, sin ejecutar

### nf setup
- [x] Sin flags; **ignora `--json`**, siempre texto por secciones conforme avanza: `nf setup  <v>`, `prerequisites`, `skills`, `checks`, `next` (si hay), `nf setup: done` — `cli/commands/setup.ts:84-122`
- [ ] Filas de `prerequisites`: node (con versión exigida), git, gh (`absent` y opcional) — `cli/commands/setup.ts:52-58` — **no aplica**: la fila `node`, porque el binario no lo usa. Las de git y gh salen iguales (`compare-commands`)
- [x] Filas de `checks`: version, status, policy, store, live board (`/api/health ok on port N, server stopped`) — `cli/commands/setup.ts:60-68`
- [x] Consejos `nf init`, `/nf-autoconfigure`, `nf skills link --force` — `cli/commands/setup.ts:70-82`
- [x] Se relanza a sí mismo con `process.execPath` + `process.argv[1]` para probar el binario instalado — `cli/commands/setup.ts:27-33`
- [ ] Errores `setup_failed`: Node antiguo, falta git, `nf --version failed: …`, `nf status failed: …`, `nf status --json printed no JSON: …`, `nf policy status failed: …`, `nf serve did not answer within 30000ms`, `nf serve exited with code …` — `core/system/setup.ts:80-222` — **sin marcar**: comprobados sin git, con un almacén roto y con política o configuración inválidas. Los fallos de `nf --version`, del JSON de `nf status` y de `nf serve` en su propia prueba están portados, pero no se han provocado. El de Node no aplica

## 3. Ayuda

- [x] `nf help` = índice; `nf help <cmd> [sub]` = página; `nf help --all` = índice + todas las páginas — `cli/help.ts:39`, `cli/main.ts:54-71`
- [x] `nf <cmd> --help`, `nf <cmd> <sub> -h` y `--help` antes de las palabras dan la misma página — `cli/main.ts:76-104`
- [x] En `nf help` se ignoran `--json`, `--project`, `--actor`; otra opción: `unknown option 'x' for help`; `--all` con palabras: `--all takes no command`; exit 2 — `cli/main.ts:54-71`
- [x] Desconocidos: `unknown command 'a b'`; `unknown <cmd> subcommand '<name>' (a|b|c)`; exit 2 — `cli/main.ts:42,45`
- [x] Una palabra de más en un comando sin subcomandos se ignora y muestra su página — `cli/help.ts:60-81`
- [x] Ancho 100, columna de texto hasta 32: `min(32, etiqueta más larga + 2)`; una etiqueta más larga lleva el texto detrás de un espacio; sangría colgante; hueco mínimo 20 — `cli/help/model.ts:20-60`
- [x] Página: `nf <ruta> - <resumen>`, vacío, `usage: …`, vacío, `subcommands:`, `flags:`, `notes:` (cada bloque solo si existe), `global options: …`, `more: …` — `cli/help/model.ts:62-84`
- [x] Índice y `--all` — `cli/help/model.ts:86-98,111-122`
- [x] Orden de las secciones: PROJECT, TASK, TASK_REVIEW, ATTEMPT, ATTEMPT_REPORT, OPS, POLICY, ROUTE, SYSTEM — `cli/help.ts:13-23`
- [x] Valores admitidos dentro de los textos generados desde los enums — `cli/help/values.ts`
- [x] 11 páginas: init, project, project set, coordinator, coordinator register, question, ask, list, withdraw, answered, status (texto literal) — `cli/help/project.ts:5-114`
- [x] 5 páginas: task, add, list, show, next/set — `cli/help/task.ts:15-68`
- [x] 7 páginas: task approve, accept, reject, intervene, check, depend, deliver — `cli/help/task-review.ts:7-80`
- [x] 4 páginas: attempt, start, update, finish — `cli/help/attempt.ts:15-88`
- [x] 5 páginas: attempt report, reconcile, show, attach, detach — `cli/help/attempt-report.ts:6-63`
- [x] 6 páginas: brief, brief lint, import, sync, stats, stats task (sin spec propio: usa `stats`) — `cli/help/ops.ts:6-56`
- [x] 9 páginas: policy, show, check, status, propose, apply, resolve, review, review decide — `cli/help/policy.ts:5-77`
- [x] 5 páginas: route, block, probe-result, unblock, list — `cli/help/route.ts:6-50`
- [x] 12 páginas: board, serve, status, stop, t3, t3 init, backup, clean, skills, skills link, setup, help — `cli/help/system.ts:5-117`
- [x] Toda flag del parser está en la ayuda salvo HIDDEN_FLAGS, y al revés (lo exige un test) — `test/help.test.ts`, `cli/command-specs.ts:254-260`

## 4. Formateadores de texto

- [x] taskLine: `<prefijo><K>  <status padEnd 9> <title>[  [ui]][  [design]][  (after A, B)]` — `cli/format.ts:35-39`
- [x] attemptLine: `<A>  <status padEnd 11> <kind>[ model=…][ thread=…][ verdict=…]` — `cli/format.ts:41-49`
- [x] attachmentLine: `<kind>[ <theme>]  <name>  <bytes>B  <path>` — `cli/format.ts:51-53`
- [x] Pares `etiqueta: valor`: se omiten null, undefined y `""`; `false` y `0` sí salen — `cli/format.ts:67-75`
- [x] taskDetail: `<K>  <s>  <title>` / `goal:` / línea meta unida con 2 espacios (`profile`, `mode`, `strategy: …|—`, `ui: yes`, `kind: design`, `first-pass`, `interventions` si > 0) / `ui change` / `depends on: K (kind), …` / `superseded by` / `authorization` / `decision needed` / `blocker: <JSON>` / `source` / `design` / `acceptance:` / `attempts:` / `evidence` / `events:` — `cli/format.ts:77-125`
- [x] Punto de aceptación: `  n. [<stale >result] texto[  -- evidencia][  (origen caducado)]` — `cli/format.ts:92-95`
- [x] Evento: `  <fecha> <rol> <kind>[ <from> -> <to>][  nota]` — `cli/format.ts:114-123`
- [x] attemptDetail: cabecera `<A>  <s>  <kind>  (<mechanism>, <context>)`, 21 pares opcionales en orden fijo, `check n: cmd -> res (detalle)`, `reports: n` y `--- <kind> <fecha>` + cuerpo — `cli/format.ts:127-163`
- [x] statusText y livenessText (padEnd 11 y 13, `—` para ausentes, singular `change`/plural `changes`) — `cli/format.ts:165-227`
- [x] candidateText: `provider model (id=valor,…)`; perfiles unidos con ` → `; reglas con ` · ` (`max input $x/M`, `max output $x/M`, `models: …`, `needs approval`) — `cli/format.ts:229-272`
- [x] policyText: `policy v1 · analysis <m> · n profiles · n disabled[ · limits writers n, reviews n, per route r n]` — `cli/format.ts:236-257`
- [x] policyCheckText y policyStatusText (`policy ok · catalog checked <edad> (<env>) · n missing`, `catalog stale (>24h) — …`, `catalog never checked — …`) — `cli/format.ts:274-294`
- [x] Propuesta: marcas `+` add, `=` keep, `~` reorder, `-` remove, `!` unavailable, `x` over_cap; bloques over cap, unclassified, disabled; resumen o `no changes`; `saved <file> · …` — `cli/format.ts:296-342`
- [x] policyApplyText y policyResolveText (opciones como objeto JSON, `probe due: …`) — `cli/format.ts:344-377`
- [x] routeBlockText, routeBlockLine (`auto <A>`, `until unblocked`, `  (expired)`, `  probe due`) y routeProbeText — `cli/format.ts:384-408`
- [x] linkResultText: acción padEnd 12, destino y ` -> origen` o `  (nota)` — `cli/format.ts:411-414`
- [x] reviewDecisionText: `<K>  review|skip  <rule>  <n> diff lines  <reason>` + `base … head …`, `module collision …`, `note paths: …` — `cli/format.ts:417-428`
- [x] Edad relativa: `just now`, `Nm ago` (<60 min), `Nh ago` (<48 h), `Nd ago`, `unknown` — `core/domain/policy.ts:311-325`
- [x] Tokens: <1000 tal cual; luego `k`, `M`, `B` con ≥100 sin decimales, ≥10 con uno, resto con dos; null = `—` (999 999 sale `1000k`) — `cli/stats-text.ts:18-30`
- [x] Coste: `$` + `toFixed(6)`, prefijo `~` si es estimado, `—` si null; dinero por aceptada igual pero sin `~` — `cli/stats-text.ts:32-35,128-130`
- [x] Porcentaje: `toFixed(0)` + `%`, null = `—` — `cli/stats-text.ts:124-126`
- [x] Tabla: primera columna a la izquierda, resto a la derecha, 2 espacios, sin espacios finales; ancho en unidades UTF-16 — `cli/stats-text.ts:37-45`
- [x] Columnas comunes: EVENTS IN OUT READ WRITE REASONING COST AGG-EV AGG-IN AGG-OUT; SPAWNS solo con `--by model` — `cli/stats-text.ts:47-73,92-98`
- [x] listText: ámbito, vacío, tabla, vacío, tabla TOTAL (anchos propios), notas de agregados, de precios desconocidos y `prices: …`; vacío: `no usage recorded; run 'nf sync'` — `cli/stats-text.ts:75-122`
- [x] strategyText y contextText: columnas TASKS SPAWNS N FIRST-PASS COST; nota `n < 10: indicative` y notas propias; `no tasks` — `cli/stats-text.ts:147-225`
- [x] coordinatorText: columna PROFILE solo con desglose, `(no profile)`, 11 columnas y sus notas — `cli/stats-text.ts:227-282`
- [x] reviewText: 8 columnas y notas — `cli/stats-text.ts:284-332`
- [x] Duración: `Nms`, `Ns`, `NmSs`, `NhMm` (se omite la parte 0; segundos redondeados) — `cli/stats-text.ts:334-345`
- [x] taskText: tabla por intento, línea `wall: …`, bloque SUBAGENTS (7 métricas), `cost to acceptance` o `cost so far (task not done)`, `events: n  attempts: n[  spawns: n]` — `cli/stats-text.ts:347-404`
- [x] Tamaños de `clean`: base 1024, `N B` entero y después `x.y KB…TB`; fila kind padEnd 12 + tamaño padStart 10 + 2 espacios — `cli/commands/clean.ts:135-158`
- [x] brief lint: `<worker>: no added constraints (n prohibition line(s), all quoted from <src>)` o `<worker>: n added constraint(s) not in <src>:` + `  line N: texto` — `cli/brief-lint-text.ts:3-21`
- [x] setup: etiqueta padEnd 12, consejos padEnd 26, sangría 2 — `cli/commands/setup.ts:18-25`
- [x] `sampled in|out (<toFixed(4)> < <rate>)`, precios por millón con `Number((x*1e6).toFixed(4))` y MB de adjuntos con `toFixed(1)` — `core/domain/review-gate.ts:240-241`, `core/policy/policy-ranking.ts:15`, `core/system/artifacts.ts:33`

## 5. Tests (`packages/cli/test`)

Recuento por lectura (declaraciones `test`, `test.each` y `test.skipIf`; sin ejecutar): **27 ficheros, 318 declaraciones**. `golden` es 1 declaración con 27 grabaciones y `serve-background` tiene un `test.each`, así que al ejecutarse salen más casos.
Lectura de la columna "Caja negra":
- **Sí**: ya lanza `node packages/cli/bin/nf.js` y compara salida; basta con apuntar `BIN` a otro binario.
- **Convertible**: llama a `main(argv, io, env, cwd)` en proceso y solo mira código, stdout y stderr; se porta cambiando la función auxiliar por un spawn.
- **Parcial**: además lee o escribe `nf.db` con `DatabaseSync` (exige el mismo esquema) o importa alguna función interna.
- **No**: comprueba internos o cosas propias de Node.

| Fichero | Tests | Qué fija | Caja negra |
|---|---:|---|---|
| `golden.test.ts` | 1 (27 grabaciones) | Salida byte a byte de status, task, attempt, stats y tres errores sobre un store v2 migrado | **Sí**, el mejor punto de partida |
| `smoke.test.ts` | 35 | Versión, ayuda, uso, prefijos, worktree enlazado, import, sync y stats, coordinator, copia y migración, `NF_BACKUP_KEEP`, skills link, ciclo completo, aristas parent/needs, override, cierre de diseño y UI | Parcial (spawn + `main` + SQLite) |
| `policy.test.ts` | 12 | show, check, status, propose, apply, resolve, topes, pinned, aprobación | Parcial (spawn + SQLite) |
| `route.test.ts` | 8 | block, unblock, list, probe-result, bloqueo automático por cuota | Parcial (spawn + SQLite) |
| `attempt-route.test.ts` | 10 | Ruta desde la política al arrancar y `route_required` | Parcial (spawn + SQLite) |
| `review.test.ts` | 9 | `review decide`: reglas, base/head, colisiones, stats por regla | **Sí** |
| `board.test.ts` | 11 | `nf board`: HTML autocontenido, claves, capturas, etapas | **Sí** (lee el snapshot del HTML) |
| `design.test.ts` | 6 | Tareas de diseño y su aprobación humana | **Sí** |
| `ui.test.ts` | 11 | attach/detach, temas, puertas UI, tamaño del cambio | **Sí** |
| `t3.test.ts` | 6 | `t3 init` conserva el resto de `t3.json` y sus errores | **Sí** |
| `clean.test.ts` | 11 | Simulacro y borrado, límites, worktrees, escapes por enlaces | Parcial (importa `CLEAN_KIND`/`removeItem`, SQLite) |
| `reconcile.test.ts` | 9 | Liveness contra un `statev2.sqlite` falso y `--apply` | Parcial (spawn + generador `packages/core/test/t3-state.ts`) |
| `deliver.test.ts` | 48 | report, propuestas, deliver, `--repair-of`, asociación de hilo, aceptación caducada, puerta de integración, reject | Parcial (`main` + SQLite + `t3-state.ts`) |
| `task-brief.test.ts` | 12 | Edición de encargo, reopen, `task list --json/--full`, reject | Convertible |
| `limits.test.ts` | 10 | Guardas de `attempt start` y `--override` | Convertible |
| `reuse.test.ts` | 4 | Reutilización de hilo y sus rechazos | Convertible |
| `brief-lint.test.ts` | 5 | Reglas y exit 4 | Convertible |
| `coordinator.test.ts` | 2 | `coordinator register` | Convertible |
| `notice.test.ts` | 1 | Una decisión por CLI no deja aviso en el store | Parcial (SQLite) |
| `busy.test.ts` | 1 | Mensaje de store ocupado con un bloqueo real | Parcial (bloquea la base con `DatabaseSync`) |
| `help.test.ts` | 16 | Páginas, flags documentadas u ocultas, valores, `--help` como valor | 6-7 convertibles (los de `main`); el resto lee `HELP`/`COMMAND_SPECS` |
| `skills.test.ts` | 3 | Que las skills solo citen comandos y flags reales; presupuesto de palabras | No (importa `HELP`; reescribir contra `nf help --all`) |
| `launcher.test.ts` | 1 | Filtro del aviso de `node:sqlite` | No (propio de Node) |
| `serve-state.test.ts` | 2 | Bloqueo de arranque del servidor | No (internos) |
| `serve.test.ts` | 36 | API HTTP, seguridad, acciones, SSE y visor (otro lector) | Parcial (spawn + `packages/core/test/fake-t3.ts` + SQLite) |
| `serve-background.test.ts` | 18 | Servidor de fondo, relevo, autoarranque (1 solo en Windows, 1 `each`) | Parcial (spawn + internos) |
| `serve-private.test.ts` | 30 | Entrada privada con `fake-tailscale.ts` | Parcial (spawn + internos) |

- [x] Grabaciones golden (`{args,code,out,err}`): `status`, `status --json`; `task list` (texto, `--json`, `--json --full`, `--all-projects`); `task show` T-001, T-002 `--json`, T-004 `--events` (texto y JSON); `task next --json` — `packages/core/test/fixtures/nf-v2.golden.json`
- [x] Más grabaciones: `attempt show` T-004-A1 `--reports` y `--json`, T-002-A2; `stats` (texto, `--json`, por model, strategy, context, `attempt --json`, `--all-projects`, `month --json`), `stats task T-004` (texto y JSON) — `packages/core/test/fixtures/nf-v2.golden.json`
- [x] Errores grabados: `task show T-404` (exit 1, `nf: task DE-404 not found`), `task set T-001` (exit 2), `frobnicate` (exit 2) — `packages/core/test/fixtures/nf-v2.golden.json`
- [ ] El arnés golden fija `NF_T3_STATE` a una ruta que no existe, migra antes con un `status` y sustituye `<POLICY>` y `<NF_HOME>` en la salida esperada — `test/golden.test.ts:1-75` — **no aplica**: es el arnés de los tests TS. Con `on-blood.ts` ejecuta el binario y pasa los 27
- [x] Fixture: `nf-v2.db` (esquema v2) + `nf-v2.machine-id`; el port tiene que migrarla hasta el esquema actual — `packages/core/test/fixtures/gen-v2.mjs`
- [x] Huecos de las golden (hay que grabarlas antes de portar): `policy *`, `route *`, `review decide`, `brief lint`, `clean`, `task deliver`, `attempt reconcile`, `stats --by coordinator|review|profile`, `question *` y toda la ayuda — `packages/core/test/fixtures/nf-v2.golden.json` — en lugar de grabarlas se comparan con la TS: `compare-tests.mjs`, `compare-cli.mjs` y `help_tests`
- [ ] `nf question` no tiene fichero de test propio en este paquete — `packages/cli/test/` — **no aplica**: nota del inventario; `nf question` se compara en `workflow-cases.mjs`
- [ ] El paquete npm tiene sus propios tests (bundle y contenido), fuera de este alcance — `packages/nf/test/bundle.test.ts`, `packages/nf/test/package.test.ts` — **no aplica**: son tests del paquete npm

## 6. Riesgos para el port

1. **Orden de claves JSON.** Lo fija el código que construye cada objeto, no el esquema: `price_sources` va antes de `spawns`, `attempt_key` cambia de sitio según el camino, `blocks` va al final, `project` primero o último según `--full`. Las claves opcionales se omiten; no salen `null` (`core/usage/usage-stats.ts:271-298`, `core/persistence/attachments.persistence.ts:31,91-103`).
2. **`parseArgs` de Node.** Textos de error literales, última opción gana, reescritura `--opt -x` y barrido de `--json` incluso tras `--` (`cli/args.ts:157-201`, `cli/context.ts:26-35`).
3. **`localeCompare` (ICU, idioma del sistema)** frente a `ORDER BY` binario de SQLite: afecta a filas de stats, reglas, colisiones y `clean` (`core/usage/usage-stats.ts:284`, `core/usage/usage-comparisons.ts:237`, `core/usage/review-stats.ts:129`, `core/domain/review-gate.ts:128`, `cli/clean-plan.ts:143-238`). No hay uso de `Intl` ni de `toLocaleString`.
4. **Mensajes de librerías que llegan al usuario.** Effect Schema (rutas y frases), errores de sintaxis de `yaml`, de `JSON.parse` y de SQLite; no saldrán iguales sin copiarlos (`core/domain/schema-errors.ts:6-16`).
5. **`toFixed` y suma de flotantes.** Redondeo de JS sobre el double exacto, `Number(x.toFixed(12))`, orden de suma e impresión más corta del número en JSON (`cli/stats-text.ts:18-35`, `core/usage/usage-stats.ts:74`).
6. **Fechas.** `Date.parse` admite formatos no ISO en `--reset-at`, y el texto se guarda como se escribió; el resto usa siempre milisegundos y `Z` (`cli/commands/route.ts:29`, `core/domain/quota-reset.ts:42-99`).
7. **Números.** Los enteros van por regex, pero `--port` por `Number()`, que admite `0x10`, `1e3` y espacios (`cli/args.ts:90,126-137`).
8. **Regex.** Lookbehind al partir nombres, lookahead en remotos y reinicios de cuota, `\p{L}\p{N}`, y `\b`/`\s`/`trim` con semántica de JS (`core/domain/keys.ts:78`, `core/domain/pull-request.ts:3`, `core/domain/quota-reset.ts:43,99`, `core/domain/brief-lint.ts:34`). El motor `regex` de Rust o RE2 no tiene lookaround.
9. **Anchos.** `padEnd`, `padStart` y `length` cuentan unidades UTF-16, no columnas ni caracteres (`cli/stats-text.ts:37-45`, `cli/format.ts:38,48`).
10. **Rarezas que hay que conservar.** `nf` solo: exit 2 con ayuda en stdout. `policy resolve` sin candidato: resultado en stdout y exit 1. `route_required`: exit 2. La pista UI no lleva salto final. Los errores con `--json` siguen siendo texto en stderr. `setup` ignora `--json`.
11. **Dos cwd distintos.** `--file` de report y policy y `--out` de board usan el del proceso; el resto, el del comando. Solo se nota en tests en proceso.
12. **SQLite.** WAL, `VACUUM INTO`, `BEGIN IMMEDIATE`, lectura directa de la cabecera, migraciones v2→actual (la v6 cambia claves y la v9 rellena coordinadores). Un `nf` antiguo y el port pueden compartir la misma base durante la transición (`core/persistence/sqlite-layer.ts:33-86`).
13. **YAML.** `policy apply` conserva comentarios, orden y estilo flow; pocas librerías lo hacen (`core/policy/policy-apply.ts:1-188`).
14. **Rutas en Windows.** Barras normalizadas, comparación en minúsculas, `realpathSync.native`, junctions y bloqueos de fichero (`core/system/git.ts:29-50`, `core/system/skills.ts:111-176`).
15. **URL.** Se apoya en `new URL` (WHATWG) para PR y remotos, incluida la forma scp (`core/domain/pull-request.ts:11-68`).
16. **Autolanzamiento.** `setup` y el servidor de fondo se relanzan con `process.execPath` + `argv[1]`; en un binario nativo solo hay ejecutable (`cli/commands/setup.ts:27-33`, `cli/commands/serve-launch.ts`).
17. **Orden de claves de objetos.** `Object.entries` pone primero las claves con forma de entero (perfiles, opciones, `per_route`); un mapa ordenado por inserción difiere en ese caso (`cli/format.ts:230,240,252`).
18. **Muestreo y hashes.** El gate de revisión y `policy_hash` dependen de sha256 sobre texto exacto; cambiar la serialización cambia decisiones o da `policy_stale` (`core/domain/review-gate.ts:224-371`).
