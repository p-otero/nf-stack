import { uptime } from "node:os";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import { NfError, errorText, isNfError, loadMachineConfig } from "@nf/core";
import { parse } from "../args.ts";
import { COMMAND_SPECS } from "../command-specs.ts";
import { Cli } from "../context.ts";
import type { Runner } from "../context.ts";
import { codeStamp } from "../nf-code.ts";
import { version } from "../version.ts";
import { isOlder, isReplaceable } from "./serve-bind.ts";
import {
  DEFAULT_BOARD_PORT,
  boardUrl,
  errnoCode,
  homeMismatch,
  portHolder,
  portInUse,
  portIsFree,
  sameHome,
} from "./serve-health.ts";
import type { Health, Holder } from "./serve-health.ts";
import { launchServer, startWithoutWaiting } from "./serve-launch.ts";
import { portsToRelease, releaseEntry } from "./serve-tailnet.ts";
import type { LaunchOptions } from "./serve-launch.ts";
import {
  claimStart,
  endStart,
  isStopped,
  lastLogLine,
  logFile,
  logLine,
  namesThisProcess,
  prepareState,
  readPrivate,
  readPublishedPort,
  readRecord,
  recordWrittenAt,
  recordedPort,
  setStopped,
  trimLog,
} from "./serve-state.ts";

const ASKED_PROBE_MS = 5_000;
const AUTO_PROBE_MS = 250;
const AUTO_LEFTOVER_MS = 1_000;
const START_MS = 60_000;
const STOP_MS = 30_000;
const POLL_MS = 100;
const WATCH_MS = 1_000;
const CODE_WATCH_MS = 10_000;
const UNINSTALLED_MS = 10 * 60_000;
/** The boot time `os.uptime()` gives is a little off the wall clock that stamped the record. */
const BOOT_MARGIN_MS = 2_000;

type CliService = Cli["Service"];

export const homeOf = (cli: CliService): string => resolve(cli.cwd, cli.home);

const launchOptions = (cli: CliService, port: number): LaunchOptions => ({
  home: homeOf(cli),
  cwd: cli.cwd,
  env: cli.env,
  port,
});

type BackgroundEnd = "signal" | "stopped" | "replaced" | "updated" | "uninstalled";

/**
 * Resolves when a background server has to leave: the person stopped it, the home names another
 * server (or is gone), or the code it was started from (`loaded`) changed on disk and has settled.
 * An install that is missing or half-written is an update in progress until it lasts too long.
 */
export const backgroundEnd = Effect.fn("cli.serve.backgroundEnd")(function* (
  home: string,
  loaded: string,
) {
  let seen: string | null = null;
  let checkedAt = Date.now();
  let completeAt = Date.now();
  const check = Effect.sync((): BackgroundEnd | null => {
    if (isStopped(home)) return "stopped";
    if (!namesThisProcess(home)) return "replaced";
    const now = Date.now();
    if (now - checkedAt < CODE_WATCH_MS) return null;
    checkedAt = now;
    trimLog(home);
    const current = codeStamp();
    if (current === null) return now - completeAt > UNINSTALLED_MS ? "uninstalled" : null;
    completeAt = now;
    const settled = current === seen;
    seen = current;
    return settled && current !== loaded ? "updated" : null;
  });
  const end = yield* check.pipe(
    Effect.repeat({
      schedule: Schedule.spaced(WATCH_MS),
      until: (reason) => reason !== null,
    }),
  );
  return end ?? "replaced";
});

/** The last words of a background server, and its successor when only its code went out of date. */
export const afterBackgroundEnd = Effect.fn("cli.serve.afterBackgroundEnd")(function* (
  reason: BackgroundEnd,
  port: number,
) {
  const cli = yield* Cli;
  yield* Effect.sync(() => {
    logLine(homeOf(cli), `pid ${String(process.pid)} ended: ${reason}`);
    if (reason === "updated") startWithoutWaiting(launchOptions(cli, port));
  });
});

interface Running {
  readonly port: number;
  readonly health: Health;
  /** It did not answer in time, and the home's record names it as a live server on the port. */
  readonly busy: boolean;
}

const startFailed = (home: string): NfError =>
  new NfError({
    code: "serve_failed",
    message: `the background nf serve did not start: ${lastLogLine(home) || "no output"} (log: ${logFile(home)})`,
  });

/**
 * Whether some process has the pid. A reused pid passes too: waiting on it only costs time, and
 * `ownBoard` trusts a pid only from a record written since this boot.
 */
function isAlive(pid: number | null): boolean {
  if (pid === null || pid <= 0) return false;
  try {
    return process.kill(pid, 0);
  } catch (error) {
    return errnoCode(error) === "EPERM";
  }
}

/**
 * This home's board on the port, whoever started it: one that answers, or one too busy to while the
 * home's record, written since this boot, names a live process on the port.
 */
export function ownBoard(home: string, port: number, holder: Holder): Running | null {
  if (holder.kind === "nf") {
    return sameHome(holder.health.nfHome, home)
      ? { port, health: holder.health, busy: false }
      : null;
  }
  if (holder.kind !== "silent") return null;
  const record = readRecord(home);
  if (record === null || record.port !== port || !isAlive(record.pid)) return null;
  const writtenAt = recordWrittenAt(home);
  const bootedAt = Date.now() - uptime() * 1000;
  if (writtenAt === null || writtenAt < bootedAt - BOOT_MARGIN_MS) return null;
  const health: Health = {
    app: "nf",
    version: record.version,
    nfHome: home,
    pid: record.pid,
    background: true,
  };
  return { port, health, busy: true };
}

const ownServer = async (home: string, port: number): Promise<Running | null> =>
  ownBoard(home, port, await portHolder(port, ASKED_PROBE_MS));

/* oxlint-disable no-await-in-loop -- waits for another process */
async function waitForClaim(home: string, pid: number | null, before: string): Promise<void> {
  for (const deadline = Date.now() + START_MS; Date.now() < deadline;) {
    if (readPrivate(home) === null || (pid !== null && !isAlive(pid))) return;
    const line = lastLogLine(home);
    if (line !== before && /private access (?:at |is not available:)/.test(line)) return;
    await delay(POLL_MS);
  }
}
/* oxlint-enable no-await-in-loop */

/** A server being started counts once it answers, so a busy one it replaces is not taken for it. */
async function answering(home: string, port: number): Promise<Running | null> {
  const running = await ownServer(home, port);
  return running?.busy === false ? running : null;
}

/* oxlint-disable no-await-in-loop -- each turn waits for another process */
async function waitUntilRunning(
  home: string,
  port: number,
  launched: number | null,
  replaced: number | undefined,
): Promise<Running> {
  const deadline = Date.now() + START_MS;
  while (Date.now() < deadline) {
    const starting = isAlive(launched);
    const record = readRecord(home);
    const running = record === null ? null : await answering(home, record.port);
    const pid = running?.health.pid;
    if (running !== null && pid === record?.pid && pid !== replaced) return running;
    const another = record !== null && record.pid !== replaced && isAlive(record.pid);
    if (!starting && !another) {
      const terminal = port === 0 ? null : await answering(home, port);
      if (terminal !== null && terminal.health.pid !== replaced) return terminal;
      break;
    }
    await delay(POLL_MS);
  }
  throw startFailed(home);
}

async function waitUntilGone(running: Running): Promise<boolean> {
  const deadline = Date.now() + STOP_MS;
  while (Date.now() < deadline) {
    const holder = await portHolder(running.port, ASKED_PROBE_MS);
    if (holder.kind === "free") return true;
    if (holder.kind === "nf" && holder.health.pid !== running.health.pid) return true;
    await delay(POLL_MS);
  }
  return false;
}
/* oxlint-enable no-await-in-loop */

const asked = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (error) =>
      isNfError(error) ? error : new NfError({ code: "serve_failed", message: errorText(error) }),
  });

const pidText = (health: Health): string =>
  health.pid === undefined ? "" : ` (pid ${String(health.pid)})`;

const placeText = (health: Health): string =>
  health.background === true ? "in the background" : "in a terminal";

/** The server already there, or a new one once it answers. */
async function start(
  cli: CliService,
  home: string,
  requested: number | null,
  unlessStopped: boolean,
): Promise<(Running & { readonly reused: boolean }) | null> {
  if (!unlessStopped) setStopped(home, false);
  else if (isStopped(home)) return null;
  const recorded = recordedPort(home);
  if (requested !== null && requested !== recorded) {
    const elsewhere = readRecord(home) === null ? null : await ownServer(home, recorded);
    if (elsewhere !== null) {
      throw new NfError({
        code: "already_running",
        message: `nf serve already runs at ${boardUrl(recorded)}; run 'nf serve stop' before you change its port`,
      });
    }
  }
  const port = requested ?? recorded;
  let replaced: number | undefined;
  if (port !== 0) {
    const holder = await portHolder(port, ASKED_PROBE_MS);
    const own = ownBoard(home, port, holder);
    if (own?.busy === true) {
      endStart(home);
      return { ...own, reused: true };
    }
    if (holder.kind === "other" || holder.kind === "silent") throw portInUse(port);
    if (holder.kind === "nf") {
      if (!sameHome(holder.health.nfHome, home)) throw homeMismatch(port, holder.health.nfHome);
      if (!isReplaceable(holder, home, version())) {
        endStart(home);
        return { port, health: holder.health, busy: false, reused: true };
      }
      replaced = holder.health.pid;
    }
  }
  claimStart(home);
  const logBefore = lastLogLine(home);
  const launched = await launchServer(launchOptions(cli, port));
  const running = await waitUntilRunning(home, port, launched, replaced);
  if (running.health.background === true && readPrivate(home) !== null) {
    await waitForClaim(home, running.health.pid ?? null, logBefore);
  }
  return { ...running, reused: false };
}

/** `nf serve --background`. */
export const startInBackground = Effect.fn("cli.serve.start")(function* (
  requested: number | null,
  unlessStopped: boolean,
) {
  const cli = yield* Cli;
  const home = homeOf(cli);
  prepareState(home);
  const started = yield* asked(() => start(cli, home, requested, unlessStopped));
  if (started === null) return yield* Effect.void;
  const { port, health, busy, reused } = started;
  const url = boardUrl(port);
  return yield* cli.emit(
    { url, port, pid: health.pid ?? null, background: health.background === true, reused, busy },
    () =>
      `nf serve: ${reused ? "already running" : "running"} at ${url} ${placeText(health)}${pidText(health)}` +
      (busy ? ", slow to answer" : "") +
      (health.background === true ? "; stop it with 'nf serve stop'" : ""),
  );
});

/** Whether a coordinator's write may start the board, and why not when it may not. */
const autoStart = Effect.fn("cli.serve.autoStartState")(function* (cli: CliService) {
  const { serveAutoStart } = yield* loadMachineConfig(cli.home);
  if (serveAutoStart === false) return { on: false, why: "serve.autoStart is false" };
  if (serveAutoStart === null && cli.env["NF_HOME"]) {
    return { on: false, why: "NF_HOME is set; serve.autoStart: true turns it on" };
  }
  return isStopped(homeOf(cli))
    ? { on: false, why: "stopped with 'nf serve stop'; 'nf serve --background' turns it on again" }
    : { on: true, why: null };
});

/**
 * `tailscale serve --bg` outlives a board that crashed or a reboot. While no board of this home
 * holds the port nf published, its entry would forward the tailnet to whatever takes the port. A
 * port that does not answer in time keeps it only as `ownBoard`'s busy board.
 */
const releaseLeftover = Effect.fn("cli.serve.releaseLeftover")(function* (
  cli: CliService,
  probeMs: number,
) {
  const home = homeOf(cli);
  const port = readPublishedPort(home);
  if (port === null) return;
  const holder = yield* Effect.promise(() => portHolder(port, probeMs));
  if (ownBoard(home, port, holder) !== null) return;
  const line = yield* Effect.promise(() => releaseEntry(home, { env: cli.env }, port));
  if (line !== null) cli.io.err(`note: ${line}\n`);
});

const row = (label: string, text: string) => `  ${label.padEnd(12)}${text}`;

const status = Effect.fn("cli.serve.status")(function* (argv: string[]) {
  const cli = yield* Cli;
  yield* parse(argv, COMMAND_SPECS["serve status"], 0);
  yield* releaseLeftover(cli, ASKED_PROBE_MS);
  const home = homeOf(cli);
  const port = recordedPort(home);
  const auto = yield* autoStart(cli);
  const holder = yield* Effect.promise(() => portHolder(port, ASKED_PROBE_MS));
  const own = ownBoard(home, port, holder);
  const health = own?.health ?? null;
  const busy = own?.busy === true;
  const background = health?.background === true;
  const stop = background ? "nf serve stop" : "Ctrl+C in the terminal that runs it";
  const held =
    health !== null || holder.kind === "free"
      ? null
      : holder.kind === "nf"
        ? `port ${String(port)} serves NF_HOME ${holder.health.nfHome}`
        : holder.kind === "silent"
          ? `port ${String(port)} is in use by a process that does not answer`
          : `port ${String(port)} is in use by another process`;
  return yield* cli.emit(
    {
      running: health !== null,
      busy,
      url: health === null ? null : boardUrl(port),
      port,
      pid: health?.pid ?? null,
      version: health?.version ?? null,
      nfHome: home,
      background,
      stop: health === null ? null : stop,
      held,
      autoStart: auto.on,
      autoStartOff: auto.why,
      log: logFile(home),
    },
    () =>
      [
        health === null
          ? `nf serve: not running${held === null ? "" : `; ${held}`}`
          : `nf serve: running at ${boardUrl(port)} ${placeText(health)}${busy ? ", slow to answer" : ""}`,
        ...(health === null
          ? [row("start", "nf serve --background")]
          : [
              row("pid", String(health.pid ?? "unknown")),
              row("version", health.version),
              row("stop", stop),
            ]),
        row("home", home),
        row("auto-start", auto.on ? "on" : `off (${auto.why ?? ""})`),
        row("log", logFile(home)),
      ].join("\n"),
  );
});

const stop = Effect.fn("cli.serve.stop")(function* (argv: string[]) {
  const cli = yield* Cli;
  yield* parse(argv, COMMAND_SPECS["serve stop"], 0);
  const home = homeOf(cli);
  const running = yield* asked(() => ownServer(home, recordedPort(home)));
  if (running !== null && running.health.background !== true) {
    return yield* new NfError({
      code: "serve_in_terminal",
      message: `the nf serve at ${boardUrl(running.port)} runs in a terminal${pidText(running.health)}; stop it there`,
    });
  }
  yield* Effect.sync(() => {
    prepareState(home);
    setStopped(home, true);
  });
  if (running !== null && !(yield* asked(() => waitUntilGone(running)))) {
    return yield* new NfError({
      code: "serve_stuck",
      message: `the nf serve at ${boardUrl(running.port)}${pidText(running.health)} was told to stop and is still running`,
    });
  }
  for (const port of portsToRelease(home, recordedPort(home))) {
    const released = yield* Effect.promise(() => releaseEntry(home, { env: cli.env }, port));
    if (released !== null) cli.io.err(`note: ${released}\n`);
  }
  return yield* cli.emit(
    { stopped: running !== null, port: running?.port ?? null, pid: running?.health.pid ?? null },
    () =>
      `nf serve: ${running === null ? "not running" : "stopped"}; it stays off until 'nf serve --background'`,
  );
});

export const SERVE_COMMANDS = { status, stop };

const startIfDown = Effect.gen(function* () {
  const cli = yield* Cli;
  yield* Effect.ignoreCause(releaseLeftover(cli, AUTO_LEFTOVER_MS));
  if (!(yield* autoStart(cli)).on) return;
  const home = homeOf(cli);
  const record = readRecord(home);
  const port = record?.port ?? DEFAULT_BOARD_PORT;
  const needed = yield* Effect.promise(async () => {
    if (await portIsFree(port, AUTO_PROBE_MS)) return true;
    if (record === null || !isOlder(record.version, version())) return false;
    return isReplaceable(await portHolder(port, AUTO_PROBE_MS), home, version());
  });
  if (!needed) return;
  prepareState(home);
  const claim = claimStart(home);
  if (claim === "busy") return;
  startWithoutWaiting(launchOptions(cli, port));
  cli.io.err(
    claim === "first"
      ? `note: starting the live board at ${boardUrl(port)} ('nf serve stop' keeps it off)\n`
      : `note: the live board did not start last time, trying again (log: ${logFile(home)})\n`,
  );
});

/** A coordinator's write that leaves the board running. The command never fails or waits for it. */
export const keepsBoardOn =
  (run: Runner): Runner =>
  (argv) =>
    Effect.tap(run(argv), () => Effect.ignoreCause(startIfDown));
