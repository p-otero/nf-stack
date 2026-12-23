// Writes the tests of usage, attribution, task_change, proposed_evidence, attempt_update_note and
// prices from the TS answers.
// Run from the repository root: node --no-warnings blood/domain/fixtures/record-usage.mjs
import { domainImport, list, lit, opt, read, shown, suite, variant } from "./blood-test.mjs";

process.env.TZ = "UTC";
const usage = await domainImport("usage.ts");
const attribution = await domainImport("attribution.ts");
const change = await domainImport("task-change.ts");
const evidence = await domainImport("proposed-evidence.ts");
const note = await domainImport("attempt-update-note.ts");
const prices = await domainImport("prices.ts");

const u = suite("usage");
u.test("aggregate source keys", ["t3:sub:1", "t3:1", "", "T3:SUB:1"].map((s) => [`"\${is_aggregate_source_key(${lit(s)})}"`, usage.isAggregateSourceKey(s)]));
u.test("JSON text must hold an object", [null, "", "{}", '{"a":[1]}', "[]", "null", "3", "{", '"{}"'].map((s) => {
  const value = usage.parseJsonObject(s);
  return [`shown(object_text(${opt(s)}))`, shown(value === null ? null : JSON.stringify(value))];
}));
const record = '{"zero":0,"one":1,"half":1.9,"minus":-1,"text":"3","blank":"  ","id":" x-1 ","none":null,"yes":true,"list":[1],"map":{"a":1},"huge":1e400,"big":123456789012,"tiny":1e-9}';
const fields = JSON.parse(record);
const names = [...Object.keys(fields), "missing"];
u.test("fields of an untrusted record", names.flatMap((name) => [
  [`shown_number(token_count(read<std.json.Value>(RECORD), "${name}"))`, shown(usage.tokenCount(fields[name]))],
  [`shown_amount(money(read<std.json.Value>(RECORD), "${name}"))`, shown(usage.money(fields[name]))],
  [`shown(text_id(text_field(read<std.json.Value>(RECORD), "${name}")))`, shown(usage.textId(fields[name]))],
  [`"\${object_field(read<std.json.Value>(RECORD), "${name}") is .Some(_)}"`, usage.obj(fields[name]) !== null],
]));
u.test("timestamps become UTC ISO text", [null, "", "x", "2026-01-02T03:04:05Z", "2026-01-02T03:04:05.123456+02:00", "2026-01-02", "2026-13-01T00:00:00Z"].map((s) => [`shown(utc_timestamp(${opt(s)}))`, shown(usage.utcTimestamp(s))]));
const tokens = (input, output, cacheRead, cacheWrite, reasoning = null) => ({ input_tokens: input, output_tokens: output, cache_read_tokens: cacheRead, cache_write_tokens: cacheWrite, reasoning_tokens: reasoning });
const TOKENS = "nf.contracts.TokenFields";
u.test("usage is complete, partial or unavailable", [tokens(1, 2, 3, 4), tokens(0, 0, 0, 0), tokens(1, null, 3, 4), tokens(null, null, null, null, 5)].flatMap((t) =>
  [null, "complete", "partial", "unavailable", "other"].map((r) => [`usage_status(${read(TOKENS, t)}, ${opt(r)}).text()`, usage.usageStatus(t, r)]),
));
u.test("empty tokens are unknown", [["nf.contracts.encode(empty_tokens())", JSON.stringify(usage.emptyTokens())]]);
const ids = ["pi/opencode-go/deepseek-v4.1-flash", "opencode-go/deepseek-v4.1-flash", "deepseek-v4.1-flash", "combo/worker", "a/b/c", "b/c", "/x", "x", "x/", "", "zai/glm-5.3", "zai/glm-5.3"];
u.test("model ids group without T3's provider prefixes", [[`aliases_text(${list(ids)})`, [...usage.modelAliases(ids)].map(([a, b]) => `${a}=${b}`).join(" ")]]);
u.write([`priv const RECORD: str = ${lit(record)}`]);

const windows = [
  { id: "a1", thread_id: "t1", start: 1000, end: 2000 },
  { id: "a2", thread_id: "t1", start: 1500, end: null },
  { id: "b1", thread_id: "t2", start: 5000, end: 6000 },
];
const index = { coordinators: new Set(["c1"]), attempts: new Map([["t1", windows.slice(0, 2)], ["t2", windows.slice(2)]]) };
const a = suite("attribution");
const at = (ms) => new Date(ms).toISOString();
const threads = [null, "", "c1", "t1", "t2", "t9"];
const instants = [999, 1000, 1499, 1500, 2000, 2001, 5500, 6000, 6001].map(at).concat("bad", "");
a.test("an event goes to the attempt whose window holds it", threads.flatMap((thread) => instants.map((ts) => {
  const own = attribution.attribute(index, thread, ts);
  return [`owner_text(${opt(thread)}, ${lit(ts)})`, `${shown(own.attempt_id)} ${own.bucket} ${shown(attribution.attributeParent(index, new Map([["t9", "a1"], ["t2", "a2"]]), own, thread))}`];
})));
a.write([`priv fn owner_text(thread: Option<str>, ts: str) -> str {
    let attempts: Map<str, Vec<AttemptWindow>> = Map.new()
    attempts.insert("t1", [
        AttemptWindow { id: "a1", thread_id: "t1", start: 1000, end: .Some(2000) },
        AttemptWindow { id: "a2", thread_id: "t1", start: 1500, end: .None },
    ])
    attempts.insert("t2", [AttemptWindow { id: "b1", thread_id: "t2", start: 5000, end: .Some(6000) }])
    let coordinators: Set<str> = Set.new()
    coordinators.insert("c1")
    let index = AttributionIndex { coordinators, attempts }
    let children: Map<str, str> = Map.new()
    children.insert("t9", "a1")
    children.insert("t2", "a2")
    let own = attribute(index, thread, ts)
    let parent = attribute_parent(index, children, own, thread)
    "\${shown(own.attempt_id)} \${own.bucket.text()} \${shown(parent)}"
}`]);

const c = suite("task_change");
const attempt = (key, kind, status, repairOf = null) => ({ key, kind, status, repair_of: repairOf });
const kinds = ["implementation", "integration", "research", "design", "review"];
c.test("which attempts deliver the task's change", kinds.flatMap((kind) => [null, "x"].map((r) => [`"\${delivers_task_change(${variant(kind)}, ${opt(r)})}"`, change.deliversTaskChange({ kind, repair_of: r })])));
const work = (x) => `AttemptWork { key: ${lit(x.key)}, kind: ${variant(x.kind)}, repair_of: ${opt(x.repair_of)}, status: ${variant(x.status)} }`;
const histories = [
  [],
  [attempt("A1", "review", "succeeded")],
  [attempt("A1", "implementation", "succeeded"), attempt("A2", "implementation", "failed"), attempt("A3", "review", "succeeded")],
  [attempt("A1", "implementation", "failed"), attempt("A2", "implementation", "active")],
  [attempt("A1", "implementation", "succeeded"), attempt("A2", "design", "succeeded", "A1"), attempt("A3", "review", "succeeded", "A1")],
];
c.test("the attempt a review takes", histories.map((h) => [`subject_key(${list(h, work)})`, shown(change.reviewSubject(h)?.key)]));
c.test("commits match abbreviated", [["abc123", "abc"], ["abc", "abc123"], ["abc", "abd"], ["", "x"]].map(([x, y]) => [`"\${same_commit(${lit(x)}, ${lit(y)})}"`, change.sameCommit(x, y)]));
c.write([`priv fn subject_key(attempts: Vec<AttemptWork>) -> str {
    if review_subject(attempts) is .Some(found) { "'\${found.key}'" } else { "none" }
}`]);

const p = suite("proposed_evidence");
const items = [{ position: 1, text: "it builds" }, { position: 2, text: "it builds" }, { position: 1, text: "it ships " }];
const checks = [
  { position: 1, ...evidence.proposalCheck(items[0], "cmd: old") },
  { position: 2, ...evidence.proposalCheck(items[0], "cmd: new") },
  { position: 3, ...evidence.proposalCheck(items[2], "cmd: ship") },
  { position: 4, command: "passed", result: "pass", detail: "proposed for acceptance #1: it builds" },
  { position: 5, command: "x", result: "not_run", detail: null },
];
p.test("a proposal quotes its item", items.map((x) => {
  const made = evidence.proposalCheck(x, "cmd: x");
  return [`check_text(proposal_check(${x.position}, ${lit(x.text)}, "cmd: x"))`, `${made.command}|${made.result}|${made.detail}`];
}));
p.test("the newest proposal of an item", items.map((x) => [`shown(proposed_evidence(${read("Vec<nf.contracts.AttemptCheck>", checks)}, ${x.position}, ${lit(x.text)}))`, shown(evidence.proposedEvidence(checks, x))]));
p.write(['priv fn check_text(check: ProposedCheck) -> str { "${check.command}|${check.result.text()}|${check.detail}" }']);

const n = suite("attempt_update_note");
n.test("the note of an attempt update", [[["branch", "commit"], false], [["worktree"], true], [[], false]].map(([changed, report]) => [`attempt_update_note("T-001-A1", ${list(changed)}, ${report})`, note.attemptUpdateNote("T-001-A1", changed, report)]));
const event = (text, kind = "attempt_updated", attemptId = "a1") => ({ id: "e", task_id: "t", attempt_id: attemptId, kind, actor_role: "worker", from_status: null, to_status: null, note: text, created_at: "2026-01-01T00:00:00.000Z" });
const logs = [
  [],
  [event("T-001-A1 report: branch, commit")],
  [event("T-001-A1 report: branch"), event("T-001-A1: branch")],
  [event("T-001-A1: branch"), event("T-001-A1 report: worktree, branch"), event(null)],
  [event("T-001-A1 report: branch", "accept"), event("T-001-A1 report: branch", "attempt_updated", "a2")],
  [event("T-001-A1 report: branches")],
  [event("a b report: branch")],
];
n.test("whether a report set the current value", logs.flatMap((log) => ["branch", "worktree"].map((field) => [`"\${came_from_report(${read("Vec<nf.contracts.TaskEvent>", log)}, "a1", "${field}")}"`, note.cameFromReport(log, "a1", field)])));
n.write();

const c$ = suite("prices");
c$.test("price keys follow T3's lookup order", ["gpt-6", " Anthropic/Claude-X [1m] ", "a/b/c", "/x", "x[1][2]", "[x]", "", "m[a]b", "m [a", "m]a[b]", "x/", "É[1]"].map((s) => [`std.text.join(price_keys(${lit(s)}), " | ")`, prices.priceKeys(s).join(" | ")]));
const sources = [{ source: "litellm", date: "2026-01-02" }, { source: "openrouter", date: null }, { source: "manual", date: "2026-02-03" }];
const SOURCES = "Vec<nf.contracts.PriceSourceStatus>";
c$.test("price layers print in order", [sources, sources.slice(1, 2), []].map((s) => [`price_source_text(${read(SOURCES, s)})`, prices.priceSourceText(s)]));
const rates = (input, output, cacheRead, cacheWrite, source = "litellm") => ({ input, output, cache_read: cacheRead, cache_write: cacheWrite, source });
const number = (x) => (x === null ? ".None" : `.Some(${Number.isInteger(x) ? x.toFixed(1) : String(x).includes("e") ? x.toFixed(12) : x})`);
const rateText = (r) => (r === null ? ".None" : `.Some(PricedRates { input: ${number(r.input)}, output: ${number(r.output)}, cache_read: ${number(r.cache_read)}, cache_write: ${number(r.cache_write)}, source: ${variant(r.source)} })`);
const cases = [null, rates(0.000003, 0.000015, 0.0000003, 0.00000375), rates(0.000001, 0.000002, null, null, "openrouter"), rates(null, 1, 1, 1), rates(1, null, 1, 1), rates(0.1, 0.2, 0.3, 0.7, "manual")];
const counts = [tokens(1000, 200, 5000, 100, 50), tokens(1, 1, null, null), tokens(1, 1, 0, 0), tokens(null, 1, 1, 1), tokens(1, null, 1, 1), tokens(123456789, 987654, 7, 3)];
c$.test("costs are estimated like the TS", cases.flatMap((r) => counts.map((t) => {
  const cost = prices.estimateCost({ sources, rates: () => r }, "m", t);
  return [`cost_text(estimate_cost(${rateText(r)}, ${read(SOURCES, sources)}, ${read(TOKENS, t)}))`, `${shown(cost.cost_usd)} ${cost.cost_quality} ${shown(cost.price_source)} ${shown(cost.price_date)}`];
})));
c$.write(['priv fn cost_text(cost: CostEstimate) -> str { "${shown_amount(cost.cost_usd)} ${cost.cost_quality.text()} ${shown(cost.price_source)} ${shown(cost.price_date)}" }']);
