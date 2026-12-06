/** The v1 and v2 schema NF inherited from the previous implementation, kept exactly as it was
 * written: a store created then must migrate unchanged here, so these statements are frozen. */
export const V1 = `
CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  machine_id TEXT NOT NULL,
  name TEXT NOT NULL,
  root_path TEXT NOT NULL UNIQUE,
  remote_url TEXT,
  coordinator_environment_id TEXT,
  coordinator_thread_id TEXT,
  coordinator_thread_link TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE tasks (
  id TEXT PRIMARY KEY,
  machine_id TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects (id),
  seq INTEGER NOT NULL,
  key TEXT NOT NULL,
  title TEXT NOT NULL,
  goal TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('proposed','todo','working','review','blocked','done','cancelled')),
  profile TEXT,
  analysis_mode TEXT CHECK (analysis_mode IS NULL OR analysis_mode IN ('review','autonomous')),
  authorization TEXT,
  decision_needed TEXT,
  blocker TEXT,
  evidence TEXT,
  accepted_first_pass INTEGER CHECK (accepted_first_pass IS NULL OR accepted_first_pass IN (0,1)),
  human_interventions INTEGER NOT NULL DEFAULT 0 CHECK (human_interventions >= 0),
  source TEXT,
  design_ref TEXT,
  superseded_by TEXT REFERENCES tasks (id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (project_id, key),
  UNIQUE (project_id, seq)
);
CREATE INDEX tasks_project_status ON tasks (project_id, status);

CREATE TABLE task_acceptance (
  task_id TEXT NOT NULL REFERENCES tasks (id),
  position INTEGER NOT NULL CHECK (position >= 1),
  text TEXT NOT NULL,
  result TEXT NOT NULL DEFAULT 'unverified' CHECK (result IN ('pass','fail','unverified')),
  evidence TEXT,
  PRIMARY KEY (task_id, position)
);

CREATE TABLE task_deps (
  task_id TEXT NOT NULL REFERENCES tasks (id),
  depends_on_task_id TEXT NOT NULL REFERENCES tasks (id),
  PRIMARY KEY (task_id, depends_on_task_id),
  CHECK (task_id <> depends_on_task_id)
);
CREATE INDEX task_deps_reverse ON task_deps (depends_on_task_id);

CREATE TABLE attempts (
  id TEXT PRIMARY KEY,
  machine_id TEXT NOT NULL,
  task_id TEXT NOT NULL REFERENCES tasks (id),
  seq INTEGER NOT NULL,
  key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('implementation','integration','research','design','review')),
  status TEXT NOT NULL CHECK (status IN ('dispatching','active','succeeded','failed','cancelled','superseded','unknown')),
  mechanism TEXT NOT NULL CHECK (mechanism IN ('delegate_task','t3_thread_launch','thread_send_reuse','fork')),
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
  repair_of TEXT REFERENCES attempts (id),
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
  UNIQUE (task_id, seq),
  UNIQUE (task_id, key)
);
CREATE INDEX attempts_task_status ON attempts (task_id, status);
CREATE UNIQUE INDEX attempts_one_live_writer ON attempts (task_id)
  WHERE status IN ('dispatching','active','unknown') AND kind IN ('implementation','integration');
CREATE UNIQUE INDEX attempts_client_request ON attempts (task_id, client_request_id)
  WHERE client_request_id IS NOT NULL;

CREATE TABLE attempt_commits (
  attempt_id TEXT NOT NULL REFERENCES attempts (id),
  position INTEGER NOT NULL,
  sha TEXT NOT NULL,
  PRIMARY KEY (attempt_id, sha)
);

CREATE TABLE attempt_checks (
  attempt_id TEXT NOT NULL REFERENCES attempts (id),
  position INTEGER NOT NULL,
  command TEXT NOT NULL,
  result TEXT NOT NULL CHECK (result IN ('pass','fail','not_run')),
  detail TEXT,
  PRIMARY KEY (attempt_id, position)
);

CREATE TABLE attempt_reports (
  id TEXT PRIMARY KEY,
  machine_id TEXT NOT NULL,
  attempt_id TEXT NOT NULL REFERENCES attempts (id),
  kind TEXT NOT NULL CHECK (kind IN ('checkpoint','result')),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX attempt_reports_attempt ON attempt_reports (attempt_id, id);
CREATE TRIGGER attempt_reports_no_update BEFORE UPDATE ON attempt_reports
BEGIN SELECT RAISE(ABORT, 'attempt_reports is append-only'); END;
CREATE TRIGGER attempt_reports_no_delete BEFORE DELETE ON attempt_reports
BEGIN SELECT RAISE(ABORT, 'attempt_reports is append-only'); END;

CREATE TABLE task_events (
  id TEXT PRIMARY KEY,
  machine_id TEXT NOT NULL,
  task_id TEXT NOT NULL REFERENCES tasks (id),
  attempt_id TEXT REFERENCES attempts (id),
  kind TEXT NOT NULL,
  actor_role TEXT NOT NULL CHECK (actor_role IN ('coordinator','worker','reviewer','user','system')),
  from_status TEXT,
  to_status TEXT,
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX task_events_task ON task_events (task_id, id);
CREATE TRIGGER task_events_no_update BEFORE UPDATE ON task_events
BEGIN SELECT RAISE(ABORT, 'task_events is append-only'); END;
CREATE TRIGGER task_events_no_delete BEFORE DELETE ON task_events
BEGIN SELECT RAISE(ABORT, 'task_events is append-only'); END;
`;

export const V2 = `
CREATE TABLE usage_events (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL CHECK (source IN ('t3','pi')),
  source_key TEXT NOT NULL UNIQUE,
  machine_id TEXT NOT NULL,
  t3_thread_id TEXT,
  native_session_id TEXT,
  run_id TEXT,
  turn_id TEXT,
  provider TEXT,
  model TEXT,
  ts TEXT NOT NULL,
  input_tokens INTEGER,
  output_tokens INTEGER,
  cache_read_tokens INTEGER,
  cache_write_tokens INTEGER,
  reasoning_tokens INTEGER,
  usage_status TEXT NOT NULL CHECK (usage_status IN ('complete','partial','unavailable')),
  is_subagent INTEGER NOT NULL DEFAULT 0 CHECK (is_subagent IN (0,1)),
  cost_usd REAL,
  cost_quality TEXT NOT NULL CHECK (cost_quality IN ('reported','estimated','unknown')),
  price_source TEXT,
  price_date TEXT,
  attempt_id TEXT REFERENCES attempts (id),
  bucket TEXT NOT NULL CHECK (bucket IN ('attempt','coordination','unattributed')),
  created_at TEXT NOT NULL
);
CREATE INDEX usage_events_ts ON usage_events (ts);
CREATE INDEX usage_events_attempt ON usage_events (attempt_id);
CREATE INDEX usage_events_thread_ts ON usage_events (t3_thread_id, ts);
CREATE INDEX usage_events_bucket ON usage_events (bucket);

CREATE TABLE sync_state (
  source TEXT PRIMARY KEY CHECK (source IN ('t3','pi')),
  cursor TEXT,
  last_run_at TEXT NOT NULL,
  last_status TEXT NOT NULL CHECK (last_status IN ('ok','partial','failed')),
  last_error TEXT,
  inserted INTEGER NOT NULL DEFAULT 0,
  updated INTEGER NOT NULL DEFAULT 0,
  skipped INTEGER NOT NULL DEFAULT 0
);
`;
