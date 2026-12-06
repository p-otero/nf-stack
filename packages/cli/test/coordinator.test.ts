import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "../src/main.ts";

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
  const dir = tmp("nf-coordinator-repo-");
  execFileSync("git", ["init", "-q"], { cwd: dir });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: dir });
  execFileSync("git", ["config", "user.email", "test@example.test"], { cwd: dir });
  return dir;
}

interface Run {
  code: number;
  out: string;
  err: string;
  json: () => any;
}

interface Project {
  nf: (args: string[]) => Promise<Run>;
}

/** `main` in this process against a temporary NF_HOME and a fresh repository. */
async function project(): Promise<Project> {
  const home = tmp("nf-coordinator-home-");
  const cwd = repo();
  const nf = async (args: string[]): Promise<Run> => {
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
  expect((await nf(["init", "--json", "--prefix", "T"])).code).toBe(0);
  return { nf };
}

describe("coordinator register", () => {
  test("records a launcher id that is not a T3 thread, and only once", async () => {
    const p = await project();
    const first = await p.nf(["coordinator", "register", "--thread", "mcp:launch:abc", "--json"]);
    expect(first.code).toBe(0);
    expect(first.json()).toMatchObject({ thread: "mcp:launch:abc", created: true });
    expect(first.json().threads).toContain("mcp:launch:abc");

    const again = await p.nf(["coordinator", "register", "--thread", "mcp:launch:abc", "--json"]);
    expect(again.code).toBe(0);
    expect(again.json()).toMatchObject({ thread: "mcp:launch:abc", created: false });

    const text = await p.nf(["coordinator", "register", "--thread", "mcp:launch:def"]);
    expect(text.code).toBe(0);
    expect(text.out).toContain("registered mcp:launch:def");
  });
});

describe("task changes without a registered coordinator", () => {
  test("a supervisor moves and accepts a task with no coordinator thread registered", async () => {
    const p = await project();
    const missing = await p.nf(["coordinator", "register"]);
    expect(missing.code).not.toBe(0);
    expect(missing.err).toContain("needs --thread");

    const added = await p.nf([
      "task",
      "add",
      "--title",
      "Supervised work",
      "--goal",
      "It ships",
      "--acceptance",
      "it works",
      "--json",
    ]);
    expect(added.code).toBe(0);
    const key = added.json().key as string;

    const moved = await p.nf(["task", "set", key, "--status", "working", "--json"]);
    expect(moved.code).toBe(0);
    expect(moved.json().status).toBe("working");
    expect(
      (await p.nf(["task", "check", key, "--item", "1", "--result", "pass", "--evidence", "ok"]))
        .code,
    ).toBe(0);
    expect((await p.nf(["task", "set", key, "--status", "review", "--json"])).code).toBe(0);

    const accepted = await p.nf(["task", "accept", key, "--json"]);
    expect(accepted.code).toBe(0);
    expect(accepted.json().status).toBe("done");

    const shown = await p.nf(["task", "show", key, "--events", "--json"]);
    const events = shown.json().events as { kind: string; actor_role: string }[];
    expect(events.find((event) => event.kind === "accept")?.actor_role).toBe("coordinator");
    expect(events.find((event) => event.kind === "status")?.actor_role).toBe("coordinator");
  });
});
