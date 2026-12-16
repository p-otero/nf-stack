import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const NODE = process.env["NF_TEST_NODE"] ?? "node";
const BIN = join(import.meta.dir, "..", "bin", "nf.js");

setDefaultTimeout(60_000);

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

describe("the bin launcher", () => {
  test("hides the node:sqlite warning and keeps every other one", () => {
    const home = tmp("nf-launcher-home-");
    const warn = join(tmp("nf-launcher-warning-"), "warn.mjs");
    writeFileSync(warn, 'setTimeout(() => process.emitWarning("invented keeper warning"), 0);\n');
    const result = spawnSync(NODE, ["--import", pathToFileURL(warn).href, BIN, "--version"], {
      cwd: home,
      encoding: "utf8",
      env: { ...process.env, NF_HOME: home, NF_OFFLINE: "1" },
    });
    expect(result.stderr).not.toContain("SQLite is an experimental");
    expect(result.stderr).toContain("invented keeper warning");
    expect(result.status).toBe(0);
  });
});
