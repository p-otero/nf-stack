import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { HOST } from "./serve-health.ts";

const STATUS_MS = 10_000;
const CHANGE_MS = 30_000;
const MAX_OUTPUT_CHARS = 1024 * 1024;
const MAX_TIMER_MS = 2 ** 31 - 1;

const overrideMs = (text: string | undefined, min: number): number | null => {
  if (text === undefined) return null;
  const value = Number(text);
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.min(MAX_TIMER_MS, Math.max(min, Math.floor(value)));
};

const timeoutOf = (options: TailscaleOptions, name: string, fallback: number): number =>
  overrideMs(options.env[name], 1) ?? fallback;

type Environment = Record<string, string | undefined>;

export interface TailscaleOptions {
  readonly env: Environment;
  readonly platform?: NodeJS.Platform;
}

/** Why the tailnet cannot carry the board right now, in words the person can act on. */
export class TailscaleUnavailable extends Error {
  readonly timedOut: boolean;

  constructor(message: string, timedOut = false) {
    super(message);
    this.timedOut = timedOut;
  }
}

interface Launcher {
  readonly path: string;
  /** A Windows batch launcher, as tests use, runs only through `cmd.exe`. */
  readonly batch: boolean;
}

interface Ran {
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly stdout: string;
  readonly stderr: string;
}

const binaryName = (platform: NodeJS.Platform) =>
  platform === "win32" ? "tailscale.exe" : "tailscale";

/** Where the installers put the CLI when it is not on PATH (the Windows service often is not). */
const installedPaths = (platform: NodeJS.Platform, env: Environment): readonly string[] => {
  if (platform === "win32") {
    return [join(env["ProgramFiles"] ?? "C:\\Program Files", "Tailscale", "tailscale.exe")];
  }
  if (platform === "darwin") {
    return [
      "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
      "/opt/homebrew/bin/tailscale",
      "/usr/local/bin/tailscale",
    ];
  }
  return ["/usr/bin/tailscale", "/usr/local/bin/tailscale", "/usr/sbin/tailscale"];
};

const onPath = (platform: NodeJS.Platform, env: Environment): readonly string[] =>
  (env["PATH"] ?? env["Path"] ?? "")
    .split(delimiter)
    .filter((dir) => dir.length > 0)
    .map((dir) => join(dir, binaryName(platform)));

const NOT_INSTALLED =
  "Tailscale is not installed or nf cannot find it: install it from https://tailscale.com/download, sign in on this machine and on your phone, or set NF_TAILSCALE_CLI to its path";

function findLauncher({ env, platform = process.platform }: TailscaleOptions): Launcher {
  const configured = env["NF_TAILSCALE_CLI"];
  const path =
    configured !== undefined && configured.length > 0
      ? configured
      : [...onPath(platform, env), ...installedPaths(platform, env)].find((candidate) =>
          existsSync(candidate),
        );
  if (path === undefined || !existsSync(path)) throw new TailscaleUnavailable(NOT_INSTALLED);
  return { path, batch: process.platform === "win32" && /\.(cmd|bat)$/i.test(path) };
}

function run(options: TailscaleOptions, args: readonly string[], limitMs: number): Promise<Ran> {
  const launcher = findLauncher(options);
  const [file, argv] = launcher.batch
    ? [
        process.env["ComSpec"] ?? "cmd.exe",
        ["/d", "/s", "/c", `""${launcher.path}" ${args.join(" ")}"`],
      ]
    : [launcher.path, [...args]];
  return new Promise((resume, reject) => {
    const child = spawn(file, argv, {
      env: options.env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      windowsVerbatimArguments: launcher.batch,
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (ran: Ran) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resume(ran);
    };
    timer = setTimeout(() => {
      timedOut = true;
      child.kill();
      child.stdout.destroy();
      child.stderr.destroy();
      finish({ exitCode: null, timedOut: true, stdout, stderr });
    }, limitMs);
    child.stdout.on("data", (chunk: Buffer) => {
      if (stdout.length < MAX_OUTPUT_CHARS) stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (stderr.length < MAX_OUTPUT_CHARS) stderr += chunk.toString("utf8");
    });
    child.on("error", () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new TailscaleUnavailable(NOT_INSTALLED));
    });
    child.on("close", (exitCode) => {
      finish({ exitCode, timedOut, stdout, stderr });
    });
  });
}

const firstLine = (text: string): string => text.trim().split(/\r?\n/)[0]?.trim() ?? "";

const TailnetStatus = Schema.Struct({
  BackendState: Schema.String,
  Self: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        DNSName: Schema.optionalKey(Schema.String),
        UserID: Schema.optionalKey(Schema.String),
        Tags: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.String))),
      }),
    ),
  ),
  User: Schema.optionalKey(
    Schema.NullOr(
      Schema.Record(Schema.String, Schema.Struct({ LoginName: Schema.optionalKey(Schema.String) })),
    ),
  ),
  CurrentTailnet: Schema.optionalKey(
    Schema.NullOr(Schema.Struct({ MagicDNSEnabled: Schema.optionalKey(Schema.Boolean) })),
  ),
});
const decodeStatus = Schema.decodeUnknownOption(TailnetStatus);

/** User ids are 64-bit and lose digits as numbers, so they keep the JSON's own text. */
function parseStatus(text: string): unknown {
  try {
    return JSON.parse(text, (key, value: unknown, context?: { readonly source?: string }) =>
      key === "UserID" && typeof context?.source === "string" ? context.source : value,
    );
  } catch {
    return null;
  }
}

/** This machine on the tailnet: its MagicDNS name and the login of the person who owns it. */
export interface TailnetIdentity {
  readonly host: string;
  readonly owner: string;
}

const NOT_RUNNING =
  "Tailscale is not running on this machine: open the Tailscale app (on Linux start the tailscaled service) and sign in";

const BACKEND_STATE_ADVICE: Readonly<Record<string, string>> = {
  Stopped:
    "Tailscale is turned off on this machine: turn it on in the Tailscale app or run 'tailscale up'",
  NeedsLogin:
    "Tailscale is signed out on this machine: sign in from the Tailscale app or run 'tailscale up'",
  NeedsMachineAuth: "this machine waits for an admin to approve it in the Tailscale admin console",
};

function identityOf(ran: Ran): TailnetIdentity {
  const decoded = decodeStatus(parseStatus(ran.stdout));
  if (Option.isNone(decoded)) {
    const detail = firstLine(ran.stderr);
    throw new TailscaleUnavailable(detail.length > 0 ? `${NOT_RUNNING} (${detail})` : NOT_RUNNING);
  }
  const status = decoded.value;
  if (status.BackendState !== "Running") {
    throw new TailscaleUnavailable(
      BACKEND_STATE_ADVICE[status.BackendState] ??
        `Tailscale is not ready on this machine (${status.BackendState}); try again in a moment`,
    );
  }
  const self = status.Self;
  if ((self?.Tags?.length ?? 0) > 0) {
    throw new TailscaleUnavailable(
      "this machine is a tagged Tailscale device, so Tailscale tells nf no login to check; private access needs a machine signed in as a person",
    );
  }
  const host = self?.DNSName?.replace(/\.$/, "").toLowerCase() ?? "";
  if (host.length === 0 || status.CurrentTailnet?.MagicDNSEnabled === false) {
    throw new TailscaleUnavailable(
      "MagicDNS is off in this tailnet: turn it on in the DNS page of the Tailscale admin console",
    );
  }
  const owner = self?.UserID === undefined ? undefined : status.User?.[self.UserID]?.LoginName;
  if (owner === undefined || owner.length === 0) {
    throw new TailscaleUnavailable("Tailscale did not say which login owns this machine");
  }
  return { host, owner };
}

/** `tailscale status --json`, which only reads. */
export async function tailnetIdentity(options: TailscaleOptions): Promise<TailnetIdentity> {
  const ran = await run(
    options,
    ["status", "--json"],
    timeoutOf(options, "NF_TAILSCALE_STATUS_MS", STATUS_MS),
  );
  if (ran.timedOut)
    throw new TailscaleUnavailable(`${NOT_RUNNING} (tailscale did not answer)`, true);
  return identityOf(ran);
}

const Handler = Schema.Struct({ Proxy: Schema.optionalKey(Schema.String) });
const WebServer = Schema.Struct({
  Handlers: Schema.optionalKey(Schema.NullOr(Schema.Record(Schema.String, Handler))),
});
const TcpHandler = Schema.Struct({
  HTTP: Schema.optionalKey(Schema.Boolean),
  HTTPS: Schema.optionalKey(Schema.Boolean),
  TCPForward: Schema.optionalKey(Schema.String),
});
const ServeLayer = Schema.Struct({
  TCP: Schema.optionalKey(Schema.NullOr(Schema.Record(Schema.String, TcpHandler))),
  Web: Schema.optionalKey(Schema.NullOr(Schema.Record(Schema.String, WebServer))),
  AllowFunnel: Schema.optionalKey(Schema.NullOr(Schema.Record(Schema.String, Schema.Boolean))),
});
const ServeConfig = Schema.NullOr(
  Schema.Struct({
    ...ServeLayer.fields,
    Foreground: Schema.optionalKey(Schema.NullOr(Schema.Record(Schema.String, ServeLayer))),
  }),
);
type ServeLayer = typeof ServeLayer.Type;
const decodeServeConfig = Schema.decodeUnknownOption(Schema.fromJsonString(ServeConfig));

/**
 * What Tailscale serves on the board's port: nothing, the board under this machine's name, the board
 * only under a name the machine had before a rename, someone else's entry, or Funnel.
 */
export type ServeEntry = "free" | "ours" | "renamed" | "foreign" | "funnel";

export const proxyTarget = (port: number): string => `http://${HOST}:${String(port)}`;

const onPort = (key: string, port: number): boolean => key.endsWith(`:${String(port)}`);

const isBoardProxy = (server: typeof WebServer.Type, port: number): boolean => {
  const handlers = Object.entries(server.Handlers ?? {});
  return (
    handlers.length === 1 && handlers[0]?.[0] === "/" && handlers[0][1].Proxy === proxyTarget(port)
  );
};

const usesPort = (layer: ServeLayer, port: number): boolean =>
  layer.TCP?.[String(port)] !== undefined ||
  Object.keys(layer.Web ?? {}).some((key) => onPort(key, port));

const allowsFunnel = (layer: ServeLayer, port: number): boolean =>
  Object.entries(layer.AllowFunnel ?? {}).some(([key, on]) => on && onPort(key, port));

/**
 * The board's entry is told apart by what it does, plain HTTP on the port proxied to the board's
 * loopback address, not by the host name, which changes when the machine is renamed. A web entry
 * without its TCP listener is inert: Tailscale no longer listens on that port.
 */
function entryOf(layer: ServeLayer, host: string, port: number): ServeEntry {
  const tcp = layer.TCP?.[String(port)];
  if (tcp === undefined) return "free";
  const servers = Object.entries(layer.Web ?? {}).filter(([key]) => onPort(key, port));
  const httpOnly = tcp.HTTP === true && tcp.HTTPS !== true && tcp.TCPForward === undefined;
  if (!httpOnly || servers.length === 0) return "foreign";
  if (!servers.every(([, server]) => isBoardProxy(server, port))) return "foreign";
  return servers.some(([key]) => key === `${host}:${String(port)}`) ? "ours" : "renamed";
}

/** `tailscale serve status --json`, which only reads. */
export async function serveEntry(
  options: TailscaleOptions,
  host: string,
  port: number,
): Promise<ServeEntry> {
  const ran = await run(
    options,
    ["serve", "status", "--json"],
    timeoutOf(options, "NF_TAILSCALE_STATUS_MS", STATUS_MS),
  );
  const decoded = ran.exitCode === 0 ? decodeServeConfig(ran.stdout) : Option.none();
  if (Option.isNone(decoded)) {
    if (ran.timedOut) {
      throw new TailscaleUnavailable(
        "tailscale serve status failed: tailscale did not answer",
        true,
      );
    }
    throw new TailscaleUnavailable(
      `tailscale serve status failed: ${firstLine(ran.stderr) || "no readable answer"}`,
    );
  }
  const config = decoded.value ?? {};
  const foreground = Object.values(config.Foreground ?? {});
  if ([config, ...foreground].some((layer) => allowsFunnel(layer, port))) return "funnel";
  if (foreground.some((layer) => usesPort(layer, port))) return "foreign";
  return entryOf(config, host, port);
}

const changeFailure = (ran: Ran, platform: NodeJS.Platform): TailscaleUnavailable => {
  if (platform === "linux" && /access denied/i.test(ran.stderr)) {
    return new TailscaleUnavailable(
      "tailscale serve needs operator rights on Linux: run 'sudo tailscale set --operator=$USER' once, then try again",
    );
  }
  const detail = ran.timedOut ? "tailscale did not answer" : firstLine(ran.stderr);
  return new TailscaleUnavailable(
    `tailscale serve failed: ${detail || "no reason given"}`,
    ran.timedOut,
  );
};

async function change(options: TailscaleOptions, args: readonly string[]): Promise<void> {
  const ran = await run(options, args, timeoutOf(options, "NF_TAILSCALE_CHANGE_MS", CHANGE_MS));
  if (ran.exitCode !== 0 || ran.timedOut) {
    throw changeFailure(ran, options.platform ?? process.platform);
  }
}

/** Tailnet-only plain HTTP on the board's port, proxied to its loopback address. Never Funnel. */
const publish = (options: TailscaleOptions, port: number): Promise<void> =>
  change(options, ["serve", "--bg", `--http=${String(port)}`, proxyTarget(port)]);

/** Removes this machine's name on the port, and with it the port's listener. */
const unpublish = (options: TailscaleOptions, port: number): Promise<void> =>
  change(options, ["serve", `--http=${String(port)}`, "off"]);

const funnelRefusal = (port: number) =>
  new TailscaleUnavailable(
    `port ${String(port)} is published to the internet with Tailscale Funnel; nf never serves the board there. Turn Funnel off for that port ('tailscale serve status' shows it) or move the board with 'nf serve stop' and 'nf serve --background --port <n>'`,
  );

const foreignRefusal = (port: number) =>
  new TailscaleUnavailable(
    `Tailscale already serves another target on port ${String(port)} ('tailscale serve status' shows it) and nf leaves it alone; remove it, or move the board with 'nf serve stop' and 'nf serve --background --port <n>'`,
  );

/** Refuses a port nf must not take: published with Funnel, or by someone else. */
export async function checkPort(
  options: TailscaleOptions,
  host: string,
  port: number,
): Promise<ServeEntry> {
  const entry = await serveEntry(options, host, port);
  if (entry === "funnel") throw funnelRefusal(port);
  if (entry === "foreign") throw foreignRefusal(port);
  return entry;
}

/** Publishes the board under this machine's name unless it already is; never takes another entry. */
export async function ensurePublished(
  options: TailscaleOptions,
  host: string,
  port: number,
): Promise<void> {
  const entry = await checkPort(options, host, port);
  if (entry !== "ours") await publish(options, port);
}

/**
 * Removes the board's entry, and only the board's. An entry left under an old name can only be
 * removed through the current one, so it is published under that name first: removing it drops the
 * port's listener, which leaves the old name inert.
 */
export async function withdraw(
  options: TailscaleOptions,
  host: string,
  port: number,
): Promise<ServeEntry> {
  const entry = await serveEntry(options, host, port);
  if (entry === "renamed") await publish(options, port);
  if (entry === "ours" || entry === "renamed") await unpublish(options, port);
  return entry;
}
