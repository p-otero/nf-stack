import { setTimeout as pause } from "node:timers/promises";
import { errorText } from "@nf/core";
import {
  clearPrivateRetry,
  clearPublishedPort,
  lastLogLine,
  readPrivate,
  readPrivateRetry,
  readPublishedPort,
  writePrivate,
  writePrivateRetry,
  writePublishedPort,
} from "./serve-state.ts";
import {
  TailscaleUnavailable,
  ensurePublished,
  tailnetIdentity,
  withdraw,
} from "./serve-tailscale.ts";
import type { ServeEntry, TailscaleOptions } from "./serve-tailscale.ts";

/** Removing the entry delays a stopping board at most this long. */
const RELEASE_MS = 15_000;
const RETRY_DELAYS = [30_000, 60_000, 120_000, 300_000] as const;
const RETRY_REASON = "tailscale did not answer";

const retryDelays = (options: TailscaleOptions): readonly number[] => {
  const configured = options.env["NF_TAILSCALE_RETRY_MS"];
  if (configured === undefined) return RETRY_DELAYS;
  const custom = configured
    .split(",")
    .map(Number)
    .filter((ms) => Number.isFinite(ms) && ms > 0);
  return custom.length > 0 ? custom : RETRY_DELAYS;
};

export const privateUrl = (record: { readonly host: string; readonly port: number }): string =>
  `http://${record.host}:${String(record.port)}/`;

export const removalFailed = (port: number, reason: string): string =>
  `could not remove the Tailscale entry on port ${String(port)}: ${reason}; remove it with 'tailscale serve --http=${String(port)} off'`;

/** Adds nf's entry and remembers the port, so a later stop removes it even with private access off. */
export async function publishBoard(
  home: string,
  options: TailscaleOptions,
  host: string,
  port: number,
): Promise<void> {
  await ensurePublished(options, host, port);
  writePublishedPort(home, port);
}

/** Removes nf's entry on the port, and only nf's. */
export async function withdrawBoard(
  home: string,
  options: TailscaleOptions,
  host: string,
  port: number,
): Promise<ServeEntry> {
  const entry = await withdraw(options, host, port);
  if (readPublishedPort(home) === port) clearPublishedPort(home);
  return entry;
}

interface ClaimOutcome {
  readonly line: string | null;
  readonly retry: boolean;
}

/**
 * Publishes the tailnet address for a board that just bound `port`. A background board takes the
 * address to its port when that changed; a terminal board only serves the recorded port. Private
 * access turned off while it published takes the entry away again.
 */
async function attemptClaim(
  home: string,
  options: TailscaleOptions,
  port: number,
  background: boolean,
): Promise<ClaimOutcome> {
  const before = readPrivate(home);
  if (before === null || (!background && before.port !== port)) return { line: null, retry: false };
  try {
    const { host } = await tailnetIdentity(options);
    await publishBoard(home, options, host, port);
    if (readPrivate(home) === null) {
      await withdrawBoard(home, options, host, port);
      return { line: null, retry: false };
    }
    const record = { host, port };
    writePrivate(home, record);
    if (before.port !== port) await withdrawBoard(home, options, host, before.port);
    return { line: `private access at ${privateUrl(record)}`, retry: false };
  } catch (error) {
    return {
      line: `private access is not available: ${errorText(error)}`,
      retry: error instanceof TailscaleUnavailable && error.timedOut,
    };
  }
}

export async function claimEntry(
  home: string,
  options: TailscaleOptions,
  port: number,
  background: boolean,
): Promise<string | null> {
  return (await attemptClaim(home, options, port, background)).line;
}

/* oxlint-disable no-await-in-loop -- waits for the background board's claim */
export async function awaitPrivateClaim(
  home: string,
  before: string,
  timeoutMs: number,
): Promise<boolean> {
  for (const deadline = Date.now() + timeoutMs; Date.now() < deadline;) {
    if (readPrivate(home) === null) return true;
    const line = lastLogLine(home);
    if (line !== before && /private access (?:at |is not available:)/.test(line)) return true;
    await pause(100);
  }
  return false;
}
/* oxlint-enable no-await-in-loop */

/** Whether nf may have an entry on the port: private access names it, or nf added one there. */
const mayHoldEntry = (home: string, port: number): boolean =>
  readPrivate(home)?.port === port || readPublishedPort(home) === port;

/**
 * Removes nf's entry on `port` while no board answers there, so nothing else that takes the port is
 * reachable from the tailnet. Returns the line to note, or null when there was nothing to do.
 */
export async function releaseEntry(
  home: string,
  options: TailscaleOptions,
  port: number,
): Promise<string | null> {
  if (!mayHoldEntry(home, port)) return null;
  const released = tailnetIdentity(options)
    .then(({ host }) => withdrawBoard(home, options, host, port))
    .then(
      (entry) => {
        if (entry !== "ours" && entry !== "renamed") return null;
        return readPrivate(home) === null
          ? `removed nf's Tailscale entry on port ${String(port)}; private access is off`
          : "private access paused until the board starts again";
      },
      (error: unknown) => removalFailed(port, errorText(error)),
    );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<string>((resume) => {
    timer = setTimeout(() => resume(removalFailed(port, "tailscale did not answer")), RELEASE_MS);
  });
  const line = await Promise.race([released, timedOut]);
  clearTimeout(timer);
  return line;
}

/** The ports `nf serve stop` cleans: the board's, and one nf published on before a port change. */
export const portsToRelease = (home: string, recorded: number): readonly number[] => {
  const published = readPublishedPort(home);
  return published === null || published === recorded ? [recorded] : [recorded, published];
};

/** The board's entry follows its server: added once it listens, removed before it closes. */
export function boardEntry(
  home: string,
  options: TailscaleOptions,
  background: boolean,
  note: (line: string) => void,
) {
  const delays = retryDelays(options);
  let claimed: Promise<void> = Promise.resolve();
  let bound: number | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let failures = 0;
  const noted = (line: string | null) => {
    if (line !== null) note(line);
  };
  const schedule = (port: number) => {
    if (stopped) return;
    const delay = delays[Math.min(failures - 1, delays.length - 1)] ?? 0;
    timer = setTimeout(() => {
      timer = undefined;
      if (stopped || readPrivate(home) === null || readPrivateRetry(home)?.port !== port) {
        clearPrivateRetry(home);
        return;
      }
      start(port);
    }, delay);
  };
  const start = (port: number): void => {
    claimed = attemptClaim(home, options, port, background).then((outcome) => {
      noted(outcome.line);
      if (stopped) return;
      if (!outcome.retry || !background) {
        failures = 0;
        clearPrivateRetry(home);
        return;
      }
      failures += 1;
      writePrivateRetry(home, { port, reason: RETRY_REASON });
      schedule(port);
    });
  };
  return {
    claim: (port: number): void => {
      bound = port;
      stopped = false;
      failures = 0;
      if (timer !== undefined) clearTimeout(timer);
      start(port);
    },
    release: async (): Promise<void> => {
      stopped = true;
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      clearPrivateRetry(home);
      await claimed;
      clearPrivateRetry(home);
      if (bound !== null) noted(await releaseEntry(home, options, bound));
    },
  };
}
