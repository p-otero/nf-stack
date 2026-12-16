import * as Effect from "effect/Effect";
import { NfError, errorText } from "@nf/core";
import { UsageError } from "../args.ts";
import { Cli } from "../context.ts";
import { homeOf } from "./serve-background.ts";
import { portHolder, sameHome } from "./serve-health.ts";
import {
  clearPrivate,
  prepareState,
  readPrivate,
  recordedPort,
  writePrivate,
} from "./serve-state.ts";
import type { PrivateRecord } from "./serve-state.ts";
import {
  TailscaleUnavailable,
  publish,
  serveEntry,
  tailnetIdentity,
  unpublish,
} from "./serve-tailscale.ts";
import type { ServeEntry, TailscaleOptions } from "./serve-tailscale.ts";

const PRIVATE_MODES = ["on", "off", "status"] as const;
type PrivateMode = (typeof PRIVATE_MODES)[number];
const PROBE_MS = 1_500;

const isPrivateMode = (value: string): value is PrivateMode =>
  PRIVATE_MODES.some((mode) => mode === value);

const privateUrl = (record: PrivateRecord): string =>
  `http://${record.host}:${String(record.port)}/`;

const funnelRefusal = (port: number) =>
  new TailscaleUnavailable(
    `port ${String(port)} is published to the internet with Tailscale Funnel; nf never serves the board there. Turn Funnel off for that port ('tailscale serve status' shows it) or move the board with 'nf serve stop' and 'nf serve --background --port <n>'`,
  );

const foreignRefusal = (port: number) =>
  new TailscaleUnavailable(
    `Tailscale already serves something else on port ${String(port)} ('tailscale serve status' shows it) and nf leaves it alone; remove it, or move the board with 'nf serve stop' and 'nf serve --background --port <n>'`,
  );

/** Publishes the port on the tailnet unless the board already is; never takes over another entry. */
async function ensurePublished(options: TailscaleOptions, record: PrivateRecord): Promise<void> {
  const entry = await serveEntry(options, record.host, record.port);
  if (entry === "funnel") throw funnelRefusal(record.port);
  if (entry === "foreign") throw foreignRefusal(record.port);
  if (entry === "free") await publish(options, record.port);
}

/** Removes the board's entry, and only the board's. */
async function withdraw(options: TailscaleOptions, record: PrivateRecord): Promise<ServeEntry> {
  const entry = await serveEntry(options, record.host, record.port);
  if (entry === "ours") await unpublish(options, record.port);
  return entry;
}

/**
 * Restores the tailnet address for a background server, on its own port when that changed. It runs
 * after the board answers locally and returns the line for the server's log.
 */
export async function keepPublished(
  home: string,
  options: TailscaleOptions,
  port: number,
): Promise<string | null> {
  const before = readPrivate(home);
  if (before === null) return null;
  try {
    const { host } = await tailnetIdentity(options);
    const record = { host, port };
    await ensurePublished(options, record);
    if (before.port !== port && before.host === host) await withdraw(options, before);
    if (readPrivate(home) !== null) writePrivate(home, record);
    return `private access at ${privateUrl(record)}`;
  } catch (error) {
    return `private access is not available: ${errorText(error)}`;
  }
}

const tailscaleOptions = (cli: Cli["Service"]): TailscaleOptions => ({ env: cli.env });

const asked = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (error) =>
      new NfError({
        code: error instanceof TailscaleUnavailable ? "tailscale_unavailable" : "serve_failed",
        message: errorText(error),
      }),
  });

/** Whether this home's board answers on the port, so the address opens something. */
const boardAnswers = (home: string, port: number) =>
  Effect.promise(() => portHolder(port, PROBE_MS)).pipe(
    Effect.map((holder) => holder.kind === "nf" && sameHome(holder.health.nfHome, home)),
  );

const BOARD_DOWN = "the board is not running: start it with 'nf serve --background'";

const turnOn = Effect.fn("cli.serve.private.on")(function* () {
  const cli = yield* Cli;
  const home = homeOf(cli);
  const options = tailscaleOptions(cli);
  const port = recordedPort(home);
  const previous = readPrivate(home);
  const { host } = yield* asked(() => tailnetIdentity(options));
  const record = { host, port };
  yield* asked(() => ensurePublished(options, record));
  if (previous !== null && previous.host === host && previous.port !== port) {
    yield* asked(() => withdraw(options, previous)).pipe(Effect.ignore);
  }
  yield* Effect.sync(() => {
    prepareState(home);
    writePrivate(home, record);
  });
  const running = yield* boardAnswers(home, port);
  const url = privateUrl(record);
  return yield* cli.emit({ private: true, url, port, running }, () =>
    [
      `nf serve: private access on at ${url}`,
      `  Open it on a phone or computer signed in to Tailscale with the account that owns this machine;`,
      `  anyone else on the tailnet gets 403. It is plain HTTP inside the tailnet, never the internet.`,
      ...(running ? [] : [`  ${BOARD_DOWN}`]),
    ].join("\n"),
  );
});

const turnOff = Effect.fn("cli.serve.private.off")(function* () {
  const cli = yield* Cli;
  const home = homeOf(cli);
  const record = readPrivate(home);
  yield* Effect.sync(() => clearPrivate(home));
  if (record === null) {
    return yield* cli.emit(
      { private: false, removed: false },
      () => "nf serve: private access off",
    );
  }
  const outcome = yield* asked(() => withdraw(tailscaleOptions(cli), record)).pipe(
    Effect.map((entry) => ({ entry, problem: null })),
    Effect.catch((error) => Effect.succeed({ entry: null, problem: error.message })),
  );
  const port = String(record.port);
  const note =
    outcome.problem !== null
      ? `the board refuses its tailnet address already, but nf could not remove the Tailscale entry (${outcome.problem}); remove it later with 'tailscale serve --http=${port} off'`
      : outcome.entry === "foreign" || outcome.entry === "funnel"
        ? `the Tailscale entry on port ${port} is not the board's, so nf left it`
        : null;
  return yield* cli.emit(
    { private: false, removed: outcome.entry === "ours", note },
    () => `nf serve: private access off${note === null ? "" : `; ${note}`}`,
  );
});

const ENTRY_TEXT: Readonly<Record<ServeEntry, string>> = {
  ours: "published, tailnet only",
  free: "missing: 'nf serve --private on' publishes it again",
  foreign: "taken by another Tailscale serve entry",
  funnel: "published to the internet with Funnel: the board refuses it",
};

const row = (label: string, text: string) => `  ${label.padEnd(12)}${text}`;

const showStatus = Effect.fn("cli.serve.private.status")(function* () {
  const cli = yield* Cli;
  const home = homeOf(cli);
  const record = readPrivate(home);
  if (record === null) {
    return yield* cli.emit(
      { private: false },
      () => "nf serve: private access off; 'nf serve --private on' opens the board on your tailnet",
    );
  }
  const options = tailscaleOptions(cli);
  const checked = yield* asked(async () => {
    const identity = await tailnetIdentity(options);
    const entry = await serveEntry(options, record.host, record.port);
    return { renamed: identity.host !== record.host, entry };
  }).pipe(
    Effect.map((found) => ({ ...found, problem: null })),
    Effect.catch((error) =>
      Effect.succeed({ renamed: false, entry: null, problem: error.message }),
    ),
  );
  const running = yield* boardAnswers(home, record.port);
  const url = privateUrl(record);
  const tailscale =
    checked.problem ??
    (checked.renamed
      ? "this machine has another tailnet name now: run 'nf serve --private on' again"
      : "ready");
  return yield* cli.emit(
    {
      private: true,
      url,
      port: record.port,
      tailscale,
      entry: checked.entry,
      running,
    },
    () =>
      [
        `nf serve: private access on at ${url}`,
        row("tailscale", tailscale),
        row("entry", checked.entry === null ? "unknown" : ENTRY_TEXT[checked.entry]),
        row("board", running ? "running" : BOARD_DOWN),
        row("who", "only the Tailscale login that owns this machine"),
      ].join("\n"),
  );
});

/** `nf serve --private on|off|status`. */
export const privateCommand = Effect.fn("cli.serve.private")(function* (mode: string) {
  if (!isPrivateMode(mode)) {
    return yield* new UsageError({
      message: `--private takes ${PRIVATE_MODES.join("|")}, not '${mode}'`,
    });
  }
  if (mode === "on") return yield* turnOn();
  if (mode === "off") return yield* turnOff();
  return yield* showStatus();
});
