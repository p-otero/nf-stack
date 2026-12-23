// Writes `stats_text_tests.blood` from the TS views over invented usage.
// Run from the repository root: node --no-warnings blood/cli/fixtures/record-stats.mjs
import { cliImport, read, suite } from "./blood-test.mjs";

const t = await cliImport("stats-text.ts");
const s = suite("stats_text");
const cost = (value, quality = "reported", unknown_events = 0) => ({ value, quality, reported_events: 1, estimated_events: 0, unknown_events });
const NONE = cost(null, "unknown");
const totals = (tokens = [null, null, null, null, null], price = NONE, aggregate = [0, null, null]) => ({
  events: 7, subagent_events: 0, aggregate: { events: aggregate[0], input_tokens: aggregate[1], output_tokens: aggregate[2] },
  input_tokens: tokens[0], output_tokens: tokens[1], cache_read_tokens: tokens[2], cache_write_tokens: tokens[3], reasoning_tokens: tokens[4], cost: price,
});
const project = { id: "p", name: "havana" };
const scope = { all_projects: false, project };
const every = { all_projects: true, project: null };
const amounts = [
  [0, 1, 999, 1000, 1005], [1004, 9994, 9995, 9999, 10_000], [10_049, 10_050, 99_949, 99_950, 99_999], [100_000, 100_499, 100_500, 999_499, 999_500], [999_999, 1_000_000, 1_005_000, 1_015_000, 1_025_000],
  [99_950_000, 999_999_999, 1_000_000_000, 1_234_567_890, 99_999_999_999], [1_000_000_000_000, 125_000, 12_345, 12_350, 2_675_000],
];
const prices = [cost(0), cost(0.0000005), cost(1.0000005, "estimated"), cost(1234567.891), cost(2.5, "unknown"), cost(0.1 + 0.2), cost(1e21)];
const view = (type, name, print, data) => data.map((one) => [`${name}(${read(`nf.contracts.${type}`, one)})`, print(one)]);

const row = (key, more, spawns = 0) => ({ key, spawns, ...more });
const usage = (more) => ({ by: "task", ...scope, rows: [], totals: totals(), spawns: 0, price_sources: [], ...more });
s.test("usage by task, model and the others", view("UsageStats", "list_text", t.listText, [
  usage({}),
  usage({ ...every, by: "month" }),
  usage({ project: null, by: "profile", rows: [row("", totals())] }),
  usage({ rows: amounts.map((tokens, i) => row(`HV-00${i}`, totals(tokens, prices[i], [i, tokens[0], tokens[1]]))), totals: totals([1, 2, 3, 4, 5], cost(3, "estimated", 4), [2, 10_000, null]), price_sources: ["manual", "litellm 2026-01-02"] }),
  usage({ by: "model", rows: [row("modelo-ñ 😀", totals(), 12), row("m", totals([1, 1, 1, 1, 1], prices[0]), 0)], totals: totals([1, 2, 3, 4, 5], cost(3, "unknown", 1)), spawns: 12 }),
]));
const strategy = (more) => ({ strategy: "direct", tasks: 3, n: 2, first_pass: 1, first_pass_rate: 0.5, cost_to_acceptance: cost(1.5), spawns: 4, ...more });
s.test("strategies", view("StrategyStats", "strategy_stats_text", t.strategyText, [
  { by: "strategy", ...scope, rows: [], price_sources: ["manual"] },
  { by: "strategy", ...scope, rows: [strategy({}), strategy({ strategy: null, n: 0, first_pass_rate: null, cost_to_acceptance: NONE }), strategy({ coordination: true, strategy: null, n: 12, first_pass_rate: 0.125 })], price_sources: ["manual", "x"] },
  { by: "strategy", ...every, rows: [strategy({ n: 10, first_pass_rate: 1 }), strategy({ coordination: false, n: 200, first_pass_rate: 0.005, tasks: 1000 })], price_sources: [] },
]));
const context = (more) => { const { strategy: _, ...rest } = strategy({ context: "fresh", ...more }); return rest; };
s.test("contexts", view("ContextStats", "context_stats_text", t.contextText, [
  { by: "context", ...every, rows: [], price_sources: [] },
  { by: "context", ...scope, rows: [context({}), context({ context: "compact", tasks: 0, n: 0, first_pass_rate: 0 })], price_sources: ["manual"] },
  { by: "context", ...scope, rows: [context({ tasks: 0, n: 10 })], price_sources: [] },
]));
const coordinator = (more) => ({ coordinator: "claude", tasks: 4, accepted: 3, n: 3, first_pass: 2, first_pass_rate: 2 / 3, repairs: 1, human_interventions: 0, coordination_cost: cost(1, "estimated"), worker_cost: cost(2), cost_per_accepted_task: 0.75, ...more });
s.test("coordinators, with and without profiles", view("CoordinatorStats", "coordinator_stats_text", t.coordinatorText, [
  { by: "coordinator", ...scope, profile_breakdown: false, rows: [], price_sources: [] },
  { by: "coordinator", ...every, profile_breakdown: false, rows: [coordinator({ n: 10 }), coordinator({ coordinator: null, cost_per_accepted_task: null, first_pass_rate: null, coordination_cost: NONE, n: 11 })], price_sources: [] },
  { by: "coordinator", ...scope, profile_breakdown: true, rows: [coordinator({}), coordinator({ profile: "deep", n: 1 }), coordinator({ profile: "", n: 1 })], price_sources: ["manual"] },
  { by: "coordinator", ...scope, profile_breakdown: true, rows: [coordinator({ profile: "deep", n: 1 })], price_sources: [] },
]));
const outcome = (repairs, n, first_pass_rate) => ({ repairs, n, first_pass: 0, first_pass_rate });
const review = (rule, a, b) => ({ rule, decisions: 5, reviewed: 3, skipped: 2, reviewed_outcome: a, skipped_outcome: b });
s.test("reviews", view("ReviewStats", "review_stats_text", t.reviewText, [
  { by: "review", ...scope, rows: [] },
  { by: "review", ...every, rows: [review("always_when.paths", outcome(1, 10, 0.995), outcome(0, 0, null)), review("no_decision", outcome(0, 3, null), outcome(2, 20, 0))] },
  { by: "review", ...scope, rows: [review("default", outcome(0, 0, null), outcome(1, 9, 1))] },
]));
const attempt = (key, more, groups = []) => ({ key, kind: "implementation", status: "succeeded", started_at: "2026-01-02T03:04:05.006Z", ended_at: null, ...totals([1, 2, 3, 4, 5], cost(1)), subagents: { count: groups.reduce((sum, group) => sum + group.count, 0), groups }, ...more });
const group = (kind, model, count) => ({ kind, model, count, usage: totals([10, 20, 30, 40, 50], cost(0.5, "estimated"), [3, 1, 1]) });
const of = (more) => ({ task: { key: "HV-001", title: "Paint", status: "done" }, done: true, wall_ms: null, blocked_on_route_ms: null, wall_ms_excluding_blocks: null, attempts: [], totals: totals(), cost_to_acceptance: NONE, price_sources: [], ...more });
const walls = [[0, null, 999], [1000, 1499, 1500], [59_499, 59_500, 60_000], [61_000, 3_599_499, 3_599_500], [3_600_000, 3_660_000, 90_061_000]];
s.test("the usage of one task", view("TaskUsage", "task_usage_text", t.taskText, [
  of({}),
  ...walls.map(([wall_ms, blocked_on_route_ms, wall_ms_excluding_blocks]) => of({ wall_ms, blocked_on_route_ms, wall_ms_excluding_blocks })),
  of({ done: false, attempts: [attempt("HV-001-A1", {}, [group("app_owned", "gpt-x", 2)]), attempt("HV-001-A2", { kind: "review", status: "dispatching" })], totals: totals([1, 2, 3, 4, 5], cost(1), [4, 1500, 2]), cost_to_acceptance: cost(null, "unknown", 6), price_sources: ["manual"] }),
  of({ attempts: [attempt("HV-001-A1", {}, [group("native", null, 1), group("app_owned", null, 0)])], cost_to_acceptance: cost(2, "reported", 1) }),
]));
s.write();
