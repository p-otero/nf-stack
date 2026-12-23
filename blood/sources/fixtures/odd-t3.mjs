import { DatabaseSync } from "node:sqlite";

const TABLES = {
  projection_projects: ["workspace_root", "deleted_at"],
  orchestration_v2_projection_threads: ["thread_id", "title", "created_at", "deleted_at", "archived_at"],
  orchestration_v2_projection_runs: ["run_id", "thread_id", "ordinal", "status", "requested_at", "completed_at"],
  orchestration_v2_projection_nodes: ["node_id", "thread_id", "run_id"],
  orchestration_v2_projection_turn_items: ["turn_item_id", "thread_id", "run_id", "type", "updated_at", "payload_json"],
  orchestration_v2_projection_provider_turns: ["provider_turn_id", "thread_id", "provider_thread_id", "node_id", "run_attempt_id", "status", "started_at", "completed_at", "payload_json"],
  orchestration_v2_projection_messages: ["message_id", "thread_id", "run_id", "role", "created_at", "updated_at", "payload_json"],
  orchestration_v2_projection_runtime_requests: ["runtime_request_id", "thread_id", "node_id", "kind", "status", "created_at", "resolved_at"],
  orchestration_v2_projection_subagents: ["subagent_id", "thread_id", "run_id", "provider", "child_thread_id", "origin", "started_at", "completed_at", "payload_json"],
  orchestration_v2_projection_provider_threads: ["provider_thread_id", "thread_id", "provider", "provider_instance_id", "payload_json"],
  orchestration_v2_projection_run_attempts: ["attempt_id", "run_id"],
};

/** The same numbers for the same seed. */
export const random = (seed) => {
  let state = seed;
  return (below) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff;
    return Math.floor((state / 0x80000000) * below);
  };
};

const ODD = [null, "", "  ", 7, 1.5, new Uint8Array([1, 2, 255]), "ñ 🚀", " padded ", -3];
const ODD_TIMES = [null, "", "soon", 1_700_000_000, "2026-01-02", "2026-01-02T03:04:05+02:00", "2026-13-40T00:00:00Z", "2026-01-02T03:04:05.123456Z", " 2026-01-02T03:04:05Z "];

/** A T3 database where every column holds, now and then, something T3 would never write there. */
export function oddState(file, { seed = 1, rows = 300, without = [], strange = 8 } = {}) {
  const next = random(seed);
  const pick = (list) => list[next(list.length)];
  const odd = (value, list = ODD) => (next(100) < strange ? pick(list) : value);
  const time = () => odd(new Date(Date.UTC(2026, 0, 1) + next(5_000_000) * 1000).toISOString(), ODD_TIMES);
  const id = (kind, count) => `${kind}-${next(count)}`;
  const json = (value) => (next(100) < strange ? pick(["", "{", "[]", "null", "3", '"x"', null, 5, '{"a":1}{', "\uFEFF{}", '{"model":"a","model":"b"}']) : JSON.stringify(value));
  const count = () => pick([0, 1, 200, 1000, 12_345, 1_234_567, 10.9, -1, null, "5", undefined, 1e15, true]);
  const usage = () => ({
    inputTokens: pick([1000, 50_000, count()]), outputTokens: pick([100, 9000, count()]), cachedInputTokens: count(), cacheCreationTokens: count(), reasoningTokens: count(),
    usageStatus: pick(["complete", "partial", "unavailable", "other", 3, undefined]), localCommand: pick([undefined, undefined, undefined, false, true, "true"]),
    models: pick([undefined, [], ["model-b"], [3], "model-a", [" model-a "]]), otherUsage: pick([undefined, null, [], { inputTokens: count(), outputTokens: count() }, {}]),
  });
  const thread = () => odd(id("thread", 40));
  const run = () => odd(id("run", 120));
  const request = () => pick(["key-1", "key-2", "key 3/ñ", "", "key-%", `key-${next(9)}`]);
  const delegated = () => pick([`thread:delegated-task:${encodeURIComponent(`command:x:delegate-task:${request()}`)}`, "thread:delegated-task:%E0%A4%A:delegate-task:x", `other:${encodeURIComponent(`:delegate-task:${request()}`)}`, id("thread", 40)]);
  const cells = {
    projection_projects: () => [odd(`C:\\work\\${next(50)}`), pick([null, null, "2026-01-01", "", 0])],
    orchestration_v2_projection_threads: (n) => [odd(n < 40 ? `thread-${n}` : `${delegated()}${next(3) === 0 ? "" : `-${n}`}`), odd(` Title ${n} `), time(), pick([null, null, null, time()]), pick([null, null, time()])],
    orchestration_v2_projection_runs: (n) => [odd(`run-${n}`), thread(), odd(next(5), [null, "", 7, -3, "x"]), odd(pick(["running", "completed", "failed"])), time(), time()],
    orchestration_v2_projection_nodes: (n) => [odd(`node-${n}`), thread(), run()],
    orchestration_v2_projection_turn_items: (n) => [`item-${n}`, thread(), run(), pick(["error", "error", "text"]), time(), json({ failure: pick([undefined, 3, { class: pick([" quota ", "", 4]), message: pick(["usage limit", null, " ñ "]) }]) })],
    orchestration_v2_projection_provider_turns: (n) => [odd(`turn-${n}`), thread(), odd(id("provider-thread", 60)), odd(id("node", 300)), odd(id("attempt", 90)), "completed", time(), time(), json({ model: pick(["model-a", "acme/model-b", "model-c[1m]", "unknown", "", 3, undefined]), nativeTurnRef: pick([undefined, 3, { nativeId: `native-${n}` }, { nativeId: " " }]), turnTokenUsage: pick([usage(), usage(), usage(), undefined, 5, []]) })],
    orchestration_v2_projection_messages: (n) => [odd(pick([`message-${n}`, `message:mcp:1:thread-send:${encodeURIComponent(request())}${next(4) === 0 ? "" : `:thread-send:key-${n % 9}`}`, `m:thread-send:%zz${n}`])), thread(), run(), pick(["user", "user", "assistant"]), time(), time(), json({ text: pick(["hello", "a\nb ñ", 3, undefined]) })],
    orchestration_v2_projection_runtime_requests: (n) => [odd(`request-${n}`), thread(), odd(id("node", 300)), odd(pick(["user_input", "approval"])), "pending", time(), pick([null, null, "2026-01-01T00:00:00Z"])],
    orchestration_v2_projection_subagents: (n) => [odd(`sub-${n}`), thread(), run(), odd("pi"), odd(pick([delegated(), id("thread", 40)])), odd(pick(["app_owned", "provider_native", "other"])), time(), time(), json({ model: pick(["model-a", " ", 5]), prompt: pick(["do\nthis", " ", 5, undefined]) })],
    orchestration_v2_projection_provider_threads: (n) => [odd(`provider-thread-${n}`), thread(), odd(pick(["pi", "Pi", "claude", "codex"])), "x", json({ nativeThreadRef: pick([undefined, 3, { nativeId: pick([`C:\\s\\File-${next(20)}.jsonl`, `/s/file-${next(20)}.jsonl`, "s/", "", 4]) }]) })],
    orchestration_v2_projection_run_attempts: (n) => [odd(`attempt-${n}`), run()],
  };
  const db = new DatabaseSync(file);
  db.exec("BEGIN");
  for (const [table, columns] of Object.entries(TABLES)) {
    if (without.some((name) => table.endsWith(name))) continue;
    db.exec(`CREATE TABLE ${table} (${columns.join(", ")})`);
    const insert = db.prepare(`INSERT INTO ${table} VALUES (${columns.map(() => "?").join(",")})`);
    for (let n = 0; n < rows; n += 1) insert.run(...cells[table](n));
  }
  db.exec("COMMIT");
  db.close();
  return file;
}

/** Pi sessions with forks, loops, replayed entries and lines Pi would never write. */
export function oddSessions(folder, write, seed = 1) {
  const next = random(seed);
  const pick = (list) => list[next(list.length)];
  const count = () => pick([0, 5, 1200, 88_000, 3.7, -2, null, "4", undefined]);
  const names = Array.from({ length: 24 }, (_, n) => `${pick(["proj", "Proj ñ", "proj/deep"])}/${pick(["File", "file", "_x", "Ángel"])}-${n}.jsonl`);
  for (const [n, name] of names.entries()) {
    const parent = pick([undefined, undefined, `${folder}/${pick(names)}`, `${folder}/${pick(names)}`.replaceAll("/", "\\").toUpperCase(), "gone.jsonl", 5]);
    const lines = [JSON.stringify({ type: "session", id: pick([`session-${n}`, `session-${n}`, " ", undefined]), parentSession: parent, cwd: "x" })];
    for (let at = 0; at < 40; at += 1) {
      const usage = { input: count(), output: count(), cacheRead: count(), cacheWrite: count(), reasoning: count(), cost: pick([undefined, 3, { total: pick([0, 0.0123, -1, "1", null, 1e-9]) }]) };
      const entry = {
        type: pick(["message", "message", "message", "note"]), id: pick([`entry-${next(300)}`, undefined, " "]), timestamp: pick(["2026-01-03T10:00:00Z", `2026-01-0${1 + next(9)}T10:00:00.5Z`, "soon", undefined, 5]),
        message: pick([{ role: "user" }, 5, ...Array.from({ length: 6 }, () => ({ role: "assistant", provider: pick(["acme", ""]), model: pick(["model-a", "acme/model-b", "x", undefined]), responseId: pick([undefined, undefined, `response-${next(200)}`, ""]), usage: pick([usage, usage, usage, undefined, []]) }))]),
      };
      lines.push(pick([...Array.from({ length: 12 }, () => JSON.stringify(entry)), "", "   ", "{", "5", "[1]", "null", "\uFEFF{}", "\u00a0"]));
    }
    write(`${folder}/${name}`, lines.join(pick(["\n", "\n", "\r\n"])));
  }
  write(`${folder}/empty.jsonl`, "");
  write(`${folder}/long.jsonl`, `${JSON.stringify({ id: "long", pad: "x".repeat(70_000) })}\n`);
  write(`${folder}/folder.jsonl/inner.jsonl`, `${JSON.stringify({ id: "inner" })}\n${JSON.stringify({ type: "message", id: "e", timestamp: "2026-01-01", message: { role: "assistant" } })}`);
  write(`${folder}/note.txt`, "{");
}

