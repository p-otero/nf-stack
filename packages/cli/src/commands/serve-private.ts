import * as Effect from "effect/Effect";
import { NfError, errorText } from "@nf/core";
import { UsageError } from "../args.ts";
import { Cli } from "../context.ts";
import { homeOf, ownBoard } from "./serve-background.ts";
import { portHolder } from "./serve-health.ts";
import {
  clearPrivate,
  clearPrivateRetry,
  prepareState,
  readPrivate,
  readPrivateRetry,
  recordedPort,
  writePrivate,
} from "./serve-state.ts";
import { TailscaleUnavailable, checkPort, serveEntry, tailnetIdentity } from "./serve-tailscale.ts";
import type { ServeEntry, TailscaleOptions } from "./serve-tailscale.ts";
import { privateUrl, publishBoard, removalFailed, withdrawBoard } from "./serve-tailnet.ts";

const PRIVATE_MODES = ["on", "off", "status"] as const;
type PrivateMode = (typeof PRIVATE_MODES)[number];
const PROBE_MS = 1_500;

const isPrivateMode = (value: string): value is PrivateMode =>
  PRIVATE_MODES.some((mode) => mode === value);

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

/** Whether this home's board holds the port, so the address opens something. */
const boardAnswers = (home: string, port: number) =>
  Effect.promise(() => portHolder(port, PROBE_MS)).pipe(
    Effect.map((holder) => ownBoard(home, port, holder) !== null),
  );

const BOARD_DOWN =
  "the board is not running, so nothing is published yet; the address works once it starts ('nf serve --background')";

const clearRetry = (home: string, port: number): void => {
  const retry = readPrivateRetry(home);
  if (retry !== null && retry.port === port) clearPrivateRetry(home);
};

/** Removes the board's entry on the port under this machine's current name. */
const withdrawNow = (home: string, options: TailscaleOptions, port: number) =>
  asked(async () => {
    const { host } = await tailnetIdentity(options);
    return withdrawBoard(home, options, host, port);
  });

/** Removes a leftover entry of nf's, and says so when it cannot. */
const cleanUp = Effect.fn("cli.serve.private.cleanUp")(function* (
  home: string,
  options: TailscaleOptions,
  port: number,
) {
  const cli = yield* Cli;
  yield* withdrawNow(home, options, port).pipe(
    Effect.catch((error) =>
      Effect.sync(() => cli.io.err(`note: ${removalFailed(port, error.message)}\n`)),
    ),
  );
});

/**
 * Records the wish and makes Tailscale match the board: published while it runs, nothing while it
 * is down, since another program could take the port then.
 */
const turnOn = Effect.fn("cli.serve.private.on")(function* () {
  const cli = yield* Cli;
  const home = homeOf(cli);
  const options = tailscaleOptions(cli);
  const port = recordedPort(home);
  const previous = readPrivate(home);
  const { host } = yield* asked(() => tailnetIdentity(options));
  yield* asked(() => checkPort(options, host, port));
  const record = { host, port };
  yield* Effect.sync(() => {
    prepareState(home);
    writePrivate(home, record);
  });
  if (previous !== null && previous.port !== port) {
    yield* cleanUp(home, options, previous.port);
  }
  const running = yield* boardAnswers(home, port);
  if (running) {
    yield* asked(() => publishBoard(home, options, host, port)).pipe(
      Effect.tap(() => Effect.sync(() => clearRetry(home, port))),
      Effect.tapError(() =>
        Effect.sync(() => (previous === null ? clearPrivate(home) : writePrivate(home, previous))),
      ),
    );
  } else {
    yield* Effect.sync(() => clearRetry(home, port));
    yield* cleanUp(home, options, port);
  }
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
  yield* Effect.sync(() => {
    clearPrivate(home);
    if (record !== null) clearRetry(home, record.port);
  });
  if (record === null) {
    return yield* cli.emit(
      { private: false, removed: false },
      () => "nf serve: private access off",
    );
  }
  const outcome = yield* withdrawNow(home, tailscaleOptions(cli), record.port).pipe(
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
    { private: false, removed: outcome.entry === "ours" || outcome.entry === "renamed", note },
    () => `nf serve: private access off${note === null ? "" : `; ${note}`}`,
  );
});

const entryText = (entry: ServeEntry, running: boolean, retrying: string | null): string => {
  if (entry === "ours")
    return running
      ? "published, tailnet only"
      : "published while the board is down: 'nf serve --private on' removes it";
  if (entry === "renamed")
    return "left under the machine's old name: 'nf serve --private on' moves it";
  if (entry === "free")
    return running
      ? retrying === null
        ? "missing: 'nf serve --private on' publishes it again"
        : `missing, retrying (${retrying})`
      : "none while the board is down";
  if (entry === "foreign") return "taken by another Tailscale serve target";
  return "published to the internet with Funnel: the board refuses it";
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
    const entry = await serveEntry(options, identity.host, record.port);
    return { renamed: identity.host !== record.host, entry };
  }).pipe(
    Effect.map((found) => ({ ...found, problem: null })),
    Effect.catch((error) =>
      Effect.succeed({ renamed: false, entry: null, problem: error.message }),
    ),
  );
  const running = yield* boardAnswers(home, record.port);
  const retry = readPrivateRetry(home);
  const retrying = retry !== null && retry.port === record.port && running ? retry.reason : null;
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
      retrying,
    },
    () =>
      [
        `nf serve: private access on at ${url}`,
        row("tailscale", tailscale),
        row(
          "entry",
          checked.entry === null ? "unknown" : entryText(checked.entry, running, retrying),
        ),
        row("board", running ? "running" : "not running: start it with 'nf serve --background'"),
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
