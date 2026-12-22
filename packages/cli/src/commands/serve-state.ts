import {
  appendFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { inspect } from "node:util";
import { errorText, removeFile } from "@nf/core";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { Io } from "../context.ts";
import { DEFAULT_BOARD_PORT, errnoCode } from "./serve-health.ts";

const MAX_LOG_BYTES = 128 * 1024;
/** A start that has not finished after this long failed, so the next write may try again. */
const START_RETRY_MS = 2 * 60_000;

/** The home's last background server. The next one starts on the same port. */
const ServerRecord = Schema.Struct({
  port: Schema.Int,
  pid: Schema.Int,
  version: Schema.String,
});
export type ServerRecord = typeof ServerRecord.Type;
const decodeRecord = Schema.decodeUnknownOption(Schema.fromJsonString(ServerRecord));

/** The tailnet address `nf serve --private on` published for this home's board. */
const PrivateRecord = Schema.Struct({ host: Schema.String, port: Schema.Int });
export type PrivateRecord = typeof PrivateRecord.Type;
const decodePrivate = Schema.decodeUnknownOption(Schema.fromJsonString(PrivateRecord));

/** The port nf added a Tailscale entry for and has not removed yet, whatever private access says. */
const PublishedRecord = Schema.Struct({ port: Schema.Int });
const decodePublished = Schema.decodeUnknownOption(Schema.fromJsonString(PublishedRecord));

/** A background board waiting to retry a private entry claim Tailscale did not answer. */
const PrivateRetryRecord = Schema.Struct({ port: Schema.Int, reason: Schema.String });
export type PrivateRetryRecord = typeof PrivateRetryRecord.Type;
const decodePrivateRetry = Schema.decodeUnknownOption(Schema.fromJsonString(PrivateRetryRecord));

/**
 * `$NF_HOME/serve`. Each file has one kind of writer, so no two processes overwrite each other's
 * news: servers write `server.json`, the stop and start commands `stopped`, launchers `starting`.
 * Except `private.json` (the private commands, a board that moves it), `tailnet.json` (whoever
 * adds or removes nf's Tailscale entry) and `private-retry.json` (the board and the private commands).
 */
const file = (
  home: string,
  name:
    | "server.json"
    | "stopped"
    | "starting"
    | "serve.log"
    | "private.json"
    | "tailnet.json"
    | "private-retry.json",
) => join(home, "serve", name);

export const logFile = (home: string): string => file(home, "serve.log");

export const prepareState = (home: string): void => {
  mkdirSync(join(home, "serve"), { recursive: true });
};

export function readRecord(home: string): ServerRecord | null {
  try {
    return Option.getOrNull(decodeRecord(readFileSync(file(home, "server.json"), "utf8")));
  } catch {
    return null;
  }
}

/** When the home's server record was written, or null without one. */
export function recordWrittenAt(home: string): number | null {
  try {
    return statSync(file(home, "server.json")).mtimeMs;
  } catch {
    return null;
  }
}

export const recordedPort = (home: string): number => readRecord(home)?.port ?? DEFAULT_BOARD_PORT;

export const writeRecord = (home: string, record: ServerRecord): void => {
  writeFileSync(file(home, "server.json"), JSON.stringify(record));
};

/** Whether the home still names this process; a record caught half-written does not say otherwise. */
export function namesThisProcess(home: string): boolean {
  const record = readRecord(home);
  return record === null ? existsSync(file(home, "server.json")) : record.pid === process.pid;
}

export const isStopped = (home: string): boolean => existsSync(file(home, "stopped"));

export const setStopped = (home: string, stopped: boolean): void => {
  if (stopped) writeFileSync(file(home, "stopped"), "");
  else removeFile(file(home, "stopped"));
};

export function readPrivate(home: string): PrivateRecord | null {
  try {
    return Option.getOrNull(decodePrivate(readFileSync(file(home, "private.json"), "utf8")));
  } catch {
    return null;
  }
}

export const writePrivate = (home: string, record: PrivateRecord): void => {
  writeFileSync(file(home, "private.json"), JSON.stringify(record));
};

export const clearPrivate = (home: string): void => {
  removeFile(file(home, "private.json"));
};

export function readPrivateRetry(home: string): PrivateRetryRecord | null {
  try {
    return Option.getOrNull(
      decodePrivateRetry(readFileSync(file(home, "private-retry.json"), "utf8")),
    );
  } catch {
    return null;
  }
}

export const writePrivateRetry = (home: string, record: PrivateRetryRecord): void => {
  writeFileSync(file(home, "private-retry.json"), JSON.stringify(record));
};

export const clearPrivateRetry = (home: string): void => {
  removeFile(file(home, "private-retry.json"));
};

export function readPublishedPort(home: string): number | null {
  try {
    return (
      Option.getOrNull(decodePublished(readFileSync(file(home, "tailnet.json"), "utf8")))?.port ??
      null
    );
  } catch {
    return null;
  }
}

export const writePublishedPort = (home: string, port: number): void => {
  writeFileSync(file(home, "tailnet.json"), JSON.stringify({ port }));
};

export const clearPublishedPort = (home: string): void => {
  removeFile(file(home, "tailnet.json"));
};

/**
 * Claims the start for this process, so commands that find the board down together launch one
 * server. `busy` while another start is recent, `retry` when that one never finished.
 */
export function claimStart(home: string): "first" | "retry" | "busy" {
  const path = file(home, "starting");
  try {
    writeFileSync(path, "", { flag: "wx" });
    return "first";
  } catch (error) {
    if (errnoCode(error) !== "EEXIST") throw error;
  }
  if (Date.now() - statSync(path).mtimeMs < START_RETRY_MS) return "busy";
  const now = new Date();
  utimesSync(path, now, now);
  return "retry";
}

export const endStart = (home: string): void => {
  removeFile(file(home, "starting"));
};

/** Keeps the newest half once the log outgrows its limit. */
export function trimLog(home: string): void {
  const path = logFile(home);
  try {
    if (statSync(path).size <= MAX_LOG_BYTES) return;
    const kept = readFileSync(path).subarray(-MAX_LOG_BYTES / 2);
    writeFileSync(path, kept.subarray(kept.indexOf("\n") + 1));
  } catch {
    return;
  }
}

export function openLog(home: string): number {
  trimLog(home);
  return openSync(logFile(home), "a");
}

/** The log is a courtesy: a home that cannot take a line never stops the server. */
export function logLine(home: string, text: string): void {
  try {
    appendFileSync(logFile(home), `${new Date().toISOString()} ${text.trimEnd()}\n`);
  } catch {
    return;
  }
}

/**
 * A background server is spawned without stdio, so a crash of its own would leave nothing behind;
 * the monitor only watches, and the process still ends the way it did before. The `crashed` line
 * stays last because `startFailed` shows the log's last line.
 */
export function reportCrashes(home: string): void {
  process.on("uncaughtExceptionMonitor", (error) => {
    const message = errorText(error).trim();
    logLine(home, inspect(error));
    logLine(
      home,
      `pid ${String(process.pid)} crashed: ${message.length > 0 ? message : String(error)}`,
    );
  });
}

/** What a background server prints goes to its log, whoever created the process. */
export const logIo = (home: string): Io => ({
  out: (text) => logLine(home, text),
  err: (text) => logLine(home, text),
  readStdin: async () => null,
});

export function lastLogLine(home: string): string {
  try {
    return readFileSync(logFile(home), "utf8").trimEnd().split("\n").at(-1) ?? "";
  } catch {
    return "";
  }
}

export function readLog(home: string): string {
  try {
    return readFileSync(logFile(home), "utf8");
  } catch {
    return "";
  }
}
