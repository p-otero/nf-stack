/** Portability (a Postgres layer later): TEXT ULIDs, ISO 8601 UTC timestamps, JSON as TEXT,
 * booleans as 0/1. Triggers and partial indexes only back up the invariants the store checks
 * first. A new version never loses data: it adds, drops an unused index, or rebuilds a table
 * keeping every row; `docs/architecture.md` ("Schema") holds the change policy. */

import { V1, V2 } from "./migration-sql-legacy.ts";

const V3 = `
CREATE TABLE catalog_snapshots (
  environment_id TEXT PRIMARY KEY,
  machine_id TEXT NOT NULL,
  checked_at TEXT NOT NULL,
  providers TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE route_blocks (
  id TEXT PRIMARY KEY,
  machine_id TEXT NOT NULL,
  provider_instance_id TEXT NOT NULL,
  model TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('quota','auth','availability','other')),
  reset_at TEXT,
  evidence TEXT,
  blocked_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (provider_instance_id, model)
);
`;

const V4 = `
ALTER TABLE tasks ADD COLUMN strategy TEXT
  CHECK (strategy IS NULL OR strategy IN ('direct','plan','cheap','review','auto'));

ALTER TABLE attempts ADD COLUMN strategy TEXT
  CHECK (strategy IS NULL OR strategy IN ('direct','plan','cheap','review','auto'));
`;

/**
 * SQLite cannot alter a CHECK constraint in place, so the `direct` mechanism needs a table
 * rebuild. `attempts` is referenced by several tables, and foreign key enforcement cannot be
 * suspended mid-transaction; `migrate` runs every migration with enforcement off and checks
 * `foreign_key_check` before committing (see `migrate`).
 */
const V5 = `
CREATE TABLE attempts_v5 (
  id TEXT PRIMARY KEY,
  machine_id TEXT NOT NULL,
  task_id TEXT NOT NULL REFERENCES tasks (id),
  seq INTEGER NOT NULL,
  key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('implementation','integration','research','design','review')),
  status TEXT NOT NULL CHECK (status IN ('dispatching','active','succeeded','failed','cancelled','superseded','unknown')),
  mechanism TEXT NOT NULL CHECK (mechanism IN ('delegate_task','t3_thread_launch','thread_send_reuse','fork','direct')),
  environment_id TEXT,
  thread_id TEXT,
  thread_link TEXT,
  t3_task_id TEXT,
  client_request_id TEXT,
  provider_instance_id TEXT,
  model TEXT,
  options TEXT,
  executed_model TEXT,
  profile TEXT,
  reason TEXT,
  fallbacks TEXT NOT NULL DEFAULT '[]',
  context_mode TEXT NOT NULL DEFAULT 'fresh' CHECK (context_mode IN ('fresh','fork','reuse','compact')),
  source_thread_id TEXT,
  repair_of TEXT REFERENCES attempts_v5 (id),
  started_at TEXT NOT NULL,
  ended_at TEXT,
  base_commit TEXT,
  worktree TEXT,
  branch TEXT,
  diff_location TEXT,
  outcome TEXT,
  failure_class TEXT,
  failure_detail TEXT,
  retry_at TEXT,
  last_verified TEXT,
  remaining TEXT,
  updated_at TEXT NOT NULL,
  strategy TEXT CHECK (strategy IS NULL OR strategy IN ('direct','plan','cheap','review','auto')),
  UNIQUE (task_id, seq),
  UNIQUE (task_id, key)
);

INSERT INTO attempts_v5 (id, machine_id, task_id, seq, key, kind, status, mechanism,
  environment_id, thread_id, thread_link, t3_task_id, client_request_id, provider_instance_id,
  model, options, executed_model, profile, reason, fallbacks, context_mode, source_thread_id,
  repair_of, started_at, ended_at, base_commit, worktree, branch, diff_location, outcome,
  failure_class, failure_detail, retry_at, last_verified, remaining, updated_at, strategy)
SELECT id, machine_id, task_id, seq, key, kind, status, mechanism, environment_id, thread_id,
  thread_link, t3_task_id, client_request_id, provider_instance_id, model, options,
  executed_model, profile, reason, fallbacks, context_mode, source_thread_id, repair_of,
  started_at, ended_at, base_commit, worktree, branch, diff_location, outcome, failure_class,
  failure_detail, retry_at, last_verified, remaining, updated_at, strategy
FROM attempts;

DROP TABLE attempts;
ALTER TABLE attempts_v5 RENAME TO attempts;

CREATE INDEX attempts_task_status ON attempts (task_id, status);
CREATE UNIQUE INDEX attempts_one_live_writer ON attempts (task_id)
  WHERE status IN ('dispatching','active','unknown') AND kind IN ('implementation','integration');
CREATE UNIQUE INDEX attempts_client_request ON attempts (task_id, client_request_id)
  WHERE client_request_id IS NOT NULL;

CREATE TABLE subagent_spawns (
  id TEXT PRIMARY KEY,
  source_key TEXT NOT NULL UNIQUE,
  parent_t3_thread_id TEXT NOT NULL,
  parent_run_id TEXT,
  child_t3_thread_id TEXT,
  provider TEXT,
  model TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('app_owned','native')),
  started_at TEXT NOT NULL,
  ended_at TEXT,
  attempt_id TEXT REFERENCES attempts (id),
  created_at TEXT NOT NULL
);
CREATE INDEX subagent_spawns_parent ON subagent_spawns (parent_t3_thread_id, started_at);
CREATE INDEX subagent_spawns_child ON subagent_spawns (child_t3_thread_id);
CREATE INDEX subagent_spawns_attempt ON subagent_spawns (attempt_id);

ALTER TABLE usage_events ADD COLUMN parent_attempt_id TEXT REFERENCES attempts (id);
CREATE INDEX usage_events_parent_attempt ON usage_events (parent_attempt_id);
`;

/** Project keys carry a per-project prefix; v6 adds the column and `assignProjectPrefixes` fills it. */
const V6 = `
ALTER TABLE projects ADD COLUMN prefix TEXT NOT NULL DEFAULT '';
`;

/** v7 flags UI tasks and stores the evidence attached to an attempt. */
const V7 = `
ALTER TABLE tasks ADD COLUMN ui INTEGER NOT NULL DEFAULT 0 CHECK (ui IN (0,1));

CREATE TABLE attempt_attachments (
  id TEXT PRIMARY KEY,
  machine_id TEXT NOT NULL,
  attempt_id TEXT NOT NULL REFERENCES attempts (id),
  kind TEXT NOT NULL CHECK (kind IN ('screenshot','recording','file')),
  theme TEXT CHECK (theme IS NULL OR theme IN ('light','dark')),
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  bytes INTEGER NOT NULL CHECK (bytes >= 0),
  sha256 TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX attempt_attachments_attempt ON attempt_attachments (attempt_id, id);
`;

/** v8 records the pull request an attempt opened, so the board can show where its code is. */
const V8 = `
ALTER TABLE attempts ADD COLUMN pr_url TEXT;
`;

/**
 * v9 stores which coordinator started an attempt and the model it was running, so cost and
 * first-pass rates can be compared per coordinating model. The registry admits additional
 * coordinator threads per project; the v9 data step fills existing attempts from their threads.
 */
const V9 = `
ALTER TABLE attempts ADD COLUMN coordinator_thread_id TEXT;
ALTER TABLE attempts ADD COLUMN coordinator_model TEXT;

CREATE TABLE coordinator_threads (
  project_id TEXT NOT NULL REFERENCES projects (id),
  thread_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (project_id, thread_id)
);
CREATE INDEX coordinator_threads_thread ON coordinator_threads (thread_id);
`;

/**
 * v10 drops the indexes no statement in `packages/core/src/persistence` reads. Every filtered read
 * of these tables constrains another column: task dependencies and coordinator threads by their
 * primary-key prefix, usage events by attempt, thread or bucket. The indexes only cost writes and
 * space, and each can come back in an additive migration when a query needs it.
 */
const V10 = `
DROP INDEX usage_events_ts;
DROP INDEX task_deps_reverse;
DROP INDEX coordinator_threads_thread;
DROP INDEX subagent_spawns_child;
`;

/** v11 marks design tasks, whose deliverable a person accepts rather than an agent. */
const V11 = `
ALTER TABLE tasks ADD COLUMN kind TEXT NOT NULL DEFAULT 'implementation'
  CHECK (kind IN ('implementation','design'));
`;

/**
 * v12 is the outbox behind a board decision: one notice per decision event, delivered to the
 * project's coordinator thread, so a committed decision survives an unreachable T3.
 */
const V12 = `
CREATE TABLE coordinator_notices (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id),
  task_id TEXT NOT NULL REFERENCES tasks (id),
  task_event_id TEXT NOT NULL UNIQUE REFERENCES task_events (id),
  thread_id TEXT,
  text TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('pending','sending','sent','failed','no_coordinator','expired')),
  error_kind TEXT CHECK (error_kind IS NULL OR error_kind IN ('t3_missing','server_not_running','unreachable','thread_not_found','rejected')),
  reason TEXT,
  delivery TEXT CHECK (delivery IS NULL OR delivery IN ('started','queued')),
  t3_message_id TEXT,
  t3_run_id TEXT,
  tries INTEGER NOT NULL DEFAULT 0 CHECK (tries >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX coordinator_notices_project ON coordinator_notices (project_id, task_id, id);
CREATE INDEX coordinator_notices_state ON coordinator_notices (state, created_at);
`;

/**
 * v13 turns `route_blocks` into a history ledger: one row per blocking period, with where it came
 * from, the attempt that caused it, and when it stopped applying (`ends_at`). The unique route
 * pair goes away so an ended period survives its replacement.
 */
const V13 = `
CREATE TABLE route_blocks_v13 (
  id TEXT PRIMARY KEY,
  machine_id TEXT NOT NULL,
  provider_instance_id TEXT NOT NULL,
  model TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('quota','auth','availability','other')),
  source TEXT NOT NULL CHECK (source IN ('manual','auto')),
  attempt_id TEXT REFERENCES attempts (id),
  reset_at TEXT,
  ends_at TEXT,
  evidence TEXT,
  blocked_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
INSERT INTO route_blocks_v13 (id, machine_id, provider_instance_id, model, reason, source,
    attempt_id, reset_at, ends_at, evidence, blocked_at, updated_at)
  SELECT id, machine_id, provider_instance_id, model, reason, 'manual', NULL, reset_at, reset_at,
    evidence, blocked_at, updated_at FROM route_blocks;
DROP TABLE route_blocks;
ALTER TABLE route_blocks_v13 RENAME TO route_blocks;
CREATE INDEX route_blocks_route ON route_blocks (provider_instance_id, model, blocked_at);
`;

/**
 * v14 adds the probe window to a quota block and records every probe as its own event: a probe
 * never starts an attempt, and its result ends the block or opens the next window. Quota periods
 * already in the ledger get the default 45-minute window, so a route blocked before this schema
 * can still recover early.
 */
const V14 = `
ALTER TABLE route_blocks ADD COLUMN probe_after TEXT;
UPDATE route_blocks
  SET probe_after = strftime('%Y-%m-%dT%H:%M:%fZ', blocked_at, '+45 minutes')
  WHERE reason = 'quota';
CREATE TABLE route_probes (
  id TEXT PRIMARY KEY,
  machine_id TEXT NOT NULL,
  provider_instance_id TEXT NOT NULL,
  model TEXT NOT NULL,
  result TEXT NOT NULL CHECK (result IN ('ok','fail')),
  note TEXT,
  probed_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX route_probes_route ON route_probes (provider_instance_id, model, probed_at);
`;

const V15 = `
ALTER TABLE task_deps ADD COLUMN kind TEXT NOT NULL DEFAULT 'needs'
  CHECK (kind IN ('parent','needs'));
`;

/**
 * v16 is the question inbox: a coordinator's question with its options and the tasks it blocks,
 * and the outbox that carries the board's answers to the thread that asked, one message per send
 * and thread. Each question keeps the machine and T3 environment it was asked on.
 */
const V16 = `
CREATE TABLE coordinator_messages (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id),
  machine_id TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  text TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('pending','sending','sent','failed')),
  error_kind TEXT CHECK (error_kind IS NULL OR error_kind IN ('t3_missing','server_not_running','unreachable','thread_not_found','rejected')),
  reason TEXT,
  delivery TEXT CHECK (delivery IS NULL OR delivery IN ('started','queued')),
  t3_message_id TEXT,
  t3_run_id TEXT,
  tries INTEGER NOT NULL DEFAULT 0 CHECK (tries >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX coordinator_messages_state ON coordinator_messages (state, created_at);
CREATE INDEX coordinator_messages_project ON coordinator_messages (project_id, created_at);
CREATE TABLE questions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id),
  seq INTEGER NOT NULL,
  machine_id TEXT NOT NULL,
  environment_id TEXT,
  thread_id TEXT NOT NULL,
  thread_title TEXT,
  title TEXT NOT NULL,
  context TEXT,
  options TEXT NOT NULL DEFAULT '[]',
  recommended TEXT,
  recommendation_reason TEXT,
  state TEXT NOT NULL CHECK (state IN ('waiting','answered','answered_in_chat','withdrawn')),
  answer_option TEXT,
  answer_text TEXT,
  closed_by TEXT CHECK (closed_by IS NULL OR closed_by IN ('coordinator','worker','reviewer','user','system')),
  close_reason TEXT,
  message_id TEXT REFERENCES coordinator_messages (id),
  asked_at TEXT NOT NULL,
  closed_at TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE (project_id, seq)
);
CREATE INDEX questions_state ON questions (state, project_id, asked_at);
CREATE TABLE question_blocks (
  question_id TEXT NOT NULL REFERENCES questions (id),
  task_id TEXT NOT NULL REFERENCES tasks (id),
  PRIMARY KEY (question_id, task_id)
);
CREATE TABLE question_files (
  id TEXT PRIMARY KEY,
  machine_id TEXT NOT NULL,
  question_id TEXT NOT NULL REFERENCES questions (id),
  kind TEXT NOT NULL CHECK (kind IN ('screenshot','recording','file')),
  theme TEXT CHECK (theme IS NULL OR theme IN ('light','dark')),
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  bytes INTEGER NOT NULL CHECK (bytes >= 0),
  sha256 TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX question_files_question ON question_files (question_id, id);
`;

/**
 * v17 ties each acceptance result to the attempt and commit it was checked on, marks it with the
 * attempt that made it stale, and gives a review its verdict and the commit it reviewed. An
 * existing result takes its time from the check event that wrote it and its attempt from what ran
 * then: a live writer, else the latest succeeded one. Its commit stays unknown and it is not stale.
 */
const V17 = `
ALTER TABLE task_acceptance ADD COLUMN attempt_id TEXT REFERENCES attempts (id);
ALTER TABLE task_acceptance ADD COLUMN commit_sha TEXT;
ALTER TABLE task_acceptance ADD COLUMN checked_at TEXT;
ALTER TABLE task_acceptance ADD COLUMN stale_attempt_id TEXT REFERENCES attempts (id);
ALTER TABLE attempts ADD COLUMN verdict TEXT CHECK (verdict IS NULL OR verdict IN ('accept','changes'));
ALTER TABLE attempts ADD COLUMN reviewed_head TEXT;
UPDATE task_acceptance SET checked_at = (
  SELECT e.created_at FROM task_events e
  WHERE e.task_id = task_acceptance.task_id AND e.kind = 'check'
    AND rtrim(e.note, char(9, 10, 13, 32)) = '#' || task_acceptance.position || ' '
      || task_acceptance.result || COALESCE(': ' || task_acceptance.evidence, '')
  ORDER BY e.id DESC LIMIT 1)
  WHERE result <> 'unverified';
UPDATE task_acceptance SET attempt_id = checked.attempt_id FROM (
  SELECT i.task_id, i.position, a.id AS attempt_id, row_number() OVER (
    PARTITION BY i.task_id, i.position
    ORDER BY a.kind IN ('implementation','integration') DESC,
      CASE WHEN a.ended_at IS NULL OR a.ended_at >= i.checked_at THEN 0
        WHEN a.status = 'succeeded' THEN 1 ELSE 2 END,
      a.seq DESC) AS choice
  FROM task_acceptance i JOIN attempts a ON a.task_id = i.task_id AND a.kind <> 'review'
    AND a.started_at <= i.checked_at) AS checked
  WHERE checked.choice = 1 AND checked.task_id = task_acceptance.task_id
    AND checked.position = task_acceptance.position;
`;

/** Index i holds the migration that brings user_version from i to i + 1. */
export const MIGRATIONS: readonly string[] = [
  V1,
  V2,
  V3,
  V4,
  V5,
  V6,
  V7,
  V8,
  V9,
  V10,
  V11,
  V12,
  V13,
  V14,
  V15,
  V16,
  V17,
];
export const LATEST_VERSION = MIGRATIONS.length;
