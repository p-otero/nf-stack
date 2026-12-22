import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { main } from "../src/main.ts";

setDefaultTimeout(60_000);

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0)
    rmSync(dirs.pop() as string, { recursive: true, force: true, maxRetries: 5 });
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

async function run(home: string, cwd: string, args: string[]) {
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
      readStdin: async () => null,
    },
    { ...process.env, NF_HOME: home, NF_OFFLINE: "1" },
    cwd,
  );
  return { code, out, err };
}

describe("a store locked by another connection", () => {
  test("says the store is busy with another nf command and to run the command again", async () => {
    const root = tempDir("nf-busy-");
    const home = join(root, "home");
    const cwd = join(root, "repo");
    mkdirSync(home, { recursive: true });
    mkdirSync(cwd, { recursive: true });
    execFileSync("git", ["init", "-q"], { cwd, stdio: "ignore" });
    expect((await run(home, cwd, ["init", "--name", "demo", "--prefix", "T"])).code).toBe(0);

    const lock = new DatabaseSync(join(home, "nf.db"));
    lock.exec("PRAGMA busy_timeout = 0");
    lock.exec("BEGIN IMMEDIATE");
    try {
      const busy = await run(home, cwd, [
        "task",
        "add",
        "--title",
        "Locked",
        "--goal",
        "g",
        "--acceptance",
        "a",
      ]);
      expect(busy.code).toBe(1);
      expect(busy.err).toBe(
        "nf: the store is busy with another nf command; run the command again\n",
      );
      expect(busy.err).not.toContain("internal error");
      expect(busy.err).not.toContain("database is locked");
    } finally {
      lock.exec("ROLLBACK");
      lock.close();
    }

    const after = await run(home, cwd, [
      "task",
      "add",
      "--title",
      "Free",
      "--goal",
      "g",
      "--acceptance",
      "a",
    ]);
    expect(after.code).toBe(0);
  });
});
