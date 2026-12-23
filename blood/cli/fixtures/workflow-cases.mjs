// Command lines the project's tests do not reach: whole workflows, options, refusals, stores and T3
// states with odd rows, and a random walk. Nothing is expected here: `mirror-nf.mjs` compares every line.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { describe, test } from "bun:test";
import { fakeT3 } from "../../../packages/core/test/fake-t3.ts";
import { delegatedThreadId, delegation, run, t3State, thread, turnItem, userMessage, waitingRequest } from "../../../packages/core/test/t3-state.ts";
import { main } from "../../../packages/cli/src/main.ts";
import { oddSessions, oddState, random } from "../../sources/fixtures/odd-t3.mjs";
import { RATES, fillStore } from "../../usage/fixtures/odd-store.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const core = join(root, "packages/core/test/fixtures");
const folder = (prefix) => mkdtempSync(join(tmpdir(), prefix));
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const commit = (cwd, file, text = `${file}\n`) => {
  writeFileSync(join(cwd, file), text);
  git(cwd, "add", "-A");
  git(cwd, "commit", "-q", "-m", `edit ${file}`);
  return git(cwd, "rev-parse", "HEAD");
};
const repository = (name = "lamp", remote = `https://github.com/acme/${name}.git`) => {
  const dir = folder(`${name}-`);
  git(dir, "init", "-q", "-b", "main");
  for (const [key, value] of [["user.name", "Test"], ["user.email", "test@example.test"], ["core.autocrlf", "false"], ["commit.gpgsign", "false"]]) git(dir, "config", key, value);
  if (remote !== null) git(dir, "remote", "add", "origin", remote);
  return dir;
};
/** A line is words; `cwd`, `input` and `env` may follow. */
const shell = (home, cwd, env = {}) => async (words, over = {}) => {
  const args = typeof words === "string" ? words.split(" ") : words;
  let [out, err] = ["", ""];
  const io = { out: (text) => (out += text), err: (text) => (err += text), readStdin: async () => over.input ?? "" };
  const code = await main(args, io, { ...process.env, NF_HOME: home, NF_OFFLINE: "1", ...env, ...over.env }, over.cwd ?? cwd);
  return { code, out, err };
};
/** A change is only taken once: `NF_CASES_JSON` decides which of its two outputs tells it. */
const jsonFirst = process.env.NF_CASES_JSON === "1";
const twice = (nf) => async (words, over) => {
  const args = typeof words === "string" ? words.split(" ") : words;
  const [text, json] = [() => nf(args, over), () => nf([...args, "--json"], over)];
  if (!jsonFirst) return text().then(json);
  const told = await json();
  await text();
  return told;
};
const each = async (nf, lines) => {
  for (const line of lines) await nf(...(Array.isArray(line) && typeof line[1] === "object" ? line : [line]));
};
const lab = async (env, prefix = "T") => {
  const [home, repo] = [folder("home-"), repository()];
  const nf = shell(home, repo, env);
  const base = commit(repo, "start.txt");
  await nf(`init --name lamp --prefix ${prefix}`);
  return { home, repo, base, nf, both: twice(nf) };
};
const add = (nf, title, ...more) => nf(["task", "add", "--title", title, "--goal", `make ${title}`, "--acceptance", "it works", "--acceptance", "it is fast", ...more]);
const START = "--kind implementation --mechanism delegate_task --provider pi --model small/model".split(" ");

/** What T3 would say it can run, with the models of `POLICY`. */
const CATALOG = JSON.stringify({
  parentThreadId: "thread-0", inheritedProviderInstanceId: "pi", inheritedModel: "small/model", inheritedOptions: [], runtimeMode: "full-access", interactionMode: "default",
  providers: [["pi", ["small/model", "old/model"]], ["codex", ["big-model"]]].map(([id, models]) => ({
    providerInstanceId: id, driverKind: id, displayName: id, omittedModels: 0, canRunChildTask: true, canRunCrossProviderChildTask: true, constraints: [],
    models: models.map((model) => ({ id: model, label: model, options: [{ id: "reasoningEffort", values: ["low", "high"], default: "low" }] })),
  })),
});

const POLICY = `version: 1
analysis_mode: review
profiles:
  bounded:
    - { provider: pi, model: small/model }
    - { provider: codex, model: big-model, options: { reasoningEffort: high } }
  review:
    requires_approval: true
    candidates:
      - { provider: codex, model: big-model }
disabled: [ "pi:old/model" ]
context_transfer: { default: fresh, never_reuse_for: [ review ] }
recovery: { pi_usage_limit_with_reset: schedule_task, max_repair_cycles: 2, reasoning_escalations: 1, quota_block_minutes: 30, quota_probe_minutes: 10 }
review_gate: { default: always }
`;

describe("projects", () => {
  test("init, its options and its refusals", async () => {
    const [home, plain, repo, other] = [folder("home-"), folder("plain ñ-"), repository("río"), repository("lamp")];
    const nf = shell(home, plain);
    await each(twice(nf), ["status", "init", "init --prefix ab", ["init", "--prefix", "Ñ"], "init --prefix TOOLONGPREFIX", ["init", "--name", ""], ["init", "--name", "  spaced ñ "], "init --prefix PL", "init --name again --prefix PX", "status"]);
    for (const [cwd, words] of [[repo, "init --prefix PL"], [repo, "init"], [repo, "init --coordinator-thread-id thread-1 --coordinator-environment-id local --coordinator-thread-link t3-thread://v2/local/thread-1"], [other, "init --name lamp --prefix LA"], [other, "project set"], [other, "project set --prefix LB"], [other, "project set --prefix PL"], [other, "project set --prefix lc"], [other, "task add --title one --goal g --acceptance a"], [other, "project set --prefix LD"], [other, "task list"], [other, "status"]]) await twice(nf)(words, { cwd });
    mkdirSync(join(other, "deep"));
    for (const words of ["status", "status --project lamp", "status --project LD", "status --project ld", "status --project nobody", "status --project=", "task list --project LD", "task list --all-projects", "task show LD-001", "task show LB-001", "task show PL-001"]) for (const cwd of [plain, repo, join(other, "deep"), folder("outside-")]) await nf(words, { cwd });
    await each(nf, [["status", { cwd: plain, env: { NF_PROJECT: "LD" } }], ["status", { cwd: plain, env: { NF_PROJECT: "nobody" } }]].map(([words, over]) => [[words], over]));
    commit(other, "a.txt");
    const tree = join(folder("trees-"), "tree");
    git(other, "worktree", "add", "-q", "-b", "side", tree);
    for (const words of ["status", "init", "task add --title two --goal g --acceptance a"]) await twice(nf)(words, { cwd: tree });
    const clone = join(folder("clone-"), "clone");
    git(other, "clone", "-q", other, clone);
    for (const words of ["status", "init", "init --prefix CL", "status"]) await twice(nf)(words, { cwd: clone });
  });

  test("coordinators and the project of a thread", async () => {
    const { both } = await lab();
    await each(both, ["coordinator register", "coordinator register --thread thread-1", "coordinator register --thread thread-1", "coordinator register --thread thread-2 --actor coordinator", ["coordinator", "register", "--thread", "  "], "status", "coordinator register --thread thread-1 --project nobody"]);
    for (const actor of ["coordinator", "user", "worker", "system", "x", ""]) await both(["task", "add", "--title", `by ${actor}`, "--goal", "g", "--acceptance", "a", "--actor", actor]);
    for (const env of [{ T3CODE_THREAD_ID: "thread-1" }, { T3CODE_THREAD_ID: "thread-9" }, { T3CODE_THREAD_ID: "" }]) for (const words of ["task set T-001 --status working", "task add --title x --goal g --acceptance a", "task check T-001 --item 1 --result pass", "status"]) await both(words, { env });
  });
});

describe("tasks", () => {
  test("every field of a new task", async () => {
    const { nf, both } = await lab();
    await add(nf, "first");
    const base = ["task", "add", "--title", "t ñ 😀", "--goal", "line one\nline two", "--acceptance", "a"];
    for (const more of [[], ["--acceptance", " "], ["--acceptance", "a"], ["--depends-on", "T-001"], ["--depends-on", "T-001", "--depends-on", "t-001"], ["--depends-on", "T-999"], ["--depends-on", "X-1"], ["--parent", "T-001"], ["--parent", "T-404"], ["--parent", "1"], ["--status", "working"], ["--status", "proposed"], ["--status", "proposed", "--decision-needed", "which one?"], ["--status", "done"], ["--status", "nope"], ["--profile", "bounded"], ["--profile", "nope"], ["--profile", ""], ["--analysis-mode", "autonomous"], ["--analysis-mode", "x"], ["--strategy", "plan"], ["--strategy", "x"], ["--kind", "feature"], ["--kind", "design"], ["--kind", "x"], ["--ui"], ["--no-ui"], ["--authorization", "ask first"], ["--source", "issue 4"], ["--design-ref", "https://example.test/d"], ["--decision-needed", "?"]]) await both([...base, ...more]);
    await each(both, [["task", "add", "--title", " ", "--goal", "g", "--acceptance", "a"], "task add --title t --goal g", ["task", "add", "--title", "t", "--goal", " ", "--acceptance", "a"], "task list", "task list --full", "task list --status todo", "task list --status working,review", "task approve T-010", "task approve T-011 --reason ok --evidence chat", "task approve T-010", "task show T-010 --events", "task next", "status"]);
    for (const n of [1, 2, 3, 4, 8, 11, 14, 20]) await both(`task show T-${String(n).padStart(3, "0")}`);
  });

  test("changes of status, blockers and edits", async () => {
    const { nf, both } = await lab();
    for (const name of ["one", "two", "three", "four"]) await add(nf, name);
    for (const status of ["working", "review", "working", "blocked", "working", "todo", "done", "cancelled", "todo", "proposed", "in_review", ""]) await both(["task", "set", "T-001", "--status", status]);
    await each(both, [
      ["task", "set", "T-002", "--status", "blocked", "--blocker", "waiting for the key"], ["task", "set", "T-002", "--blocker", '{"class":"quota","detail":"x"}'], ["task", "set", "T-002", "--blocker", '{"kind":"external","text":"x","until":"2027-01-01"}'], ["task", "set", "T-002", "--blocker", '{"a":1}'], ["task", "set", "T-002", "--blocker", "[]"], ["task", "set", "T-002", "--blocker", "null"], ["task", "set", "T-002", "--blocker", ""],
      "task show T-002", "task set T-002 --status working", "task show T-002 --events", ["task", "set", "T-002", "--status", "blocked", "--decision-needed", "red or blue?"], "task show T-002", "task set T-002 --status todo --reason later",
      "task set T-003 --status cancelled --superseded-by T-004", "task set T-003 --status cancelled --superseded-by T-404", "task set T-003 --status cancelled --superseded-by T-003", "task set T-003 --status cancelled --reason dup", "task set T-003 --title changed", "task set T-003 --status todo", "task set T-003 --status todo --reopen", "task set T-003 --status todo --reopen --reason again", "task show T-003 --events",
      "task set T-004 --title new --goal other --profile bounded --analysis-mode autonomous --strategy plan --kind design --ui --authorization none", "task set T-004 --no-ui", ["task", "set", "T-004", "--profile", ""], "task set T-004 --kind nope", ["task", "set", "T-004", "--add-acceptance", "third", "--remove-acceptance", "1"], ["task", "set", "T-004", "--acceptance", "only"], ["task", "set", "T-004", "--remove-acceptance", "1"], ["task", "set", "T-004", "--evidence", "log"], "task set T-004 --status working --actor worker", "task set t-004 --status working", "task set T-04 --status working", "task set 4 --status working", "task set T-004 --status working --override --reason because", "task show T-004 --events",
    ]);
  });

  test("dependencies, parents and what comes next", async () => {
    const { nf, both } = await lab();
    for (const name of ["a", "b", "c", "d", "e"]) await add(nf, name);
    await each(both, ["task depend T-002 --on T-001", "task depend T-002 --on T-001", "task depend T-001 --on T-002", "task depend T-001 --on T-001", "task depend T-003 --on T-002 --kind blocks", "task depend T-003 --on T-002 --kind related", "task depend T-003 --on T-002 --kind needs", "task depend T-003 --on T-404", "task depend T-404 --on T-001", "task depend T-004 --on T-005 --parent", "task depend T-005 --on T-004 --parent", "task depend T-004 --on T-004 --parent", "task depend T-003 --on T-005 --parent", "task next", "task list", "task show T-002", "task show T-004", "task show T-005", "task accept T-005 --override --reason x", "task set T-001 --status working", "task set T-002 --status working", "task next", "status"]);
  });

  test("checks, approvals, acceptance and rejections", async () => {
    const { nf, both } = await lab();
    for (const name of ["a", "b", "c", "d"]) await add(nf, name);
    for (const words of ["--item 1 --result pass", "--item 1 --result fail", "--item 2 --result unverified", "--item 0 --result pass", "--item 3 --result pass", "--item 2 --result pass --evidence ran", "--item 1 --result nope", "--item 1 --result pending"]) await both(`task check T-001 ${words}`);
    await each(both, ["task accept T-001", "task check T-001 --item 1 --result pass --evidence ok", "task accept T-001", "task set T-001 --status working", "task set T-001 --status review", "task accept T-001 --actor worker", "task check T-001 --item 1 --result unverified", "task check T-001 --item 1 --result pass --evidence ok", "task check T-001 --item 2 --result pass", "task accept T-001 --reason fine --evidence log", "task accept T-001", "task reject T-001 --comment late", "task show T-001 --events", "task check T-002 --item 1 --result pass", "task check T-002 --item 2 --result pass", "task check T-003 --item 1 --result fail", "task check T-004 --item 1 --result pass", "task check T-004 --item 2 --result pass --evidence seen", "task approve T-002", "task approve T-002 --reason ok --evidence chat --approved-by-user", "task approve T-002", "task show T-002", "task reject T-002 --comment no", "task set T-003 --status working", "task set T-003 --status review --override --reason hurry", "task set T-002 --status working", "task set T-002 --status review", "task reject T-002 --comment no", "task show T-002 --events", "task intervene T-002 --note helped", "task intervene T-002 --note again", ["task", "intervene", "T-002", "--note", " "], "task accept T-002 --override", "task accept T-002 --override --reason urgent", "task set T-003 --status working", "task set T-003 --status review", "task accept T-003 --override --reason urgent --evidence none --actor user", "task set T-004 --status working", "task set T-004 --status review --reason ready", "task reject T-004 --comment darker", "task reject T-004 --comment again", "task show T-004", "task accept T-003 --approved-by-user", "task accept T-404", "task reject T-404 --comment x", "task intervene T-404 --note x", "task approve T-404", "task check T-404 --item 1 --result pass", "status", "task list"]);
  });
});

describe("attempts", () => {
  test("starts and their refusals", async () => {
    const { nf, both, home, base } = await lab();
    for (const name of ["a", "b", "c"]) await add(nf, name);
    writeFileSync(join(home, "policy.yaml"), POLICY);
    await nf("policy check", { input: CATALOG });
    const start = (key, ...more) => ["attempt", "start", key, ...more];
    await each(both, [
      start("T-001"), start("T-001", "--kind", "nope", ...START.slice(2)), start("T-001", ...START.slice(0, 2), "--mechanism", "nope", ...START.slice(4)), start("T-001", "--kind", "implementation"), start("T-001", "--profile", "bounded"), start("T-001", "--kind", "implementation", "--mechanism", "delegate_task", "--profile", "bounded"), start("T-001", ...START), start("T-404", ...START),
      start("T-002", ...START, "--options", '{"thinking":"high","n":3}', "--coordinator-model", "claude-x", "--reason", "try", "--context-mode", "fresh", "--branch", "feat/x", "--client-request-id", "key-1", "--base-commit", base, "--environment-id", "local"), start("T-002", ...START, "--client-request-id", "key-1"),
      start("T-003", ...START, "--options", "[]"), start("T-003", ...START, "--options", '{"a":{}}'), start("T-003", ...START, "--strategy", "nope"), start("T-003", ...START, "--strategy", "plan"), start("T-003", ...START, "--context-mode", "reuse"), start("T-003", ...START, "--context-mode", "nope"), start("T-003", ...START, "--context-mode", "fork", "--source-thread", "thread-1"), start("T-003", ...START, "--base-commit", "zz"), start("T-003", "--kind", "review", "--mechanism", "delegate_task", "--profile", "review"), start("T-003", "--kind", "review", "--mechanism", "delegate_task", "--provider", "pi", "--model", "old/model"), start("T-003", "--kind", "implementation", "--mechanism", "delegate_task", "--profile", "nope"), start("T-003", ...START, "--override"), start("T-003", ...START, "--override", "--reason", "both"),
      "attempt show T-001-A1", "attempt show T-002-A1", "attempt show T-003-A1", "attempt show T-404-A1", "attempt show A1", "task show T-003 --events", "status", "task list",
    ]);
  });

  test("updates and ends", async () => {
    const { nf, both } = await lab();
    for (const name of ["a", "b", "c", "d", "e", "f"]) await add(nf, name);
    for (const n of [1, 2, 3, 4, 5, 6]) await nf(["attempt", "start", `T-00${n}`, ...START]);
    await each(both, [
      "attempt update T-001-A1", "attempt update T-001-A1 --status active --thread-id thread-7 --thread-link t3-thread://v2/local/thread-7 --t3-task-id task-9 --environment-id vps --executed-model small/model-2 --worktree /tmp/x --branch feat/y --pr https://example.test/pull/4 --diff-location here", "attempt update T-001-A1 --status nope", "attempt update T-001-A1 --status succeeded",
      ["attempt", "update", "T-001-A1", "--add-commit", "abc1234", "--add-commit", "def5678", "--add-check", '{"command":"bun test","result":"pass","detail":"all"}'], ["attempt", "update", "T-001-A1", "--add-commit", " "], ["attempt", "update", "T-001-A1", "--add-fallback", '{"agent":{"provider":"pi","model":"m"},"reason":"quota"}'], ["attempt", "update", "T-001-A1", "--add-fallback", '{"agent":{}}'], ["attempt", "update", "T-001-A1", "--worktree", ""], "attempt update T-001-A1 --pr 7", "attempt update T-001-A1 --actor worker --branch feat/z", "attempt show T-001-A1",
      "attempt finish T-001-A1 --status succeeded", "attempt finish T-001-A1 --status succeeded --outcome done", "attempt finish T-001-A1 --status failed", "attempt update T-001-A1 --branch late", "attempt finish T-002-A1 --status failed", "attempt finish T-002-A1 --status failed --failure-class quota --failure-detail limit --retry-at 2027-01-01T00:00:00Z --last-verified step --remaining rest", "attempt finish T-003-A1 --status failed --failure-class nope", "attempt finish T-003-A1 --status failed --failure-class quota --retry-at tomorrow", "attempt finish T-003-A1 --status superseded --failure-class context", "attempt finish T-003-A1 --status failed --failure-class quota --failure-detail x --retry-at 2027-01-01T00:00:00Z", "attempt finish T-004-A1 --status cancelled --reason stop", "attempt finish T-005-A1 --status nope", "attempt finish T-005-A1 --status succeeded --verdict accept", "attempt finish T-005-A1 --status succeeded --reviewed-head zz", "attempt finish T-005-A1 --status succeeded --verdict accept --reviewed-head abcdef1", "attempt finish T-005-A1 --status succeeded --override", "attempt finish T-005-A1 --status succeeded --override --reason x --outcome ñ", ["attempt", "finish", "T-006-A1", "--status", "failed", "--failure-detail", '{"error":{"message":"429 usage limit, resets at 2027-02-01T00:00:00Z"}}'],
      "route list", "task show T-002 --events", "task show T-003 --events", "status", "task list", "stats", "stats task T-002", "stats --by model", "stats --by attempt",
    ]);
  });

  test("files attached and taken away", async () => {
    const { nf, both, repo } = await lab();
    await add(nf, "a");
    await nf(["attempt", "start", "T-001", ...START]);
    writeFileSync(join(repo, "shot.png"), Buffer.from("89504e470d0a1a0a0000", "hex"));
    writeFileSync(join(repo, "notes ñ.md"), "# hello\n");
    writeFileSync(join(repo, "empty.txt"), "");
    const attach = (...more) => ["attempt", "attach", "T-001-A1", ...more];
    await each(nf, [attach("--file", "shot.png"), attach("--file", "shot.png", "--kind", "screenshot"), attach("--file", "shot.png", "--kind", "screenshot", "--theme", "light", "--json"), attach("--file", "shot.png", "--kind", "screenshot", "--theme", "light", "--json"), attach("--file", "shot.png", "--kind", "screenshot", "--theme", "dark", "--name", "other ñ"), attach("--file", "shot.png", "--kind", "screenshot", "--theme", "red"), attach("--file", "notes ñ.md", "--kind", "file", "--json"), attach("--file", "notes ñ.md", "--kind", "recording"), attach("--file", "notes ñ.md", "--kind", "artifact"), attach("--file", "empty.txt", "--kind", "file"), attach("--file", "absent.txt", "--kind", "file"), attach("--file", ".", "--kind", "file"), attach("--file", "shot.png", "--kind", "nope"), attach("--file", "shot.png", "--kind", "screenshot", "--theme", "light", "--name", "a/b"), ["attempt", "attach", "T-404-A1", "--file", "shot.png", "--kind", "screenshot", "--theme", "light"]]);
    const listed = await both("attempt show T-001-A1 --attachments");
    const ids = [...listed.out.matchAll(/"id":"([0-9A-Z]{26})","attempt_id"/g)].map(([, id]) => id);
    await each(nf, [["attempt", "detach", "T-001-A1", "nope"], ...ids.slice(0, 1).flatMap((id) => [["attempt", "detach", "T-001-A1", id], ["attempt", "detach", "T-001-A1", id]]), ...ids.slice(1, 3).map((id) => ["attempt", "detach", "T-001-A1", id, "--delete-file", "--json"]), ["attempt", "detach", "T-001-A1", "other ñ"], ["attempt", "detach", "T-001-A1", "shot", "--json"]]);
    await each(both, ["attempt show T-001-A1", "attempt show T-001-A1 --attachments", "attempt show T-001-A1 --reports", "task show T-001 --events", "clean --older-than 0", "clean"]);
  });

  test("what T3 knows about them", async () => {
    const state = t3State();
    const { nf, both } = await lab({ NF_T3_STATE: state.file });
    const at = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
    for (let n = 1; n <= 8; n += 1) {
      await add(nf, `task ${n}`);
      await nf(["attempt", "start", `T-00${n}`, ...START, "--client-request-id", `key-${n}`]);
    }
    for (const n of [1, 2, 3, 4, 5]) thread(state.db, `thread-${n}`, n === 5 ? { deletedAt: at(3) } : {});
    for (const n of [1, 2, 3, 4, 5]) await nf(`attempt update T-00${n}-A1 --thread-id thread-${n} --status active`);
    run(state.db, { id: "run-1", thread: "thread-1", ordinal: 1, status: "running", requestedAt: at(200) });
    turnItem(state.db, { id: "item-1", thread: "thread-1", run: "run-1", updatedAt: at(2) });
    run(state.db, { id: "run-2", thread: "thread-2", ordinal: 1, status: "failed", requestedAt: at(90), completedAt: at(60) });
    turnItem(state.db, { id: "item-2", thread: "thread-2", run: "run-2", updatedAt: at(61), type: "error", failure: { class: "usage_limit", message: "usage limit reached, resets at 2027-01-01T00:00:00Z" } });
    run(state.db, { id: "run-3", thread: "thread-3", ordinal: 1, status: "completed", requestedAt: at(90), completedAt: at(30) });
    run(state.db, { id: "run-4", thread: "thread-4", ordinal: 1, status: "running", requestedAt: at(300) });
    turnItem(state.db, { id: "item-4", thread: "thread-4", run: "run-4", updatedAt: at(240) });
    waitingRequest(state.db, { id: "ask-1", thread: "thread-4", node: "node-4", run: "run-4", createdAt: at(10) });
    const child = delegatedThreadId("key-6");
    thread(state.db, child);
    delegation(state.db, { id: "sub-6", parent: "thread-0", child, prompt: "do it", startedAt: at(4) });
    run(state.db, { id: "run-6", thread: child, ordinal: 1, status: "running", requestedAt: at(4) });
    userMessage(state.db, { id: "message-1", thread: child, run: "run-6", text: "go", createdAt: at(4) });
    await each(both, ["status", "attempt reconcile", "attempt reconcile --stall-minutes 1", "attempt reconcile T-002-A1", "attempt show T-001-A1", "attempt show T-006-A1", "task show T-002", "attempt reconcile --apply", "attempt reconcile --apply", "status", "task list", "task show T-006 --events", "route list", "sync --dry-run", "sync"]);
    state.db.close();
  });
});

describe("questions", () => {
  test("asked, listed, withdrawn and answered", async () => {
    const t3 = fakeT3();
    t3.configure({ json: { ok: true, messageId: "m-1" } });
    const { nf, both } = await lab({ NF_T3_CLI: t3.command });
    for (const name of ["a", "b"]) await add(nf, name);
    const ask = (...more) => ["question", "ask", "--thread", "thread-1", "--title", "Red or blue?", "--context", "The lamp needs a colour", "--option", "Red", "--option", "Blue: calmer", ...more];
    await each(both, [
      ask(), ask("--recommend", "1"), ask("--recommend", "1", "--why", "warm"), ask("--recommend", "9", "--why", "x"), ask("--recommend", "Red", "--why", "x"), ask("--recommend", "2", "--why", "ñ", "--blocks", "T-001"), ask("--recommend", "1", "--why", "x", "--blocks", "T-404"), ask("--recommend", "1", "--why", "x", "--blocks", "T-001", "--blocks", "T-002", "--environment-id", "vps"),
      ["question", "ask", "--thread", "thread-1", "--title", "Free text?", "--context", "no options"], ["question", "ask", "--thread", "thread-1", "--title", " ", "--context", "x"], ["question", "ask", "--thread", "thread-1", "--title", "One", "--context", "x", "--option", "only"], [["question", "ask", "--thread", "thread-2", "--title", "From stdin", "--context", "-"], { input: "a long\ncontext ñ\n" }], [["question", "ask", "--thread", "thread-2", "--title", "Empty stdin", "--context", "-"], { input: "" }],
      "question list", "question list --all", "question list --state waiting", "question list --state withdrawn", "question list --state answered", "question list --thread thread-2", "question list --search blue", "question list --search", "question list --all-projects",
    ]);
    const listed = JSON.parse((await nf("question list --all --json")).out);
    const keys = (Array.isArray(listed) ? listed : (listed.questions ?? [])).map((one) => one.key ?? one.id);
    for (const [n, key] of keys.slice(0, 7).entries()) {
      const words = [["withdraw", key, "--reason", "not needed"], ["answered", key, "--option", "1"], ["answered", key, "--text", "Blue ñ"], ["answered", key, "--option", "9"], ["withdraw", key], ["answered", key, "--option", "2", "--text", "and dim"], ["withdraw", key, "--reason", "x", "--force", "said so"]][n];
      await both(["question", ...words]);
      await both(["question", "answered", key, "--text", "again"]);
      await both(["question", "withdraw", key, "--reason", "again"]);
      await both(["question", "answered", key, "--text", "forced", "--force", "said in chat"]);
    }
    await each(both, ["question answered Q-404 --option 1", "question withdraw Q-404 --reason x", "question list --all", "status", "task show T-001", "task show T-001 --events"]);
  });
});

describe("policy and routes", () => {
  test("a policy from the catalog, its proposals and the routes it gives", async () => {
    const { both, home } = await lab();
    const catalog = (name) => join(core, `t3-capabilities-${name}.json`);
    await each(both, [
      "policy status", "policy show", "policy show --profile bounded", "policy show --profile nope", "policy resolve bounded", "policy resolve nope", "policy check --file", ["policy", "check", "--file", catalog("local")], ["policy", "check", "--file", catalog("local"), "--env", "vps"], ["policy", "check", "--file", catalog("unknown")], [["policy", "check"], { input: readFileSync(catalog("local"), "utf8") }], [["policy", "check"], { input: "" }], [["policy", "check"], { input: "{no" }], [["policy", "check"], { input: "{}" }],
      "policy status", ["policy", "propose", "--file", catalog("local")], "policy apply", "policy status", ["policy", "propose", "--file", catalog("frontier")], ["policy", "propose", "--file", catalog("frontier"), "--reorder"], ["policy", "propose", "--file", catalog("vps"), "--env", "vps"], "policy apply", "policy status", "policy show", ["policy", "propose", "--init", "--file", catalog("local")],
      "policy resolve bounded", "policy resolve bounded --env vps", "policy resolve bounded --env nope", "policy resolve bounded --exclude pi:opencode-go/deepseek-v4.1-flash", "policy resolve reasoning --approved", "policy resolve review", "policy resolve reasoning --exclude a:b --exclude c:d",
    ]);
    writeFileSync(join(home, "policy.yaml"), "version: 9\nprofiles: 3\n");
    await each(both, ["policy status", "policy show", "policy resolve bounded", "policy apply"]);
    writeFileSync(join(home, "policy.yaml"), "a: [\n");
    writeFileSync(join(home, "policy.proposal.json"), "{");
    await each(both, ["status", "attempt start T-001 --profile bounded"]);
  });

  test("blocked routes, probes and what they change", async () => {
    const { nf, both, home } = await lab();
    writeFileSync(join(home, "policy.yaml"), POLICY);
    await add(nf, "a");
    const route = "--provider pi --model small/model";
    await each(both, ["route list", "policy resolve bounded", `route block ${route} --reason quota`, `route block ${route} --reason quota`, "route list", "policy resolve bounded", `route probe-result fail ${route}`, `route probe-result fail ${route} --note still`, `route probe-result ok ${route} --note back`, `route probe-result ok ${route}`, "route list", `route block ${route} --reason quota --reset-at 2027-01-01`, `route block ${route} --reason quota --reset-at 2027-01-01T10:00`, `route block ${route} --reason quota --reset-at 2027-01-01T10:00:00+08:00 --evidence 429`, `route block ${route} --reason quota --reset-at 2020-01-01T00:00:00Z`, `route block ${route} --reason availability --evidence down`, `route block ${route} --reason auth`, `route block ${route} --reason outage`, `route block ${route} --reason nope`, "route list", "policy resolve bounded", `attempt start T-001 --kind implementation --mechanism delegate_task ${route}`, "attempt start T-001 --kind implementation --mechanism delegate_task --profile bounded", `route unblock ${route}`, `route unblock ${route}`, "route block --provider codex --model big-model --reason quota", "route block --provider x --model y --reason quota", "route unblock --all", "route unblock --all", "route list", "route probe-result ok --provider no --model body"]);
    for (const [at, over] of [["2027-03-28 02:30", {}], ["2027/01/02", {}], ["Jan 2, 2027 10:00", {}], ["2027-01-01T10:00:00.123456Z", {}], ["1800000000000", {}]]) await both(["route", "block", ...route.split(" "), "--reason", "quota", "--reset-at", at], over);
  });
});

describe("stores and sources with odd rows", () => {
  const filled = async (seed) => {
    const sources = folder("sources-");
    const file = (name) => join(sources, name);
    oddState(file("state.sqlite"), { seed, rows: 300, strange: seed % 2 === 0 ? 3 : 0 });
    oddSessions(file("pi"), (path, text) => {
      mkdirSync(join(path, ".."), { recursive: true });
      writeFileSync(path, text);
    }, seed);
    writeFileSync(file("rates.json"), JSON.stringify({ fetchedAtMs: Date.UTC(2026, 0, 4), document: RATES }));
    writeFileSync(file("bad.json"), "{");
    const { home, repo, nf, both } = await lab({ NF_T3_STATE: file("state.sqlite"), NF_PI_SESSIONS: file("pi"), NF_PRICES: file("rates.json") }, "LA");
    await nf("route list");
    fillStore(join(home, "nf.db"), { seed, tasks: 40, events: 500 });
    return { file, home, repo, nf, both: (words, over) => both([...(typeof words === "string" ? words.split(" ") : words), "--project", "Demo"], over) };
  };
  const BY = ["coordinator", "month", "task", "profile", "model", "attempt", "context", "strategy", "review"];
  for (const seed of [1, 2, 3])
    test(`reads ${seed}`, async () => {
      const { both, file } = await filled(seed);
      await each(both, ["status", "task list", "task list --full", "task list --status done", "task next", "route list", "question list --all"]);
      for (const by of BY.filter((_, index) => index % 3 === seed - 1)) await each(both, [`stats --by ${by}`]);
      await each(both, ["stats", ["stats", { env: { NF_PRICES: file("bad.json") } }], "stats --by coordinator --profile-breakdown"].map((one) => (Array.isArray(one) ? [["stats"], one[1]] : one)));
      for (const n of [1, 4, 8, 11, 19, 25].map((n) => n + 9 * (seed - 1))) await each(both, [`task show T-${String(n).padStart(3, "0")}`, `task show T-${String(n).padStart(3, "0")} --events`, `stats task T-${String(n).padStart(3, "0")}`, `attempt show T-${String(n).padStart(3, "0")}-A1`]);
    });
  test("syncs", async () => {
    const { both, nf, file, home } = await filled(4);
    await each(both, ["sync --dry-run", "sync --source pi", "sync --source t3", "sync", "sync", "sync --coordinator-thread thread-5 --coordinator-thread thread-6", "sync --coordinator-thread absent", "stats", "status"]);
    writeFileSync(file("bad.sqlite"), "not a database, only a text long enough to be read as one".repeat(20));
    for (const env of [{ NF_T3_STATE: file("absent.sqlite") }, { NF_T3_STATE: file("bad.sqlite") }, { NF_PI_SESSIONS: file("absent") }]) await each(both, [["sync", { env }], ["status", { env }]].map(([words, over]) => [[words], over]));
    copyFileSync(join(core, "openrouter-models.json"), join(home, "openrouter-models.json"));
    await each(both, ["stats", "stats --by model"]);
    await nf("stats --all-projects");
    await nf("stats --all-projects --json");
    await nf("stats --all-projects --by model --json");
    await nf("task list --all-projects");
    await nf("task list --all-projects --json");
  });
});

describe("the care of a home", () => {
  test("imports", async () => {
    const { both, repo } = await lab();
    writeFileSync(join(repo, "tasks.json"), readFileSync(join(core, "tasks-v1.json")));
    for (const [name, text] of [["bad.json", "{"], ["list.json", "[]"], ["odd.json", '{"schema_version":1,"tasks":[{"id":"x"}]}'], ["none.json", "{}"], ["latin.json", Buffer.from([0x7b, 0xff, 0x7d])]]) writeFileSync(join(repo, name), text);
    await each(both, ["import", "import absent.json", "import bad.json", "import list.json", "import odd.json", "import none.json", "import latin.json", "import .", "import tasks.json", "import tasks.json", "status", "task list", "task show T-001", "task show T-002 --events", "import a b"]);
  });

  test("backups, cleaning and skills", async () => {
    const { nf, home, repo } = await lab();
    const both = twice(nf);
    await add(nf, "a");
    mkdirSync(join(home, "boards"));
    for (let day = 10; day < 24; day += 1) writeFileSync(join(home, "boards", `lamp-202601${day}T000000Z.html`), "x".repeat(day));
    mkdirSync(join(home, "backups"), { recursive: true });
    for (let day = 10; day < 20; day += 1) writeFileSync(join(home, "backups", `nf-202601${day}T000000Z.db`), "x".repeat(day * 200));
    writeFileSync(join(home, "backups", "notes.txt"), "mine");
    await each(both, ["backup", "clean", "clean --keep-backups 1 --keep-boards 0", "clean --keep-boards 3 --yes", "clean --yes", "clean --yes", "backup"]);
    const user = folder("user ñ-");
    mkdirSync(join(user, ".claude"), { recursive: true });
    const link = (...more) => ["skills", "link", "--home", user, ...more];
    await each(both, [link("--dry-run"), link(), link(), link("--force")]);
    mkdirSync(join(user, ".agents", "skills"), { recursive: true });
    const second = folder("user2-");
    mkdirSync(join(second, ".claude", "skills", "nf-meta"), { recursive: true });
    writeFileSync(join(second, ".claude", "skills", "nf-meta", "SKILL.md"), "mine\n");
    await each(both, [["skills", "link", "--home", second, "--dry-run"], ["skills", "link", "--home", second], ["skills", "link", "--home", second, "--force"], ["skills", "link", "--home", join(second, "absent")]]);
    await each(both, ["t3 init --port 5001", "t3 init", "t3 init --port 5001"]);
    writeFileSync(join(repo, "t3.json"), '{\r\n  "scripts": [{"name":"x","command":"y","icon":"nope"}]\r\n}');
    await both("t3 init");
    writeFileSync(join(repo, "t3.json"), '{"$schema":"s","z":1,"scripts":[{"name":"Board","command":"old"},{"name":"x","command":"y"}],"1":2}');
    await both("t3 init");
  });
});

describe("whole workflows", () => {
  test("every change says who made it", async () => {
    const { nf, repo, base } = await lab();
    const file = join(repo, "shot.png");
    writeFileSync(file, "png");
    writeFileSync(join(repo, "worker.md"), "Never touch the port.\n");
    for (const [n, role] of ["user", "worker", "reviewer", "system"].entries()) {
      const key = `T-00${2 * n + 1}`;
      const other = `T-00${2 * n + 2}`;
      const lines = [
        ["task", "add", "--title", "one", "--goal", "g", "--acceptance", "a", "--status", "proposed"], ["task", "add", "--title", "two", "--goal", "g", "--acceptance", "a"],
        ["task", "approve", key], ["task", "depend", key, "--on", other], ["task", "set", other, "--title", "renamed"], ["task", "check", other, "--item", "1", "--result", "pass"],
        ["attempt", "start", other, ...START, "--base-commit", base], ["attempt", "update", `${other}-A1`, "--branch", "main", "--thread-id", `thread-${n}`], ["attempt", "report", `${other}-A1`, "--kind", "result", "--check", "1=seen"], ["attempt", "attach", `${other}-A1`, "--file", file, "--kind", "file"], ["brief", "lint", "--source", "start.txt", "worker.md", "--attempt", `${other}-A1`], ["attempt", "detach", `${other}-A1`, "shot"],
        ["review", "decide", other, "--base", "main", "--head", "main"], ["task", "deliver", other, "--pass", "all"], ["attempt", "finish", `${other}-A1`, "--status", "succeeded", "--outcome", "ok"], ["attempt", "start", other, "--repair-of", `${other}-A1`, "--base-commit", base],
        ["task", "set", other, "--status", "blocked"], ["task", "set", other, "--status", "todo"], ["task", "set", other, "--status", "working"], ["task", "check", other, "--item", "1", "--result", "pass"], ["attempt", "finish", `${other}-A2`, "--status", "cancelled"], ["task", "set", other, "--status", "review"], ["task", "reject", other, "--comment", "no"], ["task", "intervene", other, "--note", "help"], ["task", "check", other, "--item", "1", "--result", "pass"], ["task", "set", other, "--status", "review"], ["task", "accept", other],
        ["question", "ask", "--thread", "thread-1", "--title", "q", "--context", "c"], ["question", "answered", `T-Q${2 * n + 1}`, "--text", "yes"], ["question", "ask", "--thread", "thread-1", "--title", "q", "--context", "c"], ["question", "withdraw", `T-Q${2 * n + 2}`, "--reason", "no"], ["task", "show", other, "--events"],
      ];
      for (const words of lines) await nf([...words, "--actor", role], { input: "done" });
    }
  });

  const workflow = async (json) => {
    const t3 = fakeT3();
    t3.configure({ json: { ok: true, messageId: "m-1" } });
    const { home, repo, base, nf } = await lab({ NF_T3_CLI: t3.command });
    const say = (words, over) => nf([...(typeof words === "string" ? words.split(" ") : words), ...(json ? ["--json"] : [])], over);
    writeFileSync(join(home, "policy.yaml"), POLICY);
    await nf("policy check", { input: CATALOG });
    const work = join(folder("work-"), "tree");
    git(repo, "worktree", "add", "-q", "-b", "feat/lamp", work);
    await say("coordinator register --thread thread-0");
    await say(["task", "add", "--title", "Lamp", "--goal", "light", "--acceptance", "it lights", "--acceptance", "it is off by day", "--profile", "bounded", "--status", "proposed"]);
    await say("task add --title Shade --goal cover --acceptance fits --depends-on T-001");
    await each(say, ["task approve T-001", "task next", "policy resolve bounded", ["attempt", "start", "T-001", "--kind", "implementation", "--mechanism", "delegate_task", "--profile", "bounded", "--base-commit", base, "--branch", "feat/lamp"], `attempt update T-001-A1 --thread-id thread-1 --worktree ${work.replaceAll("\\", "/")} --status active`]);
    const report = (key, kind, body, ...more) => say(["attempt", "report", key, "--kind", kind, ...more], { cwd: work, input: body });
    await report("T-001-A1", "checkpoint", "half way\n");
    commit(work, "lamp.txt", "on\n".repeat(30));
    await report("T-001-A1", "checkpoint", "", "--check", "1=saw it");
    writeFileSync(join(work, "report.md"), "all done ñ\n");
    await report("T-001-A1", "result", "", "--file", "report.md", "--check", "1=saw it", "--check", "2=waited");
    git(work, "add", "-A");
    git(work, "commit", "-q", "-m", "report");
    await report("T-001-A1", "result", "done", "--check", "1=saw it", "--check", "2=waited");
    await each(say, ["attempt show T-001-A1 --reports", "attempt finish T-001-A1 --status succeeded --outcome done", "review decide T-001", "review decide T-001 --base main --head feat/lamp", `review decide T-001 --base ${base}`, "review decide T-001 --base nope", "review decide T-404", "task show T-001"]);
    await each(say, ["task deliver T-001 --pass 1", "task deliver T-001 --pass 3", "task deliver T-001 --pass all --pr 7", "task deliver T-001 --attempt T-001-A9", "attempt start T-001 --kind review --mechanism delegate_task --profile review", "attempt start T-001 --kind review --mechanism delegate_task --provider codex --model big-model"]);
    const head = git(work, "rev-parse", "HEAD");
    await each(say, [`attempt finish T-001-A2 --status succeeded --verdict changes --reviewed-head ${head} --outcome fix`, "task accept T-001", "attempt start T-001 --repair-of T-001-A1", "attempt start T-001 --repair-of T-001-A2", "attempt show T-001-A3"]);
    commit(work, "fix.txt");
    await report("T-001-A3", "result", "fixed", "--check", "1=again", "--check", "2=again");
    await each(say, ["task deliver T-001 --pass all --pr https://example.test/acme/lamp/pull/7", "attempt finish T-001-A3 --status succeeded --outcome fixed", "review decide T-001", "attempt start T-001 --kind review --mechanism delegate_task --provider codex --model big-model", `attempt finish T-001-A4 --status succeeded --verdict accept --reviewed-head ${git(work, "rev-parse", "HEAD")} --outcome fine`, "task check T-001 --item 1 --result pass --evidence saw", "task check T-001 --item 2 --result pass --evidence saw", "task set T-001 --status review", "task accept T-001 --reason good"]);
    git(repo, "merge", "-q", "--no-edit", "feat/lamp");
    await each(say, ["task accept T-001 --reason good", "task accept T-001 --reason good --approved-by-user", "task next", "task show T-001 --events", "task show T-001", "attempt reconcile", "stats", "stats task T-001", "status", "task reject T-001 --comment dark", "task list"]);
  };
  test("in words", () => workflow(false));
  test("in JSON", () => workflow(true));
});

/** Writes in a store what no command writes. */
const inStore = (home, ...statements) => {
  const db = new DatabaseSync(join(home, "nf.db"));
  for (const sql of statements) db.exec(sql);
  db.close();
};

describe("corners", () => {
  test("projects by id, path, remote and derived prefix", async () => {
    const { home, repo, nf, both } = await lab();
    const rows = () => { const db = new DatabaseSync(join(home, "nf.db")); const found = db.prepare("SELECT id FROM projects ORDER BY name").all(); db.close(); return found.map(({ id }) => id); };
    await each(both, ["task list", "task list --full", "task next", "stats", "stats --by strategy", "stats --by context", "stats --by coordinator", "stats --by review", "stats --by profile", "stats --all-projects", "stats --all-projects --by strategy", "stats --all-projects --by context", "stats --all-projects --by coordinator", "stats --all-projects --by coordinator --profile-breakdown", "stats --all-projects --by review", "stats --all-projects --by month", "stats --profile-breakdown", "stats nope", "stats task", "stats task T-001 --by model", "stats task T-001 --all-projects", "stats task T-001 --profile-breakdown", "stats --by review --profile-breakdown", "stats --by strategy --profile-breakdown", "stats --by nope", "sync --source nope", "init --prefix Ñ", "init --prefix TOOLONGPREFIX", "project set --prefix TOOLONGPREFIX", ["project", "set", "--prefix", " lm "], "project set --prefix T"]);
    for (const name of ["lamp one", "lamp only", "lamp old", "Lamp of", "ñandú", "a b c d", "x", "9 lives", "lamp-ola", "LampOne", "---"]) {
      const cwd = repository("house", null);
      await both(["init", "--name", name], { cwd });
      await both("status", { cwd });
    }
    const inner = (base) => { const cwd = join(folder(base), "same"); mkdirSync(cwd); git(cwd, "init", "-q", "-b", "main"); return cwd; };
    for (const cwd of [inner("first-"), inner("second-")]) await both("init", { cwd });
    await each(both, [["status", "--project", rows()[0]], ["status", "--project", repo], ["status", "--project", repo.replaceAll("\\", "/")], ["status", "--project", repo.toUpperCase()]]);
    inStore(home, "UPDATE projects SET name = 'twin' WHERE name IN ('lamp one', 'lamp old')");
    await each(both, ["status --project twin", "task list --project twin"]);
  });

  test("links that wait on each other", async () => {
    const { nf, both, home } = await lab();
    for (const name of ["a", "b", "c", "d", "e", "f"]) await add(nf, name);
    await each(both, ["task depend T-002 --on T-001 --kind parent", "task depend T-002 --on T-003", "task depend T-003 --on T-001", "task depend T-001 --on T-004", "task depend T-004 --on T-002", "task depend T-003 --on T-001 --kind parent", "task show T-001", "task next", "task depend T-005 --on T-001 --kind parent", "task depend T-005 --on T-006 --kind parent"]);
    for (const n of [1, 2, 6]) for (const item of [1, 2]) await nf(`task check T-00${n} --item ${item} --result pass --evidence cmd:ok`);
    for (const n of [1, 6]) for (const status of ["working", "review"]) await nf(`task set T-00${n} --status ${status}`);
    await each(both, ["task accept T-001", "task accept T-006", "task accept T-001 --override"]);
    inStore(home, "INSERT OR IGNORE INTO task_deps (task_id, depends_on_task_id, kind) SELECT a.id, b.id, 'needs' FROM tasks a, tasks b WHERE (a.key, b.key) IN (('T-003', 'T-001'), ('T-002', 'T-003'))");
    await each(both, ["task accept T-001", "task accept T-006", "task next", "task depend T-004 --on T-006", "task depend T-001 --on T-004"]);
    inStore(home, "DELETE FROM task_deps", "INSERT INTO task_deps (task_id, depends_on_task_id, kind) SELECT a.id, b.id, 'parent' FROM tasks a, tasks b WHERE (a.key, b.key) IN (('T-002', 'T-001'), ('T-003', 'T-002'), ('T-001', 'T-003'))");
    await each(both, ["task accept T-001", "task accept T-001 --override --reason x"]);
  });

  test("reviews one after another", async () => {
    const { nf, both } = await lab();
    const [one, two] = ["1111111aaaa", "2222222bbbb"];
    const review = (key, n, verdict, ...more) => [["attempt", "start", key, "--kind", "review", ...START.slice(2)], ["attempt", "finish", `${key}-A${n}`, "--status", "succeeded", "--outcome", "read", "--verdict", verdict, ...more]];
    const integrate = (key, ...more) => ["attempt", "start", key, "--kind", "integration", ...START.slice(2), "--branch", "main", ...more];
    const passed = async (key) => { for (const item of [1, 2]) await nf(`task check ${key} --item ${item} --result pass`); };
    for (const name of ["a", "b", "c", "d"]) await add(nf, name);
    await each(both, [integrate("T-001"), ...review("T-001", 1, "changes"), integrate("T-001"), "task accept T-001", ["attempt", "start", "T-001", ...START], integrate("T-001"), "attempt finish T-001-A2 --status succeeded", integrate("T-001"), `attempt update T-001-A2 --add-commit ${one}`, integrate("T-001"), ...review("T-001", 3, "accept"), integrate("T-001"), "task accept T-001", ...review("T-001", 4, "changes", "--reviewed-head", one), integrate("T-001"), "task accept T-001", "task set T-001 --status review", "task accept T-001", ...review("T-001", 5, "accept", "--reviewed-head", one), integrate("T-001", "--override", "--reason", "x"), "attempt finish T-001-A6 --status cancelled"]);
    await passed("T-001");
    await each(both, ["task set T-001 --status review", "task accept T-001", "task accept T-001 --reason fine"]);
    await nf(["attempt", "start", "T-002", ...START]);
    await passed("T-002");
    await each(both, [`attempt update T-002-A1 --add-commit ${one}`, "attempt finish T-002-A1 --status succeeded", ...review("T-002", 2, "changes", "--reviewed-head", one), "task accept T-002", integrate("T-002"), ...review("T-002", 3, "accept", "--reviewed-head", two), "task accept T-002", integrate("T-002"), `attempt update T-002-A1 --add-commit ${two}`, integrate("T-002"), "task accept T-002", "stats --by review"]);
    await each(both, [["attempt", "start", "T-003", ...START], ["attempt", "update", "T-003-A1", "--add-commit", one, "--add-commit", two, "--branch", "x"], "attempt finish T-003-A1 --status succeeded --override --reason now", ...review("T-003", 2, "accept", "--reviewed-head", one), integrate("T-003"), "attempt show T-003-A2", ...review("T-003", 3, "changes", "--reviewed-head", two), "task accept T-003 --override --reason now", "task show T-003 --events"]);
  });

  test("attempts that do not fit", async () => {
    const { nf, both, home, repo } = await lab();
    for (const name of ["a", "b", "c", "d"]) await add(nf, name);
    const start = (key, ...more) => ["attempt", "start", key, ...START, ...more];
    await each(both, [["attempt", "start", "T-001", "--kind", "implementation", "--mechanism", "delegate_task", "--override", "--reason", "no route"], "attempt update T-001-A1 --thread-id thread-1", "attempt finish T-001-A1 --status failed", "attempt start T-001 --kind implementation --mechanism send_thread --context-mode reuse --source-thread thread-1 --provider pi", "attempt start T-001 --kind implementation --mechanism send_thread --context-mode reuse --source-thread thread-1"]);
    inStore(home, "UPDATE attempts SET model = 'other' WHERE key = 'T-001-A1'");
    await each(both, [start("T-001", "--context-mode", "reuse", "--source-thread", "thread-1"), start("T-002", "--context-mode", "reuse", "--source-thread", "thread-1"), start("T-002", "--context-mode", "reuse", "--source-thread", "nobody"), start("T-002", "--context-mode", "reuse")]);
    await each(both, [start("T-002", "--repair-of", "T-001-A1"), start("T-002", "--repair-of", "T-001-A9"), start("T-002", "--repair-of", "T-002-A1", "--override", "--reason", "x"), "attempt start T-002 --repair-of T-001-A1", "attempt start T-002 --repair-of nope", "task set T-003 --status cancelled", start("T-003"), "attempt start T-003 --kind review --mechanism delegate_task --provider pi --model small/model", "attempt start T-003 --kind research --mechanism delegate_task --provider pi --model small/model"]);
    await nf(start("T-004"));
    inStore(home, "UPDATE attempts SET fallbacks = '{}' WHERE key = 'T-004-A1'");
    await each(both, ["attempt show T-004-A1", ["attempt", "update", "T-004-A1", "--add-fallback", '{"agent":{"provider":"pi","model":"m"},"reason":"quota"}'], ["attempt", "update", "T-004-A1", "--add-check", "{no"], ["attempt", "update", "T-004-A1", "--add-check", '{"command":"x"}'], ["attempt", "update", "T-004-A1", "--add-check", '{"command":" ","result":"pass"}'], ["attempt", "update", "T-004-A1", "--add-fallback", "{no"], ["attempt", "update", "T-004-A1", "--pr", ""], "attempt show T-004-A1"]);
    writeFileSync(join(repo, "long.txt"), "ñ".repeat(256 * 1024));
    writeFileSync(join(repo, "longer.txt"), `${"ñ".repeat(256 * 1024)}x`);
    await each(nf, ["attempt report T-004-A1 --kind result --file longer.txt", "attempt report T-004-A1 --kind result --file long.txt", "attempt report T-004-A1 --kind result --file absent.txt", "attempt report T-004-A1 --kind nope --file long.txt", "attempt report T-004-A1 --kind result"]);
    await each(both, ["task check T-004 --item 1 --result pass --evidence cmd:ok", "task check T-004 --item 2 --result fail", "attempt finish T-004-A1 --status failed", start("T-004"), "task show T-004", "task set T-004 --status review", "attempt finish T-004-A2 --status succeeded", "task accept T-004", "task check T-004 --item 1 --result pass --evidence cmd:again", "task show T-004", "task list --full", ["task", "set", "T-004", "--source", "", "--design-ref", ""], ["task", "set", "T-004", "--kind", ""], ["task", "set", "T-004", "--strategy", "", "--analysis-mode", ""], "task check T-004 --result pass", ["task", "set", "T-004", "--superseded-by", ""]]);
  });

  test("questions by words", async () => {
    const { nf, both } = await lab();
    const ask = (title, context, ...more) => both(["question", "ask", "--thread", "thread-1", "--title", title, "--context", context, ...more]);
    await ask("100% or 50_%?", "a\\b ÑANDÚ", "--option", "All :: every one", "--option", "Half::no", "--recommend", "1", "--why", "round");
    await ask("Plain", "nothing here", "--option", " :: only detail", "--option", "b");
    for (const search of ["100%", "%", "_", "\\", "ñandú", "ÑANDÚ", "or 50", "OR plain", " "]) await both(["question", "list", "--all", "--search", search]);
    await each(both, ["question list --all --state waiting", ["question", "ask", "--title", "t", "--context", "c"], [["question", "ask", "--title", "t", "--context", "c"], { env: { T3CODE_THREAD_ID: "thread-7" } }], "question withdraw Q1 --reason x", "question withdraw t-q1 --reason x", "question withdraw q2 --reason x", "question withdraw 1 --reason x", "question withdraw X-Q1 --reason x", "question list --all"].map((one) => (Array.isArray(one) && typeof one[0] === "string" ? [one] : one)));
    await nf("task add --title x --goal g --acceptance a");
    await both("task next");
  });

  test("files to import", async () => {
    const { nf, both, repo, home } = await lab();
    const file = (name, tasks, more = {}) => writeFileSync(join(repo, name), JSON.stringify({ schema_version: 2, tasks, ...more }));
    const task = (id, more = {}) => ({ id, title: `task ${id}`, goal: "g", acceptance: ["a"], ...more });
    const attempt = (more = {}) => task("T-001", { attempts: [more] });
    file("full.json", [
      task("T-001", { goal: " ", description: [], status: "done", kind: "feature", analysis_mode: "review", strategy: "plan", accepted_first_pass: true, human_interventions: "3", source: ["a", { b: 1 }], evidence: { log: "x" }, blocker: "stuck", profile: "bounded", attempts: [{ mechanism: "teleport", status: "failed", worktree: "/tmp/x" }, { status: "succeeded", mechanism: "direct", fallbacks: [{ y: 1 }] }, { status: "failed", routing: { mode: "fork", considered: [{ x: 1 }] }, commits: [1, "abc"], failure: { class: "quota", evidence: ["one", 2] }, started_at: "2026-01-02T03:04:05Z", ended_at: "2026-01-02T04:04:05Z" }, { status: "failed", repair_of: "T-001-A1", failure: { class: "auth", detail: { a: 1 } }, checks: [{ command: "x", result: "pass" }] }, { status: "cancelled", repair_of: "T-001-A44" }] }),
      task("t-2", { superseded_by: "T-001", accepted_first_pass: false, human_interventions: -2, depends_on: ["T-001", "t3"], acceptance: [{ text: "one", result: "pass", evidence: "seen" }, { check: "two", result: "fail" }, { description: "three" }], decision_needed: "which?", blocker: { class: "external" } }),
      task("T3", { superseded_by: "T-404", human_interventions: "many", acceptance: [], authorization: { push: false }, blocker: [], depends_on: "T-001" }),
      task("T-004", { status: 7 }),
    ].slice(0, 3), { coordinator: { environment_id: "local", thread_id: "thread-1", thread_link: "t3-thread://v2/local/thread-1" } });
    const wrong = {
      "no-tasks.json": undefined, "string-task.json": ["x"], "no-id.json": [{ title: "x" }], "zero.json": [task("T-000")], "number.json": [task(3)], "other-prefix.json": [task("LAMPS-1")], "no-title.json": [{ id: "T-001" }], "status.json": [task("T-004", { status: 7 })], "mode.json": [task("T-004", { analysis_mode: "x" })], "acceptance.json": [task("T-004", { acceptance: ["a", {}] })], "result.json": [task("T-004", { acceptance: [{ text: "a", result: "x" }] })], "unknown-need.json": [task("T-004", { depends_on: ["T-099"] })], "self.json": [task("T-004", { depends_on: ["T-004"] })], "text-attempt.json": [attempt("x")], "foreign.json": [attempt({ id: "T-002-A1" })], "attempt-key.json": [attempt({ id: "x" })], "attempt-kind.json": [attempt({ kind: "x" })], "attempt-status.json": [attempt({ status: "x" })],
    };
    for (const [name, tasks] of Object.entries(wrong)) file(name, tasks);
    writeFileSync(join(repo, "version.json"), '{"schema_version":3,"tasks":[]}');
    for (const name of [...Object.keys(wrong), "version.json"]) await nf(["import", name]);
    await each(both, ["import full.json", "import full.json", "task show T-001 --events", "task show T-002", "task show T-003", "attempt show T-001-A1", "attempt show T-001-A2", "attempt show T-001-A3", "attempt show T-001-A4", "status", "task list --full", "stats", "stats --by strategy"]);
    await add(nf, "later");
    await each(both, ["import full.json", "task list"]);
    inStore(home, "UPDATE tasks SET blocker = '{no', source = '[1]'");
    await each(both, ["task show T-001", "task list", "status"]);
  });

  test("a policy with every cap and a catalog that is not one", async () => {
    const { nf, both, home, repo, base } = await lab();
    for (const name of ["a", "b", "c"]) await add(nf, name);
    const policy = (gate, limits = "") => writeFileSync(join(home, "policy.yaml"), POLICY.replace("review_gate: { default: always }", `review_gate: ${gate}`) + limits);
    policy("{ default: sample, sample_rate: 0.5 }", "limits: { max_writers: 1, max_reviews: 1, per_route: { 'pi:small/model': 1 } }\n");
    await nf("policy check", { input: CATALOG });
    const review = (key) => ["attempt", "start", key, "--kind", "review", ...START.slice(2)];
    await each(both, ["policy show", ["attempt", "start", "T-001", ...START], ["attempt", "start", "T-002", ...START], ["attempt", "start", "T-002", "--kind", "implementation", "--mechanism", "delegate_task", "--profile", "bounded"], review("T-001"), review("T-002"), ["attempt", "start", "T-002", "--kind", "research", ...START.slice(2)], ["attempt", "start", "T-002", ...START, "--override", "--reason", "x"], "task show T-002 --events", "attempt show T-001-A1"]);
    writeFileSync(join(repo, "package.json"), '{"dependencies":{"a":"1"}}');
    const head = commit(repo, "b.txt");
    for (const gate of ["{ default: sample, sample_rate: 0.5 }", "{ default: sample }", "{ default: sample, sample_rate: 1 }", "{ default: never }", "{}", "{ default: never, always_when: { kinds: [ design ] } }", "{ default: never, always_when: { strategy: [ plan ] } }", "{ default: never, always_when: { manifest_changed: any } }", "{ default: never, always_when: { manifest_changed: non_registry } }", "{ default: never, always_when: { unverified_acceptance: true } }", "{ default: always, never_when: { all_acceptance_by_command: true } }", "{ default: always, never_when: { diff_lines_under: 500 } }", "{ default: never, always_when: { paths: [ '*.json' ] } }", "{ default: never, always_when: { diff_lines_over: 0 } }"]) {
      policy(gate);
      for (const key of ["T-003", "T-002"]) await nf(["review", "decide", key, "--base", base, "--head", head]);
      if (gate === "{}") await each(nf, ["task check T-003 --item 1 --result pass --evidence cmd:ok", "task check T-003 --item 2 --result pass --evidence cmd:ok", "task set T-003 --kind design --strategy plan"]);
    }
    inStore(home, "UPDATE attempts SET branch = 'gone' WHERE key = 'T-001-A1'");
    await each(both, ["review decide T-001", "review decide T-003", "review decide T-001 --head gone"]);
    const odd = JSON.parse(CATALOG);
    odd.providers[0].canRunCrossProviderChildTask = false;
    odd.providers[0].canRunChildTask = false;
    odd.providers[1].models[0].options = [{ id: "reasoningEffort", values: ["low"] }, { id: "reasoningEffort", values: ["low", "max"] }];
    await each(both, [[["policy", "check"], { input: JSON.stringify(odd) }], "policy resolve bounded", "policy status", "policy show"]);
    odd.providers[1].models[0].options = [];
    await each(both, [[["policy", "check"], { input: JSON.stringify(odd) }], "policy resolve bounded", "policy status"]);
    inStore(home, "UPDATE catalog_snapshots SET providers = '{no'");
    await each(both, ["policy show", "policy status", "policy resolve bounded", "attempt start T-003 --kind implementation --mechanism delegate_task --profile bounded", "policy propose"]);
    await each(both, [[["policy", "check"], { input: CATALOG }], "policy resolve bounded"]);
  });

  test("what cannot be deleted, and only worktrees to list", async () => {
    const { home, repo, nf, both } = await lab();
    const trees = folder("trees-");
    const [kept, lost] = ["kept", "lost"].map((name) => join(trees, name).replaceAll("\\", "/"));
    for (const [name, path] of [["one", kept], ["two", lost]]) git(repo, "worktree", "add", "-q", "-b", name, path);
    git(repo, "worktree", "lock", kept);
    rmSync(join(lost, ".git"));
    writeFileSync(join(lost, ".git"), "gitdir: nowhere\n");
    git(repo, "worktree", "prune", "--expire", "now");
    await each(both, ["clean", "clean --yes"]);
    await add(nf, "a");
    await nf(["attempt", "start", "T-001", ...START]);
    for (const path of [kept, join(folder("elsewhere-"), "gone"), folder("plain-")]) await nf(["attempt", "update", "T-001-A1", "--worktree", path]);
    await each(both, ["clean", "clean --yes"]);
    mkdirSync(join(home, "boards", "lamp-20260110T000000Z.html"), { recursive: true });
    writeFileSync(join(home, "boards", "lamp-20260111T000000Z.html"), "x");
    writeFileSync(join(home, "boards", "lamp-20260111T000000Z.json"), "{}");
    writeFileSync(join(home, "boards", "other board.html"), "x");
    await each(both, ["clean --keep-boards 0", "clean --keep-boards 0 --yes", "clean --keep-boards 0 --yes", "clean --keep-backups 0", "clean --older-than 0 --keep-boards x"]);
  });

  test("only worktrees to list", async () => {
    const { repo, both } = await lab();
    const trees = folder("trees-");
    git(repo, "worktree", "add", "-q", join(trees, "known"));
    mkdirSync(join(trees, "pruned"));
    writeFileSync(join(trees, "pruned", ".git"), `gitdir: ${join(repo, ".git", "worktrees", "pruned")}\n`);
    await each(both, ["clean", "clean --yes"]);
  });

  test("a policy with numbers out of range", async () => {
    const { nf, home } = await lab();
    for (const [from, to] of [["default: always", "default: sample, sample_rate: 2"], ["default: always", "default: sample, sample_rate: -0.5"], ["default: always", "default: always, always_when: { diff_lines_over: -1 }"], ['disabled: [ "pi:old/model" ]', "disabled: [nowhere, 'pi:', ':x', 'pi:small/model']"], ["analysis_mode: review", "analysis_mode: review\nanalysis_mode: review"]]) {
      writeFileSync(join(home, "policy.yaml"), POLICY.replace(from, to));
      await each(nf, ["policy show", "policy resolve bounded", "policy check"]);
    }
  });

  test("work that does not match what its attempt recorded", async () => {
    const { nf, both, repo, base, home } = await lab();
    for (const name of ["a", "b", "c", "d"]) await add(nf, name);
    const [first, second] = [commit(repo, "one.txt"), commit(repo, "two.txt")];
    await each(nf, [["attempt", "start", "T-001", ...START, "--base-commit", base], ["attempt", "update", "T-001-A1", "--add-commit", first, "--add-commit", second]]);
    git(repo, "reset", "-q", "--hard", first);
    await nf("attempt report T-001-A1 --kind checkpoint", { input: "back at the first commit" });
    git(repo, "checkout", "-q", "--orphan", "empty");
    await nf("attempt report T-001-A1 --kind checkpoint", { input: "no commit here" });
    git(repo, "checkout", "-q", "-f", "main");
    await both("attempt show T-001-A1");
    git(repo, "checkout", "-q", "-b", "side");
    const [third, fourth] = [commit(repo, "three.txt"), commit(repo, "four.txt")];
    await each(both, [["attempt", "start", "T-003", ...START, "--base-commit", first], ["attempt", "update", "T-003-A1", "--add-commit", fourth, "--add-commit", third]]);
    await nf("attempt report T-003-A1 --kind checkpoint", { input: "recorded backwards" });
    git(repo, "checkout", "-q", "--detach", third);
    await nf("attempt report T-003-A1 --kind checkpoint", { input: "on no branch" });
    await both("attempt update T-003-A1 --branch side");
    await nf("attempt report T-003-A1 --kind checkpoint", { input: "on no branch, with one recorded" });
    git(repo, "checkout", "-q", "main");
    for (const [n, half] of [[1, "--provider codex"], [2, "--model other"]])
      await each(both, [`attempt start T-004 --kind research --mechanism t3_thread_launch ${half} --override --reason free --client-request-id half-${n}`, `attempt update T-004-A${n} --thread-id half-${n}`, `attempt finish T-004-A${n} --status succeeded`, ["attempt", "start", "T-004", ...START, "--context-mode", "reuse", "--source-thread", `half-${n}`]]);
    await both("task show T-004 --events");
    await each(both, [["attempt", "start", "T-002", ...START, "--base-commit", base], "attempt update T-002-A1 --branch gone", "attempt finish T-002-A1 --status failed", ["attempt", "start", "T-002", ...START, "--repair-of", "T-002-A1"], "review decide T-002"]);
    inStore(home, "UPDATE attempts SET branch = NULL WHERE key = 'T-002-A2'");
    await each(both, ["review decide T-002", ["review", "decide", "T-002", "--base", base]]);
  });

  test("a verdict from before reviewed commits were recorded", async () => {
    const { nf, both, home } = await lab();
    await add(nf, "a");
    await each(nf, [["attempt", "start", "T-001", "--kind", "review", ...START.slice(2)], "attempt finish T-001-A1 --status succeeded --outcome read --verdict changes", "task check T-001 --item 1 --result pass", "task check T-001 --item 2 --result pass", "task set T-001 --status working", "task set T-001 --status review"]);
    inStore(home, "UPDATE attempts SET reviewed_head = NULL");
    await each(both, ["task accept T-001", "task accept T-001 --override --reason seen"]);
  });

  test("a screen whose change cannot be measured", async () => {
    const { nf, both, home, repo, base } = await lab();
    mkdirSync(join(home, "projects"), { recursive: true });
    writeFileSync(join(home, "projects", "T.yaml"), "ui:\n  review:\n    paths: [\"**\"]\n    maxChangedLines: 5\n");
    const head = commit(repo, "screen.txt");
    const ready = async (key, ...patch) => {
      await add(nf, key, "--ui");
      await nf(["attempt", "start", key, ...START, "--base-commit", base]);
      if (patch.length > 0) await nf(["attempt", "update", `${key}-A1`, ...patch]);
      for (const item of [1, 2]) await nf(`task check ${key} --item ${item} --result pass --evidence cmd:ok`);
      for (const theme of ["light", "dark"]) {
        writeFileSync(join(repo, `${theme}.png`), `pixels ${theme}`);
        await nf(["attempt", "attach", `${key}-A1`, "--kind", "screenshot", "--theme", theme, "--name", "screen", `${theme}.png`]);
        await nf(["attempt", "attach", `${key}-A1`, "--kind", "screenshot", "--theme", theme, "--name", "screen", "--file", `${theme}.png`]);
      }
      await nf(`attempt finish ${key}-A1 --status succeeded`);
      await each(both, [`task accept ${key}`, `task show ${key} --events`]);
    };
    await ready("T-001");
    await ready("T-002", "--add-commit", "1234567abcd");
    await ready("T-003", "--branch", "nowhere");
    await ready("T-004", "--add-commit", head);
  });

  test("the board of a project with everything", async () => {
    const { nf, repo, base, home } = await lab();
    for (const name of ["a", "b", "c"]) await add(nf, name);
    await each(nf, ["task depend T-002 --on T-001", "task depend T-003 --on T-001 --kind parent", ["attempt", "start", "T-001", ...START, "--base-commit", base], ["attempt", "update", "T-001-A1", "--add-commit", base, "--add-check", '{"command":"bun test","result":"pass"}', "--thread-id", "thread-1"], "attempt finish T-001-A1 --status failed --failure-class tool", ["attempt", "start", "T-001", ...START, "--repair-of", "T-001-A1", "--base-commit", base], ["attempt", "report", "T-001-A2", "--kind", "result", "--file", "start.txt"], "question ask --thread thread-1 --title q --context c --blocks T-002", "board --out here.html", "board --json", "board --format json", "board --out here.json --format json", "board --format nope", "board --all-projects --format json --out all.json"]);
    inStore(home, "DELETE FROM tasks WHERE key = 'T-404'");
    await nf(["board", "--out", join(repo, "absent", "deep", "here.html")]);
  });
});

describe("a random walk", () => {
  for (let seed = 1; seed <= 8; seed += 1)
    test(`number ${seed}`, async () => {
      const next = random(seed * 104_729);
      const pick = (list) => list[next(list.length)];
      const { nf, repo, base } = await lab();
      await nf("init");
      const heads = [base, commit(repo, "a.txt"), "HEAD", "0".repeat(40)];
      for (const name of ["one", "two", "three"]) await add(nf, name);
      for (const key of ["T-001", "T-002"]) await nf(["attempt", "start", key, ...START, "--base-commit", base]);
      const task = () => pick(["T-001", "T-002", "T-003", "T-004", "t-001"]);
      const attempt = () => `${pick(["T-001", "T-001", "T-002", "T-002", "T-003"])}-A${pick([1, 1, 1, 2, 2, 3])}`;
      const option = (name, values) => (next(100) < 35 ? [`--${name}`, pick(values)] : []);
      const text = ["x", "ñ 😀", "two\nlines", " ", "a \"quoted\" text"];
      const actor = () => option("actor", ["coordinator", "coordinator", "user", "worker"]);
      const lines = [
        () => ["task", "set", task(), "--status", pick(["todo", "working", "working", "review", "review", "blocked", "cancelled", "done"]), ...option("reason", text), ...(next(4) === 0 ? ["--override"] : []), ...(next(4) === 0 ? ["--reopen"] : []), ...actor()],
        () => ["task", "set", task(), ...option("title", text), ...option("goal", text), ...option("add-acceptance", text), ...option("remove-acceptance", ["1", "2", "3"]), ...option("blocker", text), ...option("profile", ["bounded", ""])],
        () => ["task", "check", task(), "--item", pick(["1", "2", "1", "2", "3"]), "--result", pick(["pass", "pass", "pass", "pass", "fail"]), ...option("evidence", text), ...actor()],
        () => ["task", "accept", task(), ...option("reason", text), ...option("evidence", text), ...(next(4) === 0 ? ["--override"] : []), ...(next(3) === 0 ? ["--approved-by-user"] : [])],
        () => ["task", "reject", task(), "--comment", pick(text), ...actor()],
        () => ["task", "approve", task(), ...option("reason", text)],
        () => ["task", "depend", task(), "--on", task(), ...(next(3) === 0 ? ["--parent"] : [])],
        () => ["task", "deliver", task(), ...option("pass", ["all", "1", "1,2"]), ...option("pr", ["7", "https://example.test/pull/3"]), ...option("attempt", [attempt()])],
        () => ["attempt", "start", task(), "--kind", pick(["implementation", "implementation", "review", "research"]), "--mechanism", pick(["delegate_task", "direct", "fork"]), "--provider", "pi", "--model", pick(["small/model", "big"]), ...option("base-commit", heads), ...option("strategy", ["direct", "plan"]), ...(next(5) === 0 ? ["--override"] : []), ...option("reason", text)],
        () => ["attempt", "start", task(), "--repair-of", attempt(), ...option("base-commit", heads)],
        () => ["attempt", "update", attempt(), ...option("status", ["active", "unknown", "dispatching"]), ...option("branch", ["main", "feat/x"]), ...option("add-commit", heads), ...option("thread-id", ["thread-1", "thread-2"]), ...option("pr", ["4"])],
        () => ["attempt", "finish", attempt(), "--status", pick(["succeeded", "succeeded", "failed", "cancelled", "superseded"]), ...option("outcome", text), ...option("verdict", ["accept", "changes"]), ...option("reviewed-head", heads), ...option("failure-class", ["quota", "auth", "context", "tool"]), ...option("failure-detail", ["usage limit reached", ...text]), ...actor()],
        () => ["attempt", "report", attempt(), "--kind", pick(["checkpoint", "result"]), ...option("check", ["1=a", "2=b"]), ...actor()],
        () => ["review", "decide", task(), ...option("base", ["main", ...heads]), ...option("head", heads)],
        () => ["question", "ask", "--thread", "thread-1", "--title", pick(text), "--context", pick(text), ...option("blocks", [task()])],
        () => ["task", "show", task(), ...(next(2) === 0 ? ["--events"] : [])],
        () => ["attempt", "show", attempt(), ...(next(2) === 0 ? ["--reports"] : [])],
        () => pick([["status"], ["task", "list"], ["task", "next"], ["stats"], ["route", "list"], ["attempt", "reconcile"]]),
      ];
      /** The way a task takes to its end, which chance alone seldom finds. */
      const journey = () => {
        const key = pick(["T-001", "T-002", "T-003"]);
        const checks = ["1", "2"].map((item) => ["task", "check", key, "--item", item, "--result", "pass", ...option("evidence", text)]);
        const end = pick([["task", "accept", key, ...option("reason", text), ...option("evidence", text), ...actor()], ["task", "reject", key, "--comment", "darker"], ["task", "accept", key, "--override", "--reason", "now"]]);
        const attempts = [1, 2, 3].map((n) => ["attempt", "finish", `${key}-A${n}`, "--status", "succeeded", "--outcome", "ok"]);
        return [["task", "set", key, "--status", "working"], ...checks, ...attempts.slice(0, next(4)), ["task", "set", key, "--status", "review", ...option("evidence", text)], end, ["task", "set", key, "--status", "todo", "--reopen", ...option("reason", text)]].slice(0, 6 + next(5));
      };
      for (let n = 0; n < 60; n += 1) {
        if (next(10) === 0) for (const words of journey()) await nf([...words, ...(next(2) === 0 ? ["--json"] : [])]);
        if (next(12) === 0) heads.push(commit(repo, `file-${n}.txt`));
        await nf([...pick(lines)(), ...(next(2) === 0 ? ["--json"] : [])], { input: pick(["done", "all good", "", "ñ\n"]) });
      }
    });
});
