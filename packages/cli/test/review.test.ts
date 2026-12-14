import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

// `nf review decide` runs through the real `nf` under node, against temporary NF homes and repos.
setDefaultTimeout(60_000);

const NODE = process.env["NF_TEST_NODE"] ?? "node";
const BIN = join(import.meta.dir, "..", "bin", "nf.js");

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0)
    rmSync(dirs.pop() as string, { recursive: true, force: true, maxRetries: 5 });
});

function tmp(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  dirs.push(dir);
  return dir;
}

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.test",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.test",
    },
  }).trim();
}

function commit(repo: string, files: Readonly<Record<string, string>>, message: string): string {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(repo, dirname(path)), { recursive: true });
    writeFileSync(join(repo, path), text, "utf8");
    git(repo, ["add", path]);
  }
  git(repo, ["commit", "-q", "-m", message]);
  return git(repo, ["rev-parse", "HEAD"]);
}

interface Run {
  code: number;
  out: string;
  err: string;
  /** Parsed stdout; each test narrows it to the shape its command writes. */
  json: () => any;
}

function runner(home: string, cwd: string) {
  return (args: string[]): Run => {
    const r = spawnSync(NODE, [BIN, ...args], {
      cwd,
      encoding: "utf8",
      env: { ...process.env, NF_HOME: home, NF_OFFLINE: "1" },
    });
    return { code: r.status ?? -1, out: r.stdout, err: r.stderr, json: () => JSON.parse(r.stdout) };
  };
}

const POLICY = (gate: string): string => `version: 1
analysis_mode: review
profiles:
  bounded:
    - { provider: pi, model: some/model }
disabled: []
context_transfer: { default: fresh, never_reuse_for: [ review ] }
recovery: { pi_usage_limit_with_reset: schedule_task, max_repair_cycles: 2, reasoning_escalations: 1 }
${gate}`;

const BASE_FILES = {
  "src/app.ts": "base\n",
  "packages/app/package.json": '{"name":"app"}\n',
  "packages/ui/button.tsx": "button\n",
  "docs/guide.md": "guide\n",
};

// 10 diff lines over the base: app 4, package.json 2, button 2, guide 2.
const HEAD_FILES = {
  "src/app.ts": "line 0\nline 1\nline 2\n",
  "packages/app/package.json": '{"name":"app","version":"1.0.0"}\n',
  "packages/ui/button.tsx": "button updated\n",
  "docs/guide.md": "guide updated\n",
};

interface Project {
  nf: ReturnType<typeof runner>;
  home: string;
  root: string;
  base: string;
  head: string;
}

/** A project with task T-001, one attempt at `base`, and a feature commit that is HEAD. */
function project(
  gate: string,
  baseFiles: Readonly<Record<string, string>> = BASE_FILES,
  headFiles: Readonly<Record<string, string>> = HEAD_FILES,
): Project {
  const home = tmp("nf-review-home-");
  const root = tmp("nf-review-repo-");
  git(root, ["init", "-q", "-b", "main"]);
  git(root, ["config", "user.name", "Test"]);
  git(root, ["config", "user.email", "test@example.test"]);
  git(root, ["config", "core.autocrlf", "false"]);
  git(root, ["remote", "add", "origin", "https://example.test/demo.git"]);
  const base = commit(root, baseFiles, "base");
  const nf = runner(home, root);
  expect(nf(["init", "--name", "demo", "--prefix", "T", "--json"]).code).toBe(0);
  expect(
    nf([
      "task",
      "add",
      "--title",
      "Gated change",
      "--goal",
      "Decide whether it needs a review",
      "--acceptance",
      "cmd: bun test",
      "--acceptance",
      "the service starts by hand",
      "--json",
    ]).code,
  ).toBe(0);
  expect(
    nf([
      "attempt",
      "start",
      "T-001",
      "--kind",
      "implementation",
      "--mechanism",
      "delegate_task",
      "--provider",
      "pi",
      "--model",
      "gpt-x",
      "--base-commit",
      base,
    ]).code,
  ).toBe(0);
  writeFileSync(join(home, "policy.yaml"), POLICY(gate), "utf8");
  git(root, ["checkout", "-q", "-b", "feature/gated"]);
  const head = commit(root, headFiles, "gated change");
  expect(nf(["attempt", "update", "T-001-A1", "--worktree", root]).code).toBe(0);
  return { nf, home, root, base, head };
}

const DECISION_KEYS = [
  "review",
  "rule",
  "reason",
  "diff_lines",
  "touched_note_paths",
  "base",
  "head",
  "module_collisions",
];

function recordedDecision(nf: ReturnType<typeof runner>): unknown {
  const shown = nf(["task", "show", "T-001", "--events", "--json"]).json();
  const events = (shown.events as { kind: string; note: string | null }[]).filter(
    (event) => event.kind === "review_decision",
  );
  expect(events).toHaveLength(1);
  return JSON.parse(events[0]?.note ?? "");
}

describe("nf review decide", () => {
  test("without review_gate every task is reviewed with rule default", () => {
    const { nf } = project("");
    const decided = nf(["review", "decide", "T-001", "--json"]);
    expect(decided.code).toBe(0);
    expect(decided.err).toBe("");
    const decision = decided.json();
    expect(Object.keys(decision)).toEqual(DECISION_KEYS);
    expect(decision).toEqual({
      review: true,
      rule: "default",
      reason: "no review_gate in the policy",
      diff_lines: 0,
      touched_note_paths: [],
      base: null,
      head: null,
      module_collisions: [],
    });
    expect(recordedDecision(nf)).toEqual(decision);
    expect(nf(["review", "decide", "T-001"]).out).toBe(
      "T-001  review  default  0 diff lines  no review_gate in the policy\n",
    );
  });

  test("a review_gate decides from the diff and reports the notes it touched", () => {
    const gate = `review_gate:
  default: never
  ignore_paths: ["**/*.md"]
  always_when:
    paths: ["**/package.json"]
  never_when:
    all_acceptance_by_command: true
  note_paths: ["packages/ui/**"]
`;
    const { nf } = project(gate);
    const decided = nf(["review", "decide", "T-001", "--json"]);
    expect(decided.code).toBe(0);
    expect(decided.err).toBe("");
    const decision = decided.json();
    expect(decision).toEqual({
      review: true,
      rule: "always_when.paths",
      reason: "changed path packages/app/package.json",
      diff_lines: 8,
      touched_note_paths: ["packages/ui/button.tsx"],
      base: expect.any(String),
      head: expect.any(String),
      module_collisions: [],
    });
    expect(recordedDecision(nf)).toEqual(decision);
    expect(nf(["review", "decide", "T-001"]).out).toBe(
      [
        "T-001  review  always_when.paths  8 diff lines  changed path packages/app/package.json",
        `base ${decision.base} head ${decision.head}`,
        "note paths: packages/ui/button.tsx",
        "",
      ].join("\n"),
    );
  });

  test("--base and --head override the attempt base and HEAD", () => {
    const gate = `review_gate:
  default: always
  always_when:
    diff_lines_over: 3
`;
    const { nf, base, head } = project(gate);
    const atHead = nf(["review", "decide", "T-001", "--base", head, "--json"]);
    expect(atHead.code).toBe(0);
    expect(atHead.json()).toEqual({
      review: true,
      rule: "default",
      reason: "default always",
      diff_lines: 0,
      touched_note_paths: [],
      base: head,
      head,
      module_collisions: [],
    });

    const fromBase = nf(["review", "decide", "T-001", "--base", base, "--head", head, "--json"]);
    expect(fromBase.json()).toEqual({
      review: true,
      rule: "always_when.diff_lines_over",
      reason: "10 diff lines over 3",
      diff_lines: 10,
      touched_note_paths: [],
      base,
      head,
      module_collisions: [],
    });

    const unknown = nf(["review", "decide", "T-001", "--base", "nope"]);
    expect(unknown.code).toBe(1);
    expect(unknown.err).toContain("git cannot diff nope..");
  });

  test("sampling is deterministic for a task key and still records the decision", () => {
    const gate = `review_gate:
  default: sample
  sample_rate: 0.25
`;
    const { nf } = project(gate);
    const first = nf(["review", "decide", "T-001", "--json"]).json();
    const second = nf(["review", "decide", "T-001", "--json"]).json();
    expect(second).toEqual(first);
    expect(first).toEqual({
      review: false,
      rule: "default",
      reason: "sampled out (0.6610 >= 0.25)",
      diff_lines: 10,
      touched_note_paths: [],
      base: expect.any(String),
      head: expect.any(String),
      module_collisions: [],
    });
  });

  test("a lockfile the change creates only forces a review with created_too", () => {
    const existingGate = `review_gate:
  default: never
  always_when:
    lockfile_changed: true
`;
    const { nf, home } = project(
      existingGate,
      { "src/app.ts": "base\n" },
      { "src/app.ts": "base changed\n", "bun.lock": "lock-v1\n" },
    );
    const existing = nf(["review", "decide", "T-001", "--json"]).json();
    expect(existing).toMatchObject({ review: false, rule: "default", diff_lines: 2 });

    writeFileSync(
      join(home, "policy.yaml"),
      POLICY(`review_gate:\n  default: never\n  always_when:\n    lockfile_changed: created_too\n`),
      "utf8",
    );
    const created = nf(["review", "decide", "T-001", "--json"]).json();
    expect(created).toMatchObject({
      review: true,
      rule: "always_when.lockfile_changed",
      reason: "lockfile created bun.lock",
    });
  });

  test("reports module collisions at head and shows them in the text", () => {
    const gate = `review_gate:
  default: never
  always_when:
    lockfile_changed: true
    module_collision: true
`;
    const { nf, base, head } = project(
      gate,
      { "src/app.ts": "base\n", "src/helper.ts": "helper\n" },
      {
        "src/app.ts": "base changed\n",
        "bun.lock": "lock-v1\n",
        "src/members.ts": "members\n",
        "src/members.tsx": "members tsx\n",
        "src/helper/index.ts": "helper index\n",
      },
    );
    const decided = nf(["review", "decide", "T-001", "--json"]);
    expect(decided.code).toBe(0);
    expect(decided.err).toBe("");
    const decision = decided.json();
    expect(decision).toEqual({
      review: true,
      rule: "always_when.module_collision",
      reason: "module collision src/helper, src/members",
      diff_lines: 5,
      touched_note_paths: [],
      base,
      head,
      module_collisions: [
        { module: "src/helper", paths: ["src/helper.ts", "src/helper/index.ts"] },
        { module: "src/members", paths: ["src/members.ts", "src/members.tsx"] },
      ],
    });
    expect(nf(["review", "decide", "T-001"]).out).toBe(
      [
        "T-001  review  always_when.module_collision  5 diff lines  module collision src/helper, src/members",
        `base ${base} head ${head}`,
        "module collision src/helper: src/helper.ts, src/helper/index.ts",
        "module collision src/members: src/members.ts, src/members.tsx",
        "",
      ].join("\n"),
    );
  });

  test("stats --by review groups the decisions it recorded", () => {
    const { nf } = project(`review_gate:\n  default: never\n`);
    expect(nf(["review", "decide", "T-001", "--json"]).json().review).toBe(false);

    const stats = nf(["stats", "--by", "review", "--json"]).json();
    expect(stats.by).toBe("review");
    expect(stats.rows).toEqual([
      {
        rule: "default",
        decisions: 1,
        reviewed: 0,
        skipped: 1,
        reviewed_outcome: { repairs: 0, n: 0, first_pass: 0, first_pass_rate: null },
        skipped_outcome: { repairs: 0, n: 0, first_pass: 0, first_pass_rate: null },
      },
    ]);
    const text = nf(["stats", "--by", "review"]).out;
    expect(text).toContain("RULE");
    expect(text).toContain("SKIP-FIRST-PASS");
    expect(text).toContain("default");
    expect(text).toContain("one decision per task");
  });

  test("a repair started at the previous attempt's head still needs a review", () => {
    const gate = `review_gate:
  default: never
  always_when:
    paths: ["auth/**"]
`;
    const { nf, root, base, head } = project(
      gate,
      { "src/app.ts": "base\n" },
      { "auth/login.ts": "login\n" },
    );
    for (const item of ["1", "2"])
      expect(
        nf([
          "task",
          "check",
          "T-001",
          "--item",
          item,
          "--result",
          "pass",
          "--evidence",
          item === "1" ? "cmd: bun test" : "the service started by hand",
        ]).code,
      ).toBe(0);
    expect(nf(["attempt", "finish", "T-001-A1", "--status", "succeeded"]).code).toBe(0);
    expect(nf(["task", "reject", "T-001", "--comment", "the login needs a heading"]).code).toBe(0);

    const started = nf([
      "attempt",
      "start",
      "T-001",
      "--kind",
      "implementation",
      "--mechanism",
      "delegate_task",
      "--provider",
      "pi",
      "--model",
      "gpt-x",
      "--repair-of",
      "T-001-A1",
      "--base-commit",
      head,
    ]);
    expect(started.code).toBe(0);
    const repairHead = commit(root, { "docs/repair.md": "repair\n" }, "repair");
    expect(nf(["attempt", "update", "T-001-A2", "--add-commit", repairHead]).code).toBe(0);
    expect(nf(["attempt", "finish", "T-001-A2", "--status", "succeeded"]).code).toBe(0);

    const decision = nf(["review", "decide", "T-001", "--json"]);
    expect(decision.code).toBe(0);
    expect(decision.json()).toMatchObject({
      review: true,
      rule: "always_when.paths",
      reason: "changed path auth/login.ts",
      base,
      head: repairHead,
    });
    const integration = nf([
      "attempt",
      "start",
      "T-001",
      "--kind",
      "integration",
      "--mechanism",
      "delegate_task",
      "--provider",
      "pi",
      "--model",
      "gpt-x",
      "--branch",
      "main",
    ]);
    expect(integration.code).toBe(1);
    expect(integration.err).toContain("no succeeded review attempt");
  });

  test("help documents the command", () => {
    const nf = runner(tmp("nf-review-home-"), tmp("nf-review-cwd-"));
    const help = nf(["help", "review", "decide"]);
    expect(help.code).toBe(0);
    expect(help.out).toContain("review decide NF-001 [--base <sha>] [--head <sha>]");
    expect(nf(["help", "stats"]).out).toContain("--by review");
  });
});
