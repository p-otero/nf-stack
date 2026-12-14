import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { parse } from "yaml";
import {
  MACHINE_CONFIG_KEYS,
  MachineConfig,
  NfError,
  SERVE_CONFIG_KEYS,
  SYNC_CONFIG_KEYS,
} from "@nf/contracts";
import { errorText } from "../domain/errors.ts";
import { formatIssuePaths } from "../domain/schema-errors.ts";
import { isRecord } from "../domain/validate.ts";

/** Ten minutes: the schedule's default between two telemetry syncs. */
export const DEFAULT_SYNC_INTERVAL_MINUTES = 10;

export interface ResolvedMachineConfig {
  /** Milliseconds between two scheduled syncs; null when the schedule is off. */
  readonly syncIntervalMs: number | null;
  /** `serve.autoStart` as written; null when the file does not say. */
  readonly serveAutoStart: boolean | null;
}

export const DEFAULT_MACHINE_CONFIG: ResolvedMachineConfig = {
  syncIntervalMs: DEFAULT_SYNC_INTERVAL_MINUTES * 60_000,
  serveAutoStart: null,
};

/** `$NF_HOME/config.yaml`, the machine's own settings. */
export function machineConfigFile(home: string): string {
  return join(home, "config.yaml");
}

const invalidConfig = (source: string, issues: readonly string[]) =>
  new NfError({
    code: "invalid_machine_config",
    message: `invalid machine config ${source}:\n  ${issues.join("\n  ")}`,
  });

const decodeConfig = Schema.decodeUnknownResult(MachineConfig);

const yamlErrorLine = (error: unknown): string => {
  const detail = error instanceof Error ? error.message : String(error);
  return detail.split("\n")[0] ?? "invalid YAML";
};

function unknownKeys(value: unknown, known: readonly string[], prefix = ""): string[] {
  if (!isRecord(value)) return [];
  return Object.keys(value)
    .filter((key) => !known.includes(key))
    .map((key) => `${prefix}${key}: unknown key (one of ${known.join("|")})`);
}

function documentIssues(document: unknown, config: MachineConfig): string[] {
  const issues = unknownKeys(document, MACHINE_CONFIG_KEYS);
  if (isRecord(document)) {
    issues.push(...unknownKeys(document["sync"], SYNC_CONFIG_KEYS, "sync."));
    issues.push(...unknownKeys(document["serve"], SERVE_CONFIG_KEYS, "serve."));
  }
  const minutes = config.sync?.intervalMinutes;
  if (minutes !== undefined && minutes < 0) {
    issues.push("sync.intervalMinutes: must not be negative");
  }
  return issues;
}

const resolveConfig = (config: MachineConfig): ResolvedMachineConfig => {
  const minutes = config.sync?.intervalMinutes ?? DEFAULT_SYNC_INTERVAL_MINUTES;
  return {
    syncIntervalMs: minutes === 0 ? null : minutes * 60_000,
    serveAutoStart: config.serve?.autoStart ?? null,
  };
};

/** Parse and validate the machine config YAML; every problem is a `path: message` line. */
export const parseMachineConfig = Effect.fn("MachineConfig.parse")(function* (
  text: string,
  source: string,
) {
  const document = yield* Effect.try({
    try: (): unknown => parse(text),
    catch: (error) => invalidConfig(source, [`yaml: ${yamlErrorLine(error)}`]),
  });
  const decoded = decodeConfig(document === null ? {} : document);
  if (Result.isFailure(decoded)) {
    return yield* invalidConfig(source, formatIssuePaths(decoded.failure.issue));
  }
  const issues = documentIssues(document, decoded.success);
  if (issues.length > 0) return yield* invalidConfig(source, issues);
  return resolveConfig(decoded.success);
});

/** The machine's config file, or the defaults when it does not exist. */
export const loadMachineConfig = Effect.fn("MachineConfig.load")(function* (home: string) {
  const file = machineConfigFile(home);
  if (!existsSync(file)) return DEFAULT_MACHINE_CONFIG;
  const text = yield* Effect.try({
    try: () => readFileSync(file, "utf8"),
    catch: (error) => invalidConfig(file, [`cannot be read: ${errorText(error)}`]),
  });
  return yield* parseMachineConfig(text, file);
});
