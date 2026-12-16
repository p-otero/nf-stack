import { errorText } from "@nf/core";
import { readPrivate, writePrivate } from "./serve-state.ts";
import { ensurePublished, tailnetIdentity, withdraw } from "./serve-tailscale.ts";
import type { TailscaleOptions } from "./serve-tailscale.ts";

/** Removing the entry delays a stopping board at most this long. */
const RELEASE_MS = 15_000;

export const privateUrl = (record: { readonly host: string; readonly port: number }): string =>
  `http://${record.host}:${String(record.port)}/`;

/**
 * Publishes the tailnet address for a board that just bound `port`. A background board takes the
 * address to its port when that changed; a terminal board only serves the recorded port. Returns the
 * line to note, or null when private access is off or not this board's.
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
    await ensurePublished(options, host, port);
    if (before.port !== port) await withdraw(options, host, before.port);
    const record = { host, port };
    if (readPrivate(home) !== null) writePrivate(home, record);
    return `private access at ${privateUrl(record)}`;
  } catch (error) {
    return `private access is not available: ${errorText(error)}`;
  }
}

/**
 * Removes the board's entry on `port` while no board answers there, so nothing else that takes the
 * port is reachable from the tailnet. Returns the line to note, or null when there was nothing to do.
 */
export async function releaseEntry(
  home: string,
  options: TailscaleOptions,
  port: number,
): Promise<string | null> {
  const record = readPrivate(home);
  if (record === null || record.port !== port) return null;
  const released = tailnetIdentity(options)
    .then(({ host }) => withdraw(options, host, port))
    .then(
      (entry) =>
        entry === "ours" || entry === "renamed"
          ? "private access paused until the board starts again"
          : null,
      (error: unknown) =>
        `could not remove the Tailscale entry on port ${String(port)}: ${errorText(error)}; remove it with 'tailscale serve --http=${String(port)} off'`,
    );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<string>((resume) => {
    timer = setTimeout(
      () =>
        resume(
          `tailscale did not answer; remove its entry with 'tailscale serve --http=${String(port)} off'`,
        ),
      RELEASE_MS,
    );
  });
  const line = await Promise.race([released, timedOut]);
  clearTimeout(timer);
  return line;
}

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
