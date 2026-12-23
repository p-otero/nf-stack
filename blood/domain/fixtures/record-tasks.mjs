// Writes the tests of ids, keys, validate, acceptance and transitions from the TS answers.
// Run from the repository root: node --no-warnings blood/domain/fixtures/record-tasks.mjs
import crypto from "node:crypto";
import { syncBuiltinESMExports } from "node:module";
import { coreImport, domainImport, list, lit, opt, read, refusal, settle, shown, suite, variant } from "./blood-test.mjs";

const bytes = [0, 1, 2, 250, 251, 252, 253, 254, 255, 255];
crypto.randomBytes = () => Buffer.from(bytes);
syncBuiltinESMExports();
const { ulid, isUlid } = await domainImport("ids.ts");
const keys = await domainImport("keys.ts");
const validate = await domainImport("validate.ts");
const acceptance = await domainImport("acceptance.ts");
const transitions = await domainImport("transitions.ts");
const contracts = await coreImport("@nf/contracts");

const ids = suite("ids");
const times = [0, 1, 1, 1_766_000_000_000, 1_766_000_000_000, 1_766_000_000_000, 1_765_999_999_999, 1_766_000_000_001, 281_474_976_710_655];
ids.test("ulids match the TS ones, also inside one millisecond", [
  [`ulids(${list(times, String)}, ${list(bytes, String)})`, times.map((ms) => ulid(ms)).join(" ")],
]);
const candidates = ["01JFGH5T7Z0000000000000000", "01JFGH5T7Z000000000000000", "01jfgh5t7z0000000000000000", "01JFGH5T7I0000000000000000", "01JFGH5T7Z00000000000000000", "", "01JFGH5T7ZÑ00000000000000"];
ids.test("a ulid is 26 Crockford characters", candidates.map((s) => [`"\${is_ulid(${lit(s)})}"`, isUlid(s)]));
ids.write();

const k = suite("keys");
k.test("task and attempt keys print like the TS", [
  ...[["NF", 1], ["NF", 18], ["T", 999], ["OXR", 1000], ["A", 123456]].map(([p, n]) => [`format_task_key(${lit(p)}, ${n})`, keys.formatTaskKey(p, n)]),
  [`format_attempt_key("NF-018", 2)`, keys.formatAttemptKey("NF-018", 2)],
]);
const taskInputs = ["NF-018", "nf-18", " NF-7 ", "t-18", "T18", "T-", "t", "18", "NF18", "OXR-1", "NF-1A", "NF--1", "T-0018", "", "NF-", "-1", "nf-018-A1", "TT-1", "\u00a0NF-3\u00a0", "NF-1\n", "T-001-A1"];
k.test("task keys normalize or are refused like the TS", taskInputs.flatMap((s) => ["NF", "T", "TT"].map((p) => [refusal(`normalize_task_key(${lit(p)}, ${lit(s)})?`), settle(keys.normalizeTaskKey(p, s))])));
const seqs = ["NF-018", "T-1", "nf-3", "NF-018-A1", "NF018", "", "ABCDEFGHI-1", "ABCDEFGH-1", "Ñ-1"];
k.test("the number of a task key", seqs.map((s) => [`shown_number(task_seq(${lit(s)}))`, shown(keys.taskSeq(s))]));
const attemptInputs = ["NF-018-A2", "nf-018-a2", " T-001-A10 ", "-A1", "NF-018-A", "NF-018A1", "x-A1-A2", "", "NF-018-A2x", "a b-A3", "NF\n-A3"];
k.test("attempt keys split or are refused like the TS", attemptInputs.map((s) => [`split_text(${lit(s)})`, settle(keys.splitAttemptKey(s), (x) => `${x.taskRef}|${x.seq}`)]));
k.test("the number of an attempt key", attemptInputs.map((s) => [`shown_number(attempt_seq(${lit(s)}))`, shown(keys.attemptSeq(s))]));
const prefixes = ["stack", "NF", " nf ", "", "not a prefix", "ABCDEFGH", "ABCDEFGHI", "a1", "ñu", "ß", "a-b"];
k.test("prefixes normalize or are refused like the TS", prefixes.map((s) => [refusal(`normalize_prefix(${lit(s)})?`), settle(keys.normalizePrefix(s))]));
const names = ["nf-stack", "oxlint-rules", "demo", "t3-code", "oxlintRules", "eskais", "---", "", "x", "a b c d", "myHTTPServer", "Ñandú app", "nf2Stack", "one two three four five six seven", "web_app.v2", "ABC", "aB"];
k.test("names give the documented prefix", names.map((s) => [`derive_project_prefix(${lit(s)})`, keys.deriveProjectPrefix(s)]));
const taken = (name) => {
  const out = [];
  const used = new Set();
  for (let i = 0; i < 14; i++) {
    const prefix = keys.uniqueProjectPrefix(name, used);
    used.add(prefix);
    out.push(prefix);
  }
  return out.join(" ");
};
k.test("a taken prefix grows, then takes a number", names.map((s) => [`fourteen_prefixes(${lit(s)})`, taken(s)]));
k.write();

const v = suite("validate");
const kinds = [undefined, "design", "implementation", "Design", "", "x"];
v.test("task kinds read or are refused like the TS", kinds.map((s) => [refusal(`task_kind(${opt(s)})?.text()`), settle(validate.taskKind(s))]));
v.test("a value outside its list is refused by name", [undefined, "todo", "nope"].map((s) => [refusal(`one_of<nf.contracts.TaskStatus>("status", ${opt(s)})?.text()`), settle(validate.oneOf("status", s, contracts.TASK_STATUSES))]));
const threads = ["thread:delegated-task:command%3Amcp", "thread:a_b-1", "", "a b", "a\n", "ñ", "a.b"];
v.test("thread ids", threads.map((s) => [`"\${is_t3_thread_id(${lit(s)})}"`, validate.T3_THREAD_ID.test(s)]));
const texts = [undefined, "", "  ", " a ", "\u00a0\ufeffx y\n"];
v.test("required and optional text", texts.flatMap((s) => [
  [refusal(`text("title", ${opt(s)})?`), settle(validate.text("title", s))],
  [`shown(opt_text(${opt(s)}))`, shown(validate.optText(s))],
]));
const values = [null, 1, 1.5, "a", "", true, [], {}, { b: [1, null], a: "ñ" }, "null"];
v.test("stored JSON is written and read like the TS", [
  ...values.map((x) => [`shown(to_json(read<std.json.Value>(${lit(JSON.stringify(x))})))`, shown(validate.toJson(x))]),
  ...[null, "", "not json", "{", "1.0", '{"a":1.50}', '"x"', "null"].map((x) => [`nf.contracts.encode(from_json(${opt(x)}))`, JSON.stringify(validate.fromJson(x))]),
]);
v.write();

const item = (position, text, result, extra = {}) => ({ position, text, result, evidence: null, ...extra });
const items = [
  item(1, "it builds", "pass", { attempt: "NF-001-A1" }),
  item(2, "it ships", "unverified"),
  item(3, "it's \"fast\"", "fail"),
  item(4, "old", "pass", { attempt: "NF-001-A1", stale_since: "NF-001-A2" }),
  item(5, "older", "fail", { stale_since: "NF-001-A3" }),
];
const ITEM = "nf.contracts.AcceptanceItem";
const a = suite("acceptance");
a.test("one acceptance item reads like the TS", items.flatMap((it) => {
  const one = read(ITEM, it);
  return [
    [`"\${is_stale_result(${one})} \${is_passing(${one})} \${needs_check(${one})}"`, `${acceptance.isStaleResult(it)} ${acceptance.isPassing(it)} ${acceptance.needsCheck(it)}`],
    [`stale_origin(${one})`, acceptance.staleOrigin(it)],
    [`result_ref(${one})`, acceptance.resultRef(it)],
    [`unmet_ref("NF-001", ${one})`, acceptance.unmetRef("NF-001", it)],
  ];
}));
a.test("pending acceptance names every item", [items, items.slice(0, 3), items.slice(3), []].flatMap((group) => [
  [`acceptance_refs(${read(`Vec<${ITEM}>`, group)})`, acceptance.acceptanceRefs(group)],
  [`pending_acceptance_text(${read(`Vec<${ITEM}>`, group)})`, acceptance.pendingAcceptanceText(group)],
]));
a.write();

const t = suite("transitions");
const statuses = Object.values(contracts.TASK_STATUS);
t.test("legal moves match the task contract", statuses.map((from) => [
  `moves(${variant(from)})`,
  statuses.map((to) => `${to}:${transitions.isLegalTransition(from, to, false)}/${transitions.isLegalTransition(from, to, true)}`).join(" "),
]));
const child = (key, status, kind, parentEdges = kind === "parent" ? 1 : 0) => ({ key, status, kind, parent_edges: parentEdges });
const childText = (c) => `ChildTaskRef { key: ${lit(c.key)}, status: ${variant(c.status)}, kind: ${variant(c.kind)}, parent_edges: ${c.parent_edges} }`;
const families = [
  [],
  [child("NF-002", "todo", "needs")],
  [child("NF-002", "done", "parent"), child("NF-003", "cancelled", "parent"), child("NF-004", "working", "needs")],
  [child("NF-002", "cancelled", "parent"), child("NF-003", "cancelled", "parent")],
  [child("NF-002", "working", "parent", 2), child("NF-003", "todo", "parent", 3), child("NF-002", "working", "parent", 2)],
];
const keyList = (children) => children.map((c) => c.key).join(" ");
t.test("the children that gate an acceptance", families.flatMap((family) => [
  ...statuses.map((status) => [`child_keys(children_gating_accept(${variant(status)}, ${list(family, childText)}))`, keyList(transitions.childrenGatingAccept(status, family))]),
  [`child_keys(unfinished_children(${list(family, childText)}))`, keyList(transitions.unfinishedChildren(family))],
]));
const waits = [
  { waiter: "NF-001", on: "NF-002", kind: "parent" },
  { waiter: "NF-002", on: "NF-003", kind: "needs" },
  { waiter: "NF-003", on: "NF-001", kind: "needs" },
];
const waitText = (w) => `TaskWait { waiter: ${lit(w.waiter)}, on: ${lit(w.on)}, kind: ${variant(w.kind)} }`;
const loops = [null, waits, waits.slice(0, 1)];
t.test("a refused acceptance says what to repair", [
  [`wait_loop_text(${list(waits, waitText)})`, transitions.waitLoopText(waits)],
  ...families.flatMap((family) => loops.map((loop) => [
    `children_refusal("NF-001", .Review, ${list(family, childText)}, ${loop === null ? ".None" : `.Some(${list(loop, waitText)})`})`,
    transitions.childrenRefusal({ key: "NF-001", status: "review" }, family, loop),
  ])),
]);
t.write();
