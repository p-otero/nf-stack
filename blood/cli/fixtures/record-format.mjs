// Writes `format_tests.blood` from the TS texts over invented records.
// Run from the repository root: node --no-warnings blood/cli/fixtures/record-format.mjs
import { cliImport, list, lit, opt, privateImport, read, suite, variant } from "./blood-test.mjs";

const f = await cliImport("format.ts");
const { taskSummary } = await cliImport("task-summary.ts");
const { briefLintNote, briefLintText } = await cliImport("brief-lint-text.ts");
const { syncText } = await privateImport("commands/sync.ts", ["syncText"]);
const { questionLine } = await privateImport("commands/question.ts", ["questionLine"]);
const { deliveryText } = await privateImport("commands/task-deliver.ts", ["deliveryText"]);

const c = (type) => `nf.contracts.${type}`;
const many = (type, values) => `read_all<${type}>(${list(values.map((value) => JSON.stringify(value)))})`;
const s = suite("format");

const item = (position, result, more = {}) => ({ position, text: `item ${position}`, result, evidence: null, ...more });
const task = (more = {}) => ({
  id: "t1", project_id: "p1", key: "HV-001", title: "Paint the año 😀 wall", goal: "a blue wall", status: "todo", kind: "implementation",
  profile: null, analysis_mode: null, strategy: null, ui: false, authorization: null, decision_needed: null, blocker: null, evidence: null,
  accepted_first_pass: null, human_interventions: 0, source: null, design_ref: null, superseded_by: null,
  created_at: "2026-01-02T03:04:05.006Z", updated_at: "2026-02-03T04:05:06.007Z", acceptance: [], depends_on: [], dependencies: [], ...more,
});
const full = task({
  status: "cancelled", kind: "design", profile: "mechanical", analysis_mode: "autonomous", strategy: "cheap", ui: true, authorization: "yes, do it", decision_needed: "which blue?",
  blocker: { b: 1.0, a: [null, true, "é\n"], 2: 0, 1: 1e21 }, evidence: "line one\nline two", accepted_first_pass: false, human_interventions: 3, source: "chat", design_ref: "d.html", superseded_by: "HV-009",
  acceptance: [
    item(1, "pass", { evidence: "cmd: ok", attempt: "HV-001-A1", stale_since: "HV-001-A2" }), item(2, "fail", { evidence: "" }), item(3, "unverified"),
    item(4, "pass", { evidence: "$PATH ok" }), item(5, "fail", { stale_since: "HV-001-A3" }),
  ],
  depends_on: ["HV-002", "HV-003"], dependencies: [{ key: "HV-002", kind: "parent" }, { key: "HV-003", kind: "needs" }, { key: "HV-004", kind: "needs" }],
});
const attempt = (more = {}) => ({
  id: "a1", task_id: "t1", task_key: "HV-001", key: "HV-001-A1", kind: "implementation", status: "active", mechanism: "delegate_task", environment_id: null, thread_id: null, thread_link: null,
  t3_task_id: null, client_request_id: null, provider_instance_id: null, model: null, options: null, executed_model: null, profile: null, strategy: null, coordinator_thread_id: null, coordinator_model: null,
  reason: null, fallbacks: [], context_mode: "fresh", source_thread_id: null, repair_of: null, started_at: "2026-01-02T03:04:05.006Z", ended_at: null, base_commit: null, worktree: null, branch: null, commits: [],
  diff_location: null, outcome: null, failure_class: null, failure_detail: null, retry_at: null, last_verified: null, remaining: null, checks: [], ...more,
});
const check = (position, result, detail = null, command = "bun test") => ({ position, command, result, detail });
const rich = attempt({
  status: "superseded", kind: "review", mechanism: "t3_thread_launch", thread_id: "th-1", thread_link: "t3://th-1", t3_task_id: "tt", provider_instance_id: "codex", model: "gpt-x", executed_model: "gpt-y", profile: "deep",
  strategy: "review", reason: "again", context_mode: "reuse", repair_of: "HV-001-A0", ended_at: "2026-01-02T04:04:05.006Z", base_commit: "abc", worktree: "C:\\w", branch: "feat/x", pr_url: "https://x.test/1", commits: ["aa", "bb"],
  diff_location: "d", outcome: "it\nworks", verdict: "changes", reviewed_head: "bb", failure_class: "quota", failure_detail: "until noon", retry_at: "later", last_verified: "tests", remaining: "docs",
  checks: [check(1, "pass"), check(2, "not_run", "", "x"), check(3, "fail", "2 failed", "y $z")],
});
const event = (more) => ({ id: "e", task_id: "t1", attempt_id: null, kind: "note", actor_role: "user", from_status: null, to_status: null, note: null, created_at: "2026-01-02T03:04:05.006Z", ...more });
const events = [event({}), event({ from_status: "todo", to_status: "working", note: "go" }), event({ to_status: "todo" }), event({ from_status: "todo" }), event({ from_status: "", to_status: "", note: "" })];
const report = (kind, body) => ({ id: "r", attempt_id: "a1", attempt_key: "HV-001-A1", kind, body, created_at: "2026-01-02T03:04:05.006Z" });
const T = (value) => read(c("Task"), value);
const A = (value) => read(c("Attempt"), value);

s.test("the summary of a task drops blank decisions and empty blockers", [
  [`nf.contracts.encode(task_summary(${T(task())}, .None))`, JSON.stringify(taskSummary(task()))],
  [`nf.contracts.encode(task_summary(${T(full)}, .Some("havana")))`, JSON.stringify(taskSummary(full, "havana"))],
  ...[" \u00a0", "", [], {}, "x", 0, false, [0]].map((blocker) => [`nf.contracts.encode(task_summary(${T(task({ blocker }))}, .Some("")))`, JSON.stringify(taskSummary(task({ blocker }), ""))]),
  ...["", " \u2003", " x "].map((decision_needed) => [`nf.contracts.encode(task_summary(${T(task({ decision_needed }))}, .None))`, JSON.stringify(taskSummary(task({ decision_needed })))]),
]);
s.test("a task in one line", [
  [`task_line(${T(task())}, "")`, f.taskLine(task())],
  [`task_line(${T(full)}, "havana/")`, f.taskLine(full, "havana/")],
]);
const detail = (t, attempts, evs, change) => [
  `task_detail(${T(t)}, ${many(c("Attempt"), attempts)}, ${evs === undefined ? ".None" : `.Some(${many(c("TaskEvent"), evs)})`}, ${opt(change)})`,
  f.taskDetail(t, attempts, evs, change),
];
s.test("a task in full", [
  detail(task(), []),
  detail(full, [attempt(), rich], events, "large change"),
  detail(task({ profile: "", source: "", evidence: "", accepted_first_pass: true, blocker: "", kind: "design" }), [attempt({ model: "", thread_id: "", verdict: "accept" })], [], ""),
  detail(task({ blocker: 0, ui: true, human_interventions: 1 }), [], undefined, null),
]);
s.test("an attempt in full, with its reports", [
  [`attempt_detail(${A(attempt())}, .None)`, f.attemptDetail(attempt(), null)],
  [`attempt_detail(${A(rich)}, .None)`, f.attemptDetail(rich, null)],
  [`attempt_detail(${A(attempt({ pr_url: null, provider_instance_id: "codex", failure_detail: "only detail", strategy: "auto" }))}, .Some([]))`, f.attemptDetail(attempt({ pr_url: null, provider_instance_id: "codex", failure_detail: "only detail", strategy: "auto" }), [])],
  [`attempt_detail(${A(rich)}, .Some(${many(c("Report"), [report("checkpoint", ""), report("result", "done\n\n😀\n")])}))`, f.attemptDetail(rich, [report("checkpoint", ""), report("result", "done\n\n😀\n")])],
]);
const attachment = (theme) => ({ id: "x", attempt_id: "a1", attempt_key: "HV-001-A1", kind: "screenshot", theme, name: "home", path: "C:\\h\\home.png", bytes: 1234567, sha256: "00", created_at: "2026-01-02T03:04:05.006Z" });
s.test("attachments and the evidence a ui task needs", [
  ...[null, "dark"].map((theme) => [`attachment_line(${read(c("AttemptAttachment"), attachment(theme))})`, f.attachmentLine(attachment(theme))]),
  ...[[], ["light"], ["light", "dark"]].map((themes) => [`ui_evidence_hint("HV-001-A1", ${list(themes, variant)})`, f.uiEvidenceHint("HV-001-A1", themes)]),
]);

const project = { id: "p1", machine_id: "m", name: "havana", prefix: "HV", root_path: "C:/w/havana", remote_url: null, coordinator_environment_id: null, coordinator_thread_id: null, coordinator_thread_link: null, created_at: "2026-01-02T03:04:05.006Z" };
const P = read(c("Project"), project);
const counts = { proposed: 0, todo: 0, working: 0, review: 0, blocked: 0, done: 0, cancelled: 0 };
const live = (more) => ({ key: "HV-001-A1", task: "HV-001", kind: "research", status: "dispatching", thread_id: null, started_at: "2026-01-02T03:04:05.006Z", ...more });
s.test("the status of a project", [
  { counts, total: 0, live_attempts: [], ready: [], proposals: [] },
  { counts: { ...counts, cancelled: 2, todo: 1, proposed: 3 }, total: 6, live_attempts: [live({}), live({ thread_id: "th", liveness: null }), live({ liveness: "waiting_input", thread_id: "" })], ready: [{ key: "HV-002", title: "two" }], proposals: [{ key: "HV-003", title: "three" }, { key: "HV-004", title: "" }] },
].map((summary) => [`status_text(${P}, ${read(c("StatusSummary"), summary)}, "C:\\\\h", "C:\\\\h\\\\policy.yaml")`, f.statusText(project, summary, "C:\\h", "C:\\h\\policy.yaml")]));
const view = (more) => ({ attempt: "HV-001-A1", task: "HV-001", status: "active", liveness: null, thread_id: null, run_id: null, run_status: null, run_requested_at: null, last_activity_at: null, waiting_input: null, failure: null, evidence: "no thread", reason: "x", applied_status: null, ...more });
const change = { attempt: "HV-001-A1", from: "active", to: "unknown", liveness: "missing" };
const liveness = (more) => ({ project: { id: "p1", name: "havana" }, applied: false, stall_minutes: 20, dispatch_timeout_minutes: 15, attempts: [], changes: [], warnings: [], ...more });
s.test("the liveness of attempts and what was applied", [
  liveness({}), liveness({ applied: true }), liveness({ attempts: [view({})], changes: [change] }), liveness({ applied: true, changes: [change, change], warnings: ["one", "two"] }),
  liveness({ attempts: [view({ status: "superseded", liveness: "finished_failed", thread_id: "th", run_id: "r", last_activity_at: "2026-01-02T03:04:05.006Z" })], warnings: ["w"] }),
].map((data) => [`liveness_text(${P}, ${read(c("AttemptLivenessReport"), data)})`, f.livenessText(project, data)]));

const candidate = (more = {}) => ({ provider: "codex", model: "gpt-x", ...more });
const options = { effort: "high", fast: true, budget: 0.5, big: 1e21, empty: "" };
const policy = (more) => ({ version: 1, analysis_mode: "review", profiles: {}, disabled: [], context_transfer: { default: "fresh", never_reuse_for: [] }, recovery: { pi_usage_limit_with_reset: "wait", max_repair_cycles: 2, reasoning_escalations: 1 }, ...more });
s.test("a policy, its rules and its caps", [
  policy({}),
  policy({ analysis_mode: "autonomous", disabled: ["a:b"], limits: {}, profiles: { deep: { candidates: [candidate({ options }), candidate({ model: "m2", options: {} })], max_input_per_m: 0, max_output_per_m: 1.5, models: ["a", "b"], requires_approval: true }, none: { candidates: [], models: [], requires_approval: false } } }),
  policy({ limits: { max_writers: 0, max_reviews: 2, per_route: { "codex:gpt-x": 1, "a:b": 3 } } }),
  policy({ limits: { per_route: {} } }),
].map((data) => [`policy_text(${read(c("Policy"), data)})`, f.policyText(data)]));

const route = (provider, model) => ({ provider, model, profiles: ["deep"] });
const R = ({ provider, model }) => `nf.domain.PolicyRoute { provider: ${lit(provider)}, model: ${lit(model)}, profiles: ["deep"] }`;
const drift = (missing, elsewhere) => ({ missing, elsewhere });
const D = ({ missing, elsewhere }) => `nf.domain.PolicyDrift { missing: ${list(missing, R)}, elsewhere: ${list(elsewhere, (e) => `nf.domain.RouteElsewhere { route: ${R(e.route)}, environments: ${list(e.environments)} }`)} }`;
const some = drift([route("a", "b"), route("c", "d:e")], [{ route: route("f", "g"), environments: ["local", "vps"] }]);
s.test("the catalog a policy was checked against", [
  ...[{ environments: [], drift: drift([], []) }, { environments: ["local", "vps"], drift: some }].map((r) => [`policy_check_text(nf.usage.PolicyCheck { environment: "local", checked_at: "", providers: 0, models: 0, environments: ${list(r.environments)}, drift: ${D(r.drift)} })`, f.policyCheckText(r)]),
  ...[["ok", 5], ["ok", 59 * 60_000], ["ok", 47 * 3_600_000], ["ok", 49 * 3_600_000], ["ok", null], ["stale", 1], ["never", null]].map(([state, age_ms]) => [`policy_status_text(nf.usage.PolicyStatus { state: ${variant(state)}, environment: "local", checked_at: .None, age_ms: ${opt(age_ms)}, stale_after_ms: 0, environments: [], drift: ${D(some)} })`, f.policyStatusText({ state, environment: "local", age_ms, drift: some })]),
]);
const proposal = (more) => ({ version: 2, environment: "local", policy_file: "C:\\h\\policy.yaml", policy_hash: null, profiles: [], disabled_add: [], unclassified: [], over_cap: [], summary: { add: 0, reorder: 0, remove: 0, unavailable: 0, over_cap: 0, disabled: 0, changed_profiles: 0 }, ...more });
s.test("a policy proposal and what applying it did", [
  ...[
    proposal({}),
    proposal({
      profiles: [{ name: "deep", action: "update", candidates: ["add", "keep", "reorder", "remove", "unavailable", "over_cap"].map((action) => candidate({ action, reason: `why ${action}`, ...(action === "add" ? { options } : {}) })) }, { name: "none", action: "unchanged", candidates: [] }],
      disabled_add: ["a:b", "c:d"], unclassified: [{ provider: "p", model: "m", reason: "x" }], over_cap: [{ profile: "deep", provider: "p", model: "m", price: "$20/M", reason: "over" }],
      summary: { add: 1, reorder: 2, remove: 3, unavailable: 4, over_cap: 5, disabled: 6, changed_profiles: 7 },
    }),
    proposal({ summary: { ...proposal({}).summary, disabled: 1 } }),
  ].map((data) => [`policy_proposal_text(${read("nf.sources.PolicyProposal", data)}, "f.json")`, f.policyProposalText({ proposal: data, file: "f.json" })]),
  ...[{ backup: null, profiles: [], disabled: [] }, { backup: "b.yaml", profiles: ["x"], disabled: [] }, { backup: null, profiles: [], disabled: ["a", "b"] }].map((more) => ({ file: "p.yaml", policy: policy({}), ...more })).map((data) => [`policy_apply_text(${read("nf.sources.ApplyResult", data)})`, f.policyApplyText(data)]),
]);
const verdict = (reason, probe_due = false) => ({ candidate: candidate(), eligible: reason === null, reason, probe_due });
const V = (v) => `nf.domain.CandidateVerdict { candidate: ${read(c("PolicyCandidate"), v.candidate)}, eligible: ${v.eligible}, reason: ${opt(v.reason)}, probe_due: ${v.probe_due} }`;
s.test("the route a profile resolves to", [
  { eligible: candidate(), price: null, verdicts: [verdict(null)], target: [] },
  { eligible: candidate(), price: "$1/$2 (manual)", verdicts: [verdict("blocked", true), verdict(null)], target: [{ id: "z", value: "a\"b" }, { id: "10", value: 1 }, { id: "2", value: true }, { id: "z", value: "last" }] },
  { eligible: null, price: null, verdicts: [verdict("disabled"), verdict("quota", true), verdict(null), verdict("quota", true)], target: null },
  { eligible: null, price: null, verdicts: [], target: null },
].map((r) => [
  `policy_resolve_text(nf.usage.PolicyResolution { profile: "deep", environment: "local", eligible: ${r.eligible === null ? ".None" : `.Some(${read(c("PolicyCandidate"), r.eligible)})`}, price: ${opt(r.price)}, verdicts: ${list(r.verdicts, V)}, target: ${r.target === null ? ".None" : `.Some(nf.usage.DelegateTarget { providerInstanceId: "codex", model: "gpt-x", options: ${many("nf.usage.DelegateOption", r.target)} })`} })`,
  f.policyResolveText({ profile: "deep", environment: "local", ...r, target: r.target === null ? null : { providerInstanceId: "codex", model: "gpt-x", options: r.target } }),
]));

const now = Date.parse("2026-03-01T12:00:00.000Z");
const block = (more) => ({ provider_instance_id: "codex", model: "gpt-x", reason: "quota", source: "manual", attempt: null, reset_at: null, ends_at: null, probe_after: null, evidence: null, blocked_at: "2026-03-01T10:30:00.000Z", ...more });
s.test("route blocks and probes", [
  ...[block({}), block({ ends_at: "2026-03-01T11:00:00+08:00", evidence: "429", reason: "auth" })].map((data) => [`route_block_text(${read(c("RouteBlock"), data)})`, f.routeBlockText(data)]),
  ...[block({ probe_due: false }), block({ probe_due: true, source: "auto", attempt: "HV-001-A1", ends_at: "2026-03-01T12:00:00.000Z" }), block({ probe_due: false, source: "auto", ends_at: "2026-03-01T12:00:00.001Z", blocked_at: "2026-03-02T00:00:00Z" }), block({ probe_due: false, attempt: "HV-001-A1", ends_at: "2026-03-01T21:00:00+08:00", blocked_at: "2026-02-01T00:00:00Z" })].map(({ probe_due, ...data }) => [`route_block_line(${read(c("RouteBlock"), data)}, ${probe_due}, ${now})`, f.routeBlockLine({ ...data, probe_due }, now)]),
  ...[{ result: "ok", note: null, probe_after: null }, { result: "fail", note: "still 429", probe_after: "2026-03-01T12:00:00.000Z" }].map((more) => ({ id: "r", provider_instance_id: "codex", model: "gpt-x", probed_at: "2026-03-01T12:00:00.000Z", unblocked: more.result === "ok", ...more })).map((data) => [`route_probe_text(${read("nf.usage.RouteProbeReport", data)})`, f.routeProbeText(data)]),
]);
s.test("linked skills", [{ action: "created" }, { action: "would-replace", note: "a real folder" }, { action: "skipped", note: "" }].map((more) => ({ name: "nf-meta", source: "C:\\s\\nf-meta", target: "C:\\u\\nf-meta", ...more })).map((data) => [`link_result_text(${read("nf.sources.LinkResult", data)})`, f.linkResultText(data)]));

const decision = (more) => ({ review: true, rule: "always_when.paths", reason: "touches src", diff_lines: 12, touched_note_paths: [], ...more });
const decisions = [decision({}), decision({ review: false, base: "a1", head: "b2", module_collisions: [{ module: "core", paths: ["a", "b"] }, { module: "cli", paths: [] }], touched_note_paths: ["docs/x.md", "y"] }), decision({ base: "a1", head: null }), decision({ base: null, head: "b2", module_collisions: [] })];
s.test("a review decision", decisions.map((data) => [`review_decision_text("HV-001", ${read(c("ReviewDecision"), data)})`, f.reviewDecisionText("HV-001", data)]));

const source = (more) => ({ source: "t3", status: "ok", seen: 5, duplicates: 0, inserted: 4, updated: 3, skipped: 2, attributed: 1, coordination: 0, unattributed: 9, spawns: 0, cursor: null, error: null, warnings: [], ...more });
const sync = (more) => ({ dry_run: false, price_date: null, price_sources: [], sources: [], seen: 1, inserted: 2, updated: 3, skipped: 4, attributed: 5, coordination: 6, unattributed: 7, spawns: 8, warnings: [], ...more });
s.test("what a sync read", [
  sync({}),
  sync({ dry_run: true, sources: [source({ duplicates: 1, spawns: 2, warnings: ["a", "b"] }), source({ source: "pi", status: "failed" }), source({ source: "pi", status: "failed", error: "no file", warnings: ["c"] }), source({ status: "partial" })], warnings: ["d"], price_sources: [{ source: "manual", date: null }, { source: "litellm", date: "2026-01-02" }] }),
].map((data) => [`sync_text(${read(c("SyncResult"), data)})`, syncText(data)]));

const question = (more) => ({ id: "q", key: "HV-Q1", project_id: "p1", seq: 1, machine_id: "m", environment_id: null, thread_id: "th", thread_title: null, title: "Which blue?", context: null, options: [{ id: "a", label: "Navy", detail: null }, { id: "b", label: "Sky", detail: "light" }], recommended: null, recommendation_reason: null, blocks: [], state: "waiting", answer_option: null, answer_text: null, closed_by: null, close_reason: null, message_id: null, asked_at: "2026-01-02T03:04:05.006Z", closed_at: null, updated_at: "2026-01-02T03:04:05.006Z", ...more });
s.test("a question in one or two lines", [
  question({}), question({ blocks: ["HV-001", "HV-002"], state: "answered", answer_option: "b" }), question({ state: "answered_in_chat", answer_option: "a", answer_text: "the dark one" }), question({ state: "answered_in_chat", answer_text: "" }),
  question({ state: "answered", answer_option: "gone", answer_text: "free" }), question({ state: "withdrawn", close_reason: "no longer" }), question({ state: "answered", answer_option: "gone" }),
].map((data) => [`question_line(${read(c("Question"), data)})`, questionLine(data)]));

const proposing = (...items) => items.map(([position, evidence], index) => check(index + 1, "not_run", `proposed for acceptance #${position}: item ${position}`, evidence));
const delivered = [
  { task: task({ status: "review", acceptance: [item(1, "pass")] }), attempt: attempt({ status: "succeeded" }), passed: [1] },
  { task: task({ status: "working", acceptance: [item(1, "fail"), item(2, "unverified"), item(3, "pass", { attempt: "HV-001-A0", stale_since: "HV-001-A1" })] }), attempt: attempt({ status: "succeeded", pr_url: "https://x.test/1" }), passed: [] },
  { task: task({ status: "working", acceptance: [item(1, "unverified"), item(2, "fail", { stale_since: "HV-001-A1" }), item(3, "unverified")] }), attempt: attempt({ status: "succeeded", pr_url: null, checks: proposing([1, "cmd: x"]) }), passed: [4, 5] },
];
const outcomes = [{ decision: decisions[0], error: null }, { decision: decisions[1], error: null }, { decision: null, error: { message: "no base; pass --base", retry: "nf review decide HV-001 --base <commit>" } }];
const O = (o) => (o.decision === null ? `.Undecided { message: ${lit(o.error.message)}, retry: ${lit(o.error.retry)} }` : `.Decided(${read(c("ReviewDecision"), o.decision)})`);
s.test("a delivery and what comes next", delivered.flatMap((data) => outcomes.map((outcome) => [`delivery_text(${read("nf.work.DeliveredTask", data)}, ${O(outcome)})`, deliveryText(data, outcome)])));

const lints = [{ checked: 0, added: [] }, { checked: 1, added: [] }, { checked: 2, added: [{ line: 3, text: "Never\t wait \u00a0 here" }] }, { checked: 9, added: [{ line: 3, text: "a" }, { line: 40, text: "  b\n" }] }];
const L = (lint) => `nf.domain.BriefLintResult { checked: ${lint.checked}, added: ${many("nf.domain.AddedConstraint", lint.added)} }`;
s.test("the lint of a brief", lints.flatMap((lint) => [[`brief_lint_text(${L(lint)}, "s.md", "w.md")`, briefLintText(lint, "s.md", "w.md")], [`brief_lint_note(${L(lint)}, "w.md")`, briefLintNote(lint, "w.md")]]));
s.write();
