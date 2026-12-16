import { errorText } from "@nf/core";
import {
  clearPublishedPort,
  readPrivate,
  readPublishedPort,
  writePrivate,
  writePublishedPort,
} from "./serve-state.ts";
import { ensurePublished, tailnetIdentity, withdraw } from "./serve-tailscale.ts";
import type { ServeEntry, TailscaleOptions } from "./serve-tailscale.ts";

/** Removing the entry delays a stopping board at most this long. */
const RELEASE_MS = 15_000;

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

/**
 * Publishes the tailnet address for a board that just bound `port`. A background board takes the
 * address to its port when that changed; a terminal board only serves the recorded port. Private
 * access turned off while it published takes the entry away again. Returns the line to note, or null
 * when private access is off or not this board's.
 */
export async function claimEntry(
  home: string,
  options: TailscaleOptions,
  port: number,
  background: boolean,
): Promise<string | null> {
  const before = readPrivate(home);
  if (before === null || (!background && before.port !== port)) return null;
  try {
    const { host } = await tailnetIdentity(options);
    await publishBoard(home, options, host, port);
    if (readPrivate(home) === null) {
      await withdrawBoard(home, options, host, port);
      return null;
    }
    const record = { host, port };
    writePrivate(home, record);
    if (before.port !== port) await withdrawBoard(home, options, host, before.port);
    return `private access at ${privateUrl(record)}`;
  } catch (error) {
    return `private access is not available: ${errorText(error)}`;
  }
}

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
  let claimed: Promise<void> = Promise.resolve();
  let bound: number | null = null;
  const noted = (line: string | null) => {
    if (line !== null) note(line);
  };
  return {
    claim: (port: number): void => {
      bound = port;
      claimed = claimEntry(home, options, port, background).then(noted);
    },
    release: async (): Promise<void> => {
      await claimed;
      if (bound !== null) noted(await releaseEntry(home, options, bound));
    },
  };
}
