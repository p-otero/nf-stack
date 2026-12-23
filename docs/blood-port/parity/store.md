# Paridad: persistencia, dominio, attempts y coordinación de `nf`

Inventario leído en el worktree `blood-port-78066eef986177c0` (release 0.7.1, esquema v17). Solo lectura: no se ha ejecutado ningún test ni `nf`.

Abreviaturas de ruta (relativas al repo):

- **P** = `packages/core/src/persistence` (se omite `.persistence.ts` cuando el archivo lo lleva: `P/tasks` = `P/tasks.persistence.ts`)
- **D** = `packages/core/src/domain`, **A** = `packages/core/src/attempts`, **C** = `packages/core/src/coordination`
- **K** = `packages/contracts/src`, **S** = `packages/core/src/sources`, **Y** = `packages/core/src/system`, **R** = `packages/core/src/policy/route-block.ts`
- **T** = `packages/core/test`
- **DRV** = `@effect/sql-sqlite-node` 4.1.2 `src/SqliteClient.ts`; **EFX** = `effect` 4.1.2 `src/sql/…` (leídos en `node_modules` del checkout principal; el worktree no tiene `node_modules`)

Convención de error: `NfError{code, message}`; el CLI imprime `message` y sale con 1. Una fila que no decodifica con su Schema NO es `NfError`: es un defecto (excepción). Los textos entre comillas invertidas son literales; `${x}` es interpolación.

---

## 1. Apertura del almacén

### 1.1 Rutas y entorno
- [ ] `$NF_HOME` (no vacío) o `~/.nf` — Y/home.ts:7-10
- [ ] BD en `<home>/nf.db` — Y/home.ts:12-14
- [ ] Copias en `<home>/backups` — Y/home.ts:17-19
- [ ] `$NF_BACKUP_KEEP`: entero ≥ 1 (se parsea con `NumberFromString`); cualquier otro valor usa 10 sin fallar — Y/home.ts:22-33
- [ ] `$NF_T3_STATE` o `~/.t3/userdata/statev2.sqlite` — Y/home.ts:36-39
- [ ] `$NF_PRICES` o `~/.t3/userdata/usage-model-rates.json` — Y/home.ts:42-45
- [ ] `utcNow` = `toISOString()` con 3 decimales de ms y `Z`; `utcStamp` = `YYYYMMDDTHHMMSSZ` — Y/home.ts:47-57

### 1.2 Cabecera y rechazo de un almacén más nuevo
- [ ] Antes de abrir SQLite: `mkdir -p` del directorio de la BD (salvo `:memory:`) — P/sqlite-layer.ts:80-82
- [ ] Lee 64 bytes de cabecera a mano; menos bytes, archivo ausente o error de lectura → `null` y se sigue — P/sqlite-layer.ts:23-47
- [ ] Magia `SQLite format 3\0` (16 bytes latin1); si no coincide → `null` (no es error aquí) — P/sqlite-layer.ts:18,47
- [ ] `user_version` = UInt32 big-endian en el offset 60 — P/sqlite-layer.ts:21,48
- [ ] Si la versión > 17 se rechaza SIN abrir conexión (ni journal, ni checkpoint, ni cambio a WAL) — P/sqlite-layer.ts:83-84
- [ ] Una versión nueva que solo está en el `-wal` se detecta tras abrir — P/sqlite-layer.ts:55-56
- [ ] Y otra vez dentro de la transacción de migración — P/migrations.ts:70
- [ ] Código `store_too_new`: `store schema v${current} is newer than this nf (v17); update nf with '${cmd}'` — P/migrations.ts:36-59
- [ ] `cmd` = `npm i -g @p.otero/nf-stack@latest` si la ruta del código contiene `/(?:^|[\\/])node_modules[\\/]/i` — P/migrations.ts:41
- [ ] Si no, `cmd` = `git pull && bun install` y el mensaje acaba en ` in its checkout` — P/migrations.ts:41-59

### 1.3 Conexión y PRAGMAs (orden exacto)
- [ ] Una conexión por proceso, serializada con semáforo(1) — DRV:342-346
- [ ] `PRAGMA busy_timeout = 5000` — DRV:161-170
- [ ] `PRAGMA journal_mode = WAL`, reintentado cada 10 ms ante `SQLITE_BUSY` hasta 5 s en total; no se hace en modo readonly — DRV:172-197
- [ ] Caché de sentencias preparadas: 200 entradas, 10 min — DRV:205-209
- [ ] Lee `PRAGMA user_version` — P/migrations.ts:32, P/sqlite-layer.ts:55
- [ ] Si 0 < v < 17: copia previa y aviso (ver 1.7), ANTES de foreign_keys/synchronous/migrar — P/sqlite-layer.ts:57-64
- [ ] `PRAGMA foreign_keys = ON` — P/sqlite-layer.ts:65
- [ ] `PRAGMA synchronous = NORMAL` — P/sqlite-layer.ts:66
- [ ] `migrate()` — P/sqlite-layer.ts:67
- [ ] v = 0 (nuevo) migra sin copia — P/sqlite-layer.ts:57
- [ ] Cierre de la conexión al terminar el scope (los `-wal`/`-shm` los limpia SQLite) — DRV:151-155

### 1.4 Transacciones
- [ ] Transacción de escritura = `BEGIN IMMEDIATE`; `BEGIN` si es readonly — DRV:358-359
- [ ] Anidada = `SAVEPOINT effect_sql_<n>`, `ROLLBACK TO SAVEPOINT …`, `RELEASE SAVEPOINT …` — EFX SqlClient.ts:306-334, DRV:358
- [ ] `COMMIT` fallido ⇒ `ROLLBACK` antes de reutilizar la conexión — EFX SqlClient.ts:474
- [ ] Cualquier fallo del cuerpo (también `NfError`) hace rollback del nivel donde se propaga — EFX SqlClient.ts:306-334
- [ ] Lista vacía en `sql.in([])` compila a `(SELECT NULL WHERE 1=0)`; `and`/`or` vacíos a `1=1` — EFX Statement.ts:802-818,1018

### 1.5 Motor de migraciones
- [ ] Divide el SQL con `/;[ \t]*(?:\r?\n|$)/`, trim, descarta vacías: los `;` internos de un trigger escrito en una línea sobreviven — P/migrations.ts:20-25
- [ ] `PRAGMA foreign_keys = OFF` fuera de transacción, y `ON` siempre al terminar aunque falle — P/migrations.ts:103-104
- [ ] Una transacción de escritura POR versión; relee `user_version` dentro (otro proceso pudo migrar) — P/migrations.ts:65-101
- [ ] `PRAGMA foreign_key_check`: cualquier fila ⇒ `store_corrupt` `migration to v${n} would leave foreign key violations` — P/migrations.ts:86-92
- [ ] `PRAGMA user_version = ${n}` sin parámetro enlazado — P/migrations.ts:93-94
- [ ] DESPUÉS, en la misma transacción, el paso de datos de v6 y de v9 — P/migrations.ts:94-101
- [ ] Hueco ⇒ `store_corrupt` `no migration brings the store from v${current} to v${current + 1}` — P/migrations.ts:76
- [ ] `LATEST_VERSION` = 17 = longitud de `MIGRATIONS` — P/migration-sql.ts:385-404

### 1.6 Migraciones v1..v17
- [ ] **v1** 9 tablas base: `projects`, `tasks`, `task_acceptance`, `task_deps`, `attempts`, `attempt_commits`, `attempt_checks`, `attempt_reports`, `task_events` — P/migration-sql-legacy.ts:3-153
- [ ] v1 `projects`: `root_path UNIQUE`; `name` NO es único en el esquema — P/migration-sql-legacy.ts:4-14
- [ ] v1 `tasks`: CHECK de `status`, `analysis_mode`, `accepted_first_pass` 0/1/NULL, `human_interventions >= 0`; UNIQUE `(project_id,key)` y `(project_id,seq)`; índice `tasks_project_status` — P/migration-sql-legacy.ts:16-41
- [ ] v1 `task_acceptance`: PK `(task_id,position)`, `position >= 1`, `result` pass|fail|unverified — P/migration-sql-legacy.ts:43-50
- [ ] v1 `task_deps`: PK compuesta, `CHECK (task_id <> depends_on_task_id)`, índice inverso — P/migration-sql-legacy.ts:52-58
- [ ] v1 `attempts`: UNIQUE `(task_id,seq)` y `(task_id,key)`, FK propia `repair_of`, `fallbacks DEFAULT '[]'`, `context_mode DEFAULT 'fresh'` — P/migration-sql-legacy.ts:60-100
- [ ] v1 índice único parcial `attempts_one_live_writer (task_id) WHERE status IN ('dispatching','active','unknown') AND kind IN ('implementation','integration')` — P/migration-sql-legacy.ts:101-102
- [ ] v1 índice único parcial `attempts_client_request (task_id, client_request_id) WHERE client_request_id IS NOT NULL` — P/migration-sql-legacy.ts:103-104
- [ ] v1 `attempt_commits` PK `(attempt_id,sha)`; `attempt_checks` PK `(attempt_id,position)`, result pass|fail|not_run — P/migration-sql-legacy.ts:106-120
- [ ] v1 `attempt_reports` + triggers `attempt_reports_no_update/no_delete`: `RAISE(ABORT, 'attempt_reports is append-only')` — P/migration-sql-legacy.ts:122-134
- [ ] v1 `task_events` + triggers `task_events_no_update/no_delete`: `RAISE(ABORT, 'task_events is append-only')` — P/migration-sql-legacy.ts:136-152
- [ ] **v2** `usage_events` (`source_key UNIQUE`, `source` t3|pi, `cost_usd REAL`, 4 índices) y `sync_state` — P/migration-sql-legacy.ts:155-198
- [ ] **v3** `catalog_snapshots` y `route_blocks` (UNIQUE ruta) — P/migration-sql.ts:8-30
- [ ] **v4** `ALTER TABLE … ADD COLUMN strategy` con CHECK en `tasks` y `attempts` — P/migration-sql.ts:32-38
- [ ] **v5** reconstruye `attempts` (mechanism admite `direct`): `attempts_v5` con FK propia, `INSERT … SELECT` de 37 columnas, `DROP TABLE attempts`, `RENAME TO attempts`, recrea 3 índices — P/migration-sql.ts:46-108
- [ ] v5 `subagent_spawns` (`source_key UNIQUE`, kind app_owned|native) + 3 índices; `usage_events.parent_attempt_id` + índice — P/migration-sql.ts:110-129
- [ ] **v6** `projects.prefix TEXT NOT NULL DEFAULT ''` + paso de datos — P/migration-sql.ts:133-135
- [ ] **v7** `tasks.ui` 0/1 DEFAULT 0; `attempt_attachments` + índice — P/migration-sql.ts:138-154
- [ ] **v8** `attempts.pr_url` — P/migration-sql.ts:157-159
- [ ] **v9** `attempts.coordinator_thread_id`, `coordinator_model`; `coordinator_threads` PK `(project_id,thread_id)` + paso de datos — P/migration-sql.ts:166-177
- [ ] **v10** 4 `DROP INDEX`: `usage_events_ts`, `task_deps_reverse`, `coordinator_threads_thread`, `subagent_spawns_child` — P/migration-sql.ts:185-190
- [ ] **v11** `tasks.kind` DEFAULT 'implementation' CHECK implementation|design — P/migration-sql.ts:193-196
- [ ] **v12** `coordinator_notices` (`task_event_id UNIQUE`, 6 estados, 5 error_kind, delivery started|queued) + 2 índices — P/migration-sql.ts:202-222
- [ ] **v13** reconstruye `route_blocks` como libro histórico: filas viejas con `source='manual'`, `attempt_id=NULL`, `ends_at=reset_at`; sin UNIQUE de ruta — P/migration-sql.ts:229-251
- [ ] **v14** `route_blocks.probe_after` = `blocked_at` + 45 min solo si `reason='quota'`; tabla `route_probes` — P/migration-sql.ts:259-275
- [ ] **v15** `task_deps.kind` DEFAULT 'needs' CHECK parent|needs — P/migration-sql.ts:277-280
- [ ] **v16** `coordinator_messages`, `questions` (UNIQUE `(project_id,seq)`), `question_blocks`, `question_files` + 4 índices — P/migration-sql.ts:287-349
- [ ] **v17** `task_acceptance` + `attempt_id`, `commit_sha`, `checked_at`, `stale_attempt_id`; `attempts` + `verdict`, `reviewed_head` — P/migration-sql.ts:357-363
- [ ] v17 rellena `checked_at` con el último evento `check` cuya nota es exactamente `#n result[: evidence]` (con `rtrim` de tab/LF/CR/espacio) — P/migration-sql.ts:364-370
- [ ] v17 rellena `attempt_id`: no review, empezado antes del check; prioriza kinds que escriben, vivo en ese momento, `succeeded`, resto; luego `seq DESC`. `commit_sha` y `stale_attempt_id` quedan NULL — P/migration-sql.ts:371-381

### 1.7 Pasos de datos en TypeScript
- [ ] v6 `assignProjectPrefixes`: proyectos `ORDER BY created_at, id`; `uniqueProjectPrefix(name, taken)` acumulando los ya tomados — P/project-prefix:24-35
- [ ] v6 reescribe claves de tarea `prefix-%03d` y de intento `<clave>-A<seq>` — P/project-prefix:36-39
- [ ] v6 crea al final `CREATE UNIQUE INDEX projects_prefix ON projects (prefix)` (el índice NO está en el SQL de v6) — P/project-prefix:40-41
- [ ] v9 `backfillAttemptCoordinatorsIn`: intentos con hilo o modelo de coordinador NULL, `ORDER BY a.started_at, a.id` — P/coordinators:105-133,174
- [ ] v9 hilos del proyecto = columna heredada UNION registro — P/coordinators:16-27
- [ ] v9 turno elegido: el último con `ts <= started_at` entre hilos (`>` estricto conserva el primero); si no, el primero con `ts >`; si no, el único hilo con modelo NULL; si no, nada — P/coordinators:40-93
- [ ] v9 conserva los valores ya registrados y solo escribe si cambian — P/coordinators:127-131

### 1.8 Copias
- [ ] Aviso a stderr: `nf: backed up store schema v${version} to ${file}; migrating to v17\n` — P/sqlite-layer.ts:59-63
- [ ] Nombre previo a migrar: `nf-pre-v${from}-${stamp}.db` — P/backup:108
- [ ] Nombre de `nf backup`: `nf-${stamp}.db` — P/backup:128
- [ ] Nunca sobrescribe: prueba `-1`, `-2`… — P/backup:68-73
- [ ] `VACUUM INTO ${file}` con parámetro enlazado — P/backup:86
- [ ] `backup_failed`: `cannot write a backup into ${dir}: ${error}` — P/backup:83
- [ ] `backup_failed`: `cannot copy the store to ${file}: ${error}` — P/backup:91
- [ ] Antes de migrar añade `; the store was not migrated` y NO migra — P/backup:109-115
- [ ] Reconoce copias con `/^nf-(?:pre-v\d+-)?(\d{8}T\d{6}Z)(?:-(\d+))?\.db$/`; lo demás ni se cuenta ni se borra — P/backup:16-32
- [ ] Orden: `stamp-NNNNNN` descendente y, a igual sello, nombre ascendente — P/backup:50-54
- [ ] Retención `max(keep, 1)`; nunca borra la recién escrita ni la `pre-v` más nueva — P/backup:55-59
- [ ] Poda en ambos tipos de copia — P/backup:98-99,117,129
- [ ] Borrado con `unlink` ignorando ENOENT (por rutas no ASCII en Windows) — Y/files.ts:7

### 1.9 machine-id
- [ ] `<home>/machine-id`: ULID + `\n`; se lee con trim y se valida — D/ids.ts:57-68
- [ ] Creación exclusiva (`wx`); si pierde la carrera lee el del ganador — D/ids.ts:69-77
- [ ] Caso raro: contenido inválido existente ⇒ devuelve un ULID nuevo distinto en cada proceso y nunca repara el archivo — D/ids.ts:76

### 1.10 Token de generación
- [ ] `${n.º de conexión}:${data_version}:${total_changes()}`; `null` si no es SQLite; lo usa la caché del board — P/store-generation:21-36

### 1.11 Importación de `tasks.json` (código `bad_import`)
- [ ] Todo en una transacción; idempotente por proyecto + clave de tarea + `seq` de intento; lo existente no se toca — P/import:86,120-126,222-227
- [ ] `tasks.json must be a JSON object` — P/import:64
- [ ] `unsupported schema_version '${v}' (expected 1 or 2)` (acepta "1"/"2" por `Number()`) — P/import:65-70
- [ ] `tasks.json has no 'tasks' array` — P/import:72
- [ ] `tasks[${i}] is not an object` / `tasks[${i}] has no id` — P/import:112,114
- [ ] `tasks[${i}] has an invalid key '${key}'` — P/import:117
- [ ] `${key} has no title` — P/import:133
- [ ] `${key} acceptance #${n} is empty` — P/import:167
- [ ] `${key} attempts[${i}] is not an object` — P/import:209
- [ ] `${key} attempts[${i}]: id ${aid} does not belong to ${key}` — P/import:216
- [ ] `${key} depends on unknown task ${dep}` — P/import:337
- [ ] Valores enumerados con `oneOf` y etiquetas `${key} status`, `${key} analysis_mode`, `${key} acceptance result`, `${akey} kind`, `${akey} status`, `${akey} context_mode` — P/import:128,149,180,243,248,287
- [ ] Bloque `coordinator`: solo rellena campos desconocidos del proyecto — P/import:88-100
- [ ] `s()`: cadena no vacía sin recortar, número/booleano a texto, resto null; `flat()`: listas unidas por `\n`, objetos a JSON — P/import:30-49
- [ ] Defaults de tarea: status `todo`, goal = title, `updated_at` ← `created_at` ← ahora, `human_interventions` entero ≥ 0 — P/import:127-161
- [ ] Texto de aceptación: `text` ?? `check` ?? `description`, o el propio valor — P/import:165-166
- [ ] Tarea `done` sin resultado ⇒ `pass` y evidencia `imported: task was done in the source file` — P/import:170-175
- [ ] Mechanism: `mechanism` → `routing.mechanism` → `routing.mode` → `routing.delegated_mode` → `delegate_task` — P/import:231-241
- [ ] Aviso `${akey}: unknown mechanism '${m}', recorded as delegate_task` — P/import:238
- [ ] Aviso `${akey}: no mechanism in source, recorded as delegate_task` — P/import:239
- [ ] Intento: kind `implementation`, status `unknown`, context `fresh`, `seq` = índice+1 sin id — P/import:219,244,249,288
- [ ] Alternativas de campo: `t3_task_id`|`task_id`, `pr_url`|`pr`, `diff_location`|`diff`, `fallbacks`|`routing.considered`, `reason`|`routing.reason`|`routing.selection_reason`, `profile`|`routing.profile` — P/import:253-298
- [ ] `failure` objeto ⇒ `class` y `evidence`|`detail`; texto ⇒ solo `failure_detail` — P/import:300-303
- [ ] Aviso `${akey}: repair_of ${x} not found, dropped` — P/import:325
- [ ] Aviso `${key}: superseded_by ${x} not found, dropped` — P/import:348
- [ ] Evento `imported`, actor `system`, `to_status` = estado, nota `from tasks.json` — P/import:184-187
- [ ] Dependencias como `needs` tras insertar todas las tareas (con detección de ciclos) — P/import:330-339
- [ ] Resultado `{schema_version, tasks_created, tasks_skipped, attempts_created, attempts_skipped, warnings}` — P/import:77-84

---

## 2. Funciones SQL usadas

### 2.1 PRAGMA y conexión
- [ ] `PRAGMA busy_timeout` — DRV:170
- [ ] `PRAGMA journal_mode = WAL` — DRV:179
- [ ] `PRAGMA user_version` leer / escribir — P/migrations.ts:32 / :94
- [ ] `PRAGMA foreign_keys = ON|OFF` — P/sqlite-layer.ts:65, P/migrations.ts:103-104
- [ ] `PRAGMA synchronous = NORMAL` — P/sqlite-layer.ts:66
- [ ] `PRAGMA foreign_key_check` — P/migrations.ts:86
- [ ] `PRAGMA query_only = ON` (BD de T3) — S/read-source.ts:38
- [ ] Función de tabla `pragma_data_version` y `total_changes()` — P/store-generation:26-28
- [ ] `BEGIN IMMEDIATE`, `SAVEPOINT`, `ROLLBACK TO`, `RELEASE` — DRV:358-359
- [ ] `VACUUM INTO ?` (no hay `VACUUM` a secas) — P/backup:86
- [ ] Apertura readonly de una BD WAL viva — S/read-source.ts:43
- [ ] `sqlite_master` por nombre de tabla — S/t3-messages.ts:41, S/t3-liveness.ts:109, S/t3-projects.ts:23, S/t3-source.ts:136, S/t3-threads.ts:35

### 2.2 DDL
- [ ] CHECK con `IN`, `IS NULL OR …`, comparación entre columnas — P/migration-sql-legacy.ts:24,26,56
- [ ] FK `REFERENCES` sin acciones, incluida la autorreferencia — P/migration-sql-legacy.ts:35,83
- [ ] PK de texto (tabla con rowid) y PK compuestas; no hay `WITHOUT ROWID` ni `AUTOINCREMENT` — P/migration-sql-legacy.ts:49,55,110,119
- [ ] Índices únicos parciales — P/migration-sql-legacy.ts:101-104, P/migration-sql.ts:105-108
- [ ] Triggers `BEFORE UPDATE|DELETE` con `SELECT RAISE(ABORT, …)` — P/migration-sql-legacy.ts:131-134,149-152
- [ ] `ALTER TABLE ADD COLUMN` con CHECK, REFERENCES o `NOT NULL DEFAULT` — P/migration-sql.ts:33-37,128,134,139,194,278,358-363
- [ ] `ALTER TABLE … RENAME TO` (debe reescribir la FK propia `attempts_v5` → `attempts`) — P/migration-sql.ts:102,249
- [ ] `DROP TABLE` referenciada por otras con foreign_keys OFF — P/migration-sql.ts:101,248
- [ ] `DROP INDEX` — P/migration-sql.ts:186-189
- [ ] `CREATE UNIQUE INDEX` sobre datos existentes — P/project-prefix:40-41

### 2.3 DML y expresiones
- [ ] `INSERT … SELECT` — P/migration-sql.ts:89-99,244-247
- [ ] UPSERT `ON CONFLICT (col) DO UPDATE SET … excluded.…` — P/policy:76-86, P/usage:259-276
- [ ] `ON CONFLICT DO NOTHING` sin destino — P/coordinators:160-164
- [ ] `RETURNING id` en UPDATE — P/coordinator-notices:148,221; P/questions:277,356,423
- [ ] `UPDATE … FROM (subconsulta)` — P/migration-sql.ts:371-381
- [ ] Ventana `ROW_NUMBER() OVER (PARTITION BY … ORDER BY …)` — P/migration-sql.ts:372-377, P/coordinator-notices:231-233
- [ ] `UNION` — P/coordinators:20-23; `UNION ALL` + `ORDER BY` — P/task-waits:26-37
- [ ] Tabla derivada con `SELECT DISTINCT` y agregación encima — P/coordinators:215-225
- [ ] `SELECT DISTINCT` — P/attempt-read:92, P/task-transitions:106
- [ ] `COUNT(DISTINCT CASE WHEN … END)` — P/usage-queries:190-192
- [ ] `SUM(CASE WHEN …)`, `COUNT(*)`, `MAX`, `GROUP BY` (NULL es un grupo propio) — P/usage-queries:133-137,309-311
- [ ] `strftime('%Y-%m-%dT%H:%M:%fZ', x, '+45 minutes')` — P/migration-sql.ts:262
- [ ] `printf('%03d', seq)` — P/project-prefix:12,37
- [ ] `rtrim(x, char(9, 10, 13, 32))` — P/migration-sql.ts:367
- [ ] Concatenación `||` con enteros — P/project-prefix:15, P/migration-sql.ts:367-368
- [ ] `LOWER` / `UPPER` (solo ASCII en SQLite) — P/questions:187,223-225
- [ ] `LIKE ? ESCAPE '\'` — P/questions:223-225; `LIKE '%delegate-task%'` — S/t3-liveness.ts:154
- [ ] `theme IS ?` (comparación segura con NULL) — P/attachments:66
- [ ] `ORDER BY` por booleano y por `CASE` — P/task-acceptance:55-58, P/migration-sql.ts:374-377
- [ ] `? IS NULL OR a.branch = ?` — P/attempt-guards:375
- [ ] JOIN con `COALESCE` en `ON` — P/usage-queries:156,215; P/coordinators:258
- [ ] 4 `LEFT JOIN` encadenados con `COALESCE` — P/usage-queries:319-331
- [ ] `IN (?, ?, …)` dinámico — P/attempt-guards:142, P/usage-queries:310
- [ ] `IN (subconsulta)` no correlacionada — P/project-prefix:16, S/t3-liveness.ts:219-220
- [ ] `LIMIT ?` enlazado — P/attempt-guards:256, P/questions:100
- [ ] `SELECT` sin `FROM` pero con `WHERE` (`SELECT NULL WHERE 1=0`) — EFX Statement.ts:1018
- [ ] `SELECT *` / `a.*` dependen de los nombres de columna — P/projects:33, P/board-records:94
- [ ] Enteros 0/1 como booleanos, REAL en `cost_usd` — P/migration-sql-legacy.ts:31,175

### 2.4 Lo que NO se usa (búsqueda en `packages/core/src`)
- [ ] Sin `json_*`, `WITH`/CTE (recursivo o no), RIGHT/FULL/NATURAL JOIN, GLOB/REGEXP/MATCH, COLLATE, índices sobre expresiones, row values ni `VACUUM` a secas. El JSON es TEXT tratado en código; el cierre transitivo se hace en código — P/task-dependencies:28-45, P/task-waits:41-87

### 2.5 SENTENCIAS QUE PUEDEN CHOCAR CON EL MOTOR PURO

Subconsultas correlacionadas («general correlated subqueries»):

- [ ] **C1** migración v17 — P/migration-sql.ts:364-370 (congelada; se puede sustituir por un paso en código con igual resultado)
  `UPDATE task_acceptance SET checked_at = (SELECT e.created_at FROM task_events e WHERE e.task_id = task_acceptance.task_id AND e.kind = 'check' AND rtrim(e.note, char(9, 10, 13, 32)) = '#' || task_acceptance.position || ' ' || task_acceptance.result || COALESCE(': ' || task_acceptance.evidence, '') ORDER BY e.id DESC LIMIT 1) WHERE result <> 'unverified'`
- [ ] **C2** rewriteProjectKeys — P/project-prefix:14-16
  `UPDATE attempts SET key = (SELECT t.key FROM tasks t WHERE t.id = attempts.task_id) || '-A' || seq WHERE task_id IN (SELECT id FROM tasks WHERE project_id = ?)`
- [ ] **C3** paso v6 — P/project-prefix:36-37
  `UPDATE tasks SET key = (SELECT p.prefix FROM projects p WHERE p.id = tasks.project_id) || '-' || printf('%03d', seq)`
- [ ] **C4** paso v6 — P/project-prefix:38-39
  `UPDATE attempts SET key = (SELECT t.key FROM tasks t WHERE t.id = attempts.task_id) || '-A' || seq`
- [ ] **C5** readyTask, camino caliente (usada en P/tasks:310 y P/board-records:89) — P/tasks:106-114
  `t.project_id = ? AND t.status = 'todo' AND (t.decision_needed IS NULL OR t.decision_needed = '') AND NOT EXISTS (SELECT 1 FROM task_deps d JOIN tasks dt ON dt.id = d.depends_on_task_id WHERE d.task_id = t.id AND d.kind = 'needs' AND dt.status <> 'done') AND NOT EXISTS (SELECT 1 FROM attempts a WHERE a.task_id = t.id AND a.status IN ('dispatching','active','unknown'))`
- [ ] **C6** dependencyNotDone — P/attempt-guards:368-377
  `… WHERE d.task_id = ? AND d.kind = 'needs' AND t.status <> ? AND NOT EXISTS (SELECT 1 FROM attempts a WHERE a.task_id = t.id AND a.kind = ? AND a.status = ? AND (? IS NULL OR a.branch = ?)) ORDER BY t.seq`
- [ ] **C7** reviewRequired — P/attempt-guards:302-305
  `SELECT a.key, …, (SELECT sha FROM attempt_commits WHERE attempt_id = a.id ORDER BY position DESC LIMIT 1) AS head FROM attempts a WHERE a.task_id = ? ORDER BY a.seq`
- [ ] **C8** standingChanges — P/review-verdict:71-74
  `… COALESCE(a.reviewed_head, (SELECT sha FROM attempt_commits WHERE attempt_id = a.id ORDER BY position DESC LIMIT 1)) AS head …`
- [ ] **C9** recordResult — P/task-acceptance:52-58
  `SELECT a.id, (SELECT sha FROM attempt_commits WHERE attempt_id = a.id ORDER BY position DESC LIMIT 1) AS head FROM attempts a WHERE a.task_id = ? AND a.kind <> ? ORDER BY a.kind IN (…) DESC, CASE WHEN a.status IN (…) THEN 0 WHEN a.status = ? THEN 1 ELSE 2 END, a.seq DESC LIMIT 1`
- [ ] **C10** hijos de una tarea — P/task-transitions:66-69
  `… (SELECT COUNT(*) FROM task_deps p WHERE p.task_id = t.id AND p.kind = 'parent') AS parent_edges …`
- [ ] **C11** cadena de esperas — P/task-waits:26-37
  `… AND NOT EXISTS (SELECT 1 FROM attempts a WHERE a.task_id = t.id AND a.kind = 'integration' AND a.status = 'succeeded') UNION ALL …`
- [ ] **C12** selectReviewDecisions, correlada dentro de `ON` — P/usage-queries:249-255
  `… FROM tasks t LEFT JOIN task_events e ON e.id = (SELECT MAX(r.id) FROM task_events r WHERE r.task_id = t.id AND r.kind = 'review_decision') …`

No correlacionadas pero avanzadas; comprobar una a una:

- [ ] **C13** migración v17: `UPDATE … FROM` + ventana + orden por booleano — P/migration-sql.ts:371-381
  `UPDATE task_acceptance SET attempt_id = checked.attempt_id FROM (SELECT i.task_id, i.position, a.id AS attempt_id, row_number() OVER (PARTITION BY i.task_id, i.position ORDER BY a.kind IN ('implementation','integration') DESC, CASE WHEN a.ended_at IS NULL OR a.ended_at >= i.checked_at THEN 0 WHEN a.status = 'succeeded' THEN 1 ELSE 2 END, a.seq DESC) AS choice FROM task_acceptance i JOIN attempts a ON a.task_id = i.task_id AND a.kind <> 'review' AND a.started_at <= i.checked_at) AS checked WHERE checked.choice = 1 AND checked.task_id = task_acceptance.task_id AND checked.position = task_acceptance.position`
- [ ] **C14** clearRejectionNote, escalar no correlada en WHERE — P/task-acceptance:78-80
  `UPDATE tasks SET decision_needed = NULL WHERE id = ? AND decision_needed = (SELECT note FROM task_events WHERE task_id = ? AND kind = 'review_rejected' ORDER BY id DESC LIMIT 1)`
- [ ] **C15** último aviso por tarea, ventana en tabla derivada — P/coordinator-notices:228-236
  `… FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY task_id ORDER BY created_at DESC, id DESC) AS notice_rank FROM coordinator_notices WHERE project_id = ?) AS n JOIN tasks t ON t.id = n.task_id WHERE n.notice_rank = 1 ORDER BY t.seq`
- [ ] **C16** token de generación — P/store-generation:26-28
  `SELECT (SELECT data_version FROM pragma_data_version) AS version, total_changes() AS changes`
- [ ] **C17** `VACUUM INTO ?` — P/backup:86 (la limitación conocida es del `VACUUM` a secas; verificar `INTO`)
- [ ] Alternativa: C2–C12 se reescriben con JOIN + GROUP BY o con un bucle en código sin cambiar el resultado; C1 y C13 con un paso de datos en código dentro de la misma transacción

---

## 3. Operaciones del almacén

### 3.0 Reglas comunes
- [ ] Texto obligatorio: trim; vacío ⇒ `invalid_value` `${what} must not be empty` — D/validate.ts:31-39
- [ ] Texto opcional: trim; vacío ⇒ NULL — D/validate.ts:42-45
- [ ] Enumerado: `invalid_value` `invalid ${what} '${value}' (one of a|b|c)` — D/validate.ts:9-21
- [ ] Evento en `task_events`: id ULID propio, `machine_id`, `task_id`, `attempt_id`, `kind`, `actor_role`, `from_status`, `to_status`, `note`, `created_at`; devuelve el id — P/tasks:207-227
- [ ] `touch` actualiza `tasks.updated_at` — P/tasks:204
- [ ] `maxPlusOne`: `MAX(seq)` NULL ⇒ 1 — P/store-rows:53
- [ ] Decodificadores estrictos por fila (enumerados incluidos) — P/store-rows:58-192
- [ ] Campos de aceptación `attempt`, `commit`, `checked_at`, `stale_since` se OMITEN (no null) cuando son NULL — P/store-rows:160-173
- [ ] Interfaz completa del servicio `TaskStore` (métodos, `machine`, `transaction`, `event`) — P/task-store:64-244
- [ ] Orden de cableado de las familias — P/store-layer.ts:20-29

### 3.1 Proyectos (sin eventos)
- [ ] `getProject`: `not_found` `project ${id} not found` — P/projects:32-36
- [ ] `listProjects` `ORDER BY name` (orden binario) — P/projects:38-41
- [ ] `findProjectByPath`: compara `pathKey` en código (sin distinguir mayúsculas en Windows) — P/projects:43-46, Y/git.ts:41-50
- [ ] `setProjectPrefix`: normaliza (`bad_prefix`); mismo prefijo ⇒ no-op — P/projects:72-78
- [ ] Prefijo ocupado: `conflict` `prefix ${prefix} is already used by project '${name}'` — P/projects:64-70
- [ ] Cambiar prefijo reescribe claves de tareas e intentos en la misma transacción — P/projects:80-83, P/project-prefix:12-16
- [ ] `registerProject` existente (por ruta): solo actualiza `remote_url` y `coordinator_*` no nulos y distintos; prefijo si se pasa; `created:false` — P/projects:89-106
- [ ] `registerProject` nuevo: nombre = opción, o basename de la ruta, o `project` — P/projects:107
- [ ] Nombre repetido: `conflict` `a project named '${name}' already exists; pass --name` — P/projects:108-110
- [ ] Prefijo pedido o derivado único — P/projects:111-116
- [ ] `resolveProject`: id → nombre único → ruta — P/projects:134-146
- [ ] `ambiguous` `project name '${ref}' is ambiguous; use its id` — P/projects:142
- [ ] `not_found` `project '${ref}' not found (run 'nf init' in the repo)` — P/projects:145

### 3.2 Tareas
- [ ] `findTaskRow`: normaliza la clave (`bad_key`), luego `not_found` `task ${key} not found` — P/tasks:157-165
- [ ] `findTaskByKey`: clave con trim + mayúsculas en cualquier proyecto — P/tasks:187
- [ ] `listTasks` `ORDER BY project_id, seq` — P/tasks:192
- [ ] `addTask` en una transacción — P/tasks:229-306
- [ ] `addTask`: `title` y `goal` obligatorios; aceptación recortada y sin vacíos — P/tasks:229-250
- [ ] `invalid_value` `at least one acceptance item is required` — P/tasks:229-250
- [ ] `addTask`: estado inicial solo `proposed` o `todo` — P/tasks:229-306
- [ ] `addTask`: etiquetas de enumerado `analysis mode`, `strategy`, `kind` — P/tasks:229-306
- [ ] `addTask`: `needs` deduplicados por clave y sin el padre; se inserta primero la arista `parent` y luego las `needs` — P/tasks:229-306
- [ ] `addTask`: `seq = MAX+1` por proyecto; clave `PREFIX-%03d` — P/tasks:229-306
- [ ] Evento `created`, `to_status` = estado, actor por defecto `coordinator` — P/tasks:229-306
- [ ] `readyTasks`: `todo`, sin `decision_needed`, `needs` todas `done`, sin intento vivo; estado derivado, nunca guardado — P/tasks:106-114,308-312
- [ ] `updateTask`: campos `profile`, `authorization`, `decision_needed`, `evidence`, `source`, `design_ref`, `analysis_mode`, `strategy`, `kind`, `ui`, `blocker` (JSON), `superseded_by` — P/tasks:314-364
- [ ] `invalid_value` `a task cannot supersede itself` — P/tasks:356
- [ ] `updateTask` sin campos no escribe; evento `update` con nota = columnas unidas por `, ` — P/tasks:357-364
- [ ] `listEvents` `ORDER BY id` — P/tasks:366
- [ ] `summary`: cuenta de los 7 estados, total, intentos vivos `ORDER BY started_at, key`, listas, propuestas — P/tasks:374-406
- [ ] Reconstrucción de una tarea desde su fila (`taskOf`), con `blocker` por `fromJson` y `ui` booleano — P/tasks:117-155

### 3.3 Edición del encargo (`editBrief`)
- [ ] Todo en una transacción — P/task-brief:69-149
- [ ] Cerrada sin permiso: `illegal_transition` `${key} is ${status}; pass --reopen to edit its title, goal or acceptance` — P/task-brief:76-81
- [ ] `not_found` `${key} has no acceptance item #${n}` (posiciones sobre la lista ya reemplazada) — P/task-brief:113-118
- [ ] `invalid_value` `acceptance must keep at least one item`; `acceptance item must not be empty` — P/task-brief:110,120,123-125
- [ ] Orden: reemplazar, quitar, añadir — P/task-brief:108-122
- [ ] Un ítem con texto idéntico conserva resultado, evidencia, intento, commit, fecha y stale (FIFO entre repetidos) — P/task-brief:30-53
- [ ] Solo se considera cambio si varía texto, resultado o evidencia — P/task-brief:56-57,127
- [ ] Escritura: DELETE de todos + INSERT renumerado desde 1 — P/task-brief:137-141
- [ ] Evento `update` por campo: `title: "a" -> "b"` / `goal: "a" -> "b"` (formato `JSON.stringify`) — P/task-brief:59-60,89,96
- [ ] Evento `acceptance`: `acceptance: ["…"] -> ["…"]` — P/task-brief:142-145
- [ ] Sin cambios: no escribe ni toca `updated_at` — P/task-brief:129-130

### 3.4 Transiciones de tarea
- [ ] Lee la tarea dentro de la transacción — P/task-transitions:177-195
- [ ] `illegal_transition` `${key}: ${from} -> ${target} is not allowed` + `; reopen only on explicit request (--reopen, to todo)` si está cerrada, o `; allowed: ${a, b | none}` — P/task-transitions:196
- [ ] A `review` con pendientes: `acceptance_unverified` `${key}: cannot move to review; ${pendingAcceptanceText}` — P/task-transitions:207
- [ ] `invalid_value` `${key}: --override needs a reason` — P/task-transitions:211
- [ ] Tarea `design`: `design_needs_approval` `${key} is a design task; a person accepts it: use Approve on the board or 'nf task accept ${key} --approved-by-user'` — P/task-transitions:149
- [ ] A `done`: rechazos de hijos y de review unidos por `; `; código `children_incomplete` si hay hijos, si no `review_changes`; `--override` con motivo los salta y deja evento — P/task-transitions:144-175
- [ ] Cierre con intento vivo: `live_attempt` `${key}: attempt ${a} is still ${status}; finish or reconcile it first` — P/task-transitions:224
- [ ] `acceptance_incomplete` `${key}: cannot be done; acceptance not passing: ${unmetRef, …}` — P/task-transitions:240
- [ ] `acceptance_incomplete` `${key}: cannot be done; this call drops acceptance that is not passing: ${resultRef, …}; edit the list in a separate call` — P/task-transitions:247
- [ ] Diseño aprobado por una persona: ítems que piden aprobación pasan solos, evidencia `approved by the user`, evento `check` actor `user` `#n pass: approved by the user` — P/task-transitions:252-261
- [ ] `accepted_first_pass`: NULL sin implementación; 1 solo si la primera implementación acabó `succeeded` y no hay reparaciones; si no 0 — P/task-transitions:73-82
- [ ] Limpia la nota de rechazo al ir a `review`/`done` o al salir de `done`, solo si `decision_needed` sigue siendo esa nota — P/task-transitions:272, P/task-acceptance:77-80
- [ ] Orden de eventos: `ui_change` (texto del tamaño, con from/to), `override`, y el principal (`accept` | `approval` | `reopen` | `status`) con from/to y nota = motivo — P/task-transitions:274-297
- [ ] Evidencia de UI exigida si la tarea es `ui` ahora o lo era antes de esta llamada — P/task-transitions:144-175
- [ ] `ui_not_approved` `${key} is a UI task; acceptance is missing ${partes unidas por "; "}` — P/task-transitions:132
- [ ] Parte sin intento: `an attempt with a screenshot per project theme (${themes})` — P/task-transitions:113
- [ ] Parte por tema: `a ${theme} screenshot on ${attempt} (nf attempt attach ${attempt} --file <png> --kind screenshot --theme ${theme} --name <screen>)` — P/task-transitions:118
- [ ] Parte de aprobación: `a person's approval (UI change: ${verdict ?? "not sized; NF sizes it for a task already marked ui in a project with ui.review"}): use Approve on the board or 'nf task accept ${key} --approved-by-user'` — P/task-transitions:124-126
- [ ] Se mira el intento que escribe más nuevo, o el más nuevo; temas por defecto `light`, `dark`; aprobación si el tamaño es null o `large` — P/task-transitions:85-136
- [ ] `approveTask`: transición a `todo` (vale desde `proposed` y también desde `blocked`), actor `user`, evento `approval` — P/task-transitions:311-321
- [ ] `acceptTask`: permite cerrar desde `todo`/`working` si la tarea tiene dependientes — P/task-transitions:323, D/transitions.ts:25
- [ ] `--override` al cerrar solo salta hijos y review; NO salta diseño, evidencia de UI, intento vivo ni aceptación — P/task-transitions:144-262
- [ ] `personApproved` solo cuenta en tareas `design`; en UI cuenta `approvedByUser` — P/task-transitions:341-351
- [ ] `rejectReview`: `rejection comment` obligatorio; `illegal_transition` `${key} is ${status}; only a task in review can be rejected`; → `working`, `decision_needed` = comentario, evento `review_rejected` actor `user` — P/task-transitions:355-378
- [ ] `intervene`: `human_interventions + 1`, evento `intervention` actor `user`; la `note` se valida DESPUÉS del UPDATE (la transacción lo deshace) — P/task-transitions:380-392
- [ ] `checkItem`: `illegal_transition` `${key} is ${status}; reopen it before changing acceptance results` — P/task-transitions:407
- [ ] `checkItem`: `not_found` `${key} has no acceptance item #${item}` — P/task-transitions:413
- [ ] `checkItem`: evento `check` `#${item} ${result}[: ${evidence}]` con la evidencia SIN recortar, mientras la guardada va recortada (por eso v17 usa `rtrim`) — P/task-transitions:394-430

### 3.5 Aceptación ligada al trabajo
- [ ] Un resultado se liga al intento no-review preferido: kind que escribe, vivo, `succeeded`, resto, `seq` mayor; commit = su último; borra stale — P/task-acceptance:42-68
- [ ] Empezar implementación o reparación marca stale los resultados no `unverified` que no lo estén ya — P/task-acceptance:71-74, P/attempt-start:206-343
- [ ] Lectura con claves de intento y de `stale_since` por LEFT JOIN — P/task-acceptance:16-22

### 3.6 Dependencias
- [ ] `cycle` `${key} cannot depend on itself` — P/task-dependencies:81
- [ ] Arista existente: no-op — P/task-dependencies:82-84
- [ ] `cycle` `dependency ${a} -> ${b} would create a cycle` (DFS en código sobre todas las aristas) — P/task-dependencies:28-45,85-87
- [ ] Tras escribir: `cycle` `${kind} link ${a} -> ${b} would close a loop where no task can finish: ${waitLoopText}`; la transacción deshace — P/task-dependencies:59-71
- [ ] `addDependency`: kind por defecto `needs`; mismo kind o ninguno sobre arista existente ⇒ no-op sin evento — P/task-dependencies:112-125
- [ ] Evento `dependency`: `depends on ${dep}` o `${dep} ${current} -> ${target}` — P/task-dependencies:128,133-135
- [ ] Esperas: BFS de cadena más corta; no cuentan tareas cerradas ni `needs` con integración `succeeded`; un padre espera a sus hijos — P/task-waits:25-87
- [ ] Solo rechaza el bucle que cierra la arista nueva, no uno previo en otra parte — P/task-waits:74-87

### 3.7 Inicio de intento
- [ ] Orden: enumerados → duplicado por `client_request_id` (devuelve el existente) → estado de la tarea → reuse → (transacción: relee tarea, repite estado y duplicado, `live_writer`, guardas, `repair-of`, INSERT, evento, stale, paso a `working`) — P/attempts:197-241, P/attempt-start:206-343
- [ ] `illegal_state` `${key} is ${status}; a ${kind} attempt needs todo, working or review` (kinds que escriben) — P/attempt-start:105
- [ ] `illegal_state` `${key} is cancelled` (resto) — P/attempt-start:109
- [ ] Rechazo de reuse: evento `reuse_refused` escrito FUERA de transacción para que persista, y error `reuse_refused` — P/attempts:197-241
- [ ] `an independent ${kind} always runs in a new thread` — P/attempt-start:132
- [ ] `policy never_reuse_for lists ${kind}` — P/attempt-start:134
- [ ] `reuse needs --source-thread of the finished attempt it continues` — P/attempt-start:137
- [ ] `thread ${t} is recorded on no attempt; reuse continues a finished attempt of ${key}` — P/attempt-start:144
- [ ] `thread ${t} belongs to ${k}; reuse continues the same task` — P/attempt-start:151
- [ ] `${k} is still ${status} on thread ${t}; finish it first` — P/attempt-start:156
- [ ] `thread ${t} ran ${provider | an unknown provider}/${model | an unknown model}; reuse keeps the same provider and model` — P/attempt-start:168
- [ ] Reuse hereda provider, model, options, hilo y enlace — P/attempt-start:124-180
- [ ] Inserción en transacción releyendo la tarea — P/attempt-start:206-245
- [ ] `live_writer` `${task} already has a writing attempt ${a} (${status}); finish or reconcile it first` — P/attempt-start:246
- [ ] `client_request_id` por defecto `${project.name}-${attemptKey}` — P/attempt-start:206-343
- [ ] `not_found` `repair-of ${x} not found (expected an attempt key such as ${key}-A1)` — P/attempt-start:277
- [ ] `invalid_value` `repair-of ${x} belongs to another task` — P/attempt-start:282
- [ ] Estado inicial `dispatching`; perfil del intento o de la tarea; atribución del turno del coordinador — P/attempt-start:206-343
- [ ] Evento `attempt_started` `${key}[ reuse ${src}][ repair of ${r}]` — P/attempt-start:206-343
- [ ] Kind que escribe: tarea `todo`/`review` → `working` con evento `status`; si estaba en otro estado no se fuerza — P/attempts:170-189

### 3.8 Guardas de inicio (en este orden) — P/attempt-guards:390-400
Sufijo `HINT` = `use --override --reason <text> to bypass` (:100).
- [ ] `route_required` `no route for this attempt (${why}): pass --provider and --model, or --profile with a free policy route; ${HINT}` — P/attempt-guards:115
- [ ] `route_required` `this attempt records no complete route[ (${X} ran none)]: pass ${--provider and --model}; ${HINT}`; sin ruta alguna y sin reuse se permite — P/attempt-guards:120-135
- [ ] `writer_limit` `max_writers ${cap}: ${project} already runs ${n live writer(s)} (${keys}); ${HINT}` — P/attempt-guards:137-154
- [ ] `review_limit` `max_reviews ${cap}: ${project} already runs ${n live review(s)} (${keys}); ${HINT}` — P/attempt-guards:162-179
- [ ] `route_limit` `per_route ${provider:model} ${cap}: taken by ${n live attempt(s)} (${keys}); ${HINT}` — P/attempt-guards:181-201
- [ ] `branch_required` `an integration needs --branch: the target branch one live integration holds; ${HINT}` — P/attempt-guards:203-211
- [ ] `integration_locked` `${branch} already has a live integration (${keys}); finish it first, or ${HINT}` — P/attempt-guards:213-230
- [ ] `review_required` `${why}, or ${HINT}` (solo integraciones) — P/attempt-guards:156-160,357-365
- [ ] `dependency_not_done` `${task} waits on ${key (status), …}; every explicit dependency must be done, or ${HINT}` (cualquier kind) — P/attempt-guards:367-387
- [ ] Una `needs` no `done` se satisface con integración `succeeded` en la misma rama destino, o en cualquiera si no hay rama — P/attempt-guards:372-376
- [ ] Sin `--override` falla con la PRIMERA guarda que rechaza; con él se evalúan todas y se saltan juntas, con un evento `override` `${limit}: ${reason}` por cada una — P/attempt-start:182-204
- [ ] `live_writer` se comprueba antes que las guardas y NO se puede saltar con `--override` — P/attempt-start:237-249
- [ ] `override_reason_required` `--override needs --reason <text>; it would bypass ${limits}` — P/attempt-start:199
- [ ] Nombres de límite: `max_writers`, `max_reviews`, `per_route`, `branch`, `integration`, `review_required`, `dependency_not_done`, `route_unresolved` — K/policy.ts:185-194

Motivos de `review_required`:
- [ ] `${task} has no succeeded review attempt and no review_decision that skips one; review it first` (también si la nota no decodifica) — P/attempt-guards:268-275
- [ ] `${task} changed after the review_decision that skips its review (${a} started | ${a} recorded a commit); run 'nf review decide ${task}' again` — P/attempt-guards:239-283
- [ ] `${task} has no implementation attempt for ${r} to have reviewed; record one first` — P/attempt-guards:332
- [ ] `${r} asked for changes on ${head}; repair it with 'nf attempt start ${task} --repair-of ${subject}'` — P/attempt-guards:337
- [ ] `${r} names no reviewed commit; record it with 'nf attempt update ${r} --add-commit <sha>'` — P/attempt-guards:342
- [ ] `${subject} records no commit to compare with the review of ${read} in ${r}; record it with 'nf attempt update ${subject} --add-commit <sha>'` — P/attempt-guards:347
- [ ] `${r} reviewed ${read}, but ${subject} is at ${head}; review it again with 'nf attempt start ${task} --kind review --mechanism delegate_task'` — P/attempt-guards:351
- [ ] Manda la review más nueva (por `ended_at`, `localeCompare`) cuyo commit coincide con la cabeza; si no hay, la última — P/attempt-guards:306-327
- [ ] Una petición de cambios vigente (`standing`) NO se salta con una decisión de no revisar — P/attempt-guards:361
- [ ] Review antigua sin veredicto abre la puerta — P/attempt-guards:327
- [ ] Trabajo posterior a la decisión: eventos con `e.id > decision.id`; cuenta commits partiendo la nota por `/: |, /` y mira los últimos n commits — P/attempt-guards:233-261

### 3.9 Actualización de intento
- [ ] `not_found` `attempt ${key} not found` — P/attempts:134
- [ ] `illegal_transition` `${key} is ${status} (final); its status cannot change, the bookkeeping fields stay editable` — P/attempts:256
- [ ] Solo estados vivos por esta vía; entre vivos se mueve libremente — P/attempts:243-262, D/transitions.ts:125
- [ ] Columnas: `thread_id`, `thread_link`, `t3_task_id`, `environment_id`, `executed_model`, `worktree`, `branch`, `pr_url`, `diff_location` — P/attempts:265-275
- [ ] `environment_id` se deduce del enlace `t3-thread://v2/<env>/<thread>` si no está — P/attempts:281-293, D/thread-link.ts:19
- [ ] `fallbacks` se añaden al final; commits deduplicados por SHA exacto; checks numerados al final — P/attempts:294-329
- [ ] Evento `attempt_updated` `${key}[ report]: ${changed, …}`; `status a->b`; un `commit`/`check` por fila añadida — P/attempts:330-337, D/attempt-update-note.ts:4-8
- [ ] `backfillAttemptEnvironments` — P/attempts:417; `latestAttemptEnd` — P/attempts:435; `liveAttempts` — P/attempts:159

### 3.10 Fin de intento
- [ ] `illegal_transition` `${key} is already ${status}` — P/attempts:352
- [ ] Estados finales `succeeded`, `failed`, `cancelled`, `superseded`; sin salida — K/attempt.ts:44-49
- [ ] Evento `attempt_finished` con from/to y nota = clave — P/attempts:341-401
- [ ] Kind que escribe `succeeded`, sin otro escritor vivo y tarea en `working` ⇒ `review` si no hay pendientes — P/attempts:376-401
- [ ] Con pendientes no falla: devuelve `reviewBlock` `${task}: stays in working; ${pendingAcceptanceText}` — P/attempts:396
- [ ] Con `--override`: exige motivo (`${key}: --override needs a reason`) y añade evento `override` — P/attempts:394
- [ ] Review `succeeded` sin veredicto: `verdict_required` `${key} is a review; say what it concluded with --verdict accept|changes and --reviewed-head <sha>, the commit it reviewed` — P/review-verdict:39-43
- [ ] Veredicto en otro caso: `invalid_value` `${key}: only a review that ends succeeded records a verdict and its reviewed commit` — P/review-verdict:32-38
- [ ] `invalid_value` `the reviewed head must be a commit SHA of at least 7 characters, not '${x}'` (`/^[0-9a-f]{7,64}$/i`, guardado en minúsculas) — P/review-verdict:22,44-50
- [ ] `reviewed_head` es opcional con `accept`: queda NULL y se usa el último commit de la review — P/review-verdict:50, P/attempt-guards:315
- [ ] Cambios pendientes al cerrar tarea: `${task}: ${r} asked for changes[ on ${head}] and nothing answers it; [repair it with 'nf attempt start ${task} --repair-of ${subject}', ]review it again, or use --override --reason <text> to close it anyway` — P/review-verdict:67-101
- [ ] Contesta: un intento que escribe `succeeded` con `seq` mayor, o una review posterior `accept` de ese commit o de la cabeza actual — P/review-verdict:79-92

### 3.11 Lectura de intentos
- [ ] Claves opcionales `verdict`, `pr_url`, `reviewed_head` ausentes si NULL; `reviewed_head` cae al último commit solo si hay veredicto — P/attempt-read:8
- [ ] Hilos de intentos de un proyecto (`DISTINCT`) — P/attempt-read:90-96

### 3.12 Informes
- [ ] CRLF→LF y trim; `invalid_value` `report body is empty` — P/reports:25-26
- [ ] `invalid_value` `report body exceeds 524288 bytes` (bytes UTF-8) — P/reports:9,27-29
- [ ] Kind `checkpoint|result`; se admite en intento terminado; no escribe evento ni toca la tarea — P/reports:18-50
- [ ] Listado `ORDER BY id` — P/reports:52-70

### 3.13 Adjuntos
- [ ] `invalid_value` `attachment hash '${x}' is not a sha256` — P/attachments:53-55
- [ ] `invalid_value` `attachment size ${n} is not a byte count` — P/attachments:56-61
- [ ] Mismo intento + kind + nombre + ruta + tema ⇒ devuelve el existente sin evento — P/attachments:63-70
- [ ] Evento `attachment` `${key}: ${kind}[ ${theme}] ${name}`, actor por defecto `worker`; toca la tarea — P/attachments:86-90
- [ ] Listado `ORDER BY created_at, id` — P/attachments:106-115
- [ ] Quitar por id, o por nombre (todos los temas) — P/attachments:120-133
- [ ] `not_found` `${key} has no attachments` / `attachment '${ref}' is not on ${key}; it has ${names}` — P/attachments:134-142
- [ ] Evento `attachment_detached` por fila: `${key}: detached ${kind}[ ${theme}] ${name}` — P/attachments:146-153
- [ ] `findAttachment` por id o null — P/attachments:158-165

### 3.14 Coordinadores
- [ ] `registerCoordinatorThread`: hilo ya conocido ⇒ `created:false`, sin escribir — P/coordinators:151-158
- [ ] Nuevo: inserta, repite el backfill de intentos (de todo el almacén) y pasa el uso del hilo a `coordination` — P/coordinators:160-167, P/usage:215-221
- [ ] Estadísticas por modelo de coordinador y perfil: tareas, reparaciones, coste de trabajadores, coste propio — P/coordinators:209-281

### 3.15 Avisos (`coordinator_notices`)
- [ ] Destinatario: coordinador del último intento si sigue registrado → hilo registrado más nuevo (`created_at DESC, thread_id DESC`) → columna heredada → null — P/coordinator-notices:71-88
- [ ] `not_found` `task event ${id} not found` — P/coordinator-notices:103
- [ ] `invalid_value` `task event ${id} belongs to another task` — P/coordinator-notices:106-109
- [ ] `conflict` `${key}: the decision event already has a notice` — P/coordinator-notices:115
- [ ] Sin hilo ⇒ estado `no_coordinator`; con hilo ⇒ `pending`, `tries` 0 — P/coordinator-notices:117-138
- [ ] `not_found` `notice ${id} not found` — P/coordinator-notices:63
- [ ] Reclamar: `pending|failed` → `sending`; true si hubo fila — P/coordinator-notices:143-150
- [ ] Enviado: `delivery`, `t3_message_id`, `t3_run_id`, limpia error, `tries+1` — P/coordinator-notices:157-164
- [ ] Fallido: `error_kind`, `reason`, limpia entrega; `tries+1` salvo `server_not_running`/`t3_missing` — P/coordinator-notices:165-171, :40-41
- [ ] Caducar desde `pending|failed|sending` — P/coordinator-notices:176-182
- [ ] Reencolar solo `failed|expired`, conserva `tries`; si no `conflict` `notice ${id} is ${state}; only a failed or expired notice is sent again` — P/coordinator-notices:188-204
- [ ] Recuperar atascado: `sending` con `updated_at <= límite` → `failed`/`unreachable`, motivo `the sender stopped before recording a result`; null si otro ganó — P/coordinator-notices:210-223
- [ ] Listas: último por tarea (:226), pendientes/fallidos por `created_at, id` (:241), atascados por `updated_at, id` (:253) — P/coordinator-notices:226-261

### 3.16 Preguntas y mensajes
- [ ] Clave `/^(?:([A-Za-z][A-Za-z0-9]*)-)?Q(\d+)$/i`; se muestra `<PREFIX>-Q<n>` — P/questions:67, K/question.ts:46
- [ ] (Ojo) la regex exige que el prefijo empiece por letra, pero un prefijo de proyecto puede empezar por dígito (`/^[A-Z0-9]{1,8}$/`): esa clave no resuelve — P/questions:67, D/keys.ts:8
- [ ] Insertar: `seq = MAX+1` por proyecto, estado `waiting`, bloqueos deduplicados — P/questions:131-172
- [ ] `invalid_value` `question ${ref} is ambiguous; name it with its prefix` / `not_found` `question ${ref} not found` — P/questions:175-195
- [ ] Listar: palabras con AND sobre título, contexto y respuesta (escape de `%`, `_`, `\`), `before`, `closedSince`, estados, límite, orden — P/questions:212-237
- [ ] Opciones guardadas ilegibles ⇒ lista vacía, no error — P/questions:86
- [ ] Cuenta de `waiting` por proyecto — P/questions:240-245
- [ ] Cerrar: solo gana el primero (`UPDATE … WHERE state='waiting' RETURNING`) — P/questions:266-288
- [ ] `conflict` `${key} was already ${answered on the board | answered in chat | withdrawn}[ by the ${closed_by}] at ${ts}` — P/questions:256-285
- [ ] Transiciones de pregunta: `waiting` → `answered` | `answered_in_chat` | `withdrawn`; sin vuelta — P/questions:266-288
- [ ] Enlazar preguntas a su mensaje — P/questions:291-299
- [ ] Mensaje: `pending`, `message thread`/`message text` obligatorios; `not_found` `message ${id} not found` — P/questions:308-340
- [ ] Reclamar, marcar y recuperar: mismas reglas que los avisos — P/questions:351-383,412-425
- [ ] Reencolar: `conflict` `message ${id} belongs to machine ${m}; only that machine sends it` — P/questions:392-397
- [ ] Reencolar: `conflict` `message ${id} is ${state}; only a failed message is sent again` — P/questions:398-403
- [ ] No entregados: solo los de esta máquina — P/questions:431-441; recientes por proyecto — P/questions:444-454

### 3.17 Catálogos, bloqueos y sondas de ruta
- [ ] Catálogo ilegible: `corrupt_store` `catalog snapshot for '${env}' is not readable; check again with 'nf policy check'` — P/policy:24-65
- [ ] `saveCatalog` upsert por `environment_id`, conserva `created_at` y `machine_id` — P/policy:68-87
- [ ] `blockRoute`: automático nunca reemplaza un manual abierto (devuelve null) — P/policy:108-112
- [ ] `blockRoute`: cierra (`ends_at = at`) todos los periodos abiertos y añade uno; nunca borra — P/policy:113-130
- [ ] Listar todos (`blocked_at, provider, model`) y activos (`ends_at IS NULL OR ends_at > at`) — P/policy:134-154
- [ ] `removeRouteBlock` con provider/model opcionales: termina los abiertos y devuelve los afectados — P/policy:157-184
- [ ] Sondas: insertar, listar, mover `probe_after` de los abiertos — P/policy:187-226
- [ ] Defaults: bloqueo 60 min, sonda 45 min; política ilegible ⇒ defaults — R:23-35
- [ ] Ventana de sonda = máx(ahora + sonda, reset) — R:38-43
- [ ] Bloqueo automático: solo intento `failed` con provider y model y fallo de cuota; `ends_at` = reset leído o ahora + bloqueo; evidencia = detalle — R:62-104
- [ ] `no_route_block` `no active block on ${route}; only a blocked route can be probed` — R:129-133
- [ ] `not_quota_block` `${route} is blocked as ${reason}, not quota; only a quota block can be probed` — R:134-138
- [ ] Sonda `ok` termina el bloqueo (también el manual de cuota); `fail` abre la siguiente ventana; no crea intento — R:139-158

### 3.18 Uso y subagentes
- [ ] Índice de atribución: coordinadores (columna + registro + extras) y ventanas por hilo ordenadas por inicio e id — P/usage:100-135
- [ ] `persistEvents` por `source_key`: inserta, actualiza solo si cambia alguno de los campos comparados, conserva el id; con `dryRun` solo cuenta — P/usage:154-209
- [ ] Al actualizar un evento NO se recalcula su atribución en ese paso; lo hace `reattributeEvents` — P/usage:179-183,224-252
- [ ] `markThreadCoordination` — P/usage:215-221
- [ ] `sync_state` upsert por fuente — P/usage:254-277; lectura `ORDER BY source` — P/usage:291-296
- [ ] Lanzamientos de subagentes: mismo patrón por `source_key` — P/subagent:53-152
- [ ] Mapa hijo → intento solo para `app_owned` — P/subagent:170-181
- [ ] Conteos por intento, modelo (`(unknown)` si NULL), estrategia y contexto; lanzamientos del coordinador aparte — P/subagent:183-306
- [ ] Consultas de estadística: tareas de telemetría :71, intentos :92, costes de coordinación :110, estrategia :127/:147, contexto :183/:206, decisiones de review :242, reparaciones :265, ventanas :291, aceptaciones :304, eventos :315 — P/usage-queries:71-345

### 3.19 Carga del board
- [ ] Número fijo de consultas por proyecto (tareas, aceptación, dependencias, listas, intentos, commits, checks, reparaciones, adjuntos, eventos solo de tareas `ui`) — P/board-records:53-158

---

## 4. Reglas de dominio

### 4.1 Tabla de transiciones de tarea
| Desde | Hacia |
|---|---|
| proposed | todo, cancelled |
| todo | working, cancelled |
| working | review, blocked, cancelled |
| review | done, working, cancelled |
| blocked | todo, cancelled |
| done | — (solo `todo` con `--reopen`) |
| cancelled | — (solo `todo` con `--reopen`) |

- [ ] Tabla anterior — D/transitions.ts:7-18,115-122
- [ ] Con `reopen=true` SOLO vale cerrada → `todo` (cualquier otra se rechaza) — D/transitions.ts:116
- [ ] Aceptar un padre directo desde `todo` o `working` — D/transitions.ts:25
- [ ] Hijos que bloquean: desde `review` solo aristas `parent`; desde `todo`/`working` las `parent`, o todos los dependientes si no hay ninguna — D/transitions.ts:40-48
- [ ] Un hijo `cancelled` cuenta como cerrado solo si hay un hermano `done` — D/transitions.ts:104-109
- [ ] Texto de bucle: `A waits on its child B, B needs C` — D/transitions.ts:59-66
- [ ] Rechazo por hijos: `${key}: cannot be accepted from ${status}; children not done: ${k (status), …}` — D/transitions.ts:97
- [ ] Pista de arista mal guardada (hijo con >1 `parent`): `; if that extra parent edge was meant as --depends-on and 0.4.0 stored it as parent, repair it with 'nf task depend ${k} --on ${key} --kind needs', …` — D/transitions.ts:90-96
- [ ] Pista de bucle: `; these tasks wait on each other, so none can finish: ${loop}; [make one of those links a parent link, such as 'nf task depend ${w} --on ${o} --kind parent', or ]accept it anyway with 'nf task accept ${parent} --override --reason <text>'` — D/transitions.ts:69-76
- [ ] Intento vivo = `dispatching|active|unknown` — D/transitions.ts:125-127

### 4.2 Aceptación
- [ ] `needsCheck` = `unverified` o stale; `isPassing` = `pass` y no stale — D/acceptance.ts:15-22
- [ ] Referencias `#1 (texto), #2 (texto)` — D/acceptance.ts:10-12
- [ ] Origen stale: `checked[ on ${A},] before ${B} started` — D/acceptance.ts:25-28
- [ ] Comando: `nf task check ${key} --item ${n} --result ${pass|fail} --evidence "<evidence>"` — D/acceptance.ts:30-31
- [ ] `#2 stale pass` y `#2 stale pass (${origen}; confirm it with '${comando}')` — D/acceptance.ts:34-41
- [ ] Pendientes: `acceptance unverified: …; acceptance stale: #n (texto; origen)` — D/acceptance.ts:44-57
- [ ] Evidencia propuesta por el worker: check `not_run` con detalle `proposed for acceptance #${n}: ${texto}` (trim) y comando = evidencia; vale la más nueva con detalle idéntico — D/proposed-evidence.ts:11-27
- [ ] Trabajo que cambia la tarea: implementación, o reparación que no sea review/integration — D/task-change.ts:4-12
- [ ] Sujeto de review: el entregable `succeeded` más nuevo, o el más nuevo — D/task-change.ts:16-25
- [ ] Mismo commit: uno es prefijo del otro — D/task-change.ts:28

### 4.3 Aprobación de una persona
- [ ] PERSON = `(?:user|human|person|reviewer|operator|stakeholder|customer|client|owner)` — D/approval.ts:1
- [ ] Atributiva: persona, posesivo opcional con `'` o `’`, adjetivo opcional (explicit|final|manual|written|formal), `approv(al|ed|e|es)` o `sign(s|ed)[- ]?off`, sin distinguir mayúsculas — D/approval.ts:3-6
- [ ] «approved/approval/sign-off … by|from [the|a|an] persona» con hasta 40 caracteres sin `.`, `;` ni salto — D/approval.ts:8-11

### 4.4 Lint de encargo
- [ ] Evento `brief_lint` — D/brief-lint.ts:2
- [ ] Quita prefijos repetidos: `>`/`#`, viñetas, numeración, casillas `[ ]` — D/brief-lint.ts:17-29
- [ ] Prohibición: `never|do not|don't|don’t|must not|may not|forbidden|prohibited`, o `no … beyond` sin punto en medio — D/brief-lint.ts:19-20
- [ ] Normaliza a minúsculas y sustituye lo no `\p{L}\p{N}` por espacio — D/brief-lint.ts:31-36
- [ ] `added` si ninguna línea del origen CONTIENE la normalizada; línea 1-based, texto con trim; `checked` = total de prohibiciones — D/brief-lint.ts:41-53

### 4.5 Puerta de review
- [ ] Orden: sin gate → `always_when` → `never_when` → `default` — D/review-gate.ts:362-375
- [ ] Sin gate: revisa, motivo `no review_gate in the policy` — D/review-gate.ts:363-368
- [ ] Regla `always_when.kinds`: `kind ${kind}` — D/review-gate.ts:249-251
- [ ] `always_when.strategy`: `strategy ${s}` — D/review-gate.ts:252-258
- [ ] `always_when.paths`: `changed path ${lista}` — D/review-gate.ts:259-268
- [ ] `always_when.manifest_changed: any`: `package.json changed ${lista}` — D/review-gate.ts:269-278
- [ ] `… non_registry`: `package.json changed beyond registry dependencies: ${ruta (campos)}` — D/review-gate.ts:279-291
- [ ] `always_when.lockfile_changed` true (solo existentes) | `created_too`: `lockfile ${created|changed} ${lista}` — D/review-gate.ts:292-310
- [ ] `always_when.module_collision`: `module collision ${lista}` — D/review-gate.ts:311-317
- [ ] `always_when.diff_lines_over`: `${n diff line(s)} over ${N}` — D/review-gate.ts:318-324
- [ ] `always_when.unverified_acceptance`: `${n acceptance item(s)} not verified by command` — D/review-gate.ts:325-334
- [ ] `never_when.diff_lines_under`: `${n diff line(s)} under ${N}` — D/review-gate.ts:340-346
- [ ] `never_when.all_acceptance_by_command` (con al menos un ítem): `${n acceptance item(s)} verified by command` — D/review-gate.ts:347-357
- [ ] `default`: `default always` | `default never` | `sampled in (0.1234 < ${rate})` | `sampled out (0.1234 >= ${rate})` — D/review-gate.ts:227-245
- [ ] Muestreo: primeros 32 bits BE de SHA-256 de `UPPER(trim(key))` / 2^32; `toFixed(4)` — D/review-gate.ts:138-141
- [ ] Verificado por comando = evidencia que empieza por `cmd:` y no stale — D/review-gate.ts:133-135
- [ ] Lockfiles: package-lock.json, bun.lock, pnpm-lock.yaml, yarn.lock — D/review-gate.ts:25-30
- [ ] Salidas de build (cualquier segmento, en minúsculas): dist, build, out, .next, coverage — D/review-gate.ts:33-39,103-107
- [ ] Colisión de módulos: extensiones .ts .tsx .js .jsx .mjs .cjs, `/index` final eliminado, orden `localeCompare` — D/review-gate.ts:42,110-129
- [ ] Especificador de registro y marcadores que no lo son (protocolo, `.`/`/`, `#`, tarball) — D/review-gate.ts:144-157
- [ ] Campos especiales `unparsable` / `unreadable`; comparación profunda del resto de campos — D/review-gate.ts:53-56,188-202
- [ ] No cuentan para el diff: lockfiles, build, generados (gitattributes) e `ignore_paths` — D/review-gate.ts:205-216
- [ ] `note_paths` se informa pero nunca decide — D/review-gate.ts:219-222

### 4.6 Tamaño del cambio de UI
- [ ] Defaults: `**`, 150 líneas, 6 archivos, pantallas nuevas y tema a persona — D/ui-change.ts:19-25
- [ ] Pantalla nueva: archivo añadido .tsx/.jsx/.vue/.svelte con una palabra page|screen|route|tab|dialog|modal (o plural) en la ruta — D/ui-change.ts:27-41,69-79
- [ ] Tema: `**/*theme*.css`, `**/*tokens*.css`, `**/globals.css`, `**/themes/**` sobre la ruta en minúsculas — D/ui-change.ts:42-47,81-82
- [ ] Motivos: `new screen ${lista≤2}`, `theme or tokens ${lista≤2}`, `${n line(s)} over maxChangedLines ${N}`, `${n file(s)} over maxChangedFiles ${N}` — D/ui-change.ts:94-113
- [ ] Texto `small (42 lines, 2 files)` / `large (motivo; motivo)` — D/ui-change.ts:114-118
- [ ] Lo no medible es `large (${motivo})` — D/ui-change.ts:122-130
- [ ] Tramos medidos: intento aceptado y cada integración previa desde la última aprobación; manda el `large` más nuevo, si no el de más líneas y luego archivos — A/ui-change.ts:47-72
- [ ] Aprobación previa vigente (evento `ui_change` con `to_status` done) si no empezó después un intento que escribe — A/ui-change.ts:16-19,83-93
- [ ] `${a}: no base commit to measure its change from` / `${a}: no commit or branch to measure its change to` / `${a}: git cannot diff ${base}..${head}` — A/ui-change.ts:35,38,42

### 4.7 Globs de rutas
- [ ] Ordenados, `!` excluye, vacío se ignora; coincidencia con `node:path.matchesGlob` de la plataforma — D/path-globs.ts:4-13
- [ ] `listPaths` límite 3: `a, b, c and N more` — D/path-globs.ts:16-19

### 4.8 Vitalidad de intentos
- [ ] Clase de fallo por estado: `cancelled`, `interrupted`, `rolled_back` — D/liveness.ts:57-61
- [ ] Patrones en orden: quota, throttled, auth, context_exhausted, availability; si no, `failed` — D/liveness.ts:67-91
- [ ] Run que juzga: el pedido por id; si no es reuse, el último; en reuse, el último pedido desde el inicio — D/liveness.ts:99-114
- [ ] Edad: `N minute(s)` hasta 59, luego `N hour(s)`; mínimo 0 — D/liveness.ts:118-128
- [ ] `running`/`stalled` si el silencio SUPERA `stall` (20 min) — D/liveness.ts:130-168, K/attempt.ts:70
- [ ] Evidencia: `run ${n} ${status}; last ${source} ${m} ago` | `… no turn item, provider turn or message for ${m} since it was requested` | `… since it was requested at ${ts}` — D/liveness.ts:144-151,165
- [ ] Motivos: `No activity for ${edad}; run ${n} still open`, `Run ${n} is ${status}; no activity for ${edad}`, `Run ${n} is ${status}; last ${source} ${edad} ago`, `Run ${n} is ${status}` — D/liveness.ts:152-160
- [ ] Sin hilo aún: `T3 has not created the delegated thread for client request ${id} yet`; `Sent ${just now | edad ago}; T3 has not started it yet` | `Sent; T3 has not started it yet` — D/liveness.ts:175-200
- [ ] Despacho perdido si se SUPERAN 15 min — D/liveness.ts:203-206, K/attempt.ts:73
- [ ] `no T3 thread ${edad} after the attempt started at ${ts} (dispatch timeout ${n}m)` / `No conversation ${edad} after it started; the dispatch is lost` — D/liveness.ts:212-236
- [ ] Variantes con hora ilegible: `no T3 thread and an unreadable start time (dispatch timeout ${n}m)` / `No conversation was ever recorded for this attempt` — D/liveness.ts:229,233
- [ ] `missing`: `the attempt has no T3 thread id` / `No conversation is recorded for this attempt` — D/liveness.ts:262-267
- [ ] `missing`: `thread ${t} is not in T3` / `Its conversation is no longer in T3` — D/liveness.ts:264,268
- [ ] Borrado: `thread ${t} was deleted[ ${m} ago]` / `Its conversation was deleted[ ${edad} ago]` — D/liveness.ts:271-283
- [ ] Sin runs: `T3 has not recorded the run for this attempt yet` / `T3 has not recorded this attempt's run yet` — D/liveness.ts:293,299
- [ ] Sin runs en reuse: `no run requested since the attempt started at ${ts}` / `T3 has not started this send yet` — D/liveness.ts:295,301
- [ ] Sin runs, resto: `thread ${t} has no runs yet` / `Its conversation has no runs yet` — D/liveness.ts:296,302
- [ ] `waiting_input` (petición sin run o del run juzgado): `${kind} request ${id} has been unresolved since ${ts}` / `Waiting for ${kind con espacios}[ for ${edad}]` — D/liveness.ts:318-330
- [ ] `finished_ok`: `run ${n} completed at ${ts | an unknown time}` / `Run ${n} completed[ ${edad} ago]` — D/liveness.ts:332-343
- [ ] `finished_failed`: `run ${n} ${status} at ${ts}: ${message | no error message}` / `Run ${n} ${status}[ ${edad} ago]` — D/liveness.ts:344-355
- [ ] Sin leer T3: `the T3 state database could not be read` / `T3's state database could not be read` — A/attempt-liveness.ts:258-259
- [ ] `--apply`: `missing` → `unknown`; `finished_failed` → `failed` con clase y mensaje; `stale_dispatch` → `failed` clase `dispatch_lost`; hilo descubierto se liga y `dispatching` → `active`. Nunca `succeeded` ni estado de la tarea — A/attempt-liveness.ts:53-111,314-381
- [ ] Un despacho perdido se declara aunque T3 no se pueda leer — A/attempt-liveness.ts:225-230
- [ ] Avisos: `T3 subagent projection is missing; a dispatched attempt cannot bind to its delegated thread`, `T3 state unavailable: ${error}` — A/attempt-liveness.ts:195,204
- [ ] Ligadura: id de petición exacto; si no, la única conversación del coordinador del intento cuyo encargo nombra SOLO esa clave como palabra completa — A/delegated-bindings.ts:25-86

### 4.9 Reset de cuota
- [ ] Fallo de cuota: clase `quota` o patrones `quota`, `usage.?limit`, `limit will reset`, `insufficient quota`, `billing hard limit`, código 1308 — D/quota-reset.ts:4-20
- [ ] Vendedor: prefijo del modelo antes de `/`, o el provider, en minúsculas — D/quota-reset.ts:23-26
- [ ] Reglas en orden: zai (`zai|z-ai|zhipu` o código 1308), luego openai (`openai|openai-codex|codex`); si la primera no lee nada sigue con la siguiente — D/quota-reset.ts:162-173,200
- [ ] zai: fecha local UTC+8 salvo zona escrita; zonas `Z`, `UTC`, `GMT`, `UTC +8`, `GMT-05:00`, `+0800` (≤14 h) — D/quota-reset.ts:41-86
- [ ] openai: instantes ISO; si no hay, duración `try again in 1h 2m` sumando partes — D/quota-reset.ts:97-152
- [ ] Vale el más temprano futuro y a no más de 35 días — D/quota-reset.ts:38,176-183
- [ ] Fechas imposibles (30 de febrero) descartadas — D/quota-reset.ts:58-75

### 4.10 Política y catálogo
- [ ] Clave de ruta `provider:model`; se parte por el primer `:` — K/policy.ts:232-241
- [ ] Catálogo viejo a partir de más de 24 h — D/policy.ts:13,327-330
- [ ] Fusión: modelos y valores de opción se acumulan; estado del provider del último — D/policy.ts:68-156
- [ ] Bloqueo activo: manual gana; vence si `now >= ends_at` — D/policy.ts:159-174
- [ ] Sonda debida: solo cuota y `now >= probe_after` — D/policy.ts:188-192
- [ ] Orden de rechazo: `disabled in policy` → `excluded by --exclude` → `route blocked (${reason}, no reset)` | `route blocked (${reason}, until ${ends_at})` → provider → modelo → `options` → `max_options` → precio — D/policy.ts:224-267
- [ ] `provider '${p}' not in ${env} catalog` / `provider '${p}' disabled in ${env} catalog` / `provider '${p}' cannot run child tasks` — D/policy.ts:241-255
- [ ] `model not in ${env} catalog` — D/policy.ts:257
- [ ] `${option|max_options} '${id}' not offered` / `… value ${JSON} not accepted` — D/policy.ts:203-214
- [ ] Primer candidato apto gana y corta la evaluación — D/policy.ts:270-282
- [ ] Deriva: rutas ausentes o solo en otro entorno — D/policy.ts:290-308
- [ ] Edad relativa: `unknown`, `just now`, `42m ago`, `3h ago` (<48 h), `2d ago` — D/policy.ts:311-319
- [ ] Esquema del archivo de política (versión 1, `quota_*_minutes` ≥ 1, `per_route` entero…) — K/policy.ts:36-229

### 4.11 Precios, uso y atribución
- [ ] Claves de precio: trim, minúsculas, sin sufijo `[…]`; primero sin prefijo y luego completa — D/prices.ts:35-43
- [ ] Coste = entrada + salida + caché leída + caché escrita; razonamiento no suma — D/prices.ts:64-89
- [ ] Desconocido si falta tarifa o tokens de entrada/salida, o caché >0 sin tarifa — D/prices.ts:69-82
- [ ] Redondeo `Number(total.toFixed(12))` — D/prices.ts:84
- [ ] Texto de fuentes `fuente fecha · fuente` — D/prices.ts:55-59
- [ ] Tokens: ≥ 0 truncados; lo demás null, nunca 0 — D/usage.ts:34-40
- [ ] Marca de tiempo: cualquier texto que acepte `Date.parse` a ISO UTC — D/usage.ts:43-51
- [ ] Estado: declarado válido, o 4 de 4 `complete`, 0 `unavailable`, resto `partial` — D/usage.ts:68-79
- [ ] Modelo canónico: sufijo tras `/` más corto que exista por sí solo en la vista — D/usage.ts:97-110
- [ ] Atribución: coordinador gana; si no, la última ventana del hilo que contiene el instante (extremos incluidos) — D/attribution.ts:26-45
- [ ] Atribución al padre solo para lo no atribuido y sin intento propio en el hilo — D/attribution.ts:52-61
- [ ] Colores de telemetría: FNV-1a sobre unidades UTF-16; numeración por orden si caben en la paleta — D/telemetry.ts:4-31

### 4.12 Identificadores y claves
- [ ] ULID: 10 caracteres de tiempo + 16 aleatorios (80 bits), Crockford `0123456789ABCDEFGHJKMNPQRSTVWXYZ` — D/ids.ts:5-30
- [ ] Monótono por proceso: mismo ms o reloj atrás ⇒ conserva el último tiempo y suma 1 al aleatorio; desborda a cero en silencio — D/ids.ts:33-50
- [ ] `ulid(nowMs)` admite hora explícita (bloqueos y sondas) y comparte ese estado — D/ids.ts:33, R:98,155
- [ ] `isUlid` `/^[0-9A-HJKMNP-TV-Z]{26}$/` (mayúsculas) — D/ids.ts:52-54
- [ ] Clave de tarea: mínimo 3 dígitos; intento `-A<n>` sin relleno — D/keys.ts:13-19
- [ ] Forma antigua `T-018`, `t18` aceptada; prefijo propio sin distinguir mayúsculas; otro prefijo se rechaza — D/keys.ts:27-38
- [ ] `bad_key` `invalid task key '${x}' (expected ${PFX}-001 or T-001)` — D/keys.ts:36
- [ ] `bad_key` `invalid attempt key '${x}' (expected <prefix>-001-A1 or T-001-A1)` — D/keys.ts:53
- [ ] `bad_prefix` `invalid project prefix '${x}' (1-8 uppercase letters or digits)` — D/keys.ts:64-74
- [ ] Derivación: `nf-stack`→`NF`, `oxlint-rules`→`OXR`, `demo`→`DE`; vacío → `NF`; corte también en camelCase — D/keys.ts:76-110
- [ ] Colisión: alarga con el flujo de letras (≤8) y luego número desde 2 recortando — D/keys.ts:112-130
- [ ] Id de hilo T3 `/^[A-Za-z0-9:_-]+$/` — D/validate.ts:28

### 4.13 Enlaces, adjuntos, errores
- [ ] Enlace `t3-thread://v2/<env>/<hilo>` con decodificación de URL; otra forma ⇒ null — D/thread-link.ts:1-25
- [ ] Repositorio GitHub desde remotos http(s)/ssh/git/scp; `12`, `#12` o URL completa para `--pr` — D/pull-request.ts:1-68
- [ ] Nombre de archivo de adjunto `<slug>-<sha12><ext>`, slug vacío ⇒ `attachment` — D/attachment.ts:4-21
- [ ] Carpeta `<home>/artifacts/<slug del proyecto>/<tarea>/<intento>` — D/attachment.ts:23-28
- [ ] Límite 15 MiB; captura .png .jpg .jpeg .webp .gif; vídeo .webm .mp4 .mov .mkv — K/attempt.ts:147-151
- [ ] Errores de esquema `a.b[0].c: mensaje` (mensajes de Effect Schema) — D/schema-errors.ts:6-16
- [ ] `errorText`: mensaje de la causa del `SqlError`, no el genérico — D/errors.ts:8-18

### 4.14 Flujos sobre intentos (A/)
- [ ] Adjuntar: `--kind ${screenshot|recording} needs …; ${file} is not one` — A/attach-artifact.ts:37
- [ ] `a screenshot needs --theme ${themes del proyecto unidos por "|"} so each project theme captures the same screen` — A/attach-artifact.ts:67
- [ ] `--theme ${t} is not declared for this project (ui.themes: …); set it in ${file}` — A/attach-artifact.ts:73
- [ ] `artifact_unreadable` `${file} cannot be read`; `artifact_too_large` `${file} is X.X MB; attachments are capped at 15.0 MB`; nunca sobrescribe — Y/artifacts.ts:31,40,52
- [ ] Desadjuntar borra archivos solo dentro de `<home>/artifacts` — A/detach-artifact.ts:17-41
- [ ] Entregar: `invalid_value` `${a} belongs to ${t}` — A/deliver-task.ts:48
- [ ] `nothing_to_deliver` `${t} has no live or succeeded implementation attempt to deliver` — A/deliver-task.ts:57
- [ ] `illegal_state` `${a} is ${status}; only a live or succeeded attempt is delivered` — A/deliver-task.ts:63
- [ ] `illegal_state` `${a} is an integration, which lands work already delivered; finish it with 'nf attempt finish ${a} --status succeeded'` — A/deliver-task.ts:69
- [ ] `illegal_state` `${a} already integrated ${t}; close it with 'nf task accept ${t}'` — A/deliver-task.ts:70
- [ ] `illegal_state` `${a} is a ${kind} attempt; only an implementation is delivered` — A/deliver-task.ts:75
- [ ] `illegal_state` `${a} is not the current work of ${t}: ${c} is ${status}` — A/deliver-task.ts:80
- [ ] `not_found` `${t} has no acceptance item #${n}` — A/deliver-task.ts:93
- [ ] `evidence_missing` `${a} proposed no evidence for acceptance ${refs}; verify it and run '…' and '…', then deliver again with --pass all or without that number` — A/deliver-task.ts:119
- [ ] `--pass all` = todos los ítems pendientes; T3 se lee antes y el resto va en UNA transacción — A/deliver-task.ts:142-187
- [ ] Informe del worker: enlace pendiente, evidencias propuestas, informe y `updateAttempt` en una transacción, actor `worker` — A/report-attempt.ts:30-94
- [ ] Notas de por qué no se registró trabajo (commits, rama, worktree) — A/work-record.ts:37,73,98,138,147,170,179,184,188,191,201,210,217,231
  - [ ] `${checkout} has ${n} uncommitted change(s), which no recorded commit holds` — A/work-record.ts:37
  - [ ] `${why}, so its commits were not recorded; use 'nf attempt update ${a} --add-commit <sha>'` con why `${a} has no base commit` | `git cannot resolve ${a}'s base ${b}` | `${a}'s base ${b} is not an ancestor of HEAD ${h}` | `git cannot list the commits of ${a}` — A/work-record.ts:73-87
  - [ ] `the last commit ${a} records is ${c}, but HEAD is ${h}` — A/work-record.ts:98
  - [ ] `${why}; the worktree, branch and commits of ${a} were not recorded` (envoltorio de los siguientes) — A/work-record.ts:170
  - [ ] why `${a} records branch ${b}, but ${checkout} is on ${branch | a detached HEAD}` — A/work-record.ts:138
  - [ ] why `${a} records commit ${c}, which HEAD ${h} in ${checkout} does not contain` — A/work-record.ts:147
  - [ ] why `${b} started after ${a} ended, so the work here may belong to ${b}` — A/work-record.ts:179
  - [ ] why `${cwd} is not a checkout of ${project}` / `${a} records worktree ${w}, not ${checkout}` / `git cannot read HEAD in ${checkout}` — A/work-record.ts:184,188,191
  - [ ] why `${checkout} is the project's registered checkout, on ${branch}; report from the checkout that holds the work, or use 'nf attempt update ${a} --add-commit <sha>'` — A/work-record.ts:201
  - [ ] why `HEAD ${h} in ${checkout} is the base of ${a} or older, with ${n} uncommitted change(s); commit the work and report again` — A/work-record.ts:210
  - [ ] why `HEAD ${h} in ${checkout} is already on ${trunk}, so it may be anyone's work` / `no commit or branch is known to hold all the work` — A/work-record.ts:217,231
- [ ] Commits nuevos: `git rev-list --first-parent --reverse ${base}..${head}` — A/work-record.ts:81-88
- [ ] Reparación: `base_required` `cannot tell where the repair starts: ${detail}; pass --base-commit <sha>[ with the commit that work started from]` — A/repair-start.ts:21
  - [ ] detalle `${a} has no base commit, so a review could not reach its work from where it ended` (con el sufijo opcional) — A/repair-start.ts:39
  - [ ] detalle `git cannot resolve ${a}'s base ${start} in ${root}` — A/repair-start.ts:44
  - [ ] detalle `git cannot resolve commit ${c} recorded by ${a} in ${root}` — A/repair-start.ts:51
  - [ ] detalle `${a} ended at ${c}, which its branch ${b} no longer contains (it is at ${tip})` — A/repair-start.ts:54
- [ ] Reparación en el mismo hilo: `thread_send_reuse` + contexto `reuse`; rechazo `reuse_refused` con evento y pista `to repair it in a new thread pass --kind X, --mechanism delegate_task and --base-commit` — A/repair-start.ts:105-114
  - [ ] `${a} is still ${status}; finish it first with 'nf attempt finish ${a} --status <status>'` — A/repair-start.ts:105
  - [ ] `${a} already integrated its work, so its repair is a new change to review: pass --kind implementation, --mechanism and --base-commit` — A/repair-start.ts:109
  - [ ] `${a} records no thread to continue: record it with 'nf attempt update ${a} --thread-id <thread>', or ${pista}` — A/repair-start.ts:114
- [ ] Decisión de review: códigos `base_required`, `head_required`, `git_failed` y sus textos — A/review-decision.ts:84-105,124,143,152,181,235-244
  - [ ] `base_required` `${detail}; pass --base` — A/review-decision.ts:97
  - [ ] `base_required` `${t} has no attempt with a base commit; pass --base` / `${a} has no base commit; pass --base` — A/review-decision.ts:235-236
  - [ ] `head_required` `${detail}; pass --head` con detalle `cannot resolve HEAD in ${worktree}` — A/review-decision.ts:90,105
  - [ ] `head_required`: `cannot resolve branch ${b} recorded by ${a} in ${root}; pass --head` — A/review-decision.ts:124
  - [ ] `head_required`: `no implementation or repair attempt to review; pass --head` — A/review-decision.ts:143
  - [ ] `head_required`: `${a} has no commit, branch or worktree to review; pass --head` — A/review-decision.ts:152
  - [ ] `git_failed` `git cannot list the files of ${head} in ${root}` — A/review-decision.ts:181
  - [ ] `git_failed` `git cannot diff ${base}..${head} in ${root}; check --base and --head` — A/review-decision.ts:244
  - [ ] Reintento sugerido `nf review decide ${t}` + ` --base <sha>` | ` --head <sha>` | ` --base <sha> --head <sha>` según el código — A/review-decision.ts:77-85
- [ ] Evento `review_decision` con nota JSON; orden de claves review, rule, reason, diff_lines, touched_note_paths, base, head, module_collisions — A/review-decision.ts:281-291
- [ ] `git ls-tree` por lotes de 200 rutas — A/review-decision.ts:163
- [ ] Rango del cambio: base registrada, retroceso por reparaciones, cabeza por commit o rama — A/change-range.ts:66-245
- [ ] `${a} recorded base ${b}, which git cannot resolve in ${root}` / `${a} recorded ${c} but no base` — A/change-range.ts:89,139
- [ ] `cannot resolve commit ${c} recorded by ${a} in ${root}` / `cannot resolve branch ${b} recorded by ${a} in ${root}` — A/change-range.ts:214,222
- [ ] `${a} recorded ${c} but its branch ${b} is at ${tip}` / `${a} recorded ${c} but also ${d}, which is ahead of it` — A/change-range.ts:240,245
- [ ] Main fusionado como base más nueva; null si hay varias merge-base o main ya contiene un commit de la tarea — A/merged-main.ts:12-35

---

## 5. Coordinación

### 5.1 Lanzar T3
- [ ] Ruta: `$NF_T3_CLI` → `$T3CODE_CLI_PATH` (no vacías) → `~/.t3/bin/t3.cmd` en Windows, `~/.t3/bin/t3` en el resto — C/coordinator-notifier.ts:85-100
- [ ] `.cmd`/`.bat` en Windows: `%ComSpec%` (o `cmd.exe`) `/d /s /c ""<ruta>" <args>"` con argumentos literales y ventana oculta — C/coordinator-notifier.ts:102-109,163-167
- [ ] Argumentos: `thread send --json <hilo> -`; el texto va por stdin en UTF-8 y se cierra — C/coordinator-notifier.ts:185,279-287
- [ ] El hilo pasa `/^[A-Za-z0-9:_-]+$/` antes de llegar a la línea de comandos — C/coordinator-notifier.ts:274,325
- [ ] Límite 15 s y luego mata el proceso; stdout ≤ 64 KiB, stderr ≤ 4096 caracteres (corte por trozo) — C/coordinator-notifier.ts:26-28,180-193
- [ ] Archivo ausente o error al lanzar: `t3_missing` `${path} was not found` — C/coordinator-notifier.ts:118-124,194,219-221
- [ ] Tiempo agotado: `unreachable` `t3 did not answer within ${ms} ms` — C/coordinator-notifier.ts:125-131
- [ ] Salida 0 con JSON `{threadId, messageId, runId?, delivery?}` ⇒ `sent`; `delivery` = `queued` o, si no, `started` — C/coordinator-notifier.ts:30-36,113-115,140-145
- [ ] Salida 0 sin ese JSON: `rejected`, motivo primera línea de stdout o `t3 printed no JSON result` — C/coordinator-notifier.ts:133-139
- [ ] Salida ≠ 0: primera línea de stderr o `t3 exited with ${code | no status}` — C/coordinator-notifier.ts:147-154
- [ ] Clasificación por stderr, en orden: `^No running T3 Code server uses ` → `server_not_running`; `^T3 Code has moved or been removed\.` → `t3_missing`; `^Could not reach the T3 Code server ` → `unreachable`; `^Thread \S+ (was not found|is deleted)` → `thread_not_found`; rechazos concretos → `rejected`; lo demás → `unreachable` — C/coordinator-notifier.ts:43-52,150-152

### 5.2 Entrega
- [ ] Antes de CADA envío busca en T3 un mensaje `user` del hilo con texto exacto y `created_at >=` el de la fila — C/coordinator-notifier.ts:263-269, S/t3-messages.ts:36-59
- [ ] Si ya llegó: marca `sent`/`started` sin reclamar ni reenviar — C/coordinator-notifier.ts:290-298,315-323
- [ ] Error `NfError` al leer T3 se toma como «no llegó» — C/coordinator-notifier.ts:266-268
- [ ] Reclama la fila; si otro la tiene devuelve null — C/coordinator-notifier.ts:299,324
- [ ] Aviso solo a un hilo coordinador registrado: si no, `thread_not_found` `'${t}' is not a coordinator thread of the project` — C/coordinator-notifier.ts:300-307
- [ ] Mensaje solo desde su máquina; `thread_not_found` `'${t}' is not a T3 thread id` — C/coordinator-notifier.ts:314,325-331

### 5.3 Reintentos
- [ ] Estados de aviso: `pending → sending → sent | failed`; `failed → sending`; `pending|failed|sending → expired`; `failed|expired → pending` (a mano); `no_coordinator` fijo — P/coordinator-notices:143-223
- [ ] Espera: 30 s si T3 estaba cerrado o ausente; si no 1, 2, 4, 8 min (tope 8) — C/notice-drain.ts:16-34
- [ ] Máximo 5 intentos automáticos (los que no llegaron a T3 no cuentan) — C/notice-drain.ts:14,48-49
- [ ] `thread_not_found` y `rejected` esperan a una persona — C/notice-drain.ts:44-46
- [ ] Caduca con 24 h o más — C/notice-drain.ts:10,79,85-88
- [ ] `sending` más de 60 s se recupera y se reintenta sin esperar — C/notice-drain.ts:12,89-94
- [ ] El fallo de una fila no detiene las demás — C/notice-drain.ts:103-105, C/message-drain.ts:62-64
- [ ] Mensajes de respuestas: no caducan ni tienen límite de intentos; mismas esperas — C/message-drain.ts:20-65
- [ ] Temporizador de 30 s, o antes si algo vence; una sola pasada a la vez; los avisos y luego los mensajes aunque fallen los avisos — C/outbox.ts:15,50-85
- [ ] `outboxWait`: ms hasta lo siguiente, 0 si ya toca, null sin pendientes — C/outbox.ts:34-48
- [ ] `retryNow` ignora espera y límite, pero NO los que necesitan persona ni la caducidad — C/outbox.ts:78-80, C/notice-drain.ts:44-49

### 5.4 Preguntas
- [ ] `option '${label}' is given twice` (sin distinguir mayúsculas); ids `o1`, `o2`… — C/questions.ts:41-51
- [ ] `--recommend needs options to choose from` / `--recommend '${v}' is not one of the options (1-${n} or a label)` — C/questions.ts:53-72
- [ ] `'${thread}' is not a T3 thread id`; `--why explains --recommend; give the recommended option too` — C/questions.ts:86,91-93
- [ ] Título del hilo leído de T3, null si falla — C/questions.ts:74-80
- [ ] `conflict` `${key} was asked by thread ${a}, not ${b}; only that thread closes it, or pass --force <reason>` — C/questions.ts:125-136
- [ ] Motivo guardado: `closed from thread ${t}: ${force}`; al retirar `${why} (${override})` — C/questions.ts:135,152
- [ ] Respuesta en chat: mismos textos con `--option` en vez de `--recommend`; `an answer given in chat needs --text or --option` — C/questions.ts:157-180
- [ ] Board: `conflict` `${key} was asked on machine ${m}, not this one (${me}); answer it on that machine's board` — C/questions.ts:232-237
- [ ] `${key}: pick an option or write an answer` / `${key}: '${o}' is not one of its options` — C/questions.ts:241,244
- [ ] `answerOnBoard`: una transacción; cada `NfError` se captura por respuesta y el resto sigue — C/questions.ts:258-289
- [ ] Un mensaje por máquina + proyecto + hilo, ordenado por `seq` — C/questions.ts:290-311
- [ ] Texto: `1 answer from the board.` | `${n} answers from the board.` y líneas `${i}. ${title} (${KEY}) → ${label}`; nota en otra línea `   Note: ${texto}`; sangría de 3 espacios en saltos — C/questions.ts:198-217

---

## 6. Pruebas (packages/core/test)

51 archivos `*.test.ts`, 673 declaraciones `test(`/`it(` contadas por búsqueda (no ejecutadas).

| Archivo | N.º | Qué fija |
|---|---:|---|
| attachments | 16 | marca `ui`, adjuntar y desadjuntar, evidencia para aceptar una tarea UI |
| attempt-guards | 19 | review obligatoria, decisiones que la saltan, `needs`/`parent`, `--override` |
| attempt-verdicts | 26 | resultados por intento, stale, veredicto, cambios pendientes, nota de rechazo, relectura en la transacción |
| board-bundle | 3 | reconstrucción de la página del board |
| board-cache | 5 | carga en bloque = lecturas por tarea; caché byte a byte; token de generación entre conexiones |
| board-decision | 9 | texto y destinatario del aviso, atomicidad decisión + aviso |
| board | 9 | instantánea del board |
| brief-lint | 7 | prohibiciones añadidas al encargo |
| compat | 8 | un almacén v2 real abre sin pérdida; esquema nuevo v3–v17; migraciones desde v3, v4, v11, v13 y v14; reimportación idempotente |
| context | 3 | estadísticas por modo de contexto |
| coordinator-notices | 16 | cola de avisos, carrera de reclamación, reencolar, recuperar, caducar, rollback |
| coordinator-notifier | 14 | argumentos y bytes por stdin (incluye `&|"%^`), tipos de fallo, comprobación de llegada, sin doble envío |
| coordinators | 16 | atribución de turno, backfill v8→v9, estadísticas por modelo |
| design-task | 9 | frases de aprobación, solo una persona acepta un diseño |
| files | 3 | borrar rutas no ASCII |
| git-api | 17 | lecturas git del board, rechazo de rutas y opciones peligrosas |
| git-version-probe | 1 | sonda de versión de git reintentada |
| limits | 10 | topes de escritores, reviews y ruta; rama de integración; `--override` |
| liveness | 28 | clasificación, reconcile `--apply`, ligadura de hilos, despacho perdido |
| location-cache | 5 | caché con refresco en segundo plano |
| location | 28 | dónde está el código de un intento |
| machine-config | 6 | configuración de máquina |
| migration-backup | 10 | copia previa, sin copia si es nuevo, no migrar si falla, rechazo de almacén nuevo sin tocarlo, poda |
| notice-drain | 12 | esperas, límite de 5, caducidad, `sending` atascado |
| ops | 11 | importación, `VACUUM INTO`, enlaces de skills, descubrimiento git |
| outbox | 4 | temporizador, entrega al volver T3, reintento manual |
| parent-accept | 20 | aceptar padres, hijos cancelados, pistas de arista |
| policy-proposal | 22 | propuesta de política |
| policy | 28 | validación, resolución de perfil, catálogo, deriva |
| prefix | 5 | derivación, colisión, cambio de prefijo, migración v6 |
| prices | 9 | capas de precio y estimación |
| pull-request-source | 8 | consulta por lotes de PR |
| questions | 19 | bandeja de preguntas y mensajes, máquina e hilo, primer cierre gana |
| quota-reset | 14 | lectura de resets, zonas, límite de 35 días |
| reuse | 7 | reglas de reuse de hilo |
| review-decision | 49 | rango del cambio, mensajes, main fusionado, evento JSON |
| review-gate | 22 | reglas de la puerta y muestreo |
| review-stats | 5 | última decisión por tarea |
| route-blocks | 14 | libro de bloqueos, sondas, automático contra manual |
| skills | 1 | frontmatter de SKILL.md |
| stats | 3 | filas por modelo, tiempo de pared |
| store | 41 | ULID, machine-id, tareas, dependencias, intentos, informes, triggers de solo añadir, transiciones |
| strategy | 4 | herencia y estadísticas por estrategia |
| sync-scheduler | 6 | una pasada a la vez, intervalo |
| sync | 21 | ingesta de uso de T3 y Pi |
| task-brief | 8 | edición de título, goal y aceptación |
| task-loops | 14 | bucles de espera |
| telemetry | 10 | totales iguales a `nf stats`, colores |
| thread-link | 9 | enlaces de hilo |
| ui-review | 37 | tamaño del cambio de UI y aprobación |
| update-command | 2 | comando de actualización npm o checkout |

- [ ] Ayudantes: helpers.ts (almacén temporal, `gh` falso), board-store.ts, board-bench.ts, fake-t3.ts (T3 falso), t3-state.ts (esquema mínimo de `statev2.sqlite`) — T/helpers.ts:1-274, T/t3-state.ts:1-271
- [ ] Fixture `nf-v2.db` (176 128 bytes) + `nf-v2.machine-id` + `nf-v2.golden.json`: base ideal para probar el port contra datos reales — T/compat.test.ts:17-39
- [ ] `gen-v2.mjs` genera el fixture con el CLI antiguo; no hay que portarlo — T/fixtures/gen-v2.mjs:1-30
- [ ] `tasks-v1.json`, `openrouter-models.json`, `t3-capabilities-{frontier,local,search,unknown,vps}.json` — T/fixtures
- [ ] Hay más comportamiento fijado en `packages/cli/test` (golden, deliver, review, notice, reconcile, limits, reuse, busy…), fuera de este inventario — packages/cli/test

---

## Riesgos para el port

### Motor SQL
- [ ] 12 sentencias con subconsulta correlacionada (C1–C12), varias en caminos calientes: tareas listas, guardas, `checkItem`, cierre de tarea — P/tasks:106-114, P/attempt-guards:302-377
- [ ] v17 exige además `UPDATE … FROM` y ventana (C13); v6 y v17 son migraciones congeladas que se ejecutan una sola vez sobre datos reales: comparar el resultado con el de SQLite — P/migration-sql.ts:364-381
- [ ] `RENAME TO` debe reescribir la FK propia de `attempts_v5` sin tocar las de otras tablas que apuntan a `attempts` — P/migration-sql.ts:101-102
- [ ] Índices únicos parciales y triggers `RAISE` son el último respaldo de las invariantes; un motor que los ignore al escribir corrompe en silencio — P/migration-sql-legacy.ts:101-104,131-152
- [ ] `foreign_key_check`, `VACUUM INTO`, `RETURNING`, upsert, `strftime` con modificador y `pragma_data_version` por verificar en el motor — sección 2
- [ ] Precedencias y afinidades: `||` con enteros, `rtrim` con conjunto, comparación de texto ISO, NULL en `GROUP BY`, `IS ?` — sección 2.3

### Concurrencia y archivos compartidos
- [ ] La misma BD la abren a la vez varios procesos `nf` (CLI, board, hilos) y, durante la transición, el `nf` de Node: hace falta WAL, bloqueos y `-shm` compatibles, `BEGIN IMMEDIATE` y espera de 5 s — DRV:161-197,358
- [ ] La BD de T3 es WAL y está viva: abrir en solo lectura, foto en transacción, sin escribir ni hacer checkpoint — S/read-source.ts:21-52
- [ ] Rechazo de almacén nuevo sin tocar ni un byte — P/sqlite-layer.ts:33-49, T/migration-backup.test.ts
- [ ] Savepoints: `answerOnBoard` captura errores dentro de una transacción; `acceptTask` anida `transition`; `reuse_refused` debe sobrevivir al error — C/questions.ts:258-289, P/task-transitions:323-352, P/attempts:226-231
- [ ] Reclamaciones de cola por `UPDATE … WHERE state … RETURNING`: exactamente un ganador — P/coordinator-notices:143-150

### Identificadores y tiempo
- [ ] El orden de los eventos depende del ULID (`ORDER BY id`, `e.id > decision.id`, `MAX(id)`), monótono solo dentro de un proceso — D/ids.ts:33-50, P/attempt-guards:247, P/usage-queries:240-255
- [ ] Marcas ISO con exactamente 3 decimales y `Z`: se comparan como texto en SQL — Y/home.ts:47-49
- [ ] `Date.parse` de JS es permisivo (formatos no ISO, hora local); se usa sobre datos externos — D/usage.ts:43-51, D/liveness.ts:138

### Semántica de JavaScript
- [ ] Las notas de eventos se vuelven a leer por código: `/: |, /`, `report: `, `#n result: evidence`, JSON de `review_decision`; el texto exacto es formato de datos — P/attempt-guards:233-234, D/attempt-update-note.ts:11-23, P/migration-sql.ts:364-370
- [ ] `JSON.stringify` (orden de claves, escapes, números) en notas, `options`, `fallbacks`, `providers` — P/task-brief:59-60,144, A/review-decision.ts:281-291
- [ ] `trim()` de JS quita espacios Unicode; `toLowerCase` es Unicode mientras `LOWER` de SQLite es solo ASCII (búsqueda con acentos en mayúscula no coincide hoy) — D/validate.ts:35, P/questions:222-225
- [ ] `localeCompare`, `toSorted` por UTF-16, `length` y `charCodeAt` en UTF-16 — D/review-gate.ts:128, D/telemetry.ts:4-10
- [ ] Regex: lookbehind, perezosas, `\p{L}`, `\b`, bandera `m` — D/keys.ts:78, D/approval.ts:8-11, D/brief-lint.ts:34, C/coordinator-notifier.ts:43-52
- [ ] `toFixed(12)` y `toFixed(4)`, y sumas en coma flotante — D/prices.ts:84, D/review-gate.ts:240
- [ ] `node:path.matchesGlob`: comportamiento con archivos ocultos, separadores y mayúsculas por plataforma SIN verificar aquí; probarlo antes de portar — D/path-globs.ts:1-13
- [ ] Claves ausentes frente a `null` en el JSON de salida — P/store-rows:160-173, P/attempt-read:8
- [ ] Mensajes de validación de Effect Schema aparecen en errores visibles; no salen de este código — D/schema-errors.ts:1-16

### Procesos externos
- [ ] Entrecomillado literal de `cmd.exe` para `t3.cmd` y ruta con espacios — C/coordinator-notifier.ts:102-109
- [ ] Al agotar el tiempo se mata `cmd.exe`, no necesariamente sus hijos; y el resultado espera al cierre de las tuberías: vigilar cuelgues (inferido del código, no probado) — C/coordinator-notifier.ts:180-203
- [ ] Un envío agotado puede haber llegado: la búsqueda del texto exacto en T3 es lo único que evita duplicados — C/coordinator-notifier.ts:258-298
- [ ] Muchas reglas dependen de la salida exacta de git (`merge-base`, `rev-list`, `diff`, `ls-tree`) — A/change-range.ts, A/review-decision.ts

### Rarezas actuales (decidir si se conservan)
- [ ] `machine-id` inválido produce un id distinto por proceso — D/ids.ts:69-77
- [ ] Prefijo de proyecto que empieza por dígito: sus preguntas no se encuentran por clave — P/questions:67
- [ ] La nota del evento `check` guarda la evidencia sin recortar — P/task-transitions:414-422
- [ ] Fila corrupta = excepción, no mensaje de `nf` — P/store-rows:58-192
