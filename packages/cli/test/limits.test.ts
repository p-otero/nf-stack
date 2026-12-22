import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "../src/main.ts";

const POLICY_TEMPLATE = join(
  import.meta.dir,
  "..",
  "..",
  "..",
  "skills",
  "nf-meta",
  "references",
  "policy.example.yaml",
);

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

function repo(): string {
  const dir = tmp("nf-limits-repo-");
  execFileSync("git", ["init", "-q"], { cwd: dir });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: dir });
  execFileSync("git", ["config", "user.email", "test@example.test"], { cwd: dir });
  execFileSync("git", ["remote", "add", "origin", "https://example.test/limits.git"], { cwd: dir });
  return dir;
}

interface Run {
  code: number;
  out: string;
  err: string;
}

/** `main` in this process: the same argv parsing, Effect programs and SQLite writes. */
function nf(home: string, cwd: string) {
  return async (args: string[]): Promise<Run> => {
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
        readStdin: async () => "",
      },
      { ...process.env, NF_HOME: home, NF_OFFLINE: "1" },
      cwd,
    );
    return { code, out, err };
  };
}

const template = () => readFileSync(POLICY_TEMPLATE, "utf8");

/** The shipped template plus a `limits:` block, as an operator would add it. */
const policyWith = (limits: string) => `${template()}\nlimits:\n${limits}`;

async function project(policy: string | null, tasks = 3) {
  const home = tmp("nf-limits-home-");
  const cwd = repo();
  const run = nf(home, cwd);
  expect((await run(["init", "--prefix", "T"])).code).toBe(0);
  for (let index = 1; index <= tasks; index += 1) {
    const added = await run([
      "task",
      "add",
      "--title",
      `Slice ${index}`,
      "--goal",
      "ship",
      "--acceptance",
      "it works",
    ]);
    expect(added.code).toBe(0);
  }
  if (policy !== null) writeFileSync(join(home, "policy.yaml"), policy);
  return { home, run };
}

const start = (task: string, kind: string, ...rest: string[]) => [
  "attempt",
  "start",
  task,
  "--kind",
  kind,
  "--mechanism",
  "delegate_task",
  ...rest,
];

const succeed = (key: string, ...rest: string[]) => [
  "attempt",
  "finish",
  key,
  "--status",
  "succeeded",
  ...rest,
];

/** Work on `task` that a review accepted, ready to integrate. */
async function reviewed(run: (args: string[]) => Promise<{ code: number }>, task: string) {
  const route = ["--provider", "pi", "--model", "gpt-x"];
  for (const args of [
    start(task, "implementation", ...route),
    ["attempt", "update", `${task}-A1`, "--add-commit", "abc1234"],
    succeed(`${task}-A1`),
    start(task, "review", ...route),
    succeed(`${task}-A2`, "--verdict", "accept", "--reviewed-head", "abc1234"),
  ])
    expect((await run(args)).code).toBe(0);
}

describe("attempt start under policy limits", () => {
  test("a start over max_writers is refused; --override bypasses it and records why", async () => {
    const { run } = await project(policyWith("  max_writers: 1\n"));
    const first = await run(
      start("T-001", "implementation", "--provider", "pi", "--model", "gpt-x"),
    );
    expect(first.code).toBe(0);
    const refused = await run(
      start("T-002", "implementation", "--provider", "pi", "--model", "gpt-x"),
    );
    expect(refused.code).toBe(1);
    expect(refused.err).toContain("max_writers 1");
    expect(refused.err).toContain("T-001-A1");
    expect(refused.err).toContain("--override --reason");

    const bypassed = await run(
      start(
        "T-002",
        "implementation",
        "--provider",
        "pi",
        "--model",
        "gpt-x",
        "--override",
        "--reason",
        "two slices in one round",
      ),
    );
    expect(bypassed.code).toBe(0);
    expect(bypassed.out).toContain("T-002-A1");

    const shown = await run(["task", "show", "T-002", "--events"]);
    expect(shown.out).toContain("override");
    expect(shown.out).toContain("max_writers: two slices in one round");
  });

  test("a machine without limits refuses no start", async () => {
    const { home, run } = await project(null, 4);
    for (const task of ["T-001", "T-002", "T-003"]) {
      const started = await run(
        start(task, "implementation", "--provider", "pi", "--model", "gpt-x"),
      );
      expect(started.code).toBe(0);
    }
    writeFileSync(join(home, "policy.yaml"), template());
    const afterTemplate = await run(
      start("T-004", "implementation", "--provider", "pi", "--model", "gpt-x"),
    );
    expect(afterTemplate.code).toBe(0);
  });

  test("max_reviews refuses the review over the cap", async () => {
    const { run } = await project(policyWith("  max_reviews: 1\n"));
    expect((await run(start("T-001", "review", "--provider", "pi", "--model", "gpt-x"))).code).toBe(
      0,
    );
    const refused = await run(start("T-002", "review", "--provider", "pi", "--model", "gpt-x"));
    expect(refused.code).toBe(1);
    expect(refused.err).toContain("max_reviews 1");
    expect(
      (await run(start("T-002", "implementation", "--provider", "pi", "--model", "gpt-x"))).code,
    ).toBe(0);
  });

  test("a per_route cap leaves another eligible route alone", async () => {
    const { run } = await project(policyWith('  per_route:\n    "pi:gpt-x": 1\n'));
    expect(
      (await run(start("T-001", "implementation", "--provider", "pi", "--model", "gpt-x"))).code,
    ).toBe(0);
    const refused = await run(
      start("T-002", "implementation", "--provider", "pi", "--model", "gpt-x"),
    );
    expect(refused.code).toBe(1);
    expect(refused.err).toContain("per_route pi:gpt-x 1");
    const fallback = await run(
      start("T-002", "implementation", "--provider", "pi", "--model", "glm-5.3-flash"),
    );
    expect(fallback.code).toBe(0);
  });

  test("an integration needs --branch and holds that branch alone", async () => {
    const { run } = await project(template());
    await reviewed(run, "T-001");
    const unbranched = await run(
      start("T-001", "integration", "--provider", "pi", "--model", "gpt-x"),
    );
    expect(unbranched.code).toBe(1);
    expect(unbranched.err).toContain("needs --branch");

    const branched = await run(
      start("T-001", "integration", "--branch", "main", "--provider", "pi", "--model", "gpt-x"),
    );
    expect(branched.code).toBe(0);
    const shown = await run(["attempt", "show", "T-001-A3"]);
    expect(shown.out).toContain("branch: main");

    const locked = await run(
      start("T-002", "integration", "--branch", "main", "--provider", "pi", "--model", "gpt-x"),
    );
    expect(locked.code).toBe(1);
    expect(locked.err).toContain("main already has a live integration");
    expect(locked.err).toContain("T-001-A3");

    await reviewed(run, "T-002");
    expect(
      (
        await run(
          start(
            "T-002",
            "integration",
            "--branch",
            "release/2",
            "--provider",
            "pi",
            "--model",
            "gpt-x",
          ),
        )
      ).code,
    ).toBe(0);
  });

  test("policy show reports the caps it enforces", async () => {
    const { run } = await project(
      policyWith('  max_writers: 2\n  per_route:\n    "pi:gpt-x": 1\n'),
    );
    const shown = await run(["policy", "show"]);
    expect(shown.code).toBe(0);
    expect(shown.out).toContain("limits writers 2, per route pi:gpt-x 1");
  });

  test("policy validation names a bad limit", async () => {
    const { home, run } = await project(policyWith("  max_writers: 0\n"));
    const zero = await run(["policy", "show"]);
    expect(zero.code).toBe(1);
    expect(zero.err).toContain("limits.max_writers: must be a cap of at least 1, got 0");

    writeFileSync(join(home, "policy.yaml"), policyWith("  per_route:\n    nope: 2\n"));
    const route = await run(["policy", "show"]);
    expect(route.code).toBe(1);
    expect(route.err).toContain("limits.per_route['nope']: expected provider:model");

    writeFileSync(join(home, "policy.yaml"), policyWith("  max_reviews: two\n"));
    const text = await run(["policy", "show"]);
    expect(text.code).toBe(1);
    expect(text.err).toContain("limits.max_reviews");
  });
});

describe("attempt start guards beyond policy limits", () => {
  test("an integration waits for an accepted review", async () => {
    const { run } = await project(template());
    const refused = await run(
      start("T-001", "integration", "--branch", "main", "--provider", "pi", "--model", "gpt-x"),
    );
    expect(refused.code).toBe(1);
    expect(refused.err).toContain("no succeeded review attempt");
    expect(refused.err).toContain("--override --reason");

    await reviewed(run, "T-001");
    expect(
      (
        await run(
          start("T-001", "integration", "--branch", "main", "--provider", "pi", "--model", "gpt-x"),
        )
      ).code,
    ).toBe(0);
  });

  test("an attempt waits on an explicit dependency and names it", async () => {
    const { run } = await project(template(), 1);
    const added = await run([
      "task",
      "add",
      "--title",
      "Dependent",
      "--goal",
      "ship",
      "--acceptance",
      "it works",
      "--depends-on",
      "T-001",
    ]);
    expect(added.code).toBe(0);
    const refused = await run(
      start("T-002", "implementation", "--provider", "pi", "--model", "gpt-x"),
    );
    expect(refused.code).toBe(1);
    expect(refused.err).toContain("T-002 waits on T-001 (todo)");

    expect(
      (await run(["task", "check", "T-001", "--item", "1", "--result", "pass", "--evidence", "ok"]))
        .code,
    ).toBe(0);
    for (const status of ["working", "review", "done"]) {
      expect((await run(["task", "set", "T-001", "--status", status])).code).toBe(0);
    }
    expect(
      (await run(start("T-002", "implementation", "--provider", "pi", "--model", "gpt-x"))).code,
    ).toBe(0);
  });

  test("--override --reason bypasses both guards and records each bypass", async () => {
    const { run } = await project(template(), 1);
    expect(
      (
        await run([
          "task",
          "add",
          "--title",
          "Dependent",
          "--goal",
          "ship",
          "--acceptance",
          "it works",
          "--depends-on",
          "T-001",
        ])
      ).code,
    ).toBe(0);
    const bypassed = await run(
      start(
        "T-002",
        "integration",
        "--branch",
        "main",
        "--provider",
        "pi",
        "--model",
        "gpt-x",
        "--override",
        "--reason",
        "the review reports in after the split",
      ),
    );
    expect(bypassed.code).toBe(0);

    const shown = await run(["task", "show", "T-002", "--events"]);
    expect(shown.out).toContain("review_required: the review reports in after the split");
    expect(shown.out).toContain("dependency_not_done: the review reports in after the split");
  });
});
