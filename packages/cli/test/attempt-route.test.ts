import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

// Attempt route resolution runs through the real `nf` under node against a temporary NF_HOME.
setDefaultTimeout(60_000);

const NODE = process.env["NF_TEST_NODE"] ?? "node";
const BIN = join(import.meta.dir, "..", "bin", "nf.js");
const FIXTURES = join(import.meta.dir, "..", "..", "core", "test", "fixtures");
const LOCAL = join(FIXTURES, "t3-capabilities-local.json");
const VPS = join(FIXTURES, "t3-capabilities-vps.json");
const FIRST_BOUNDED = "opencode-go/deepseek-v4.1-flash";
const SECOND_BOUNDED = "opencode-go/glm-5.3-flash";
const REVIEW_ROUTE = "zai/glm-5.3";

/** Manual rates for the template's candidates: offline, the manual layer is the only price. */
const TEMPLATE_PRICES = `prices:
  "opencode-go/deepseek-v4.1-flash": { input_per_m: 1, output_per_m: 1 }
  "opencode-go/glm-5.3-flash": { input_per_m: 0.04, output_per_m: 0.08 }
  "openai-codex/gpt-6-luna": { input_per_m: 0.1, output_per_m: 0.2 }
  "zai/glm-5.3": { input_per_m: 0.5, output_per_m: 1 }
  "openai-codex/gpt-6.1-sol": { input_per_m: 1, output_per_m: 2 }
  "claude-sonnet-5-5": { input_per_m: 0.5, output_per_m: 1 }
`;

/** A policy whose bounded cap refuses the first candidate and accepts the second and third. */
const CAPPED_POLICY = `version: 1
analysis_mode: review
profiles:
  bounded:
    max_output_per_m: 0.5
    candidates:
      - { provider: pi, model: opencode-go/deepseek-v4.1-flash, options: { thinking: max } }
      - { provider: pi, model: opencode-go/glm-5.3-flash, options: { thinking: max } }
      - { provider: claudeAgent, model: claude-sonnet-5-5, options: { effort: high } }
      - { provider: pi, model: zai/glm-5.3, options: { thinking: high } }
disabled: []
context_transfer: { default: fresh, never_reuse_for: [ review ] }
recovery: { pi_usage_limit_with_reset: schedule_task, max_repair_cycles: 2, reasoning_escalations: 1 }
prices:
  "opencode-go/deepseek-v4.1-flash": { input_per_m: 1, output_per_m: 1 }
  "opencode-go/glm-5.3-flash": { input_per_m: 0.04, output_per_m: 0.08 }
  "claude-sonnet-5-5": { input_per_m: 0.1, output_per_m: 0.2 }
  "zai/glm-5.3": { input_per_m: 0.4, output_per_m: 0.2 }
`;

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
function project(
  options: {
    policy?: boolean;
    tasks?: number;
    taskProfile?: string;
    policyText?: string;
    environments?: readonly string[];
  } = {},
) {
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
      ...(options.taskProfile === undefined ? [] : ["--profile", options.taskProfile]),
    ]);
    expect(added.code).toBe(0);
  }
  if (options.policy !== false) {
    if (options.policyText === undefined) {
      expect(run(["policy", "show"]).code).toBe(0);
      const file = join(home, "policy.yaml");
      writeFileSync(file, readFileSync(file, "utf8").replace("prices: {}", TEMPLATE_PRICES));
    } else {
      writeFileSync(join(home, "policy.yaml"), options.policyText);
    }
    expect(run(["policy", "check", "--file", LOCAL]).code).toBe(0);
    for (const environment of options.environments ?? [])
      expect(run(["policy", "check", "--env", environment, "--file", VPS]).code).toBe(0);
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

  test("stats --by profile counts a review under the profile that resolved its route", () => {
    const { home, run } = project({ taskProfile: "bounded" });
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
    const started = attempt(run, "T-001-A1");
    expect(started).toMatchObject({ profile: "review", model: REVIEW_ROUTE });

    const db = new DatabaseSync(join(home, "nf.db"));
    db.prepare(
      `INSERT INTO usage_events (id, source, source_key, machine_id, provider, model, ts,
        usage_status, cost_usd, cost_quality, attempt_id, bucket, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      "ev-review",
      "pi",
      "pi:turn:review",
      "m",
      "pi",
      REVIEW_ROUTE,
      "2026-03-01T10:00:00.000Z",
      "complete",
      0.02,
      "estimated",
      started.id,
      "attempt",
      "2026-03-01T10:00:00.000Z",
    );
    db.close();

    const stats = run(["stats", "--by", "profile", "--json"]);
    expect(stats.code).toBe(0);
    expect(stats.json().rows.map((row: { key: string }) => row.key)).toEqual(["review"]);
    expect(stats.json().rows[0]).toMatchObject({ key: "review", events: 1 });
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
    const { run } = project({ taskProfile: "bounded" });
    const started = run(
      start(
        "--environment-id",
        "nowhere",
        "--override",
        "--reason",
        "the coordinator dispatches the route itself",
      ),
    );
    expect(started.code).toBe(0);
    expect(attempt(run, "T-001-A1")).toMatchObject({
      provider_instance_id: null,
      model: null,
      profile: "bounded",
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
      "--environment-id",
      "nowhere",
      "--override",
    ]);
    expect(noReason.code).toBe(1);
    expect(noReason.err).toContain("--override needs --reason");
    expect(noReason.err).toContain("route_unresolved");
  });

  test("--provider and --model always win over the policy route", () => {
    const { run } = project({ taskProfile: "bounded" });
    const started = run(
      start("--profile", "bounded", "--provider", "codex", "--model", "gpt-6.1-sol"),
    );
    expect(started.code).toBe(0);
    expect(attempt(run, "T-001-A1")).toMatchObject({
      provider_instance_id: "codex",
      model: "gpt-6.1-sol",
      options: null,
      profile: "bounded",
    });

    const named = run([
      "attempt",
      "start",
      "T-002",
      "--kind",
      "implementation",
      "--mechanism",
      "delegate_task",
      "--provider",
      "codex",
      "--model",
      "gpt-6.1-sol",
    ]);
    expect(named.err).toBe("");
    expect(named.code).toBe(0);
    expect(attempt(run, "T-002-A1")).toMatchObject({
      provider_instance_id: "codex",
      model: "gpt-6.1-sol",
      profile: "bounded",
    });
  });

  test("a review attempt of a task with a profile resolves the review profile before it", () => {
    const { run } = project({ taskProfile: "bounded" });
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
      profile: "review",
    });

    const implementation = run(start());
    expect(implementation.code).toBe(0);
    expect(attempt(run, "T-001-A2")).toMatchObject({
      provider_instance_id: "pi",
      model: FIRST_BOUNDED,
    });
  });

  test("price caps and --environment-id decide the start as they decide policy resolve", () => {
    const { run } = project({
      taskProfile: "bounded",
      policyText: CAPPED_POLICY,
      environments: ["vps"],
    });
    const local = run(["policy", "resolve", "bounded", "--json"]);
    expect(local.code).toBe(0);
    const localTarget = local.json().target;
    expect(localTarget.model).toBe(SECOND_BOUNDED);

    const started = run(start());
    expect(started.code).toBe(0);
    expect(attempt(run, "T-001-A1")).toMatchObject({
      provider_instance_id: localTarget.providerInstanceId,
      model: localTarget.model,
      options: Object.fromEntries(
        (localTarget.options as { id: string; value: unknown }[]).map((o) => [o.id, o.value]),
      ),
    });

    const vps = run(["policy", "resolve", "bounded", "--env", "vps", "--json"]);
    expect(vps.code).toBe(0);
    const vpsTarget = vps.json().target;
    expect(vpsTarget).toMatchObject({ providerInstanceId: "pi", model: "zai/glm-5.3" });
    const remote = run([
      "attempt",
      "start",
      "T-002",
      "--kind",
      "implementation",
      "--mechanism",
      "delegate_task",
      "--environment-id",
      "vps",
    ]);
    expect(remote.code).toBe(0);
    expect(attempt(run, "T-002-A1")).toMatchObject({
      provider_instance_id: vpsTarget.providerInstanceId,
      model: vpsTarget.model,
      environment_id: "vps",
    });

    const noResolve = run(["policy", "resolve", "bounded", "--env", "nowhere"]);
    expect(noResolve.code).toBe(1);
    expect(noResolve.err).toContain("no cached catalog for 'nowhere'");
    const noStart = run([
      "attempt",
      "start",
      "T-003",
      "--kind",
      "implementation",
      "--mechanism",
      "delegate_task",
      "--environment-id",
      "nowhere",
    ]);
    expect(noStart.code).toBe(2);
    expect(noStart.err).toContain("no cached catalog for 'nowhere'");
    expect(noStart.err).toContain("--provider and --model");
  });

  test("a start never records half a route, named or inherited", () => {
    const { run } = project();
    const onlyProvider = run(start("--provider", "pi"));
    expect(onlyProvider.code).toBe(2);
    expect(onlyProvider.err).toContain("--model");
    expect(onlyProvider.err).not.toContain("--provider");

    const onlyModel = run(start("--model", FIRST_BOUNDED));
    expect(onlyModel.code).toBe(2);
    expect(onlyModel.err).toContain("--provider");
    expect(onlyModel.err).not.toContain("--model");

    const overridden = run(
      start("--provider", "pi", "--override", "--reason", "the route is completed at dispatch"),
    );
    expect(overridden.code).toBe(0);
    expect(attempt(run, "T-001-A1")).toMatchObject({ provider_instance_id: "pi", model: null });

    const bare = project({ tasks: 1 });
    expect(
      bare.run(start("--override", "--reason", "the coordinator dispatches the route itself")).code,
    ).toBe(0);
    expect(
      bare.run([
        "attempt",
        "update",
        "T-001-A1",
        "--status",
        "active",
        "--thread-id",
        "thread-no-route",
      ]).code,
    ).toBe(0);
    expect(bare.run(["attempt", "finish", "T-001-A1", "--status", "failed"]).code).toBe(0);

    const reuse = [
      "attempt",
      "start",
      "T-001",
      "--kind",
      "implementation",
      "--mechanism",
      "thread_send_reuse",
      "--context-mode",
      "reuse",
      "--source-thread",
      "thread-no-route",
    ];
    const inherited = bare.run(reuse);
    expect(inherited.code).toBe(2);
    expect(inherited.err).toContain("--provider and --model");

    const reuseOverridden = bare.run([
      ...reuse,
      "--override",
      "--reason",
      "the route is completed at dispatch",
    ]);
    expect(reuseOverridden.code).toBe(0);
    expect(attempt(bare.run, "T-001-A2")).toMatchObject({
      provider_instance_id: null,
      model: null,
    });
  });

  test("a misspelled --repair-off is an unknown option, not a missing --repair-of value", () => {
    const { run } = project();
    const typo = run(start("--repair-off"));
    expect(typo.code).toBe(2);
    expect(typo.err).toContain("--repair-off");
    expect(typo.err).toContain("Unknown option");
    expect(typo.err).not.toContain("needs an attempt key");

    const missingValue = run(start("--repair-of"));
    expect(missingValue.code).toBe(2);
    expect(missingValue.err).toContain("--repair-of needs an attempt key");
  });
});
