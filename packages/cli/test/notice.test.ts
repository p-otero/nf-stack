import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { main } from "../src/main.ts";

setDefaultTimeout(60_000);

const dirs: string[] = [];
afterAll(() => {
  while (dirs.length > 0)
    rmSync(dirs.pop() as string, { recursive: true, force: true, maxRetries: 5 });
});

function tmp(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  dirs.push(dir);
  return dir;
}

function repo(): string {
  const dir = tmp("nf-notice-repo-");
  execFileSync("git", ["init", "-q"], { cwd: dir });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: dir });
  execFileSync("git", ["config", "user.email", "test@example.test"], { cwd: dir });
  execFileSync("git", ["remote", "add", "origin", "https://example.test/notice.git"], { cwd: dir });
  return dir;
}

interface Run {
  code: number;
  out: string;
  err: string;
  json: () => any;
}

/** `nf` through `main`, as the bin shim runs it: the CLI boundary this test is about. */
function cli(home: string, cwd: string) {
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
    return { code, out, err, json: () => JSON.parse(out) };
  };
}

describe("nf task accept and reject send no coordinator notice", () => {
  const home = tmp("nf-notice-home-");
  const cwd = repo();
  const nf = cli(home, cwd);

  const reviewTask = async (title: string): Promise<void> => {
    const added = await nf([
      "task",
      "add",
      "--title",
      title,
      "--goal",
      "ship it",
      "--acceptance",
      "it works",
      "--json",
    ]);
    const key: string = added.json().key;
    const attempt = await nf([
      "attempt",
      "start",
      key,
      "--kind",
      "implementation",
      "--mechanism",
      "delegate_task",
      "--provider",
      "pi",
      "--model",
      "gpt-x",
      "--json",
    ]);
    expect((await nf(["task", "check", key, "--item", "1", "--result", "pass"])).code).toBe(0);
    const finished = await nf(["attempt", "finish", attempt.json().key, "--status", "succeeded"]);
    expect(finished.code).toBe(0);
    expect((await nf(["task", "show", key, "--json"])).json().status).toBe("review");
  };

  test("the decision commits, and the store holds no notice", async () => {
    expect((await nf(["init", "--json", "--prefix", "T"])).code).toBe(0);
    // A coordinator exists, so a board decision would have a recipient and queue a notice.
    expect((await nf(["coordinator", "register", "--thread", "thread-meta"])).code).toBe(0);

    await reviewTask("Accepted from the command line");
    expect((await nf(["task", "check", "T-001", "--item", "1", "--result", "pass"])).code).toBe(0);
    const accepted = await nf(["task", "accept", "T-001", "--json"]);
    expect(accepted.code).toBe(0);
    expect(accepted.json().status).toBe("done");

    await reviewTask("Rejected from the command line");
    const rejected = await nf(["task", "reject", "T-002", "--comment", "not convincing", "--json"]);
    expect(rejected.code).toBe(0);
    expect(rejected.json().status).toBe("working");

    const db = new DatabaseSync(join(home, "nf.db"));
    try {
      expect(db.prepare("SELECT COUNT(*) AS n FROM coordinator_notices").get()).toEqual({ n: 0 });
    } finally {
      db.close();
    }
  });
});
