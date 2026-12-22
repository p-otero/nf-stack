import { realpathSync } from "node:fs";
import { request } from "node:http";
import { connect } from "node:net";
import { resolve } from "node:path";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { NfError } from "@nf/core";

export const HOST = "127.0.0.1";
export const DEFAULT_BOARD_PORT = 4646;
export const HEALTH_API = "/api/health";
const SERVER_APP = "nf";
const MAX_HEALTH_BYTES = 16 * 1024;

/** `pid` and `background` are absent from servers older than 0.6.0, which only terminals ran. */
const Health = Schema.Struct({
  app: Schema.Literal(SERVER_APP),
  version: Schema.String,
  nfHome: Schema.String,
  pid: Schema.optionalKey(Schema.Int),
  background: Schema.optionalKey(Schema.Boolean),
});
export type Health = typeof Health.Type;
const decodeHealth = Schema.decodeUnknownOption(Schema.fromJsonString(Health));

/** What holds a port: nothing, an `nf serve`, something else, or a process too slow to answer. */
export type Holder =
  | { readonly kind: "free" }
  | { readonly kind: "nf"; readonly health: Health }
  | { readonly kind: "other" }
  | { readonly kind: "silent" };

export const ownHealth = (options: {
  readonly version: string;
  readonly nfHome: string;
  readonly background: boolean;
}): Health => ({ app: SERVER_APP, ...options, pid: process.pid });

export const boardUrl = (port: number): string => `http://localhost:${String(port)}/`;

export const errnoCode = (error: unknown): string | undefined =>
  typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
    ? error.code
    : undefined;

/** Whether nothing listens on the port, without waiting for a busy server to answer. */
export function portIsFree(port: number, timeoutMs: number): Promise<boolean> {
  return new Promise((resume) => {
    const socket = connect({ host: HOST, port });
    const settle = (free: boolean) => {
      socket.destroy();
      resume(free);
    };
    socket.setTimeout(timeoutMs, () => settle(false));
    socket.once("connect", () => settle(false));
    socket.once("error", (error) => settle(errnoCode(error) === "ECONNREFUSED"));
  });
}

export function portHolder(port: number, timeoutMs: number): Promise<Holder> {
  return new Promise((resume) => {
    const signal = AbortSignal.timeout(timeoutMs);
    const unanswered = (): Holder => (signal.aborted ? { kind: "silent" } : { kind: "other" });
    const req = request({ host: HOST, port, path: HEALTH_API, agent: false, signal }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => {
        body += chunk;
        if (body.length > MAX_HEALTH_BYTES) res.destroy();
      });
      res.on("error", () => resume(unanswered()));
      res.on("close", () => {
        if (!res.complete) return resume(unanswered());
        const health = decodeHealth(body);
        resume(
          res.statusCode === 200 && Option.isSome(health)
            ? { kind: "nf", health: health.value }
            : { kind: "other" },
        );
      });
    });
    req.on("error", (error) =>
      resume(errnoCode(error) === "ECONNREFUSED" ? { kind: "free" } : unanswered()),
    );
    req.end();
  });
}

export const sameHome = (left: string, right: string): boolean => {
  try {
    return realpathSync(left) === realpathSync(right);
  } catch {
    return resolve(left) === resolve(right);
  }
};

export const portInUse = (port: number): NfError =>
  new NfError({
    code: "port_in_use",
    message: `port ${String(port)} is already in use by another process; pass --port <n> (nf serve defaults to ${String(DEFAULT_BOARD_PORT)})`,
  });

export const homeMismatch = (port: number, nfHome: string): NfError =>
  new NfError({
    code: "nf_home_mismatch",
    message: `nf serve is already running on port ${String(port)} with NF_HOME ${nfHome}; one server serves one store, so use that one or pass another --port`,
  });
