import { setTimeout as pause } from "node:timers/promises";
import { errorText } from "@nf/core";
import {
  clearPrivateRetry,
  clearPublishedPort,
  readLog,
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
const MIN_RETRY_MS = 1_000;
const MAX_TIMER_MS = 2 ** 31 - 1;

const retryDelays = (options: TailscaleOptions): readonly number[] => {
  const configured = options.env["NF_TAILSCALE_RETRY_MS"];
  if (configured === undefined) return RETRY_DELAYS;
  const custom = configured.split(",").flatMap((part) => {
    const value = Number(part);
    if (!Number.isFinite(value) || value <= 0) return [];
    return [Math.min(MAX_TIMER_MS, Math.max(MIN_RETRY_MS, Math.floor(value)))];
  });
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

export type PrivateClaimWait = "published" | "retrying" | "settled" | "pending";

/* oxlint-disable no-await-in-loop -- waits for the background board's claim */
export async function awaitPrivateClaim(
  home: string,
  pid: number | null,
  port: number,
  timeoutMs: number,
): Promise<PrivateClaimWait> {
  const needle = `pid ${String(pid)} private access `;
  for (const deadline = Date.now() + timeoutMs; Date.now() < deadline;) {
    if (readPrivate(home) === null) return "settled";
    const line = readLog(home)
      .split("\n")
      .find((entry) => entry.includes(needle));
    if (line !== undefined) {
      if (line.includes("private access at ")) return "published";
      const retry = readPrivateRetry(home);
      return retry !== null && retry.port === port ? "retrying" : "settled";
    }
    await pause(100);
  }
  return "pending";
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
    if (line !== null) note(background ? `pid ${String(process.pid)} ${line}` : line);
  };
  const clearOwnRetry = (port: number) => {
    const retry = readPrivateRetry(home);
    if (retry !== null && retry.port === port) clearPrivateRetry(home);
  };
  const retryDelay = (): number =>
    delays.reduce(
      (chosen, value, index) =>
        index === Math.min(failures - 1, delays.length - 1) ? value : chosen,
      RETRY_DELAYS[0],
    );
  const schedule = (port: number) => {
    if (stopped) return;
    timer = setTimeout(() => {
      timer = undefined;
      if (stopped || bound !== port) return;
      if (readPrivate(home) === null) {
        if (background) clearOwnRetry(port);
        return;
      }
      start(port);
    }, retryDelay());
  };
  const start = (port: number): void => {
    claimed = attemptClaim(home, options, port, background).then((outcome) => {
      const retrying =
        background && outcome.retry && !stopped && bound === port && readPrivate(home) !== null;
      if (background) {
        if (retrying) writePrivateRetry(home, { port, reason: RETRY_REASON });
        else clearOwnRetry(port);
      }
      noted(outcome.line);
      if (stopped) return;
      if (!retrying) {
        failures = 0;
        return;
      }
      failures += 1;
      schedule(port);
    });
  };
  return {
    claim: (port: number): void => {
      bound = port;
      stopped = false;
      failures = 0;
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      start(port);
    },
    release: async (): Promise<void> => {
      stopped = true;
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      if (background && bound !== null) clearOwnRetry(bound);
      await claimed;
      if (background && bound !== null) clearOwnRetry(bound);
      if (bound !== null) noted(await releaseEntry(home, options, bound));
    },
  };
}
