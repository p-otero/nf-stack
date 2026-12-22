import { chmodSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Answers `status --json` and `serve status --json` from its state file and applies `serve --bg`
 * and `serve ... off` to it. Anything else, `funnel`, `up` or `down` included, fails loudly.
 */
const SCRIPT = `
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.env.NF_FAKE_TAILSCALE_DIR;
const statePath = join(dir, "state.json");
const state = JSON.parse(readFileSync(statePath, "utf8"));
const argv = process.argv.slice(2);
appendFileSync(join(dir, "calls.jsonl"), JSON.stringify(argv) + "\\n");
const fail = (text, code = 1) => {
  process.stderr.write(text + "\\n");
  process.exit(code);
};
const httpPort = (arg) => /^--http=(\\d+)$/.exec(arg ?? "")?.[1];
const host = state.host;
const command = argv.join(" ");
if (command === "status --json") {
  if (state.daemon === "down") fail("failed to connect to local tailscaled; it doesn't appear to be running");
  process.stdout.write(state.status);
} else if (command === "serve status --json") {
  process.stdout.write(JSON.stringify(state.serve));
} else if (argv[0] === "serve" && argv[1] === "--bg" && httpPort(argv[2]) && argv.length === 4) {
  if (state.hangBg > 0) {
    state.hangBg -= 1;
    writeFileSync(statePath, JSON.stringify(state));
    const parent = process.ppid;
    const until = Date.now() + 60_000;
    while (Date.now() < until) {
      await new Promise((resume) => setTimeout(resume, 100));
      try {
        process.kill(parent, 0);
      } catch {
        break;
      }
    }
    process.exit(0);
  }
  if (state.refusal) fail(state.refusal);
  if (state.bgDelayMs > 0) {
    await new Promise((resume) => setTimeout(resume, state.bgDelayMs));
    Object.assign(state, JSON.parse(readFileSync(statePath, "utf8")));
  }
  const port = httpPort(argv[2]);
  const serve = state.serve ?? {};
  serve.TCP = { ...serve.TCP, [port]: { HTTP: true } };
  serve.Web = { ...serve.Web, [host + ":" + port]: { Handlers: { "/": { Proxy: argv[3] } } } };
  state.serve = serve;
  writeFileSync(statePath, JSON.stringify(state));
} else if (argv[0] === "serve" && httpPort(argv[1]) && argv[2] === "off" && argv.length === 3) {
  if (state.refusal) fail(state.refusal);
  const port = httpPort(argv[1]);
  if (state.serve.Web?.[host + ":" + port] === undefined) fail("error: failed to remove web serve: handler does not exist");
  delete state.serve.TCP[port];
  delete state.serve.Web[host + ":" + port];
  writeFileSync(statePath, JSON.stringify(state));
} else {
  fail("the fake tailscale does not run: " + command, 2);
}
`;

export const TAILNET_HOST = "nfbox.example-tailnet.ts.net";
export const OWNER_LOGIN = "owner@example.test";
export const GUEST_LOGIN = "guest@example.test";

/** Two ids a JavaScript number cannot tell apart, so a lookup that rounds picks the guest. */
const OWNER_ID = "9007199254740993";
const GUEST_ID = "9007199254740992";

export const statusJson = (
  backendState = "Running",
  tags: readonly string[] | null = null,
  host = TAILNET_HOST,
) =>
  `{"BackendState":"${backendState}","Self":{"ID":"n1","DNSName":"${host}.","UserID":${OWNER_ID},"Tags":${JSON.stringify(tags)}},` +
  `"User":{"${GUEST_ID}":{"ID":${GUEST_ID},"LoginName":"${GUEST_LOGIN}"},"${OWNER_ID}":{"ID":${OWNER_ID},"LoginName":"${OWNER_LOGIN}"}},` +
  `"CurrentTailnet":{"Name":"example-tailnet","MagicDNSEnabled":true}}`;

export interface FakeTailscaleState {
  readonly host?: string;
  readonly status?: string;
  readonly daemon?: "up" | "down";
  /** What `serve --bg` and `serve ... off` fail with, as tailscaled refusing the change. */
  readonly refusal?: string;
  /** Holds `serve --bg` this long before it applies, as a slow tailscaled would. */
  readonly bgDelayMs?: number;
  /** Number of `serve --bg` calls that hang past a lowered timeout without applying. */
  readonly hangBg?: number;
  readonly serve?: unknown;
}

export interface FakeTailscale {
  readonly dir: string;
  /** What `$NF_TAILSCALE_CLI` names. */
  readonly command: string;
  readonly env: Record<string, string>;
  set(state: FakeTailscaleState): void;
  serveConfig(): unknown;
  calls(): readonly (readonly string[])[];
}

export function fakeTailscale(): FakeTailscale {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "nf-fake-tailscale-")));
  const script = join(dir, "fake-tailscale.mjs");
  writeFileSync(script, SCRIPT, "utf8");
  const command =
    process.platform === "win32" ? join(dir, "tailscale.cmd") : join(dir, "tailscale");
  if (process.platform === "win32") {
    writeFileSync(command, `@echo off\r\n"${process.execPath}" "${script}" %*\r\n`, "utf8");
  } else {
    writeFileSync(command, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, "utf8");
    chmodSync(command, 0o755);
  }
  const statePath = join(dir, "state.json");
  const callsPath = join(dir, "calls.jsonl");
  const set = (state: FakeTailscaleState) => {
    writeFileSync(
      statePath,
      JSON.stringify({
        host: state.host ?? TAILNET_HOST,
        status: state.status ?? statusJson("Running", null, state.host),
        daemon: state.daemon ?? "up",
        refusal: state.refusal ?? null,
        bgDelayMs: state.bgDelayMs ?? 0,
        hangBg: state.hangBg ?? 0,
        serve: state.serve ?? {},
      }),
    );
    writeFileSync(callsPath, "");
  };
  set({});
  return {
    dir,
    command,
    env: { NF_TAILSCALE_CLI: command, NF_FAKE_TAILSCALE_DIR: dir },
    set,
    serveConfig: () => (JSON.parse(readFileSync(statePath, "utf8")) as { serve: unknown }).serve,
    calls: () =>
      readFileSync(callsPath, "utf8")
        .split("\n")
        .filter((line) => line.length > 0)
        .map((line) => JSON.parse(line) as string[]),
  };
}
