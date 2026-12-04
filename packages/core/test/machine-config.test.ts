import { afterEach, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import * as Effect from "effect/Effect";
import {
  DEFAULT_MACHINE_CONFIG,
  loadMachineConfig,
  machineConfigFile,
  parseMachineConfig,
} from "../src/index.ts";
import { cleanupAll, tempDir } from "./helpers.ts";

afterEach(cleanupAll);

const parse = (text: string) => Effect.runPromise(parseMachineConfig(text, "config.yaml"));

const parseError = (text: string): Promise<string> =>
  parse(text).then(
    () => {
      throw new Error("expected the config to be rejected");
    },
    (error: Error) => error.message,
  );

describe("machine config", () => {
  test("a missing file schedules a sync every ten minutes", async () => {
    const home = tempDir("nf-home-");
    expect(await Effect.runPromise(loadMachineConfig(home))).toEqual(DEFAULT_MACHINE_CONFIG);
    expect(DEFAULT_MACHINE_CONFIG.syncIntervalMs).toBe(600_000);
  });

  test("the file sets the interval and zero turns the schedule off", async () => {
    const home = tempDir("nf-home-");
    writeFileSync(machineConfigFile(home), "sync:\n  intervalMinutes: 3\n");
    expect(await Effect.runPromise(loadMachineConfig(home))).toEqual({ syncIntervalMs: 180_000 });

    writeFileSync(machineConfigFile(home), "sync:\n  intervalMinutes: 0\n");
    expect(await Effect.runPromise(loadMachineConfig(home))).toEqual({ syncIntervalMs: null });
  });

  test("an empty file keeps the defaults", async () => {
    expect(await parse("")).toEqual(DEFAULT_MACHINE_CONFIG);
    expect(await parse("sync: {}\n")).toEqual(DEFAULT_MACHINE_CONFIG);
  });

  test("unknown keys and invalid intervals are rejected with their path", async () => {
    expect(await parseError("telemetry: {}\n")).toMatch(/telemetry: unknown key \(one of sync\)/);
    expect(await parseError("sync:\n  minutes: 4\n")).toMatch(
      /sync\.minutes: unknown key \(one of intervalMinutes\)/,
    );
    expect(await parseError("sync:\n  intervalMinutes: -5\n")).toMatch(
      /sync\.intervalMinutes: must not be negative/,
    );
    expect(await parseError("sync:\n  intervalMinutes: soon\n")).toMatch(/sync\.intervalMinutes/);
    expect(await parseError("sync: [\n")).toMatch(/yaml:/);
  });

  test("the config belongs to the store, beside nf.db", () => {
    expect(machineConfigFile(join("C:", "nf"))).toBe(join("C:", "nf", "config.yaml"));
  });
});
