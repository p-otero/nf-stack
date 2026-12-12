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
  const dir = tmp("nf-reuse-repo-");
  execFileSync("git", ["init", "-q"], { cwd: dir });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: dir });
  execFileSync("git", ["config", "user.email", "test@example.test"], { cwd: dir });
  execFileSync("git", ["remote", "add", "origin", "https://example.test/reuse.git"], { cwd: dir });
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

async function project() {
  const home = tmp("nf-reuse-home-");
  const cwd = repo();
  const run = nf(home, cwd);
  expect((await run(["init", "--prefix", "T"])).code).toBe(0);
  expect(
    (
      await run([
        "task",
        "add",
        "--title",
        "Mockup flow",
        "--goal",
        "ship",
        "--acceptance",
        "it works",
        "--profile",
        "bounded",
      ])
    ).code,
  ).toBe(0);
  return { home, run };
}

describe("nf attempt start with a reused thread", () => {
  test("A2 continues A1's thread and both attempts show on the task", async () => {
    const { run } = await project();
    const a1 = await run([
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
      "--reason",
      "first slice",
    ]);
    expect(a1.code).toBe(0);
    expect(
      (
        await run([
          "attempt",
          "update",
          "T-001-A1",
          "--status",
          "active",
          "--thread-id",
          "thread-mockup",
          "--thread-link",
          "t3://thread-mockup",
        ])
      ).code,
    ).toBe(0);
    expect(
      (
        await run([
          "attempt",
          "finish",
          "T-001-A1",
          "--status",
          "failed",
          "--outcome",
          "waiting for mockup approval",
          "--failure-class",
          "decision_needed",
        ])
      ).code,
    ).toBe(0);
    expect(
      (await run(["task", "set", "T-001", "--status", "blocked", "--reason", "mockup approval"]))
        .code,
    ).toBe(0);
    expect(
      (await run(["task", "set", "T-001", "--status", "todo", "--reason", "mockup approved"])).code,
    ).toBe(0);

    const a2 = await run([
      "attempt",
      "start",
      "T-001",
      "--kind",
      "implementation",
      "--mechanism",
      "thread_send_reuse",
      "--provider",
      "pi",
      "--model",
      "gpt-x",
      "--context-mode",
      "reuse",
      "--source-thread",
      "thread-mockup",
      "--reason",
      "continue after mockup approval",
    ]);
    expect(a2.code).toBe(0);
    expect(a2.out).toContain("T-001-A2");

    const shown = await run(["task", "show", "T-001", "--events"]);
    expect(shown.code).toBe(0);
    expect(shown.out.match(/thread=thread-mockup/g)).toHaveLength(2);
    expect(shown.out).toContain("T-001-A2 reuse T-001-A1");

    const attempt = await run(["attempt", "show", "T-001-A2"]);
    expect(attempt.out).toContain("(thread_send_reuse, reuse)");
    expect(attempt.out).toContain("thread: thread-mockup");
  });

  test("a reuse start without --provider/--model inherits the finished attempt's route", async () => {
    const { run } = await project();
    const a1 = await run([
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
      "zai/glm-5.3",
      "--options",
      '{"thinking":"high"}',
    ]);
    expect(a1.code).toBe(0);
    expect(
      (
        await run([
          "attempt",
          "update",
          "T-001-A1",
          "--status",
          "active",
          "--thread-id",
          "thread-mockup",
        ])
      ).code,
    ).toBe(0);
    expect((await run(["attempt", "finish", "T-001-A1", "--status", "succeeded"])).code).toBe(0);

    const a2 = await run([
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
      "thread-mockup",
    ]);
    expect(a2.err).toBe("");
    expect(a2.code).toBe(0);
    expect(a2.out).toContain("T-001-A2");
    expect(JSON.parse((await run(["attempt", "show", "T-001-A2", "--json"])).out)).toMatchObject({
      provider_instance_id: "pi",
      model: "zai/glm-5.3",
      options: { thinking: "high" },
      profile: "bounded",
      context_mode: "reuse",
      thread_id: "thread-mockup",
      source_thread_id: "thread-mockup",
    });
  });

  test("a refused reuse fails and records the reason on the task", async () => {
    const { run } = await project();
    const a1 = await run([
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
    ]);
    expect(a1.code).toBe(0);
    expect(
      (
        await run([
          "attempt",
          "update",
          "T-001-A1",
          "--status",
          "active",
          "--thread-id",
          "thread-mockup",
        ])
      ).code,
    ).toBe(0);
    expect((await run(["attempt", "finish", "T-001-A1", "--status", "succeeded"])).code).toBe(0);

    const refused = await run([
      "attempt",
      "start",
      "T-001",
      "--kind",
      "review",
      "--mechanism",
      "thread_send_reuse",
      "--provider",
      "pi",
      "--model",
      "gpt-x",
      "--context-mode",
      "reuse",
      "--source-thread",
      "thread-mockup",
    ]);
    expect(refused.code).toBe(1);
    expect(refused.out).toBe("");
    expect(refused.err).toContain("an independent review always runs in a new thread");

    const shown = await run(["task", "show", "T-001", "--events"]);
    expect(shown.out).toContain("reuse_refused");
    expect(shown.out).toContain("an independent review always runs in a new thread");
    expect(shown.out).not.toContain("T-001-A2");
  });

  test("the machine policy can forbid another kind", async () => {
    const { home, run } = await project();
    writeFileSync(
      join(home, "policy.yaml"),
      readFileSync(POLICY_TEMPLATE, "utf8").replace(
        "never_reuse_for: [ review ]",
        "never_reuse_for: [ implementation ]",
      ),
    );
    const a1 = await run([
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
    ]);
    expect(a1.code).toBe(0);
    expect(
      (
        await run([
          "attempt",
          "update",
          "T-001-A1",
          "--status",
          "active",
          "--thread-id",
          "thread-mockup",
        ])
      ).code,
    ).toBe(0);
    expect((await run(["attempt", "finish", "T-001-A1", "--status", "succeeded"])).code).toBe(0);

    const refused = await run([
      "attempt",
      "start",
      "T-001",
      "--kind",
      "implementation",
      "--mechanism",
      "thread_send_reuse",
      "--provider",
      "pi",
      "--model",
      "gpt-x",
      "--context-mode",
      "reuse",
      "--source-thread",
      "thread-mockup",
    ]);
    expect(refused.code).toBe(1);
    expect(refused.err).toContain("policy never_reuse_for lists implementation");
    expect((await run(["task", "show", "T-001", "--events"])).out).toContain(
      "policy never_reuse_for lists implementation",
    );
  });
});
