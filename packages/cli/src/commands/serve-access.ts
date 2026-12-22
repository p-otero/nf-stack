import { createHash, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { readPrivate } from "./serve-state.ts";
import { tailnetIdentity } from "./serve-tailscale.ts";
import type { TailscaleOptions } from "./serve-tailscale.ts";

/** Both ways of naming the loopback address the server listens on. */
const LOCAL_HOSTS = ["localhost", "127.0.0.1"] as const;
/** Set by `tailscale serve` from the tailnet peer's identity; it strips any value a client sent. */
const LOGIN_HEADER = "tailscale-user-login";
const FUNNEL_HEADER = "tailscale-funnel-request";
/** What `tailscale serve` adds to a request it forwards; a browser on this machine sends none. */
const FORWARDED_HEADER = /^(?:tailscale-.*|x-forwarded-for|x-forwarded-host)$/;
const OWNER_TTL_MS = 60_000;
const OWNER_RETRY_MS = 10_000;

export const localOrigins = (port: number): readonly string[] =>
  LOCAL_HOSTS.map((host) => `http://${host}:${String(port)}`);

/** The tailnet address of the board while `nf serve --private on` covers this server's port. */
export interface PrivateAccess {
  readonly origin: (port: number) => string | null;
  /** The login that owns this machine, null while Tailscale cannot say. */
  readonly owner: () => Promise<string | null>;
}

export function privateAccess(home: string, options: TailscaleOptions): PrivateAccess {
  let cached: { readonly owner: string | null; readonly until: number } | null = null;
  let pending: Promise<string | null> | null = null;
  const lookUp = async (): Promise<string | null> => {
    const owner = await tailnetIdentity(options).then(
      (identity) => identity.owner,
      () => null,
    );
    cached = { owner, until: Date.now() + (owner === null ? OWNER_RETRY_MS : OWNER_TTL_MS) };
    pending = null;
    return owner;
  };
  return {
    origin: (port) => {
      const record = readPrivate(home);
      return record !== null && record.port === port
        ? `http://${record.host}:${String(port)}`
        : null;
    },
    owner: () => {
      if (cached !== null && Date.now() < cached.until) return Promise.resolve(cached.owner);
      pending ??= lookUp();
      return pending;
    },
  };
}

export const noPrivateAccess: PrivateAccess = {
  origin: () => null,
  owner: () => Promise.resolve(null),
};

export type Admission =
  | { readonly admitted: true }
  | { readonly admitted: false; readonly status: 403 | 503; readonly error: string };

const refused = (status: 403 | 503, error: string): Admission => ({
  admitted: false,
  status,
  error,
});

const digest = (text: string): Buffer => createHash("sha256").update(text).digest();

const sameText = (left: string, right: string): boolean =>
  timingSafeEqual(digest(left), digest(right));

/**
 * Every request names this server: its loopback address, which keeps DNS rebinding out of reads
 * too, or its tailnet address with the login of the person who owns this machine.
 */
export async function admit(
  access: PrivateAccess,
  port: number,
  req: IncomingMessage,
): Promise<Admission> {
  const origin = `http://${(req.headers.host ?? "").toLowerCase()}`;
  if (localOrigins(port).includes(origin)) {
    return Object.keys(req.headers).some((name) => FORWARDED_HEADER.test(name))
      ? refused(403, "a forwarded request must name the board's tailnet address")
      : { admitted: true };
  }
  if (origin !== access.origin(port)) {
    return refused(403, "nf serve answers only at its own address");
  }
  const login = req.headers[LOGIN_HEADER];
  if (req.headers[FUNNEL_HEADER] !== undefined || typeof login !== "string") {
    return refused(403, "this board opens only for the Tailscale login that owns its machine");
  }
  const owner = await access.owner();
  if (owner === null)
    return refused(503, "nf cannot ask Tailscale who owns this machine right now");
  return sameText(login, owner)
    ? { admitted: true }
    : refused(403, "this board opens only for the Tailscale login that owns its machine");
}
