import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

// Route blocking runs through the real `nf` under node against a temporary NF_HOME.
setDefaultTimeout(60_000);

const NODE = process.env["NF_TEST_NODE"] ?? "node";
const BIN = join(import.meta.dir, "..", "bin", "nf.js");
const FIXTURES = join(import.meta.dir, "..", "..", "core", "test", "fixtures");
const LOCAL = join(FIXTURES, "t3-capabilities-local.json");
/** A reset inside NF's parsing limit, stated the way zai does: a UTC+8 wall clock, no offset. */
const ZAI_RESET_AT = new Date(Math.ceil((Date.now() + 2 * 86_400_000) / 1000) * 1000);
const ZAI_RESET_WALL = new Date(ZAI_RESET_AT.getTime() + 8 * 3_600_000)
  .toISOString()
  .slice(0, 19)
  .replace("T", " ");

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

function counts(home: string): { attempts: number; probes: number } {
  const db = new DatabaseSync(join(home, "nf.db"), { readOnly: true });
  try {
    const attempts = db.prepare("SELECT COUNT(*) AS n FROM attempts").get() as { n: number };
    const probes = db.prepare("SELECT COUNT(*) AS n FROM route_probes").get() as { n: number };
    return { attempts: attempts.n, probes: probes.n };
  } finally {
    db.close();
  }
}

describe("nf route blocks from quota failures", () => {
  test("a quota failure blocks the route automatically and resolve skips it", () => {
    const { run } = setup();
    start(run, "T-001", "zai/glm-5.3");
    const detail = `{"error":{"code":"1308","message":"Your limit will reset at ${ZAI_RESET_WALL}"}}`;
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
        reset_at: ZAI_RESET_AT.toISOString(),
        ends_at: ZAI_RESET_AT.toISOString(),
        probe_after: ZAI_RESET_AT.toISOString(),
        probe_due: false,
        evidence: detail,
        blocked_at: expect.any(String),
      },
    ]);
    expect(run(["route", "list"]).out).toBe(
      `pi:zai/glm-5.3  quota  auto T-001-A1  blocked just now  until ${ZAI_RESET_AT.toISOString()}\n`,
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
    const detail = '{"error":{"message":"usage limit reached, buy more credits"}}';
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

  test("a provider reset is honoured as written and keeps the probe window closed until it", () => {
    const { run } = setup();
    start(run, "T-001", "zai/glm-5.3");
    const detail = `429: {"error":{"code":"1308","message":"Your 5-hour usage limit will reset at ${ZAI_RESET_AT.toISOString()}"}}`;
    expect(
      run([
        "attempt",
        "finish",
        "T-001-A1",
        "--status",
        "failed",
        "--failure-class",
        "quota",
        "--failure-detail",
        detail,
      ]).code,
    ).toBe(0);

    const [block] = run(["route", "list", "--json"]).json();
    expect(block).toMatchObject({
      reset_at: ZAI_RESET_AT.toISOString(),
      ends_at: ZAI_RESET_AT.toISOString(),
      probe_after: ZAI_RESET_AT.toISOString(),
      probe_due: false,
    });
    expect(run(["route", "list"]).out).toBe(
      `pi:zai/glm-5.3  quota  auto T-001-A1  blocked just now  until ${ZAI_RESET_AT.toISOString()}\n`,
    );
  });

  test("a manual block wins over the automatic one and unblock ends it", () => {
    const { run } = setup();
    start(run, "T-003", "zai/glm-5.3");
    expect(
      run(["route", "block", "--provider", "pi", "--model", "zai/glm-5.3", "--reason", "quota"])
        .code,
    ).toBe(0);
    const detail = `{"error":{"code":"1308","message":"Your limit will reset at ${ZAI_RESET_WALL}"}}`;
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

describe("nf route probes", () => {
  test("a probe is due once per window: fail moves it and ok unblocks", () => {
    const { home, run } = setup();
    start(run, "T-001", "zai/glm-5.3");
    expect(
      run([
        "attempt",
        "finish",
        "T-001-A1",
        "--status",
        "failed",
        "--failure-class",
        "quota",
        "--failure-detail",
        "usage limit, buy more credits",
      ]).code,
    ).toBe(0);

    const [blocked] = run(["route", "list", "--json"]).json();
    expect(Date.parse(blocked.probe_after) - Date.parse(blocked.blocked_at)).toBe(45 * 60_000);
    expect(blocked.probe_due).toBe(false);
    expect(run(["route", "list"]).out).not.toContain("probe due");

    const db = new DatabaseSync(join(home, "nf.db"));
    try {
      db.exec("UPDATE route_blocks SET probe_after = '2020-01-01T00:00:00.000Z'");
    } finally {
      db.close();
    }

    const [due] = run(["route", "list", "--json"]).json();
    expect(due).toMatchObject({ probe_due: true, probe_after: "2020-01-01T00:00:00.000Z" });
    expect(run(["route", "list"]).out).toMatch(/probe due\n$/);
    const resolved = run(["policy", "resolve", "review", "--json"]).json();
    expect(resolved.verdicts).toContainEqual(
      expect.objectContaining({
        candidate: expect.objectContaining({ provider: "pi", model: "zai/glm-5.3" }),
        eligible: false,
        probe_due: true,
      }),
    );
    expect(run(["policy", "resolve", "review"]).out).toContain("probe due: pi:zai/glm-5.3");

    const failed = run([
      "route",
      "probe-result",
      "--provider",
      "pi",
      "--model",
      "zai/glm-5.3",
      "fail",
      "--note",
      "still 429",
    ]);
    expect(failed.code).toBe(0);
    expect(failed.out).toMatch(
      /^probe fail pi:zai\/glm-5\.3 · next probe after .+Z · still 429\n$/,
    );
    const [moved] = run(["route", "list", "--json"]).json();
    expect(moved.probe_due).toBe(false);
    expect(Date.parse(moved.probe_after)).toBeGreaterThan(Date.now());
    expect(counts(home)).toEqual({ attempts: 1, probes: 1 });

    const ok = run(["route", "probe-result", "--provider", "pi", "--model", "zai/glm-5.3", "ok"]);
    expect(ok.code).toBe(0);
    expect(ok.out).toBe("probe ok pi:zai/glm-5.3 · unblocked\n");
    expect(run(["route", "list"]).out).toBe("no route blocks\n");
    expect(run(["policy", "resolve", "review"]).out).toBe(
      'review · pi zai/glm-5.3 · options {"thinking":"high"}\n',
    );
    expect(counts(home)).toEqual({ attempts: 1, probes: 2 });
  });

  test("a manual block without a quota reason never becomes probe due", () => {
    const { run } = setup();
    expect(
      run(["route", "block", "--provider", "pi", "--model", "zai/glm-5.3", "--reason", "auth"])
        .code,
    ).toBe(0);
    const [auth] = run(["route", "list", "--json"]).json();
    expect(auth).toMatchObject({ reason: "auth", probe_after: null, probe_due: false });
    expect(run(["route", "list"]).out).not.toContain("probe due");

    const probe = run([
      "route",
      "probe-result",
      "--provider",
      "pi",
      "--model",
      "zai/glm-5.3",
      "ok",
    ]);
    expect(probe.code).toBe(1);
    expect(probe.err).toContain("not quota");
  });

  test("a manual quota block uses recovery.quota_probe_minutes", () => {
    const { home, run } = setup();
    const file = join(home, "policy.yaml");
    writeFileSync(
      file,
      readFileSync(file, "utf8").replace(
        "reasoning_escalations: 1",
        "reasoning_escalations: 1\n  quota_probe_minutes: 5",
      ),
    );
    expect(
      run(["route", "block", "--provider", "pi", "--model", "zai/glm-5.3", "--reason", "quota"])
        .code,
    ).toBe(0);
    const [block] = run(["route", "list", "--json"]).json();
    expect(Date.parse(block.probe_after) - Date.parse(block.blocked_at)).toBe(5 * 60_000);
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
