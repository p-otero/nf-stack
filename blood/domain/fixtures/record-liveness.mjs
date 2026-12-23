// Writes the tests of liveness from the TS answers.
// Run from the repository root: node --no-warnings blood/domain/fixtures/record-liveness.mjs
import { domainImport, lit, opt, read, shown, suite } from "./blood-test.mjs";

process.env.TZ = "UTC";
const live = await domainImport("liveness.ts");
const NOW = Date.parse("2026-12-06T10:00:00.000Z");
const ago = (minutes) => new Date(NOW - minutes * 60_000).toISOString();
const text = (v) => [v.liveness, shown(v.run_id), shown(v.run_status), shown(v.run_requested_at), shown(v.last_activity_at), v.waiting_input === null ? "none" : `${v.waiting_input.kind}@${v.waiting_input.created_at}`, v.failure === null ? "none" : `${v.failure.class}:${shown(v.failure.message)}`, v.evidence, v.reason].join(" | ");

const l = suite("liveness");
const statuses = ["cancelled", "interrupted", "rolled_back", "failed", "other"];
const messages = [null, "", "Usage limit reached (429)", "429 slow down", "x429x", "Throttling", "HTTP 401", "Missing API key", "maximum context length", "too many tokens", "request timed out", "timedout", "HTTP 502 from host", "HTTP 505", "ECONNRESET", "boom", "subscription expired", "rate-limit", "rate  limit"];
l.test("run failures get a class", [
  ...statuses.map((s) => [`run_failure_class("${s}", .Some("quota")).text()`, live.runFailureClass(s, "quota")]),
  ...messages.map((m) => [`run_failure_class("failed", ${opt(m)}).text()`, live.runFailureClass("failed", m)]),
]);

const run = (id, ordinal, status, requested, extra = {}) => ({ run_id: id, ordinal, status, requested_at: requested, completed_at: null, last_activity_at: null, last_activity_source: null, failure: null, ...extra });
const attempt = (extra = {}) => ({ started_at: ago(60), reuse: false, run_id: null, thread_id: "thread-1", ...extra });
const thread = (runs, extra = {}) => ({ thread_id: "thread-1", deleted_at: null, archived_at: null, runs, waiting_input: null, ...extra });
const request = (extra = {}) => ({ runtime_request_id: "request-1", kind: "user_input_request", created_at: ago(4), run_id: "r1", ...extra });
const runs = [run("r1", 1, "completed", ago(90)), run("r2", 2, "running", ago(30)), run("r3", 3, "queued", "bad")];
const attempts = [attempt(), attempt({ run_id: "r1" }), attempt({ run_id: "r9" }), attempt({ reuse: true }), attempt({ reuse: true, started_at: ago(10) }), attempt({ reuse: true, started_at: "bad" })];
l.test("the run that speaks for an attempt", attempts.flatMap((a) => [runs, []].map((r) => [`run_id_text(attempt_run(${read("Vec<RunActivity>", r)}, ${read("AttemptActivity", a)}))`, shown(live.attemptRun(r, a)?.run_id)])));

const threads = [
  null,
  thread([], { deleted_at: ago(1) }),
  thread([], { deleted_at: ago(200) }),
  thread([], { deleted_at: "bad" }),
  thread([]),
  thread([run("r1", 1, "running", ago(30), { last_activity_at: ago(2), last_activity_source: "turn item" })]),
  thread([run("r1", 1, "running", ago(30), { last_activity_at: ago(1) })]),
  thread([run("r1", 1, "running", ago(90), { last_activity_at: ago(45), last_activity_source: "message" })]),
  thread([run("r1", null, "queued", ago(5))]),
  thread([run("r1", 1, "queued", ago(150))]),
  thread([run("r1", 1, "running", "bad")]),
  thread([run("r1", 1, "running", ago(3), { last_activity_at: "bad" })]),
  thread([run("r1", 1, "running", ago(-3))]),
  thread([run("r1", 1, "running", ago(20))]),
  thread([run("r1", 1, "running", ago(20.01))]),
  thread([run("r1", 1, "running", ago(20))], { waiting_input: request() }),
  thread([run("r1", 1, "failed", ago(20), { failure: { class: null, message: "quota" } })], { waiting_input: request({ run_id: null, created_at: "bad", kind: "permission" }) }),
  thread([run("r1", 1, "running", ago(2))], { waiting_input: request({ run_id: "r0" }) }),
  thread([run("r1", 1, "completed", ago(60), { completed_at: ago(30) })]),
  thread([run("r1", 1, "completed", ago(60), { last_activity_at: ago(31) })]),
  thread([run("r1", 1, "completed", ago(60), { completed_at: "bad" })]),
  thread([run("r1", 1, "failed", ago(120), { completed_at: ago(100), failure: { class: "x", message: "HTTP 401" } })]),
  thread([run("r1", 1, "failed", ago(120))]),
  thread([run("r1", 2, "rolled_back", ago(120), { completed_at: ago(61), failure: { class: null, message: null } })]),
];
const judged = [attempt(), attempt({ thread_id: null }), attempt({ reuse: true }), attempt({ run_id: "r7" })];
l.test("a thread is judged like the TS", threads.flatMap((t) => (t === null || t.runs.length === 0 ? judged : judged.slice(0, 1)).map((a) => [
  `verdict_text(classify_thread(${t === null ? ".None" : `.Some(${read("ThreadActivity", t)})`}, ${read("AttemptActivity", a)}, ${NOW}, 20))`,
  text(live.classifyThread(t, a, NOW, 20)),
])));
const starts = [ago(0), ago(0.5), ago(1), ago(15), ago(15.001), ago(125), ago(-5), "bad"];
l.test("a dispatch waits, then is lost", starts.flatMap((at) => [
  [`verdict_text(pending_thread_verdict("request-7", ${lit(at)}, ${NOW}))`, text(live.pendingThreadVerdict("request-7", at, NOW))],
  [`"\${dispatch_is_stale(${lit(at)}, ${NOW}, 15)}"`, live.dispatchIsStale(at, NOW, 15)],
  [`verdict_text(stale_dispatch_verdict(${lit(at)}, ${NOW}, 15))`, text(live.staleDispatchVerdict(at, NOW, 15))],
]));
l.write([
  'priv fn run_id_text(run: Option<RunActivity>) -> str { if run is .Some(found) { "\'${found.run_id}\'" } else { "none" } }',
  `priv fn verdict_text(v: LivenessVerdict) -> str {
    let waiting = if v.waiting_input is .Some(request) { "\${request.kind}@\${request.created_at}" } else { "none" }
    let failure = if v.failure is .Some(found) { "\${found.class}:\${shown(found.message)}" } else { "none" }
    std.text.join([v.liveness.text(), shown(v.run_id), shown(v.run_status), shown(v.run_requested_at), shown(v.last_activity_at), waiting, failure, v.evidence.clone(), v.reason.clone()], " | ")
}`,
]);
