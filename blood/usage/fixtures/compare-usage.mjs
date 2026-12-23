import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import * as ManagedRuntime from "../../../packages/core/node_modules/effect/dist/ManagedRuntime.js";
import * as Effect from "../../../packages/core/node_modules/effect/dist/Effect.js";
import { parseDocument } from "../../../packages/core/node_modules/yaml/dist/index.js";
import { core } from "../../sources/fixtures/compare.mjs";
import { candidates, dice, policyText } from "../../sources/fixtures/odd-policy.mjs";
import { oddSessions, oddState, random } from "../../sources/fixtures/odd-t3.mjs";
import { MODELS, PROVIDERS, RATES, fillStore } from "./odd-store.mjs";

/** With a home as second argument the questions are about a copy of its store, and nothing of its text is printed. */
const [probe, realHome] = process.argv.slice(2);
const hidden = realHome !== undefined;
const seed = Number(process.env.SEED ?? 1);
const only = new RegExp(process.env.ONLY ?? "");
const next = random(seed * 7919);
const pick = (list) => list[next(list.length)];
const root = join(import.meta.dirname, "../../..");
const base = mkdtempSync(join(tmpdir(), "nf-usage-"));
process.on("exit", () => rmSync(base, { recursive: true, force: true }));
const write = (file, text) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};

const RealDate = Date;
let fixed = null;
/** The clock of the TypeScript side: each question sets it. */
globalThis.Date = class extends RealDate {
  constructor(...parts) {
    super(...(parts.length === 0 ? [fixed ?? RealDate.now()] : parts));
  }
  static now() {
    return fixed ?? RealDate.now();
  }
};

const START = RealDate.UTC(2026, 0, 1);
const TEMPLATE = join(root, "skills/nf-meta/references/policy.example.yaml");
const seedHome = join(base, "seed");
mkdirSync(seedHome, { recursive: true });
if (hidden) for (const name of ["nf.db", "nf.db-wal", "machine-id"]) if (existsSync(join(realHome, name))) cpSync(join(realHome, name), join(seedHome, name));
const opened = ManagedRuntime.make(core.storeLayer(seedHome));
await opened.runPromise(core.listRouteBlocks());
await opened.dispose();
const attempts = hidden ? [] : fillStore(join(seedHome, "nf.db"), { seed });
const sources = join(base, "sources");
mkdirSync(sources, { recursive: true });
for (const [name, options] of [["state", { rows: 400, strange: 3 }], ["later", { rows: 520, strange: 3 }], ["odd", { rows: 250, strange: 20 }], ["clean", { rows: 500, strange: 0 }]])
  oddState(join(sources, `${name}.sqlite`), { seed, ...options });
write(join(sources, "broken.sqlite"), "not a database, just some text that is long enough to be read as one");
oddSessions(join(sources, "pi"), write, seed);
oddSessions(join(sources, "pi-more"), write, seed + 50);
mkdirSync(join(sources, "pi-empty"));
const rates = join(sources, "rates.json");
write(rates, JSON.stringify({ fetchedAtMs: START + 3 * 86_400_000, document: RATES }));

const d = dice(seed * 31);
const template = readFileSync(TEMPLATE, "utf8");
const odd = Array.from({ length: 6 }, () => policyText(d));
const POLICIES = {
  none: null, bad: "version: 3\n", good: template,
  small: `version: 1\nanalysis_mode: review\nprofiles:\n  bounded:\n    candidates:\n      - { provider: pi, model: acme/model-b }\n      - { provider: codex, model: model-a, options: { reasoningEffort: high, fast: true, level: 3 } }\n      - { provider: claudeAgent, model: "model-c[1m]" }\n  review:\n    requires_approval: true\n    candidates:\n      - { provider: codex, model: model-b }\n  lookup:\n    max_output_per_m: 5\n    candidates:\n      - { provider: pi, model: model-a }\n      - { provider: pi, model: model-b }\n  "10":\n    - { provider: pi, model: zai/glm-5.3 }\ndisabled: [ "claudeAgent:model-c[1m]" ]\ncontext_transfer: { default: fresh, never_reuse_for: [] }\nrecovery: { pi_usage_limit_with_reset: x, max_repair_cycles: 2, reasoning_escalations: 1, quota_block_minutes: 17, quota_probe_minutes: 5 }\nprices: { "model-a": { input_per_m: 2.5, output_per_m: 7.25, cache_read_per_m: 0.3 }, "pi/acme/model-b": { input_per_m: 1, output_per_m: 4 } }\n`,
  ...Object.fromEntries(odd.map((text, at) => [`odd${at}`, text])),
};
for (const [name, text] of Object.entries(POLICIES)) {
  mkdirSync(join(seedHome, "homes", name), { recursive: true });
  if (text !== null) write(join(seedHome, "homes", name, "policy.yaml"), text);
}
const sides = Object.fromEntries(["ts", "blood"].map((name) => [name, join(base, name)]));
for (const home of Object.values(sides)) cpSync(seedHome, home, { recursive: true });

if (process.env.POLICIES !== undefined)
  for (const [name, text] of Object.entries(POLICIES)) console.log(name, text === null ? "-" : await Effect.runPromise(Effect.match(core.parsePolicy(text, "p"), { onFailure: (error) => error.message, onSuccess: () => "valid" })));
const questions = [];
const ask = (at, ...words) => questions.push([String(START + at * 1000), ...words]);
const GROUPS = ["project", "month", "task", "profile", "model", "attempt", "context", "strategy", "nope", ""];
const TELEMETRY = core.TELEMETRY_GROUP_BYS;
const keys = Object.fromEntries(["p1", "p2"].map((id) => [id, [...new Set(attempts.filter((a) => a.key.startsWith(id === "p1" ? "T-" : "OT-")).map((a) => a.key.replace(/-A\d+$/, "")))]]));
const parsedPolicies = Object.entries(POLICIES).map(([name, text]) => [`@${join("homes", name)}`, text === null ? {} : (parseDocument(text).toJS()?.profiles ?? {})]);
const homes = Object.keys(POLICIES).map((name) => `@${join("homes", name)}`);
const home = () => pick(homes);

const readings = (at) => {
  for (const project of ["p1", "p2", "p3", "p4", "p5", "p9", "all", "empty", "-"]) {
    for (const by of GROUPS) ask(at, "stats", by, project);
    ask(at, "strategy", project);
    ask(at, "context", project);
    ask(at, "review", project);
    ask(at, "coordinator", project, "profiles");
    ask(at, "coordinator", project, "-");
  }
  for (const project of ["p1", "p2", "p3", "p4", "p5", "p9", "-"]) {
    const instant = new RealDate(START + at * 1000).toISOString();
    for (const group of TELEMETRY) ask(at, "telemetry", project, instant, project === "p2" ? "-" : home(), group);
    ask(at, "telemetry", project, pick(["2026-01-20T10:00:00.000Z", "2026-02-10", "soon"]), homes[3], ...TELEMETRY);
  }
  for (const [project, list] of Object.entries(keys)) for (const key of [...list, "T-999", "x"]) ask(at, "task", project, key);
};

const file = (name) => join(sources, `${name}.sqlite`);
const pi = (name) => join(sources, name);
const syncs = (at) => {
  ask(at, "view", "true", "-", "no source");
  ask(at, "sync", "all", "dry", file("state"), pi("pi"), homes[3]);
  ask(at, "sync", "t3", "dry", file("odd"), pi("pi"), homes[0]);
  ask(at, "sync", "pi", "dry", file("gone"), pi("pi"), homes[1]);
  ask(at, "sync", "t3", "-", file("state"), pi("gone"), homes[3], "thread-5");
  ask(at + 1, "sync", "pi", "-", file("state"), pi("pi"), homes[3]);
  ask(at + 2, "view", "false", "bad ñ", "-");
  ask(at + 3, "sync", "all", "-", file("state"), pi("pi"), homes[3], "thread-5", "thread-6");
  ask(at + 4, "sync", "all", "-", file("later"), pi("pi-more"), homes[2]);
  ask(at + 5, "sync", "all", "-", file("odd"), pi("pi"), homes[4], "thread-7");
  ask(at + 6, "sync", "all", "-", file("gone"), pi("pi"), homes[4]);
  ask(at + 7, "sync", "all", "-", file("clean"), pi("gone"), homes[4]);
  ask(at + 8, "sync", "all", "-", file("broken"), pi("gone"), homes[4]);
  ask(at + 9, "sync", "t3", "-", file("gone"), pi("pi"), homes[4]);
  ask(at + 10, "sync", "pi", "-", file("broken"), pi("pi-empty"), homes[4]);
  ask(at + 11, "sync", "pi", "-", file("state"), pi("gone"), homes[4]);
  ask(at + 12, "sync", "all", "-", file("clean"), pi("pi"), homes[3]);
  ask(at + 13, "view", "false", "-", "-");
};

const ENVIRONMENTS = ["local", "vps", "far ñ"];
const text = (value) => JSON.stringify(value);
const option = (id, ...values) => ({ id, values, default: values[0] });
const payloads = [
  ...["local", "frontier", "unknown", "vps", "search"].map((name) => readFileSync(join(root, `packages/core/test/fixtures/t3-capabilities-${name}.json`), "utf8")),
  text({ providers: [
    { providerInstanceId: "pi", canRunChildTask: true, models: ["acme/model-b", "model-a", "model-b", "zai/glm-5.3"].map((id) => ({ id })) },
    { providerInstanceId: "codex", canRunChildTask: true, models: [{ id: "model-a", options: [option("reasoningEffort", "low", "high"), option("fast", true, false), option("level", 1, 3)] }, { id: "model-b", label: "B" }] },
    { providerInstanceId: "claudeAgent", canRunChildTask: true, constraints: ["Instance is disabled"], models: [{ id: "model-c[1m]" }] },
  ] }),
  ...[0, 1, 2, 3].map(() => {
    const routes = parsedPolicies.flatMap(([, profiles]) => Object.values(profiles)).flatMap((profile) => (Array.isArray(profile) ? profile : (profile?.candidates ?? []))).filter(() => next(4) > 0);
    const byProvider = Map.groupBy(routes, (route) => route.provider);
    return text({ providers: [...byProvider].map(([providerInstanceId, list]) => ({ providerInstanceId, canRunChildTask: next(8) > 0, constraints: next(8) === 0 ? ["disabled by the user"] : [], models: [...new Set(list.map((route) => String(route.model)))].map((id) => ({ id, options: next(3) === 0 ? [option("reasoningEffort", "low", "medium", "high")] : [] })) })) });
  }),
  text({ providers: [{ providerInstanceId: "pi", canRunChildTask: false, models: [{ id: "model-a" }] }] }),
  '{"providers":[]}', "{", "null", '{"providers":[{"models":[]}]}', "",
];
const policies = (at) => {
  for (const place of homes) ask(at, "policy-status", place);
  for (const place of homes) ask(at, "policy-resolve", place, "bounded", "local", "-");
  for (const [n, place] of homes.entries()) ask(at + n, "policy-check", place, pick(ENVIRONMENTS), text(pick(payloads)));
  for (const environment of ENVIRONMENTS) ask(at + 19, "policy-check", homes[3], environment, text(pick(payloads.slice(6, 10))));
  for (const [place, profiles] of parsedPolicies)
    for (const profile of Object.keys(profiles))
      for (const environment of ENVIRONMENTS) {
        ask(at + 19, "policy-resolve", place, profile, environment, pick(["-", "approved"]));
        ask(at + 19, "policy-resolve", place, profile, environment, "approved", "pi:model-a");
        ask(at + 19, "policy-attempt", place, "-", profile, pick(["implementation", "review"]), environment, "policy");
      }
  for (const [n, body] of payloads.entries()) ask(at + 20 + n, "policy-check", homes[3], ENVIRONMENTS[n % 3], text(body));
  ask(at + 50, "policy-check", homes[3], "local", text(payloads[5]));
  for (const place of homes) for (const later of [60, 80_000, 86_450, 9_000_000]) ask(at + later, "policy-status", place);
  const profiles = ["bounded", "review", "lookup", "10", "nope", "implementation", "Bounded"];
  for (const place of homes)
    for (const profile of profiles) {
      ask(at + 60, "policy-resolve", place, profile, pick(ENVIRONMENTS), pick(["-", "approved"]));
      ask(at + 61, "policy-resolve", place, profile, "local", "approved", pick(["pi:acme/model-b", "pi:model-a", "bad", "codex:model-a"]), pick(["pi:model-b", "codex:model-a"]));
      ask(at + 62, "policy-attempt", place, pick(["-", profile]), pick(["-", ...profiles]), pick(["implementation", "review", "research", "10"]), pick([...ENVIRONMENTS, "gone"]), pick(["none", "policy", "policy", "policy"]));
    }
  for (const place of homes)
    for (const order of ["reorder", "-"]) ask(at + 70, "policy-propose", place, pick(ENVIRONMENTS), text(pick(payloads)), order);
  for (const [n, body] of payloads.entries()) ask(at + 100 + n, "policy-propose", homes[3], "local", text(body), pick(["reorder", "-"]));
  ask(at + 120, "policy-init", homes[2], "local", text(payloads[0]), TEMPLATE);
  ask(at + 121, "policy-init", homes[0], "local", text("{"), TEMPLATE);
  ask(at + 122, "policy-init", homes[0], "local", text(payloads[0]), join(sources, "gone.yaml"));
  ask(at + 123, "policy-init", homes[0], "local", text(payloads[0]), join(sources, "rates.json"));
  ask(at + 124, "policy-init", homes[0], "local", text(payloads[0]), TEMPLATE);
  ask(at + 125, "policy-init", homes[0], "local", text(payloads[0]), TEMPLATE);
  ask(at + 126, "policy-status", homes[0]);
};

const DETAILS = [
  null, "429 Too Many Requests. Please slow down.", "429: Usage limit reached for 5 hour", '{"error":{"code":"1308","message":"Your limit will reset at 2026-01-31 18:00:00"}}',
  '{"error":{"code":"1308","message":"Your limit will reset at 2126-12-07 18:00:00"}}', '{"error":{"code":"1308","message":"Your limit will reset at 2026-01-30T06:54:00+08:00"}}',
  "You have hit your usage limit. Resets at 2026-01-30T12:30:00Z.", "Usage limit reached. Please try again in 1 hour 23 minutes.", "Usage limit reached. Try again in 90 seconds ñ",
];
const RESETS = [null, "2026-01-30T12:00:00Z", "2026-01-30 12:00", "2026-01-30", "2026-01-02T00:00:00.000Z", "2026-07-01T10:00", "2026-01-30T12:00:00+05:30", "2026-01-29T00:01:00Z", "2026-02-30T00:00:00Z"];
const failures = attempts.filter((a) => a.status === "failed" && a.provider_instance_id !== null);
const routes = (from) => {
  let at = from;
  ask(at, "route-list");
  for (let n = 0; n < 90; n += 1) {
    at += next(4000);
    const route = next(4) === 0 ? [pick(PROVIDERS), pick(MODELS)] : pick([["pi", "acme/model-b"], ["codex", "model-a"], ["pi", "model-a"]]);
    const place = home();
    const step = next(10);
    if (step < 3) ask(at, "route-block", place, ...route, pick(["quota", "quota", "auth", "other"]), text(pick(RESETS)), text(pick([null, "seen ñ", ""])));
    else if (step < 6) {
      const attempt = pick(next(5) === 0 ? attempts : failures);
      ask(at, "route-auto", place, attempt.key.startsWith("T-") ? "p1" : "p2", attempt.key, text(pick([null, "quota", "quota", "throttled"])), text(pick(DETAILS)));
    } else if (step < 9) ask(at, "route-probe", place, ...route, pick(["ok", "fail", "fail", "fail"]), text(pick([null, "still 429"])));
    else ask(at, "route-unblock", ...route);
    ask(at, "route-list");
    if (n % 10 === 0) ask(at, "policy-resolve", homes[3], "bounded", "local", "-");
  }
  for (const provider of PROVIDERS) for (const model of MODELS) ask(at, "route-probe", homes[3], provider, model, "fail", "null");
  ask(at + 1, "route-list");
  ask(at + 2, "route-unblock");
  ask(at + 3, "route-list");
};

/** The projects of a real store and some of their tasks; sources as large as the store stay invented. */
const realReadings = (at) => {
  const db = new DatabaseSync(join(seedHome, "nf.db"), { readOnly: true });
  const projects = db.prepare("SELECT id FROM projects").all().map((row) => row.id);
  const tasks = db.prepare("SELECT project_id, key FROM tasks").all();
  db.close();
  for (const project of [...projects, "all"]) {
    for (const by of GROUPS.slice(0, 7)) ask(at, "stats", by, project);
    for (const name of ["strategy", "context", "review"]) ask(at, name, project);
    ask(at, "coordinator", project, "profiles");
  }
  for (const project of [...projects, "-"]) {
    for (const group of TELEMETRY) ask(at, "telemetry", project, new RealDate(START + at * 1000).toISOString(), homes[3], group);
    ask(at, "telemetry", project, new RealDate(START + at * 1000).toISOString(), homes[3], ...TELEMETRY);
  }
  for (const task of tasks) if (next(tasks.length) < 60) ask(at, "task", task.project_id, task.key);
};
if (hidden) {
  const at = 31_000_000;
  for (let times = 0; times < 3; times += 1) realReadings(at);
  ask(at, "sync", "all", "dry", file("clean"), pi("pi"), homes[3]);
  ask(at + 1, "sync", "all", "-", file("clean"), pi("pi"), homes[3]);
  ask(at + 2, "sync", "all", "-", file("clean"), pi("pi"), homes[3]);
  ask(at + 3, "sync", "all", "-", file("later"), pi("pi-more"), homes[3]);
  realReadings(at + 4);
} else {
  readings(1_500_000);
  policies(2_000_000);
  syncs(2_100_000);
  readings(3_000_000);
  routes(2_420_000);
  readings(6_000_000);
}
for (const [n, line] of questions.entries()) if (line.some((word) => /[\t\n]/.test(word))) throw new Error(`question ${n} holds a tab or a line end`);

const words = (line, own) => line.map((word) => (word.startsWith("@") ? join(own, word.slice(1)) : word));
const asked = questions.filter((line) => only.test(line.slice(1).join(" ")));

const runtime = ManagedRuntime.make(core.storeLayer(sides.ts));
const run = (effect) => runtime.runPromise(effect);
const none = (word) => (word === "-" ? null : word);
const chain = (place) =>
  Effect.gen(function* () {
    const traits = yield* core.loadModelTraits();
    const manual = yield* Effect.orElseSucceed(core.loadPolicyPrices(place), () => ({}));
    return yield* core.loadPrices({ home: place, litellmFile: rates, manual, traits, now: new Date(), offline: true });
  });
const scope = (project) => (project === "all" ? { projectId: null, allProjects: true } : { projectId: project === "empty" ? "" : none(project) });
const store = readFileSync(join(sides.ts, "machine-id"), "utf8").trim();
const catalog = (a) => ({ home: a[2], machine: store, environment: a[3], source: "stdin", text: JSON.parse(a[4]), now: new Date() });
const answers = {
  stats: (a) => core.usageStats({ by: a[2], ...scope(a[3]) }),
  strategy: (a) => core.strategyStats(scope(a[2])),
  context: (a) => core.contextStats(scope(a[2])),
  coordinator: (a) => core.coordinatorStats({ ...scope(a[2]), profileBreakdown: a[3] === "profiles" }),
  review: (a) => core.reviewStats(scope(a[2])),
  task: (a) => core.taskUsage(a[2], a[3]),
  telemetry: (a) =>
    Effect.gen(function* () {
      const prices = a[4] === "-" ? undefined : yield* chain(a[4]);
      const groups = a.slice(5);
      if (groups.length === 1) return yield* core.telemetryView({ projectId: none(a[2]), groupBy: groups[0], at: a[3], prices });
      const view = core.telemetryGroupings(yield* core.telemetryInputs(none(a[2]), groups), { at: a[3], prices });
      const views = [];
      for (const group of groups) views.push(yield* view(group));
      return views;
    }),
  sync: (a) =>
    Effect.gen(function* () {
      return yield* core.syncUsage({ t3State: a[4], piSessions: a[5], prices: yield* chain(a[6]), source: a[2], dryRun: a[3] === "dry", coordinatorThreads: a.slice(7), now: new Date() });
    }),
  view: (a) => core.syncView({ running: a[2] === "true", error: none(a[3]), skipped: none(a[4]) }),
  "policy-check": (a) => core.checkPolicy(catalog(a)),
  "policy-status": (a) => core.policyStatus({ home: a[2], now: new Date() }),
  "policy-resolve": (a) =>
    Effect.gen(function* () {
      return yield* core.resolveCandidate({ home: a[2], profile: a[3], environment: a[4], approved: a[5] === "approved", exclude: a.slice(6), prices: yield* chain(a[2]), now: new Date() });
    }),
  "policy-attempt": (a) =>
    Effect.gen(function* () {
      const policy = a[7] === "none" ? null : yield* core.loadPolicy(a[2]);
      return yield* core.resolveAttemptRoute({ policy, explicitProfile: none(a[3]), taskProfile: none(a[4]), kind: a[5], environment: a[6], prices: yield* chain(a[2]), now: new Date() });
    }),
  "policy-propose": (a) => Effect.gen(function* () { return yield* core.proposePolicy({ ...catalog(a), prices: yield* chain(a[2]), reorder: a[5] === "reorder" }); }),
  "policy-init": (a) => Effect.gen(function* () { return yield* core.initPolicy({ ...catalog(a), template: a[5], prices: yield* chain(a[2]) }); }),
  "route-list": () => {
    const now = new Date().toISOString();
    return Effect.map(core.listActiveRouteBlocks(now), (rows) => rows.map((row) => Object.assign(row, { probe_due: core.probeDue(row, Date.parse(now)) })));
  },
  "route-auto": (a) =>
    Effect.gen(function* () {
      const attempt = yield* (yield* core.TaskStore).getAttempt(a[3], a[4]);
      return yield* core.autoBlockQuotaRoute({ home: a[2], machine: store, attempt, failureClass: JSON.parse(a[5]), failureDetail: JSON.parse(a[6]), now: new Date() });
    }),
  "route-unblock": (a) => core.removeRouteBlock(a[2] ?? null, a[3] ?? null, new Date().toISOString()),
  "route-block": (a) =>
    Effect.gen(function* () {
      const now = new Date().toISOString();
      const [reason, resetAt] = [a[5], JSON.parse(a[6])];
      const block = {
        provider_instance_id: a[3], model: a[4], reason, source: "manual", attempt: null, reset_at: resetAt, ends_at: resetAt,
        probe_after: yield* core.quotaProbeAfter({ home: a[2], reason, blockedAt: now, resetAt }), evidence: JSON.parse(a[7]), blocked_at: now,
      };
      yield* core.blockRoute({ id: core.ulid(), machine: store, block, attemptId: null, at: now });
      return block;
    }),
  "route-probe": (a) => core.probeRoute({ home: a[2], machine: store, provider: a[3], model: a[4], result: a[5], note: JSON.parse(a[6]), now: new Date() }),
};

const defects = new Set();
const shown = async (line) => {
  try {
    const answer = await run(answers[line[1]](line));
    return JSON.stringify(answer);
  } catch (error) {
    if (error?.code === undefined) defects.add(`${line[1]}: ${String(error).split("\n")[0].slice(0, 200)}`);
    return JSON.stringify({ code: error?.code ?? "defect", message: error?.message ?? String(error) });
  }
};

/** The answer without the folder of its side, with its keys in order. */
const sorted = (value) =>
  // A sum over 2^53 is exact in Blood and rounded to a double in TypeScript.
  typeof value === "number" && Number.isInteger(value) && Math.abs(value) > Number.MAX_SAFE_INTEGER ? "over 2^53" :
  Array.isArray(value) ? value.map(sorted) : value !== null && typeof value === "object" ? Object.fromEntries((process.env.ORDER === undefined ? Object.keys(value).sort() : Object.keys(value)).map((key) => [key, sorted(value[key])])) : value;
const normal = (answer, own) => {
  const folder = JSON.stringify(own).slice(1, -1);
  return JSON.stringify(sorted(JSON.parse(answer))).replaceAll(folder, "@").replaceAll(own.replaceAll("\\", "/"), "@");
};

const questionFile = join(base, "questions.txt");
writeFileSync(questionFile, asked.map((line) => words(line, sides.blood).join("\t")).join("\n"));
const started = performance.now();
const blood = await new Promise((resolve, reject) => {
  const child = spawn(probe, [questionFile, sides.blood], {
    env: { ...process.env, NF_HOME: sides.blood, NF_T3_STATE: join(sources, "none.sqlite"), NF_PRICES: rates, NF_TRAITS: join(root, "packages/core/src/policy/model-traits.yaml") },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const [out, err] = [[], []];
  child.stdout.on("data", (chunk) => out.push(chunk));
  child.stderr.on("data", (chunk) => err.push(chunk));
  child.on("error", reject);
  child.on("close", (code) => {
    if (code !== 0) console.log(`the probe exited ${code}: ${Buffer.concat(err).toString().slice(0, 2000)}`);
    resolve(Buffer.concat(out).toString("utf8").split("\n"));
  });
});
const bloodMs = performance.now() - started;

const totals = new Map();
let different = 0;
const most = Number(process.env.SHOW ?? 12);
for (const [at, line] of asked.entries()) {
  const own = words(line, sides.ts);
  fixed = Number(line[0]);
  const from = performance.now();
  const answer = await shown(own);
  const took = performance.now() - from;
  fixed = null;
  const total = totals.get(line[1]) ?? { asked: 0, equal: 0, refused: 0, ts: 0, blood: 0, slowestTs: 0, slowestBlood: 0, kinds: new Set() };
  totals.set(line[1], total);
  const [micros, ...rest] = (blood[at] ?? "").split("\t");
  total.asked += 1;
  total.ts += took;
  total.blood += Number(micros) / 1000;
  total.slowestTs = Math.max(total.slowestTs, took);
  total.slowestBlood = Math.max(total.slowestBlood, Number(micros) / 1000);
  const expected = normal(answer, sides.ts);
  total.kinds.add(expected);
  if (expected.startsWith('{"code":')) total.refused += 1;
  let got = rest.join("\t");
  try {
    got = normal(got, sides.blood);
  } catch {}
  if (expected === got) {
    total.equal += 1;
    continue;
  }
  different += 1;
  if (hidden) console.log(`DIFFERENT ${line[1]} question ${at}, ${expected.length} and ${got.length} characters`);
  if (hidden || different > most) continue;
  let where = 0;
  while (where < expected.length && expected[where] === got[where]) where += 1;
  console.log(`DIFFERENT ${line.join(" ").slice(0, 260)}\n  ts    ${expected.slice(Math.max(0, where - 120), where + 160)}\n  blood ${got.slice(Math.max(0, where - 120), where + 160)}`);
}
await runtime.dispose();

/** Every row of a side. An id made in the run reads as `NEW` once its form is checked. */
const known = new Set();
const rowsOf = (own, initial) => {
  const db = new DatabaseSync(join(own, "nf.db"), { readOnly: true });
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((row) => row.name);
  const rows = [];
  for (const table of tables)
    for (const row of db.prepare(`SELECT * FROM ${table}`).all()) {
      for (const [name, value] of Object.entries(row)) {
        if (initial) {
          if (typeof value === "string") known.add(value);
        } else if ((name === "id" || name.endsWith("_id")) && typeof value === "string" && /^[0-9A-HJKMNP-TV-Z]{26}$/.test(value) && !known.has(value)) row[name] = "NEW";
      }
      rows.push(`${table} ${JSON.stringify(sorted(row))}`);
    }
  db.close();
  return rows.sort();
};
rowsOf(seedHome, true);
const [left, right] = [rowsOf(sides.ts, false), rowsOf(sides.blood, false)].map((rows, at) => rows.map((row) => row.replaceAll(JSON.stringify(Object.values(sides)[at]).slice(1, -1), "@")));
const count = new Map();
for (const row of left) count.set(row, (count.get(row) ?? 0) + 1);
let rowsEqual = 0;
const extra = [];
for (const row of right)
  if ((count.get(row) ?? 0) > 0) {
    rowsEqual += 1;
    count.set(row, count.get(row) - 1);
  } else extra.push(row);
const missing = [...count].filter(([, times]) => times > 0).map(([row]) => row);
const line = (row) => (hidden ? row.split(" ")[0] : row.slice(0, 600));
for (const row of missing.slice(0, 6)) console.log(`ROW ts    ${line(row)}`);
for (const row of extra.slice(0, 6)) console.log(`ROW blood ${line(row)}`);

/** Blood edits a policy in place and TypeScript writes the whole file again, which moves comments and blank lines. */
const loose = (text) => parseDocument(text ?? "").toString({ lineWidth: 0 }).replaceAll("\r", "").replace(/^ +#/gm, "#").replace(/\n{2,}/g, "\n");

let files = 0;
let filesEqual = 0;
for (const name of Object.keys(POLICIES))
  for (const leaf of ["policy.yaml", "policy.proposal.json"]) {
    const [one, two] = Object.values(sides).map((own) => {
      const path = join(own, "homes", name, leaf);
      return existsSync(path) ? readFileSync(path, "utf8").replaceAll(JSON.stringify(own).slice(1, -1), "@") : null;
    });
    if (one === null && two === null) continue;
    files += 1;
    if (one === two || (leaf === "policy.yaml" && loose(one) === loose(two))) filesEqual += 1;
    else console.log(`FILE ${name}/${leaf} ${one?.length} ${two?.length}`);
  }

for (const [name, total] of totals) console.log(`${name.padEnd(16)} ${total.equal} of ${total.asked} equal, ${total.refused} refused, ${total.kinds.size} different answers, ts ${total.ts.toFixed(0)} ms, blood ${total.blood.toFixed(0)} ms, slowest ${total.slowestTs.toFixed(0)} and ${total.slowestBlood.toFixed(0)} ms`);
for (const defect of hidden ? [] : defects) console.log(`ts defect ${defect}`);
const equal = [...totals.values()].reduce((sum, total) => sum + total.equal, 0);
console.log(`seed ${seed}: ${equal} of ${asked.length} answers equal, ${rowsEqual} of ${Math.max(left.length, right.length)} rows equal, ${filesEqual} of ${files} files equal, blood ran ${bloodMs.toFixed(0)} ms`);
process.exitCode = equal === asked.length && missing.length === 0 && extra.length === 0 && filesEqual === files ? 0 : 1;
