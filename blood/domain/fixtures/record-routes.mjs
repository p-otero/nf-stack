// Writes the tests of quota_reset, policy and path_globs from the TS answers.
// Run from the repository root: node --no-warnings blood/domain/fixtures/record-routes.mjs
import { domainImport, list, lit, opt, read, shown, suite } from "./blood-test.mjs";

process.env.TZ = "UTC";
const quota = await domainImport("quota-reset.ts");
const policy = await domainImport("policy.ts");
const globs = await domainImport("path-globs.ts");

const NOW = Date.parse("2026-12-06T10:00:00.000Z");
const q = suite("quota_reset");
const bodies = [
  '{"error":{"code":"1308","message":"Your limit will reset at 2026-12-07 06:54:00"}}',
  "429: Usage limit reached for 5 hour",
  '{"error":{"type":"insufficient_quota","message":"quota exceeded"}}',
  "You have hit your ChatGPT usage limit (plus plan).",
  "429 Too Many Requests. Please slow down.",
  "Rate limit reached for requests",
  "billing HARD limit",
  "code: 1308",
  "code: 13080",
  "Your limit will\nreset",
  "",
];
q.test("quota failures are told from throttling", [
  ...["quota", "throttled", null].map((c) => [`"\${is_quota_failure(${opt(c)}, .None)}"`, quota.isQuotaFailure(c, null)]),
  ...bodies.map((body) => [`"\${is_quota_failure(.Some("throttled"), .Some(${lit(body)}))}"`, quota.isQuotaFailure("throttled", body)]),
]);
q.test("the vendor of a route", [["pi", "zai/glm-5.3"], ["OpenAI", "gpt-6-luna"], ["pi", "/x"], ["pi", "Z-AI/a/b"]].map(([p, m]) => [`route_vendor(${lit(p)}, ${lit(m)})`, quota.routeVendor(p, m)]));
const reset = (provider, model, detail) => {
  const found = quota.parseQuotaReset({ providerInstanceId: provider, model, detail, now: new Date(NOW) });
  return [`reset_text(${lit(provider)}, ${lit(model)}, ${opt(detail)})`, found === null ? "none" : `${found.reset_at} ${found.provider}`];
};
const zai = (message) => `{"error":{"code":"1308","message":"${message}"}}`;
const ZAI = "zai/glm-5.3";
q.test("provider resets are read like the TS", [
  ["pi", ZAI, zai("Your limit will reset at 2026-12-07 06:54:00")],
  ["pi", ZAI, "429: Usage limit reached for 5 hour, your limit will reset at 2026-12-07 06:54."],
  ["pi", ZAI, zai("Your 5-hour usage limit will reset at 2026-12-07T06:54:00Z")],
  ["pi", ZAI, zai("Your 5-hour usage limit will reset at 2026-12-07T14:54:00+08:00")],
  ["pi", "opencode-go/glm-5.3-flash", `429 Too Many Requests: ${zai("5-hour limit resets at 2026-12-07 06:54:00")}`],
  ["pi", "openai-codex/gpt-6-luna", "You have hit your usage limit. Resets at 2026-12-06T12:30:00Z."],
  ["pi", "openai-codex/gpt-6-luna", "Usage limit reached. Please try again in 1 hour 23 minutes."],
  ["pi", "openai/gpt-6.1-sol", "Rate limit reached for requests. Please try again in 1.5s."],
  ["pi", "openai-codex/gpt-6-luna", "You have hit your usage limit. Try again at 10:48 PM."],
  ["claudeAgent", "claude-sonnet-5-5", "Usage limit reached. Try again in 1 hour."],
  ["codex", "gpt-6", "available in 2d 3h 4m 5s 6ms; or later in 1s"],
  ["codex", "gpt-6", "resets in 3 days, 2 hrs and 1 min.\nThen 5h"],
  ["codex", "gpt-6", "try again in a while"],
  ["codex", "gpt-6", "try again in 40 days"],
  ["codex", "gpt-6", "try again at 2026-12-06T09:00:00Z or reset at 2026-12-06T11:00+01:30 or resets at 2026-12-08T00:00:00.5-0200, try again in 1h"],
  ["codex", "gpt-6", "try again at 2026-02-31T09:00:00Z, try again in 1h"],
  ["pi", ZAI, zai("Your limit will reset at 2126-12-07 18:00:00")],
  ["pi", ZAI, zai("Your limit will reset at 2027-01-11 18:00:00")],
  ["pi", ZAI, zai("Your limit will reset at 2027-01-09 18:00:00")],
  ["pi", ZAI, zai("Your limit will reset at 2026-12-05 06:54:00")],
  ["pi", ZAI, zai("Your limit will reset at 2026-12-10 07:18:02 UTC")],
  ["pi", ZAI, zai("Your limit will reset at 2026-12-10 07:18:02 GMT")],
  ["pi", ZAI, "Your 5-hour usage limit will reset at 2026-12-10 07:18:02 zai time"],
  ["pi", ZAI, "Your last reset at 2026-12-05 06:00:00 UTC is spent; your next reset at 2026-12-07 06:54:00 UTC."],
  ["pi", "openai/gpt-6.1-sol", `429 Too Many Requests: ${zai("try again in 3h")}`],
  ["pi", ZAI, "limit resets 2026-12-31 24:00:00"],
  ["pi", ZAI, "limit resets 2026-13-01 10:00:00"],
  ["pi", ZAI, "limit resets 2026-12-32 10:00:00"],
  ["pi", ZAI, "limit resets on 2026-12-31 23:59:60"],
  ["pi", ZAI, "Your 5-hour usage limit will reset at 2026-12-10 12:18:02, from 2026-12-10 12:00:00"],
  ["pi", ZAI, null],
].map((row) => reset(...row)));
const zones = ["UTC+8", "UTC+08", "UTC+08:00", "GMT+0800", "+0800", "+08:00", "UTC-5", "UTC +8", "UTC -5", "GMT +0530", "GMT-0530", "UTC", "GMT", "Z", "z", "", "UTC + 8", "UTC+99", "+0860", "+14", "+15"];
q.test("a stated zone keeps its offset", zones.map((zone) => reset("pi", ZAI, `Your 5-hour usage limit will reset at 2026-12-10 12:18:02${zone === "" ? "" : ` ${zone}`}`)));
q.write([`priv fn reset_text(provider: str, model: str, detail: Option<str>) -> str {
    let .Some(found) = parse_quota_reset(provider, model, detail, ${NOW}) else { return "none" }
    "\${found.reset_at} \${found.provider}"
}`]);

const p = suite("policy");
const candidate = (provider, model, extra = {}) => ({ provider, model, ...extra });
const POLICY = {
  version: 1,
  analysis_mode: "review",
  profiles: {
    bounded: { candidates: [candidate("pi", "zai/glm"), candidate("codex", "gpt", { options: { thinking: "max", on: true } }), candidate("pi", "zai/glm")] },
    deep: { candidates: [candidate("codex", "gpt", { max_options: { thinking: "ultra" } }), candidate("gone", "m"), candidate("far", "m"), candidate("off", "m")] },
  },
  disabled: ["off:m"],
  context_transfer: { default: "fresh", never_reuse_for: ["review"] },
  recovery: { pi_usage_limit_with_reset: "schedule_task", max_repair_cycles: 2, reasoning_escalations: 1 },
};
const option = (id, values, fallback) => ({ id, values, ...(fallback === undefined ? {} : { default: fallback }) });
const model = (id, label = null, options = []) => ({ id, label, options });
const provider = (id, models, extra = {}) => ({ provider_instance_id: id, display_name: null, can_run_child_task: true, disabled: false, constraints: [], models, ...extra });
const LOCAL = { environment_id: "local", checked_at: "2026-12-06T09:00:00.000Z", providers: [
  provider("pi", [model("zai/glm")]),
  provider("codex", [model("gpt", "GPT", [option("thinking", ["low", "max"], "low"), option("on", [true]), option("n", [1, 2.5])])]),
  provider("mute", [model("m")], { can_run_child_task: false }),
  provider("dark", [model("m")], { disabled: true }),
] };
const FAR = { environment_id: "far-pc", checked_at: "2026-12-06T09:00:00.000Z", providers: [provider("far", [model("m")])] };
const type = (name) => `nf.contracts.${name}`;
const P = read(type("Policy"), POLICY);
const routeText = (r) => `${r.provider}:${r.model}[${r.profiles.join("+")}]`;
p.test("the routes a policy lists", [
  [`routes_text(policy_routes(${P}))`, policy.policyRoutes(POLICY).map(routeText).join(" ")],
  [`std.text.join(disabled_routes(${P}).items(), " ")`, [...policy.disabledRoutes(POLICY)].join(" ")],
]);
const drift = (catalogs, local) => {
  const found = policy.policyDrift(POLICY, catalogs, local);
  return `missing ${found.missing.map(routeText).join(" ")}; elsewhere ${found.elsewhere.map((e) => `${routeText(e.route)}@${e.environments.join("+")}`).join(" ")}`;
};
p.test("drift tells missing routes from routes elsewhere", [[[LOCAL, FAR], "local"], [[LOCAL], "local"], [[], "local"], [[LOCAL, FAR], "far-pc"]].map(([catalogs, local]) => [
  `drift_text(${P}, ${read(`Vec<${type("Catalog")}>`, catalogs)}, "${local}")`, drift(catalogs, local)]));

const block = (reason, source, extra = {}) => ({ provider_instance_id: "pi", model: "zai/glm", reason, source, attempt: null, reset_at: null, ends_at: null, probe_after: null, evidence: null, blocked_at: "2026-12-06T08:00:00.000Z", ...extra });
const past = "2026-12-06T09:59:59.999Z", now = "2026-12-06T10:00:00.000Z", later = "2026-12-06T11:00:00.000Z";
const blockSets = [
  [],
  [block("quota", "auto", { ends_at: past }), block("auth", "auto", { ends_at: later })],
  [block("quota", "auto", { ends_at: later, probe_after: past }), block("other", "manual")],
  [block("quota", "auto", { ends_at: now })],
  [block("quota", "auto", { ends_at: "bad", probe_after: "bad" })],
  [block("quota", "auto", { ends_at: later, probe_after: now })],
  [block("availability", "auto", { probe_after: past })],
  [block("quota", "manual", { model: "other" })],
];
const candidates = [
  candidate("pi", "zai/glm"),
  candidate("off", "m"),
  candidate("out", "m"),
  candidate("gone", "m"),
  candidate("dark", "m"),
  candidate("mute", "m"),
  candidate("codex", "none"),
  candidate("codex", "gpt", { options: { speed: "fast" } }),
  candidate("codex", "gpt", { options: { thinking: "ultra" } }),
  candidate("codex", "gpt", { options: { on: false } }),
  candidate("codex", "gpt", { options: { n: 3 }, max_options: { thinking: "x" } }),
  candidate("codex", "gpt", { options: { n: 2.5 }, max_options: { thinking: 1 } }),
  candidate("codex", "gpt", { options: { thinking: "max" }, max_options: { thinking: "low" } }),
];
const priceReason = (c) => (c.provider === "codex" ? "too expensive" : null);
const verdictText = (v) => `${v.candidate.provider}:${v.candidate.model} ${v.eligible} ${shown(v.reason)} ${v.probe_due}`;
const context = (blocks, priced) => ({ environmentId: "local", catalog: LOCAL, blocks, disabled: new Set(["off:m"]), excluded: new Set(["out:m"]), nowMs: NOW, ...(priced ? { priceReason } : {}) });
const verdictRow = (blocks, items, priced) => {
  const found = policy.resolveProfile("x", items, context(blocks, priced));
  return [`verdicts_text(${read(`Vec<${type("PolicyCandidate")}>`, items)}, ${read(`Vec<${type("RouteBlock")}>`, blocks)}, ${priced})`, `${found.eligible?.provider ?? "none"} | ${found.verdicts.map(verdictText).join(" | ")}`];
};
p.test("candidates are refused with the TS reasons", [
  ...blockSets.map((blocks) => verdictRow(blocks, candidates.slice(0, 2), false)),
  verdictRow([], candidates.slice(1), false),
  verdictRow([], candidates.slice(1), true),
  verdictRow([], [candidates[12], candidates[0]], true),
  verdictRow([], [], false),
]);
const merges = [
  [null, "local", LOCAL.providers],
  [LOCAL, "local", [provider("codex", [model("gpt", null, [option("thinking", ["max", "ultra"]), option("new", ["a"], "a")]), model("gpt-mini", "Mini")], { constraints: ["slow"], display_name: "Codex" }), provider("new", [])]],
  [LOCAL, "far-pc", FAR.providers],
  [{ ...LOCAL, providers: [provider("codex", [], { display_name: "Old" })] }, "local", [provider("codex", [model("a")]), provider("codex", [model("b")])]],
];
p.test("catalogs merge like the TS", merges.map(([before, environment, incoming]) => [
  `nf.contracts.encode(merge_catalog(${before === null ? ".None" : `.Some(${read(type("Catalog"), before)})`}, "${environment}", ${read(`Vec<${type("CatalogProvider")}>`, incoming)}, "${now}"))`,
  JSON.stringify(policy.mergeCatalog(before, environment, incoming, now)),
]));
const ages = [-5, 0, 59_999, 60_000, 3_599_999, 3_600_000, 172_799_999, 172_800_000, 999_999_999_999];
p.test("ages are compact", [["relative_age(.None)", policy.relativeAge(Number.NaN)], ...ages.map((ms) => [`relative_age(.Some(${ms}))`, policy.relativeAge(ms)])]);
const checked = ["2026-12-05T10:00:00.000Z", "2026-12-05T09:59:59.999Z", "2026-12-07T00:00:00.000Z", "never"];
p.test("a catalog goes stale after a day", checked.map((at) => [`"\${shown_number(age_of("${at}", ${NOW}))} \${is_stale("${at}", ${NOW})}"`, `${shown(policy.ageOf(at, NOW))} ${policy.isStale(at, NOW)}`]));
p.write([
  'priv fn route_text(route: PolicyRoute) -> str { "${route.provider}:${route.model}[${std.text.join(route.profiles, "+")}]" }',
  'priv fn routes_text(routes: Vec<PolicyRoute>) -> str { std.text.join([route_text(route) for route in routes], " ") }',
  `priv fn drift_text(policy: nf.contracts.Policy, catalogs: Vec<nf.contracts.Catalog>, local: str) -> str {
    let found = policy_drift(policy, catalogs, local)
    let elsewhere = std.text.join(["\${route_text(entry.route)}@\${std.text.join(entry.environments, "+")}" for entry in found.elsewhere], " ")
    "missing \${routes_text(found.missing)}; elsewhere $elsewhere"
}`,
  `priv fn verdicts_text(candidates: Vec<nf.contracts.PolicyCandidate>, blocks: Vec<nf.contracts.RouteBlock>, priced: bool) -> str {
    let disabled: Set<str> = Set.new()
    disabled.insert("off:m")
    let excluded: Set<str> = Set.new()
    excluded.insert("out:m")
    let context = CandidateContext {
        environment_id: "local",
        catalog: read<nf.contracts.Catalog>(${lit(JSON.stringify(LOCAL))}),
        blocks: blocks.clone(),
        disabled,
        excluded,
        now_ms: ${NOW},
    }
    let verdicts = resolve_profile(candidates, context, |candidate| if priced && candidate.provider == "codex" { .Some("too expensive") } else { .None })
    let chosen = if eligible_candidate(verdicts) is .Some(candidate) { candidate.provider.clone() } else { "none" }
    let rows = ["\${v.candidate.provider}:\${v.candidate.model} \${v.eligible} \${shown(v.reason)} \${v.probe_due}" for v in verdicts]
    "$chosen | \${std.text.join(rows, " | ")}"
}`,
]);

const g = suite("path_globs");
const sets = [["**"], ["src/**", "!src/gen/**"], ["!src/**"], ["src/**", "!src/gen/**", "src/gen/keep.ts"], ["", "!"], [], ["SRC/*.ts"]];
const files = ["src/a.ts", "src/gen/x.ts", "src/gen/keep.ts", "docs/a.md"];
g.test("ordered globs include and exclude", sets.flatMap((set) => files.map((file) => [`"\${matches_path_globs(${lit(file)}, ${list(set)})}"`, globs.matchesPathGlobs(file, set)])));
g.test("long lists are cut", [[[], 3], [["a"], 3], [["a", "b", "c"], 3], [["a", "b", "c", "d"], 3], [["a", "b", "c", "d"], 2]].map(([paths, limit]) => [`list_paths(${list(paths)}, ${limit})`, globs.listPaths(paths, limit)]));
g.write();
