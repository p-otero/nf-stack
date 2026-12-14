import {
  appendFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  statSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { Io } from "../context.ts";
import { errnoCode } from "./serve-health.ts";

const MAX_LOG_BYTES = 128 * 1024;
/** A start that has not finished after this long failed, so the next write may try again. */
const START_RETRY_MS = 10 * 60_000;

/** The home's last background server. The next one starts on the same port. */
const ServerRecord = Schema.Struct({
  port: Schema.Int,
  pid: Schema.Int,
  version: Schema.String,
});
export type ServerRecord = typeof ServerRecord.Type;
const decodeRecord = Schema.decodeUnknownOption(Schema.fromJsonString(ServerRecord));

/**
 * `$NF_HOME/serve`. Each file has one kind of writer, so no two processes overwrite each other's
 * news: servers write `server.json`, the stop and start commands `stopped`, launchers `starting`.
 */
const file = (home: string, name: "server.json" | "stopped" | "starting" | "serve.log") =>
  join(home, "serve", name);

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

export const writeRecord = (home: string, record: ServerRecord): void => {
  writeFileSync(file(home, "server.json"), JSON.stringify(record));
};

/** Whether the home still names this process; a record caught half-written does not say otherwise. */
export function namesThisProcess(home: string): boolean {
  const record = readRecord(home);
  return record === null ? existsSync(file(home, "server.json")) : record.pid === process.pid;
}

/** Not `rmSync`: on Windows, Node 24.13 silently keeps a file whose path is not ASCII. */
function remove(path: string): void {
  try {
    unlinkSync(path);
  } catch (error) {
    if (errnoCode(error) !== "ENOENT") throw error;
  }
}

export const isStopped = (home: string): boolean => existsSync(file(home, "stopped"));

export const setStopped = (home: string, stopped: boolean): void => {
  if (stopped) writeFileSync(file(home, "stopped"), "");
  else remove(file(home, "stopped"));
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
  remove(file(home, "starting"));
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
