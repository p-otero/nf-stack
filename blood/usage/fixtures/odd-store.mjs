import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { random } from "../../sources/fixtures/odd-t3.mjs";

export const MODELS = ["model-a", "acme/model-b", "model-b", "pi/acme/model-b", "model-c[1m]", "unknown", "MODEL-a", "zai/glm-5.3", "ñ/model-é", "10", "9"];
export const PROVIDERS = ["pi", "codex", "claudeAgent"];
const PROFILES = [null, null, "bounded", "review", "Bounded", "lookup", "ñame", "10", "9"];
const RULES = ["always_when.kinds", "always_when.paths", "never_when.diff_lines_under", "default", "retired_rule", "Another rule"];

const START = Date.UTC(2026, 0, 1);

/** Fills a migrated store with rows nf could have written, and with some it reads but would not write. */
export function fillStore(file, { seed = 1, tasks = 60, events = 1500, spawns = 160, blocks = 40 } = {}) {
  const next = random(seed);
  const pick = (list) => list[next(list.length)];
  const chance = (percent) => next(100) < percent;
  const db = new DatabaseSync(file);
  db.exec("PRAGMA foreign_keys = ON; BEGIN");
  const insert = (table, row, or = "") => {
    const names = Object.keys(row);
    return db.prepare(`INSERT ${or} INTO ${table} (${names.join(",")}) VALUES (${names.map(() => "?").join(",")})`).run(...Object.values(row)).changes;
  };
  const time = (from = 0, span = 5_000_000) => new Date(START + (from + next(span)) * 1000).toISOString();
  const thread = () => `thread-${next(40)}`;
  const projects = [["p1", "Demo", "T", "thread-0"], ["p2", "other ñ", "OT", null], ["p3", "empty", "E", null]];
  for (const [id, name, prefix, coordinator] of projects)
    insert("projects", { id, machine_id: "m", name, root_path: `C:/work/${id}`, coordinator_thread_id: coordinator, created_at: time(), prefix });
  for (const [project_id, thread_id] of [["p1", "thread-1"], ["p1", "thread-2"], ["p2", "thread-3"]])
    insert("coordinator_threads", { project_id, thread_id, created_at: time() });

  const attempts = [];
  for (let n = 0; n < tasks; n += 1) {
    const project = n % 3 === 0 ? "p2" : "p1";
    const id = `task-${String(n).padStart(4, "0")}`;
    const key = `${project === "p1" ? "T" : "OT"}-${String(n).padStart(3, "0")}`;
    const status = pick(["done", "done", "done", "todo", "working", "review", "blocked", "cancelled"]);
    insert("tasks", {
      id, machine_id: "m", project_id: project, seq: n + 1, key, title: `Title ${n} ${pick(["ñ", "·", "🚀", ""])}`, goal: "g", status, profile: pick(PROFILES),
      accepted_first_pass: status === "done" ? pick([1, 1, 0, null]) : pick([null, null, null, 0]), human_interventions: next(4),
      strategy: pick([null, "direct", "plan", "cheap", "review", "auto"]), created_at: time(), updated_at: time(),
    });
    const count = next(6);
    let previous = null;
    for (let seq = 1; seq <= count; seq += 1) {
      const from = next(4_000_000);
      const attempt = {
        id: `attempt-${n}-${seq}`, machine_id: "m", task_id: id, seq, key: `${key}-A${seq}`, kind: pick(["implementation", "research", "review", "design"]),
        status: seq === count && chance(20) ? "active" : pick(["succeeded", "failed", "failed", "cancelled"]), mechanism: pick(["delegate_task", "fork", "direct", "thread_send_reuse"]),
        environment_id: pick([null, "local", "vps"]), thread_link: pick([null, "t3-thread://v2/vps/thread-1", "t3-thread://v2/a%20b/thread-2", "https://example.test/x", "t3-thread://v2/%zz/thread-2"]), thread_id: pick([null, thread(), thread(), thread(), thread()]), provider_instance_id: pick([null, ...PROVIDERS, ...PROVIDERS]), model: pick([null, ...MODELS]),
        executed_model: pick([null, null, ...MODELS]), profile: pick(PROFILES), context_mode: pick(["fresh", "fresh", "fork", "reuse", "compact"]),
        fallbacks: pick(["[]", "[]", "[]", "{", "3", "null", '[{"agent":{"provider":"pi","model":"model-a"},"reason":"x"},{"agent":{"provider":"pi"}},7]', '[{"agent":{"provider":"codex","model":"model-b","effort":{"name":"t","value":3}}}]', '[{"agent":{"provider":"codex","model":"acme/model-b","effort":{"name":"t","value":"x"},"label":"l","environment":"e"}}]']),
        repair_of: previous !== null && chance(35) ? previous : null, started_at: pick([time(from, 1), time(from, 1), time(from, 1), "soon"]), ended_at: null, updated_at: time(),
        coordinator_model: pick([null, null, "model-a", "acme/model-b", "Ángel", "zeta"]), coordinator_thread_id: pick([null, "thread-0", "thread-1", "thread-3"]),
        failure_class: null, failure_detail: null,
      };
      if (attempt.status !== "active") attempt.ended_at = pick([time(from, 200_000), time(from, 200_000), time(from, 200_000), time(from, 200_000), "later", time(0, 1)]);
      if (insert("attempts", attempt, "OR IGNORE") === 0) continue;
      attempts.push(attempt);
      previous = attempt.id;
    }
    let event = 0;
    const note = (kind, text, to = null, created_at = time()) => insert("task_events", { id: `event-${String(n).padStart(4, "0")}-${event++}`, machine_id: "m", task_id: id, kind, actor_role: "system", to_status: to, note: text, created_at });
    if (status === "done" || chance(10)) note("status", null, "done");
    if (chance(20)) note("status", null, "done");
    const decision = () => JSON.stringify({ review: chance(50), rule: pick(RULES), reason: "r", diff_lines: next(300), touched_note_paths: [], ...(chance(20) ? { base: null, head: "abc" } : {}), ...(chance(20) ? { module_collisions: [{ module: "m", paths: ["a"] }] } : {}) });
    for (let times = next(3); times > 0; times -= 1) note("review_decision", pick([decision(), decision(), decision(), decision(), "{", "null", null, '{"review":true}', decision().replace('"diff_lines":', '"diff_lines":0.5,"x":'), decision().replace("true", "1")]));
  }

  const ids = attempts.map((attempt) => attempt.id);
  const count = () => pick([null, null, 0, 1, 200, 5321, 12_345, 1_234_567]);
  const cost = () => pick([null, null, 0, 0.1, 0.2, 0.3, 1e-9, 0.123456789012345, next(1_000_000) / 700_001, next(1_000_000) / 333_667, 1234.5678]);
  for (let n = 0; n < events; n += 1) {
    const bucket = pick(["attempt", "attempt", "attempt", "coordination", "unattributed"]);
    const parent = bucket !== "attempt" && chance(40);
    insert("usage_events", {
      id: `usage-${String(n).padStart(6, "0")}`, source: pick(["t3", "pi"]), source_key: `${chance(8) ? "t3:sub:" : "old:"}${n}`, machine_id: "m", t3_thread_id: bucket === "coordination" ? pick(["thread-0", "thread-1", "thread-2", "thread-3", "thread-9"]) : pick([null, thread()]),
      model: pick([null, ...MODELS]), ts: time(), input_tokens: count(), output_tokens: count(), cache_read_tokens: count(), cache_write_tokens: count(), reasoning_tokens: count(),
      usage_status: "complete", is_subagent: next(2), cost_usd: cost(), cost_quality: pick(["reported", "reported", "estimated", "unknown"]), price_source: pick([null, "pi", "litellm", "openrouter", "manual"]),
      attempt_id: bucket === "attempt" ? pick(ids) : null, parent_attempt_id: parent ? pick(ids) : null, bucket, created_at: time(),
    });
  }
  for (let n = 0; n < spawns; n += 1)
    insert("subagent_spawns", {
      id: `spawn-${n}`, source_key: `old:spawn:${n}`, parent_t3_thread_id: thread(), child_t3_thread_id: pick([null, thread()]), provider: "pi", model: pick([null, ...MODELS]), kind: pick(["app_owned", "app_owned", "native"]),
      started_at: time(), ended_at: pick([null, time()]), attempt_id: pick([null, pick(ids), pick(ids)]), created_at: time(),
    });
  // A project whose work and coordination have different price layers, and one that spent exactly nothing.
  for (const [project, prefix, worker, coordinator] of [["p4", "FO", [0.25, "manual", 10], [0.5, "pi", 3]], ["p5", "FI", [0, "openrouter", 0], [0, "pi", 0]]]) {
    insert("projects", { id: project, machine_id: "m", name: project, root_path: `C:/work/${project}`, coordinator_thread_id: `lead-${project}`, created_at: time(), prefix });
    const task = { id: `task-${project}`, machine_id: "m", project_id: project, seq: 1, key: `${prefix}-001`, title: "t", goal: "g", status: "done", accepted_first_pass: 1, created_at: time(), updated_at: time() };
    insert("tasks", task);
    insert("attempts", { id: `attempt-${project}`, machine_id: "m", task_id: task.id, seq: 1, key: `${task.key}-A1`, kind: "implementation", status: "succeeded", mechanism: "fork", coordinator_model: "model-a", started_at: time(0, 1000), ended_at: time(1000, 1000), updated_at: time() });
    for (const [name, [amount, source, tokens], owner] of [["work", worker, { attempt_id: `attempt-${project}`, bucket: "attempt" }], ["lead", coordinator, { t3_thread_id: `lead-${project}`, bucket: "coordination" }]])
      insert("usage_events", { id: `${name}-${project}`, source: "t3", source_key: `old:${name}:${project}`, machine_id: "m", model: "model-a", ts: time(), input_tokens: tokens, output_tokens: tokens, cache_read_tokens: tokens, usage_status: "complete", is_subagent: 0, cost_usd: amount, cost_quality: "reported", price_source: source, created_at: time(), ...owner });
  }
  // Two kinds of spawn of one model under one attempt, each with a child that spent something.
  for (let n = 0; n < 20; n += 1) {
    const [parent, model] = [pick(ids), pick(MODELS)];
    for (const kind of ["app_owned", "native"]) {
      const child = `child-${n}-${kind}`;
      insert("subagent_spawns", { id: `twin-${n}-${kind}`, source_key: `old:twin:${n}:${kind}`, parent_t3_thread_id: "thread-20", child_t3_thread_id: child, provider: "pi", model, kind, started_at: time(), ended_at: null, attempt_id: parent, created_at: time() });
      for (let times = 1 + next(3); times > 0; times -= 1)
        insert("usage_events", { id: `twin-${n}-${kind}-${times}`, source: "t3", source_key: `old:twin:${n}:${kind}:${times}`, machine_id: "m", t3_thread_id: child, model, ts: time(), input_tokens: count(), output_tokens: count(), usage_status: "complete", is_subagent: 1, cost_usd: cost(), cost_quality: "estimated", parent_attempt_id: parent, bucket: "unattributed", created_at: time() });
    }
  }
  for (let n = 0; n < blocks; n += 1) {
    const blocked = next(4_000_000);
    const end = pick([null, time(blocked, 900_000), time(blocked, 900_000), time(blocked, 900_000), time(blocked, 90_000), "2026-02-10 12:00", "someday"]);
    insert("route_blocks", { id: `block-${String(n).padStart(3, "0")}`, machine_id: "m", provider_instance_id: pick(PROVIDERS), model: pick(MODELS), reason: pick(["quota", "quota", "auth", "other"]), source: pick(["manual", "auto", "auto"]), attempt_id: pick([null, pick(ids)]), reset_at: end, ends_at: end, evidence: pick([null, "seen"]), blocked_at: pick([time(blocked, 1), time(blocked, 1), "then"]), updated_at: time(), probe_after: pick([null, time()]) });
  }
  db.exec("COMMIT");
  db.close();
  return attempts;
}

/** Rates in LiteLLM's form, some of them incomplete. */
export const RATES = {
  "model-a": { input_cost_per_token: 0.000003, output_cost_per_token: 0.000015, cache_read_input_token_cost: 3e-7, cache_creation_input_token_cost: 0.00000375 },
  "model-b": { input_cost_per_token: 0.0000011, output_cost_per_token: 0.0000033, cache_read_input_token_cost: 1.7e-7 },
  "acme/model-b": { input_cost_per_token: 0.0000012, output_cost_per_token: 0.0000034 },
  "model-c": { input_cost_per_token: 0.000005, output_cost_per_token: 0.000025, cache_read_input_token_cost: 0 },
  "glm-5.3": { output_cost_per_token: 0.000001 },
};

export const folderOf = (...parts) => {
  const folder = join(...parts);
  mkdirSync(folder, { recursive: true });
  return folder;
};
