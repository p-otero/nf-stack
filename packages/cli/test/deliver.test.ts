import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { delegatedThreadId, run as t3Run, t3State, thread } from "../../core/test/t3-state.ts";
import { main } from "../src/main.ts";

// `attempt report`, `task deliver` and the inherited repair, against temporary homes and real repos.
setDefaultTimeout(60_000);

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0)
    rmSync(dirs.pop() as string, { recursive: true, force: true, maxRetries: 5 });
});

function tmp(prefix: string): string {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), prefix)));
  dirs.push(dir);
  return dir;
}

const slashes = (path: string): string => path.replaceAll("\\", "/");

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function commit(cwd: string, file: string, text: string): string {
  writeFileSync(join(cwd, file), text, "utf8");
  git(cwd, "add", file);
  git(cwd, "commit", "-q", "-m", `edit ${file}`);
  return git(cwd, "rev-parse", "HEAD");
}

interface Run {
  code: number;
  out: string;
  err: string;
  json: () => any;
}

const POLICY = (gate: string, never = "review"): string => `version: 1
analysis_mode: review
profiles:
  bounded:
    - { provider: pi, model: small/model }
disabled: []
context_transfer: { default: fresh, never_reuse_for: [ ${never} ] }
recovery: { pi_usage_limit_with_reset: schedule_task, max_repair_cycles: 2, reasoning_escalations: 1 }
${gate}`;

const SKIP = "review_gate: { default: never }";
const ALWAYS = "review_gate: { default: always }";

interface Lab {
  home: string;
  root: string;
  /** A linked worktree on `feat/lamp`, where the worker runs. */
  work: string;
  base: string;
  t3: string;
  nf: (args: string[], options?: { cwd?: string; stdin?: string; t3?: string }) => Promise<Run>;
  ok: (args: string[], options?: { cwd?: string; stdin?: string; t3?: string }) => Promise<Run>;
  attempt: (key: string) => Promise<any>;
  task: () => Promise<any>;
  /** Every row of the store, to prove a refusal wrote nothing. */
  rows: () => string;
}

async function lab(options: { gate?: string; remote?: string } = {}): Promise<Lab> {
  const home = tmp("nf-deliver-home-");
  const root = tmp("nf-deliver-repo-");
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.name", "Test");
  git(root, "config", "user.email", "test@example.test");
  git(root, "config", "core.autocrlf", "false");
  git(root, "remote", "add", "origin", options.remote ?? "https://github.com/acme/lamp.git");
  const base = commit(root, "lamp.txt", "off\n");
  const work = join(tmp("nf-deliver-work-"), "tree");
  git(root, "worktree", "add", "-q", "-b", "feat/lamp", work);
  const t3 = join(home, "absent.sqlite");
  const nf: Lab["nf"] = async (args, over = {}) => {
    let out = "";
    let err = "";
    const code = await main(
      args,
      {
        out: (text) => {
          out += text;
        },
        err: (text) => {
          err += text;
        },
        readStdin: async () => over.stdin ?? "report body",
      },
      { ...process.env, NF_HOME: home, NF_OFFLINE: "1", NF_T3_STATE: over.t3 ?? t3 },
      over.cwd ?? root,
    );
    return { code, out, err, json: () => JSON.parse(out) };
  };
  const ok: Lab["ok"] = async (args, over) => {
    const result = await nf(args, over);
    expect({ args, code: result.code, err: result.code === 0 ? "" : result.err }).toEqual({
      args,
      code: 0,
      err: "",
    });
    return result;
  };
  await ok(["init", "--name", "lamp", "--prefix", "T"]);
  await ok([
    "task",
    "add",
    "--title",
    "Light the lamp",
    "--goal",
    "The lamp turns on",
    "--acceptance",
    "it turns on",
    "--acceptance",
    "it turns off",
  ]);
  writeFileSync(join(home, "policy.yaml"), POLICY(options.gate ?? SKIP), "utf8");
  return {
    home,
    root,
    work,
    base,
    t3,
    nf,
    ok,
    attempt: async (key) => (await ok(["attempt", "show", key, "--json"])).json(),
    task: async () => (await ok(["task", "show", "T-001", "--events", "--json"])).json(),
    rows: () => {
      const db = new DatabaseSync(join(home, "nf.db"), { readOnly: true });
      const tables = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .all() as { name: string }[];
      const dump = tables.map(({ name }) => [name, db.prepare(`SELECT * FROM "${name}"`).all()]);
      db.close();
      return JSON.stringify(dump);
    },
  };
}

const START = (kind: string, ...more: string[]): string[] => [
  "attempt",
  "start",
  "T-001",
  "--kind",
  kind,
  "--mechanism",
  "delegate_task",
  "--provider",
  "pi",
  "--model",
  "small/model",
  ...more,
];

const REPORT = (key: string, ...more: string[]): string[] => [
  "attempt",
  "report",
  key,
  "--kind",
  "result",
  ...more,
];

const BOTH = ["--check", "1=cmd: bun test on", "--check", "2=cmd: bun test off"];

describe("nf attempt report records where the work is", () => {
  test("worktree, branch and the commits since the base, newest last, once", async () => {
    const l = await lab();
    await l.ok(START("implementation", "--base-commit", l.base));
    const one = commit(l.work, "lamp.txt", "on\n");
    const two = commit(l.work, "switch.txt", "switch\n");
    const first = await l.ok(REPORT("T-001-A1"), { cwd: l.work });
    expect(first).toMatchObject({ out: "reported result for T-001-A1\n", err: "" });
    const recorded = await l.attempt("T-001-A1");
    expect(recorded).toMatchObject({
      worktree: slashes(l.work),
      branch: "feat/lamp",
      commits: [one, two],
      status: "dispatching",
    });
    await l.ok(REPORT("T-001-A1"), { cwd: l.work });
    const again = await l.attempt("T-001-A1");
    expect(again.commits).toEqual([one, two]);
    expect(again.reports).toHaveLength(2);
    const updates = (await l.task()).events.filter((e: any) => e.kind === "attempt_updated");
    expect(updates.map((e: any) => [e.note, e.actor_role])).toEqual([
      ["T-001-A1 report: worktree, branch, commit, commit", "worker"],
    ]);
    const three = commit(l.work, "lamp.txt", "brighter\n");
    await l.ok(REPORT("T-001-A1"), { cwd: l.work });
    expect((await l.attempt("T-001-A1")).commits).toEqual([one, two, three]);
  });

  test("explicit values win, and an earlier commit never lands behind a recorded one", async () => {
    const l = await lab();
    await l.ok(START("implementation", "--base-commit", l.base));
    commit(l.work, "lamp.txt", "on\n");
    const head = commit(l.work, "switch.txt", "switch\n");
    await l.ok([
      "attempt",
      "update",
      "T-001-A1",
      "--branch",
      "feat/planned",
      "--add-commit",
      head.slice(0, 10),
    ]);
    expect((await l.ok(REPORT("T-001-A1"), { cwd: l.work })).err).toBe("");
    expect(await l.attempt("T-001-A1")).toMatchObject({
      branch: "feat/planned",
      worktree: slashes(l.work),
      commits: [head.slice(0, 10)],
    });
  });

  test("a report from another checkout or branch than the recorded one adds nothing", async () => {
    const l = await lab();
    await l.ok(START("implementation", "--base-commit", l.base));
    const own = commit(l.work, "lamp.txt", "on\n");
    await l.ok(REPORT("T-001-A1"), { cwd: l.work });
    commit(l.root, "other.txt", "someone else\n");
    const elsewhere = await l.ok(REPORT("T-001-A1"), { cwd: l.root });
    expect(elsewhere.err).toContain("T-001-A1 records worktree");
    expect(await l.attempt("T-001-A1")).toMatchObject({ branch: "feat/lamp", commits: [own] });

    await l.ok(["attempt", "finish", "T-001-A1", "--status", "failed"]);
    await l.ok(START("implementation", "--base-commit", l.base, "--branch", "feat/lamp"));
    const onMain = await l.ok(REPORT("T-001-A2"), { cwd: l.root });
    expect(onMain.err).toContain("records branch feat/lamp, but");
    expect(await l.attempt("T-001-A2")).toMatchObject({ branch: "feat/lamp", commits: [] });
  });

  test("a live attempt follows a rename of the branch a report recorded", async () => {
    const l = await lab();
    await l.ok(START("implementation", "--base-commit", l.base));
    await l.ok(REPORT("T-001-A1"), { cwd: l.work });
    git(l.work, "branch", "-m", "feat/renamed");
    const head = commit(l.work, "lamp.txt", "on\n");
    await l.ok(REPORT("T-001-A1"), { cwd: l.work });
    expect(await l.attempt("T-001-A1")).toMatchObject({ branch: "feat/renamed", commits: [head] });
    await l.ok(["attempt", "finish", "T-001-A1", "--status", "failed"]);
    git(l.work, "checkout", "-q", "-b", "feat/next");
    await l.ok(REPORT("T-001-A1"), { cwd: l.work });
    expect((await l.attempt("T-001-A1")).branch).toBe("feat/renamed");
  });

  test("a merge from main adds the merge, not the commits main gained", async () => {
    const l = await lab();
    await l.ok(START("implementation", "--base-commit", l.base));
    const own = commit(l.work, "lamp.txt", "on\n");
    const theirs = commit(l.root, "other.txt", "someone else\n");
    git(l.work, "merge", "-q", "--no-edit", "main");
    const merge = git(l.work, "rev-parse", "HEAD");
    await l.ok(REPORT("T-001-A1"), { cwd: l.work });
    const { commits } = await l.attempt("T-001-A1");
    expect(commits).toEqual([own, merge]);
    expect(commits).not.toContain(theirs);
  });

  test("an integration never records its branch; a review or research records nothing", async () => {
    const l = await lab();
    await l.ok(
      START(
        "integration",
        "--branch",
        "main",
        "--base-commit",
        l.base,
        "--override",
        "--reason",
        "x",
      ),
    );
    const landed = commit(l.work, "lamp.txt", "on\n");
    await l.ok(REPORT("T-001-A1"), { cwd: l.work });
    expect(await l.attempt("T-001-A1")).toMatchObject({ branch: "main", commits: [landed] });
    await l.ok(["attempt", "finish", "T-001-A1", "--status", "failed"]);
    await l.ok(START("integration", "--override", "--reason", "x", "--base-commit", l.base));
    await l.ok(REPORT("T-001-A2"), { cwd: l.work });
    expect((await l.attempt("T-001-A2")).branch).toBeNull();
    for (const [key, kind] of [
      ["T-001-A3", "review"],
      ["T-001-A4", "research"],
    ] as const) {
      await l.ok(START(kind, "--base-commit", l.base));
      expect((await l.ok(REPORT(key), { cwd: l.work })).err).toBe("");
      expect(await l.attempt(key)).toMatchObject({ worktree: null, branch: null, commits: [] });
    }
  });

  test("what git cannot answer is a note, and the report is stored", async () => {
    const l = await lab();
    await l.ok(START("implementation"));
    const outside = tmp("nf-deliver-outside-");
    const away = await l.ok([...REPORT("T-001-A1"), "--project", "lamp"], { cwd: outside });
    expect(away.err).toContain("is not a checkout of lamp");
    expect((await l.attempt("T-001-A1")).worktree).toBeNull();

    writeFileSync(join(l.work, "draft.txt"), "unsaved\n", "utf8");
    const noBase = await l.ok(REPORT("T-001-A1"), { cwd: l.work });
    expect(noBase.err).toContain("1 uncommitted change,");
    expect(noBase.err).toContain("T-001-A1 has no base commit");
    expect(await l.attempt("T-001-A1")).toMatchObject({ branch: "feat/lamp", commits: [] });

    await l.ok(["attempt", "finish", "T-001-A1", "--status", "failed"]);
    const unrelated = commit(l.root, "other.txt", "main moved\n");
    await l.ok(START("implementation", "--base-commit", unrelated));
    commit(l.work, "lamp.txt", "on\n");
    const diverged = await l.ok(REPORT("T-001-A2"), { cwd: l.work });
    expect(diverged.err).toContain("is not an ancestor of HEAD");
    await l.ok(["attempt", "finish", "T-001-A2", "--status", "failed"]);
    await l.ok(START("implementation", "--base-commit", "0123456789"));
    const unknown = await l.ok(REPORT("T-001-A3"), { cwd: l.work });
    expect(unknown.err).toContain("git cannot resolve T-001-A3's base 0123456789");
    const last = await l.attempt("T-001-A3");
    expect(last).toMatchObject({ branch: "feat/lamp", commits: [] });
    expect(last.reports).toHaveLength(1);
  });
});

describe("proposed evidence", () => {
  test("a proposal leaves the acceptance alone and shows on the attempt", async () => {
    const l = await lab();
    await l.ok(START("implementation", "--base-commit", l.base));
    await l.ok(
      ["attempt", "update", "T-001-A1", "--add-check", '{"command":"bun lint","result":"pass"}'],
      { cwd: l.work },
    );
    await l.ok(REPORT("T-001-A1", ...BOTH), { cwd: l.work });
    await l.ok(REPORT("T-001-A1", ...BOTH), { cwd: l.work });
    expect((await l.attempt("T-001-A1")).checks).toEqual([
      { position: 1, command: "bun lint", result: "pass", detail: null },
      {
        position: 2,
        command: "cmd: bun test on",
        result: "pass",
        detail: "proposed for acceptance #1: it turns on",
      },
      {
        position: 3,
        command: "cmd: bun test off",
        result: "pass",
        detail: "proposed for acceptance #2: it turns off",
      },
    ]);
    expect((await l.task()).acceptance.map((item: any) => item.result)).toEqual([
      "unverified",
      "unverified",
    ]);
  });

  test("a bad proposal refuses the whole report", async () => {
    const l = await lab();
    await l.ok(START("implementation", "--base-commit", l.base));
    commit(l.work, "lamp.txt", "on\n");
    const before = l.rows();
    for (const [args, code, message] of [
      [["--check", "9=cmd: bun test"], 1, "T-001 has no acceptance item #9"],
      [["--check", "cmd: bun test"], 2, "--check needs <item>=<evidence>"],
      [["--check", "1= "], 2, "--check needs <item>=<evidence>"],
      [["--check", "1=a", "--check", "1=b"], 2, "names item 1 twice"],
    ] as const) {
      const refused = await l.nf(REPORT("T-001-A1", ...args), { cwd: l.work });
      expect(refused.code).toBe(code);
      expect(refused.err).toContain(message);
    }
    expect(l.rows()).toBe(before);
  });

  test("the newest proposal counts, and none survives a rewrite of its item", async () => {
    const l = await lab();
    await l.ok(START("implementation", "--base-commit", l.base));
    commit(l.work, "lamp.txt", "on\n");
    await l.ok(REPORT("T-001-A1", ...BOTH), { cwd: l.work });
    await l.ok(REPORT("T-001-A1", "--check", "1=cmd: bun test again"), { cwd: l.work });
    await l.ok(["task", "set", "T-001", "--remove-acceptance", "2", "--add-acceptance", "it dims"]);
    const refused = await l.nf(["task", "deliver", "T-001", "--pass", "all"]);
    expect(refused.code).toBe(1);
    expect(refused.err).toContain("#2 (it dims)");
    const delivered = (await l.ok(["task", "deliver", "T-001", "--pass", "1", "--json"])).json();
    expect(delivered.task.acceptance[0].evidence).toBe("cmd: bun test again");
  });
});

/** An implementation that committed once and proposed evidence for both items. */
async function reported(options: { gate?: string; remote?: string } = {}): Promise<Lab> {
  const l = await lab(options);
  await l.ok(START("implementation", "--base-commit", l.base));
  commit(l.work, "lamp.txt", "on\n");
  await l.ok(REPORT("T-001-A1", ...BOTH), { cwd: l.work });
  return l;
}

describe("nf task deliver", () => {
  test("finishes, records the PR, confirms the evidence, moves to review and decides", async () => {
    const l = await reported();
    const r = await l.ok(["task", "deliver", "T-001", "--pr", "7", "--pass", "all"]);
    expect(r.out).toBe(
      [
        "T-001  review    Light the lamp",
        "T-001-A1  succeeded  pr https://github.com/acme/lamp/pull/7",
        "passed: #1, #2",
        `review decision: T-001  skip  default  2 diff lines  default never`,
        `base ${l.base} head ${git(l.work, "rev-parse", "HEAD")}`,
        "next: nf task accept T-001  (once the change is merged)",
        "",
      ].join("\n"),
    );
    const task = await l.task();
    expect(task.status).toBe("review");
    expect(task.acceptance.map((item: any) => [item.result, item.evidence])).toEqual([
      ["pass", "cmd: bun test on"],
      ["pass", "cmd: bun test off"],
    ]);
    expect((await l.ok(["task", "accept", "T-001"])).out).toContain("first-pass=true");
  });

  test("a needed review names the command that starts it", async () => {
    const l = await reported({ gate: ALWAYS });
    const delivered = (await l.ok(["task", "deliver", "T-001", "--pass", "1,2", "--json"])).json();
    expect(delivered).toMatchObject({
      passed: [1, 2],
      unverified: [],
      decision: { review: true, rule: "default" },
      decision_error: null,
      next: ["nf attempt start T-001 --kind review --mechanism delegate_task"],
    });
  });

  test("unmarked items stay unverified, are listed and hold the task in working", async () => {
    const l = await reported();
    const r = await l.ok(["task", "deliver", "T-001", "--pass", "1"]);
    expect(r.out).toContain("T-001  working ");
    expect(r.out).toContain("T-001-A1  succeeded");
    expect(r.out).toContain("unverified: #2 it turns off  (proposed: cmd: bun test off)");
    expect(r.out).toContain("next: nf task deliver T-001 --pass 2\n");
    const after = (await l.ok(["task", "deliver", "T-001", "--pass", "2", "--json"])).json();
    expect(after.task.status).toBe("review");
    expect(after.passed).toEqual([2]);
    const plain = await l.ok(["task", "deliver", "T-001"]);
    expect(plain.out).toContain("T-001  review ");
  });

  test("an item checked by hand keeps its evidence when the rest is delivered with all", async () => {
    const l = await lab();
    await l.ok(START("implementation", "--base-commit", l.base));
    commit(l.work, "lamp.txt", "on\n");
    await l.ok(REPORT("T-001-A1", "--check", "1=cmd: bun test on"), { cwd: l.work });
    const refused = await l.nf(["task", "deliver", "T-001", "--pass", "all"]);
    expect(refused.err).toContain("then deliver again with --pass all or without that number");
    await l.ok([
      "task",
      "check",
      "T-001",
      "--item",
      "2",
      "--result",
      "pass",
      "--evidence",
      "by hand",
    ]);
    const delivered = (await l.ok(["task", "deliver", "T-001", "--pass", "all", "--json"])).json();
    expect(delivered.passed).toEqual([1]);
    expect(delivered.task.status).toBe("review");
    expect(delivered.task.acceptance[1].evidence).toBe("by hand");
  });

  test("a failing item asks for the repair", async () => {
    const l = await reported();
    await l.ok(["task", "check", "T-001", "--item", "2", "--result", "fail"]);
    const r = await l.ok(["task", "deliver", "T-001", "--pass", "1"]);
    expect(r.out).toContain("failing: #2 it turns off");
    expect(r.out).toContain("next: nf attempt start T-001 --repair-of T-001-A1\n");
  });

  test("a refusal writes nothing", async () => {
    const l = await lab({ remote: "https://example.test/lamp.git" });
    const none = await l.nf(["task", "deliver", "T-001"]);
    expect(none.code).toBe(1);
    expect(none.err).toContain("no live or succeeded implementation attempt");
    await l.ok(START("implementation", "--base-commit", l.base));
    commit(l.work, "lamp.txt", "on\n");
    await l.ok(REPORT("T-001-A1", "--check", "1=cmd: bun test on"), { cwd: l.work });
    await l.ok(START("research"));
    const before = l.rows();
    const url = "https://example.test/pull/7";
    for (const [args, code, message] of [
      [["--pass", "all", "--pr", url], 1, "nf task check T-001 --item 2 --result pass"],
      [["--pass", "1,2", "--pr", url], 1, "proposed no evidence for acceptance #2 (it turns off)"],
      [["--pass", "1,9", "--pr", url], 1, "T-001 has no acceptance item #9"],
      [["--pass", "one"], 2, "--pass needs acceptance numbers"],
      [["--pr", "7"], 2, "--pr needs a pull request URL"],
      [["--pr", ""], 2, "--pr needs a pull request URL"],
      [["--attempt", "T-001-A2"], 1, "only an implementation is delivered"],
      [["--attempt", "T-001-A9"], 1, "attempt T-001-A9 not found"],
    ] as const) {
      const refused = await l.nf(["task", "deliver", "T-001", ...args]);
      expect({ args, code: refused.code }).toEqual({ args, code });
      expect(refused.err).toContain(message);
    }
    expect(l.rows()).toBe(before);
  });

  test("the transition's own refusal rolls back the finish, the PR and the checks", async () => {
    const l = await reported();
    await l.ok(["task", "set", "T-001", "--status", "blocked"]);
    const before = l.rows();
    const blocked = await l.nf(["task", "deliver", "T-001", "--pass", "all", "--pr", "7"]);
    expect(blocked.code).toBe(1);
    expect(blocked.err).toContain("T-001: blocked -> review is not allowed");
    expect(l.rows()).toBe(before);
  });

  test("--attempt cannot deliver a failed or an outdated attempt, nor an integration", async () => {
    const l = await reported();
    await l.ok(["attempt", "finish", "T-001-A1", "--status", "failed"]);
    const failed = await l.nf(["task", "deliver", "T-001", "--attempt", "T-001-A1"]);
    expect(failed.err).toContain("T-001-A1 is failed");
    for (const key of ["T-001-A2", "T-001-A3"]) {
      await l.ok(START("implementation", "--base-commit", l.base));
      await l.ok(["attempt", "finish", key, "--status", "succeeded"]);
    }
    const old = await l.nf(["task", "deliver", "T-001", "--attempt", "T-001-A2"]);
    expect(old.err).toContain("T-001-A3 is succeeded");
    await l.ok(START("integration", "--branch", "main", "--override", "--reason", "x"));
    const live = await l.nf(["task", "deliver", "T-001"]);
    expect(live.err).toContain("nf attempt finish T-001-A4 --status succeeded");
    await l.ok(["attempt", "finish", "T-001-A4", "--status", "succeeded"]);
    const landed = await l.nf(["task", "deliver", "T-001"]);
    expect(landed.err).toContain("nf task accept T-001");
  });

  test("a decision that cannot be computed keeps the delivery and names the command", async () => {
    const l = await reported();
    const recorded = git(l.work, "rev-parse", "HEAD");
    const ahead = commit(l.work, "switch.txt", "switch\n");
    const r = await l.ok(["task", "deliver", "T-001", "--pass", "all"]);
    expect(r.out).toContain("T-001  review ");
    expect(r.out).toContain("delivered, but the review decision was not recorded: ");
    expect(r.out).toContain(recorded);
    expect(r.out).toContain(ahead);
    expect(r.out).toContain("next: nf review decide T-001 --head <sha>\n");
    const task = await l.task();
    expect(task.events.some((event: any) => event.kind === "review_decision")).toBe(false);
    await l.ok(["review", "decide", "T-001", "--head", ahead]);
  });

  test("a missing base asks for --base, and a broken policy for the plain command", async () => {
    const l = await lab();
    await l.ok(START("implementation"));
    await l.ok(REPORT("T-001-A1", ...BOTH), { cwd: l.work });
    const noBase = (await l.ok(["task", "deliver", "T-001", "--pass", "all", "--json"])).json();
    expect(noBase.decision).toBeNull();
    expect(noBase.decision_error).toContain("T-001-A1 has no base commit");
    expect(noBase.next).toEqual(["nf review decide T-001 --base <sha>"]);
    writeFileSync(join(l.home, "policy.yaml"), "version: nope\n", "utf8");
    const broken = (await l.ok(["task", "deliver", "T-001", "--json"])).json();
    expect(broken.task.status).toBe("review");
    expect(broken.decision_error).not.toBeNull();
    expect(broken.next).toEqual(["nf review decide T-001"]);
  });

  test("a report after a decision that skips the review makes it count no longer", async () => {
    const l = await reported();
    await l.ok(["task", "deliver", "T-001", "--pass", "all"]);
    commit(l.work, "switch.txt", "switch\n");
    await l.ok(REPORT("T-001-A1"), { cwd: l.work });
    const refused = await l.nf(START("integration", "--branch", "main"));
    expect(refused.code).toBe(1);
    expect(refused.err).toContain("T-001-A1 recorded a commit");
  });
});

/** A finished implementation with one commit, a thread and a whole route. */
async function finished(status = "succeeded"): Promise<Lab & { head: string }> {
  const l = await lab();
  await l.ok(
    START(
      "implementation",
      "--base-commit",
      l.base,
      "--options",
      '{"effort":"high"}',
      "--environment-id",
      "env-lamp",
    ),
  );
  const head = commit(l.work, "lamp.txt", "on\n");
  await l.ok(REPORT("T-001-A1"), { cwd: l.work });
  await l.ok(["attempt", "update", "T-001-A1", "--thread-id", "thread-lamp"]);
  await l.ok(["attempt", "finish", "T-001-A1", "--status", status]);
  return { ...l, head };
}

describe("nf attempt start --repair-of with no other flag", () => {
  test("continues the thread with its kind, route and the commit it ended at", async () => {
    const l = await finished();
    const started = await l.ok(["attempt", "start", "T-001", "--repair-of", "T-001-A1"]);
    expect(started.out).toBe("T-001-A2  lamp-T-001-A2\n");
    expect(started.err).toBe(
      `note: T-001-A2 continues T-001-A1 in thread thread-lamp, from base ${l.head}\n`,
    );
    expect(await l.attempt("T-001-A2")).toMatchObject({
      kind: "implementation",
      mechanism: "thread_send_reuse",
      context_mode: "reuse",
      thread_id: "thread-lamp",
      source_thread_id: "thread-lamp",
      provider_instance_id: "pi",
      model: "small/model",
      options: { effort: "high" },
      environment_id: "env-lamp",
      repair_of: "T-001-A1",
      base_commit: l.head,
      branch: null,
    });
    const repair = commit(l.work, "lamp.txt", "on, repaired\n");
    await l.ok(REPORT("T-001-A2", ...BOTH), { cwd: l.work });
    expect((await l.attempt("T-001-A2")).commits).toEqual([repair]);
    const delivered = (await l.ok(["task", "deliver", "T-001", "--pass", "all", "--json"])).json();
    expect(delivered.decision).toMatchObject({ base: l.base, head: repair });
  });

  test("an explicit flag beside it still counts", async () => {
    const l = await finished();
    await l.ok([
      "attempt",
      "start",
      "T-001",
      "--repair-of",
      "T-001-A1",
      "--base-commit",
      l.base,
      "--reason",
      "the lamp flickers",
    ]);
    expect(await l.attempt("T-001-A2")).toMatchObject({
      base_commit: l.base,
      reason: "the lamp flickers",
      mechanism: "thread_send_reuse",
    });
  });

  test("naming how to run it keeps the call as it was", async () => {
    const l = await finished();
    await l.ok(START("implementation", "--repair-of", "T-001-A1"));
    expect(await l.attempt("T-001-A2")).toMatchObject({
      mechanism: "delegate_task",
      context_mode: "fresh",
      thread_id: null,
      base_commit: null,
      environment_id: null,
    });
    const half = await l.nf([
      "attempt",
      "start",
      "T-001",
      "--repair-of",
      "T-001-A1",
      "--kind",
      "implementation",
    ]);
    expect(half.code).toBe(2);
    expect(half.err).toContain("missing --mechanism");
    const plain = await l.nf(["attempt", "start", "T-001"]);
    expect(plain.err).toContain("missing --kind");
  });

  test("says why it cannot continue, and what to pass", async () => {
    const l = await lab();
    const repair = ["attempt", "start", "T-001", "--repair-of", "T-001-A1"];
    expect((await l.nf(repair)).err).toContain("repair-of T-001-A1 not found");
    await l.ok(START("implementation"));
    expect((await l.nf(repair)).err).toContain("T-001-A1 is still dispatching; finish it first");
    await l.ok(["attempt", "finish", "T-001-A1", "--status", "failed"]);
    const noThread = await l.nf(repair);
    expect(noThread.code).toBe(1);
    expect(noThread.err).toContain("nf attempt update T-001-A1 --thread-id <thread>");
    expect(noThread.err).toContain("--kind implementation, --mechanism delegate_task");
    await l.ok(["attempt", "update", "T-001-A1", "--thread-id", "thread-lamp"]);
    const noBase = await l.nf(repair);
    expect(noBase.code).toBe(1);
    expect(noBase.err).toContain("pass --base-commit <sha>");
    writeFileSync(join(l.home, "policy.yaml"), POLICY(SKIP, "implementation"), "utf8");
    const forbidden = await l.nf([...repair, "--base-commit", l.base]);
    expect(forbidden.code).toBe(1);
    expect(forbidden.err).toContain("policy never_reuse_for lists implementation");
    expect(forbidden.err).toContain("--mechanism delegate_task");
    expect((await l.task()).attempts).toHaveLength(1);
  });

  test("asks for the base when the branch was rewritten after the attempt ended", async () => {
    const l = await finished();
    git(l.work, "commit", "-q", "--amend", "-m", "rewritten");
    const refused = await l.nf(["attempt", "start", "T-001", "--repair-of", "T-001-A1"]);
    expect(refused.err).toContain("no longer contains");
    expect(refused.err).toContain("pass --base-commit <sha>");
  });

  test("a failed integration is tried again on its target; a succeeded one is refused", async () => {
    const l = await lab();
    const integrate = START(
      "integration",
      "--branch",
      "main",
      "--base-commit",
      l.base,
      "--override",
      "--reason",
      "x",
    );
    await l.ok(integrate);
    await l.ok(["attempt", "update", "T-001-A1", "--thread-id", "thread-merge"]);
    await l.ok(["attempt", "finish", "T-001-A1", "--status", "failed"]);
    const repair = ["attempt", "start", "T-001", "--repair-of", "T-001-A1"];
    expect((await l.nf(repair)).err).toContain("review it first");
    await l.ok([...repair, "--override", "--reason", "reviewed by hand"]);
    expect(await l.attempt("T-001-A2")).toMatchObject({
      kind: "integration",
      branch: "main",
      base_commit: l.base,
    });
    await l.ok(["attempt", "finish", "T-001-A2", "--status", "succeeded"]);
    const landed = await l.nf(["attempt", "start", "T-001", "--repair-of", "T-001-A2"]);
    expect(landed.err).toContain("pass --kind implementation");
  });
});

describe("a delegated attempt binds its thread", () => {
  const CHILD = delegatedThreadId("lamp-T-001-A1");

  function t3WithThread(): string {
    const state = t3State(tmp("nf-deliver-t3-"));
    thread(state.db, CHILD);
    t3Run(state.db, {
      id: "run-lamp",
      thread: CHILD,
      ordinal: 1,
      status: "running",
      requestedAt: new Date().toISOString(),
    });
    state.db.close();
    return state.file;
  }

  test("on its first report, which also says it runs", async () => {
    const l = await lab();
    const t3 = t3WithThread();
    await l.ok(START("implementation", "--base-commit", l.base));
    await l.ok(["attempt", "show", "T-001-A1"], { t3 });
    await l.ok(["status"], { t3 });
    expect((await l.attempt("T-001-A1")).thread_id).toBeNull();
    await l.ok(REPORT("T-001-A1"), { cwd: l.work, t3 });
    expect(await l.attempt("T-001-A1")).toMatchObject({ thread_id: CHILD, status: "active" });
  });

  test("on delivery, live or already finished", async () => {
    const t3 = t3WithThread();
    for (const finishedBefore of [false, true]) {
      const l = await lab();
      await l.ok(START("implementation", "--base-commit", l.base));
      if (finishedBefore) await l.ok(["attempt", "finish", "T-001-A1", "--status", "succeeded"]);
      const delivered = await l.ok(["task", "deliver", "T-001"], { t3 });
      expect(delivered.err).toBe("");
      expect(await l.attempt("T-001-A1")).toMatchObject({ thread_id: CHILD, status: "succeeded" });
    }
  });

  test("a recorded thread stays, and an unreadable T3 fails neither command", async () => {
    const l = await lab();
    await l.ok(START("implementation", "--base-commit", l.base));
    const broken = join(l.home, "broken.sqlite");
    writeFileSync(broken, "not a database, only text that is long enough to look like one\n");
    await l.ok(REPORT("T-001-A1"), { cwd: l.work, t3: broken });
    const unbound = await l.ok(["task", "deliver", "T-001"], { t3: broken });
    expect(unbound.err).toContain("nf attempt update T-001-A1 --thread-id <thread>");
    await l.ok(["attempt", "update", "T-001-A1", "--thread-id", "thread-by-hand"]);
    await l.ok(["task", "deliver", "T-001"], { t3: t3WithThread() });
    expect((await l.attempt("T-001-A1")).thread_id).toBe("thread-by-hand");
  });
});
