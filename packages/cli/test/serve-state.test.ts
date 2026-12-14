import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { claimStart, endStart } from "../src/commands/serve-state.ts";

const dirs: string[] = [];

afterEach(() => {
  while (dirs.length > 0)
    rmSync(dirs.pop() as string, { recursive: true, force: true, maxRetries: 5 });
});

function home(name = "nf-claim-"): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), name)));
  dirs.push(dir);
  mkdirSync(join(dir, "serve"), { recursive: true });
  return dir;
}

describe("the start claim", () => {
  test("is retried two minutes after a launcher that never finished", () => {
    const at = home();
    expect(claimStart(at)).toBe("first");
    expect(claimStart(at)).toBe("busy");

    const stale = new Date(Date.now() - 3 * 60_000);
    utimesSync(join(at, "serve", "starting"), stale, stale);
    expect(claimStart(at)).toBe("retry");
  });

  test("ends with the start, in a home whose path is not ASCII", () => {
    const at = home("jardín-ñ-");
    expect(claimStart(at)).toBe("first");
    endStart(at);
    expect(existsSync(join(at, "serve", "starting"))).toBe(false);
  });
});
