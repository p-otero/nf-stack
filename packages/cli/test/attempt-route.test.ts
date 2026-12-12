import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Attempt route resolution runs through the real `nf` under node against a temporary NF_HOME.
setDefaultTimeout(60_000);

const NODE = process.env["NF_TEST_NODE"] ?? "node";
const BIN = join(import.meta.dir, "..", "bin", "nf.js");
const FIXTURES = join(import.meta.dir, "..", "..", "core", "test", "fixtures");
const LOCAL = join(FIXTURES, "t3-capabilities-local.json");
const FIRST_BOUNDED = "opencode-go/deepseek-v4.1-flash";
const SECOND_BOUNDED = "opencode-go/glm-5.3-flash";
const REVIEW_ROUTE = "zai/glm-5.3";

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

interface Run {
  code: number;
  out: string;
  err: string;
  json: () => any;
}

function repo(): string {
  const cwd = tmp("nf-attempt-route-cwd-");
  execFileSync("git", ["init", "-q"], { cwd });
  execFileSync("git", ["config", "user.name", "Test"], { cwd });
  execFileSync("git", ["config", "user.email", "test@example.test"], { cwd });
  return cwd;
}

function runner(home: string, cwd: string): (args: string[]) => Run {
  return (args: string[]): Run => {
    const r = spawnSync(NODE, [BIN, ...args], {
      cwd,
      encoding: "utf8",
      env: {
        ...process.env,
        NF_HOME: home,
        NF_PRICES: join(home, "no-rates.json"),
        NF_OFFLINE: "1",
      },
    });
    return {
      code: r.status ?? -1,
      out: r.stdout,
      err: r.stderr,
      json: () => JSON.parse(r.stdout),
    };
  };
}

/** A project whose machine policy is the repo template, with the local catalog cached. */
function project(options: { policy?: boolean; tasks?: number } = {}) {
  const home = tmp("nf-attempt-route-home-");
  const cwd = repo();
  const run = runner(home, cwd);
  expect(run(["init", "--name", "demo", "--prefix", "T"]).code).toBe(0);
  for (let index = 1; index <= (options.tasks ?? 3); index += 1) {
    const added = run([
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
  if (options.policy !== false) {
    expect(run(["policy", "show"]).code).toBe(0);
    expect(run(["policy", "check", "--file", LOCAL]).code).toBe(0);
  }
  return { home, run };
}

const start = (...rest: string[]) => [
  "attempt",
  "start",
  "T-001",
  "--kind",
  "implementation",
  "--mechanism",
  "delegate_task",
  ...rest,
];

function attempt(run: (args: string[]) => Run, key: string): any {
  const shown = run(["attempt", "show", key, "--json"]);
  expect(shown.code).toBe(0);
  return shown.json();
}

describe("attempt start resolves its route from the machine policy", () => {
  test("a start with --profile and no --provider/--model records the profile's route", () => {
    const { run } = project();
    const started = run(start("--profile", "bounded"));
    expect(started.err).toBe("");
    expect(started.code).toBe(0);
    expect(attempt(run, "T-001-A1")).toMatchObject({
      provider_instance_id: "pi",
      model: FIRST_BOUNDED,
      options: { thinking: "max" },
      profile: "bounded",
    });

    expect(
      run(["route", "block", "--provider", "pi", "--model", FIRST_BOUNDED, "--reason", "quota"])
        .code,
    ).toBe(0);
    const second = run([
      "attempt",
      "start",
      "T-002",
      "--kind",
      "research",
      "--mechanism",
      "delegate_task",
      "--profile",
      "bounded",
    ]);
    expect(second.code).toBe(0);
    expect(attempt(run, "T-002-A1")).toMatchObject({
      provider_instance_id: "pi",
      model: SECOND_BOUNDED,
      options: { thinking: "max" },
    });
  });

  test("a review attempt without a route records the model of the profile named after its kind", () => {
    const { run } = project();
    const review = run([
      "attempt",
      "start",
      "T-001",
      "--kind",
      "review",
      "--mechanism",
      "delegate_task",
    ]);
    expect(review.code).toBe(0);
    expect(attempt(run, "T-001-A1")).toMatchObject({
      provider_instance_id: "pi",
      model: REVIEW_ROUTE,
      options: { thinking: "high" },
    });
  });

  test("no route and no --provider/--model fails as a usage error naming the flags", () => {
    const { run } = project();
    const missing = run(start());
    expect(missing.code).toBe(2);
    expect(missing.err).toContain("--provider and --model");
    expect(missing.err).toContain("--profile");

    const bare = project({ policy: false });
    const withoutPolicy = bare.run(start());
    expect(withoutPolicy.code).toBe(2);
    expect(withoutPolicy.err).toContain("this machine has no policy");
    expect(withoutPolicy.err).toContain("--provider and --model");
    expect(withoutPolicy.err).toContain("--profile");

    const approval = run(start("--profile", "frontier"));
    expect(approval.code).toBe(2);
    expect(approval.err).toContain("needs the user's approval");
  });

  test("--override --reason starts without a route and records the override", () => {
    const { run } = project();
    const started = run(
      start("--override", "--reason", "the coordinator dispatches the route itself"),
    );
    expect(started.code).toBe(0);
    expect(attempt(run, "T-001-A1")).toMatchObject({
      provider_instance_id: null,
      model: null,
    });
    const events = run(["task", "show", "T-001", "--events", "--json"]).json().events as {
      kind: string;
      note: string | null;
    }[];
    expect(events).toContainEqual(
      expect.objectContaining({
        kind: "override",
        note: "route_unresolved: the coordinator dispatches the route itself",
      }),
    );

    const noReason = run([
      "attempt",
      "start",
      "T-002",
      "--kind",
      "research",
      "--mechanism",
      "delegate_task",
      "--override",
    ]);
    expect(noReason.code).toBe(1);
    expect(noReason.err).toContain("--override needs --reason");
    expect(noReason.err).toContain("route_unresolved");
  });

  test("--provider and --model always win over the policy route", () => {
    const { run } = project();
    const started = run(
      start("--profile", "bounded", "--provider", "codex", "--model", "gpt-6.1-sol"),
    );
    expect(started.code).toBe(0);
    expect(attempt(run, "T-001-A1")).toMatchObject({
      provider_instance_id: "codex",
      model: "gpt-6.1-sol",
      options: null,
    });
  });
});
