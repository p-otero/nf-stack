import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Route blocking runs through the real `nf` under node against a temporary NF_HOME.
setDefaultTimeout(60_000);

const NODE = process.env["NF_TEST_NODE"] ?? "node";
const BIN = join(import.meta.dir, "..", "bin", "nf.js");
const FIXTURES = join(import.meta.dir, "..", "..", "core", "test", "fixtures");
const LOCAL = join(FIXTURES, "t3-capabilities-local.json");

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

function setup() {
  const home = tmp("nf-route-home-");
  const cwd = tmp("nf-route-cwd-");
  execFileSync("git", ["init", "-q"], { cwd });
  execFileSync("git", ["config", "user.name", "Test"], { cwd });
  execFileSync("git", ["config", "user.email", "test@example.test"], { cwd });
  const run = (args: string[]): Run => {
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
  expect(run(["init", "--name", "demo", "--prefix", "T"]).code).toBe(0);
  expect(run(["policy", "show"]).code).toBe(0);
  expect(run(["policy", "check", "--file", LOCAL]).code).toBe(0);
  for (const title of ["Quota", "Fallback", "Manual"]) {
    expect(run(["task", "add", "--title", title, "--goal", "g", "--acceptance", "a"]).code).toBe(0);
  }
  return { home, run };
}

function start(run: (args: string[]) => Run, task: string, model: string): void {
  const started = run([
    "attempt",
    "start",
    task,
    "--kind",
    "implementation",
    "--mechanism",
    "delegate_task",
    "--provider",
    "pi",
    "--model",
    model,
  ]);
  expect(started.code).toBe(0);
}

describe("nf route blocks from quota failures", () => {
  test("a quota failure blocks the route automatically and resolve skips it", () => {
    const { run } = setup();
    start(run, "T-001", "zai/glm-5.3");
    const detail =
      '{"error":{"code":"1308","message":"Your limit will reset at 2999-01-02 03:04:05"}}';
    const finished = run([
      "attempt",
      "finish",
      "T-001-A1",
      "--status",
      "failed",
      "--failure-class",
      "quota",
      "--failure-detail",
      detail,
    ]);
    expect(finished.code).toBe(0);
    expect(finished.out).toBe("T-001-A1  failed\n");

    const blocks = run(["route", "list", "--json"]).json();
    expect(blocks).toEqual([
      {
        provider_instance_id: "pi",
        model: "zai/glm-5.3",
        reason: "quota",
        source: "auto",
        attempt: "T-001-A1",
        reset_at: "2999-01-01T19:04:05.000Z",
        ends_at: "2999-01-01T19:04:05.000Z",
        evidence: detail,
        blocked_at: expect.any(String),
      },
    ]);
    expect(run(["route", "list"]).out).toMatch(
      /^pi:zai\/glm-5\.3  quota  auto T-001-A1  blocked just now  until 2999-01-01T19:04:05\.000Z\n$/,
    );

    const resolved = run(["policy", "resolve", "review"]);
    expect(resolved.code).toBe(0);
    expect(resolved.out).toBe(
      'review · pi openai-codex/gpt-6.1-terra · options {"thinking":"medium"}\n',
    );
  });

  test("a provider 429 body without a failure class blocks with the policy fallback", () => {
    const { run } = setup();
    start(run, "T-002", "opencode-go/deepseek-v4.1-flash");
    const detail =
      '{"error":{"code":"1308","message":"Your limit will reset at 2999-01-02 03:04:05"}}';
    expect(
      run(["attempt", "finish", "T-002-A1", "--status", "failed", "--failure-detail", detail]).code,
    ).toBe(0);

    const [block] = run(["route", "list", "--json"]).json();
    expect(block).toMatchObject({
      model: "opencode-go/deepseek-v4.1-flash",
      source: "auto",
      attempt: "T-002-A1",
      reset_at: null,
    });
    const blockedMs = Date.parse(block.blocked_at);
    const endsMs = Date.parse(block.ends_at);
    expect(endsMs - blockedMs).toBe(60 * 60_000);
  });

  test("a manual block wins over the automatic one and unblock ends it", () => {
    const { run } = setup();
    start(run, "T-003", "zai/glm-5.3");
    expect(
      run(["route", "block", "--provider", "pi", "--model", "zai/glm-5.3", "--reason", "quota"])
        .code,
    ).toBe(0);
    const detail =
      '{"error":{"code":"1308","message":"Your limit will reset at 2999-01-02 03:04:05"}}';
    expect(
      run([
        "attempt",
        "finish",
        "T-003-A1",
        "--status",
        "failed",
        "--failure-class",
        "quota",
        "--failure-detail",
        detail,
      ]).code,
    ).toBe(0);

    const blocks = run(["route", "list", "--json"]).json();
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ source: "manual", attempt: null, reset_at: null });

    expect(run(["route", "unblock", "--provider", "pi", "--model", "zai/glm-5.3"]).out).toBe(
      "unblocked pi:zai/glm-5.3\n",
    );
    expect(run(["route", "list"]).out).toBe("no route blocks\n");
  });
});

describe("nf names the store and policy it reads", () => {
  test("status and policy show print NF_HOME and the policy file", () => {
    const { home, run } = setup();
    const policy = join(home, "policy.yaml");
    const status = run(["status", "--project", "demo"]);
    expect(status.out).toContain(`home  ${home}  policy ${policy}\n`);
    expect(run(["status", "--project", "demo", "--json"]).json()).toMatchObject({
      home,
      policy_file: policy,
    });
    expect(run(["policy", "show"]).out).toContain(`home  ${home}  policy ${policy}\n`);
    expect(run(["policy", "show", "--json"]).json()).toMatchObject({ home, file: policy });
  });
});
