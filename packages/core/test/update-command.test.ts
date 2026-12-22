import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import * as Effect from "effect/Effect";
import { LATEST_VERSION, NfError, refuseNewerStore, updateCommand } from "../src/index.ts";
import { rejection } from "./helpers.ts";

describe("updating a store newer than this nf", () => {
  test("names the npm update command from an npm install", async () => {
    const source = join("prefix", "lib", "node_modules", "@p.otero", "nf-stack", "dist", "main.js");
    expect(updateCommand(source)).toBe("npm i -g @p.otero/nf-stack@latest");
    expect(updateCommand("prefix/node_modules/@p.otero/nf-stack/dist/main.js")).toBe(
      "npm i -g @p.otero/nf-stack@latest",
    );
    expect(updateCommand("prefix\\node_modules\\@p.otero\\nf-stack\\dist\\main.js")).toBe(
      "npm i -g @p.otero/nf-stack@latest",
    );
    const error = await rejection(Effect.runPromise(refuseNewerStore(LATEST_VERSION + 1, source)));
    expect(error).toBeInstanceOf(NfError);
    expect((error as NfError).code).toBe("store_too_new");
    expect(error.message).toContain(`v${LATEST_VERSION + 1}`);
    expect(error.message).toContain("npm i -g @p.otero/nf-stack@latest");
    expect(error.message).not.toContain("git pull");
  });

  test("keeps the checkout update command from a checkout", async () => {
    const source = join("checkout", "packages", "core", "src", "persistence", "migrations.ts");
    expect(updateCommand(source)).toBe("git pull && bun install");
    expect(updateCommand()).toBe("git pull && bun install");
    const error = await rejection(Effect.runPromise(refuseNewerStore(LATEST_VERSION + 1, source)));
    expect(error).toBeInstanceOf(NfError);
    expect((error as NfError).code).toBe("store_too_new");
    expect(error.message).toBe(
      `store schema v${LATEST_VERSION + 1} is newer than this nf (v${LATEST_VERSION}); ` +
        "update nf with 'git pull && bun install' in its checkout",
    );
  });
});
