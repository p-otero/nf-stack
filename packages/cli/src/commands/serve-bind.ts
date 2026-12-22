import type { Server } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import * as Effect from "effect/Effect";
import { NfError, errorText, meetsMinimum, parseVersion } from "@nf/core";
import { HOST, errnoCode, portHolder, portInUse, sameHome } from "./serve-health.ts";
import type { Health, Holder } from "./serve-health.ts";
import { namesThisProcess, writeRecord } from "./serve-state.ts";

const PROBE_MS = 1_500;
const HANDOVER_MS = 30_000;
const HANDOVER_POLL_MS = 250;

export interface Bound {
  readonly port: number;
  /** The `nf serve` this port already answers with, when starting one was not needed. */
  readonly running: Health | null;
}

function listen(server: Server, port: number): Promise<number> {
  return new Promise((resume, reject) => {
    const onError = (error: NodeJS.ErrnoException) => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = () => {
      server.off("error", onError);
      const address = server.address();
      resume(typeof address === "object" && address !== null ? address.port : port);
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, HOST);
  });
}

/** The port the server got, or null while another process holds it. */
async function listenUnlessHeld(server: Server, port: number): Promise<number | null> {
  try {
    return await listen(server, port);
  } catch (error) {
    if (errnoCode(error) === "EADDRINUSE") return null;
    throw new NfError({
      code: "port_unavailable",
      message: `cannot listen on ${HOST}:${String(port)}: ${errorText(error)}`,
    });
  }
}

export async function bind(server: Server, port: number): Promise<Bound> {
  const bound = await listenUnlessHeld(server, port);
  if (bound !== null) return { port: bound, running: null };
  const holder = await portHolder(port, PROBE_MS);
  if (holder.kind !== "nf") throw portInUse(port);
  return { port, running: holder.health };
}

export const isOlder = (found: string, current: string): boolean =>
  !meetsMinimum(parseVersion(found), parseVersion(current));

/**
 * The background server of this home that an `nf` of `version` may replace. Only an older one, so
 * two installs that share a home settle on the newest instead of replacing each other forever.
 */
export const isReplaceable = (holder: Holder, home: string, version: string): boolean =>
  holder.kind === "nf" &&
  holder.health.background === true &&
  sameHome(holder.health.nfHome, home) &&
  isOlder(holder.health.version, version);

/**
 * Binds a background server. An older one of the same home leaves by itself once the home names
 * this process, so nothing is ever killed.
 */
export async function bindInBackground(server: Server, port: number, own: Health): Promise<Bound> {
  const claim = (bound: number) =>
    writeRecord(own.nfHome, { port: bound, pid: process.pid, version: own.version });
  const first = await bind(server, port);
  if (first.running === null) {
    claim(first.port);
    return first;
  }
  if (!isReplaceable({ kind: "nf", health: first.running }, own.nfHome, own.version)) return first;
  claim(port);
  const deadline = Date.now() + HANDOVER_MS;
  while (Date.now() < deadline && namesThisProcess(own.nfHome)) {
    // oxlint-disable-next-line no-await-in-loop -- each turn waits for the old server
    await delay(HANDOVER_POLL_MS);
    // oxlint-disable-next-line no-await-in-loop -- each turn waits for the old server
    const bound = await listenUnlessHeld(server, port);
    if (bound !== null) return { port: bound, running: null };
  }
  if (!namesThisProcess(own.nfHome)) return first;
  throw new NfError({
    code: "port_in_use",
    message: `the nf serve ${first.running.version} on port ${String(port)} did not leave it`,
  });
}

export const waitForSignal = Effect.callback<"signal">((resume) => {
  const stop = () => resume(Effect.succeed("signal"));
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  return Effect.sync(() => {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  });
});

export const close = (server: Server) =>
  Effect.callback<void>((resume) => {
    server.closeAllConnections();
    server.close(() => resume(Effect.void));
  });
