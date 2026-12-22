import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { execFileSync, spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { createServer, request } from "node:http";
import { tmpdir, uptime } from "node:os";
import { join } from "node:path";
import {
  GUEST_LOGIN,
  OWNER_LOGIN,
  TAILNET_HOST,
  fakeTailscale,
  statusJson,
} from "./fake-tailscale.ts";
import type { FakeTailscale } from "./fake-tailscale.ts";
import { ensurePublished } from "../src/commands/serve-tailscale.ts";
import { boardEntry } from "../src/commands/serve-tailnet.ts";

const NODE = process.env["NF_TEST_NODE"] ?? "node";
const BIN = join(import.meta.dir, "..", "bin", "nf.js");

setDefaultTimeout(120_000);

const dirs: string[] = [];
const children: ChildProcess[] = [];
const backgroundHomes: string[] = [];

interface Run {
  code: number;
  out: string;
  err: string;
}

interface At {
  readonly home: string;
  readonly port: number;
  readonly tailscale: FakeTailscale;
  readonly env: NodeJS.ProcessEnv;
}

function tmp(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  dirs.push(dir);
  return dir;
}

function freePort(): Promise<number> {
  const server = createServer();
  return new Promise((resume) =>
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resume(port));
    }),
  );
}

const writeServerRecord = (home: string, port: number) =>
  writeFileSync(
    join(home, "serve", "server.json"),
    JSON.stringify({ port, pid: 0, version: "99.0.0" }),
  );

async function newHome(): Promise<At> {
  const home = tmp("nf-private-home-");
  const port = await freePort();
  mkdirSync(join(home, "serve"));
  writeServerRecord(home, port);
  const tailscale = fakeTailscale();
  dirs.push(tailscale.dir);
  const env = {
    ...process.env,
    NF_HOME: home,
    NF_OFFLINE: "1",
    NF_T3_STATE: join(home, "absent.sqlite"),
    NF_PI_SESSIONS: join(home, "pi"),
    NF_PRICES: join(home, "absent-rates.json"),
    NF_T3_CLI: join(home, "absent-t3"),
    ...tailscale.env,
  };
  return { home, port, tailscale, env };
}

function nf(at: At, args: readonly string[], env: NodeJS.ProcessEnv = at.env): Promise<Run> {
  return new Promise((resume) => {
    const child = spawn(NODE, [BIN, ...args], {
      cwd: at.home,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (out += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (err += chunk));
    child.on("close", (code) => resume({ code: code ?? -1, out, err }));
  });
}

/** A terminal `nf serve` on the home's port, ready once it prints its URL. */
function serveInTerminal(at: At, port = at.port): Promise<ChildProcess> {
  const child = spawn(NODE, [BIN, "serve", "--port", String(port)], {
    cwd: at.home,
    env: at.env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.push(child);
  return new Promise((resume, reject) => {
    let out = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      out += chunk;
      if (out.includes("nf serve: http://localhost:")) resume(child);
    });
    child.once("exit", () => reject(new Error(`nf serve ended: ${out}`)));
  });
}

interface Answer {
  readonly status: number;
  readonly body: string;
}

/** A request with the Host and Tailscale headers a test cannot set through fetch. */
function call(
  port: number,
  path: string,
  headers: Record<string, string>,
  method = "GET",
  body = "",
): Promise<Answer> {
  return new Promise((resume, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        path,
        method,
        agent: false,
        headers: { ...headers, "Content-Length": Buffer.byteLength(body) },
      },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => (text += chunk));
        res.on("end", () => resume({ status: res.statusCode ?? 0, body: text }));
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

const privateHost = (port: number) => `${TAILNET_HOST}:${String(port)}`;
const privateOrigin = (port: number) => `http://${privateHost(port)}`;
const viaTailnet = (port: number, login: string | null): Record<string, string> => ({
  Host: privateHost(port),
  ...(login === null ? {} : { "Tailscale-User-Login": login }),
});

const ours = (port: number) => ({
  TCP: { [String(port)]: { HTTP: true } },
  Web: { [privateHost(port)]: { Handlers: { "/": { Proxy: `http://127.0.0.1:${port}` } } } },
});

const privateRecord = (at: At): unknown => {
  const path = join(at.home, "serve", "private.json");
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : null;
};

const pageToken = (html: string): string =>
  (
    JSON.parse(
      /<script type="application\/json" id="board-source">([\s\S]*?)<\/script>/.exec(html)?.[1] ??
        "{}",
    ) as { token: string }
  ).token;

const pause = (ms: number) => new Promise<void>((resume) => setTimeout(resume, ms));

async function until(check: () => boolean | Promise<boolean>, ms = 60_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await check()) return;
    await pause(100);
  }
  throw new Error("timed out");
}

afterEach(async () => {
  for (const child of children.splice(0)) {
    child.kill();
    if (child.exitCode === null && child.signalCode === null) {
      await new Promise((resume) => child.once("exit", resume));
    }
  }
  for (const home of backgroundHomes.splice(0)) {
    await new Promise((resume) =>
      spawn(NODE, [BIN, "serve", "stop"], {
        cwd: home,
        env: { ...process.env, NF_HOME: home },
        stdio: "ignore",
      }).on("close", resume),
    );
  }
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

describe("nf serve --private", () => {
  test("is off by default and says how to turn it on", async () => {
    const at = await newHome();
    const status = await nf(at, ["serve", "--private", "status"]);
    expect(status.code).toBe(0);
    expect(status.out).toContain("private access off; 'nf serve --private on'");
    expect(at.tailscale.calls()).toEqual([]);
    expect((await nf(at, ["serve", "--private", "maybe"])).code).toBe(2);
    expect((await nf(at, ["serve", "--private", "on", "--port", "5"])).code).toBe(2);
  });

  test("on while the board is down records the wish and publishes nothing", async () => {
    const at = await newHome();
    const on = await nf(at, ["serve", "--private", "on"]);
    expect(on.code).toBe(0);
    expect(on.out).toContain(`private access on at ${privateOrigin(at.port)}/`);
    expect(on.out).toContain("the board is not running, so nothing is published yet");
    expect(at.tailscale.calls().some((argv) => argv.includes("--bg"))).toBe(false);
    expect(at.tailscale.serveConfig()).toEqual({});
    expect(privateRecord(at)).toEqual({ host: TAILNET_HOST, port: at.port });

    const status = await nf(at, ["serve", "--private", "status"]);
    expect(status.out).toContain("none while the board is down");
    for (const run of [on, status]) {
      expect(run.out + run.err).not.toContain(OWNER_LOGIN);
      expect(run.out + run.err).not.toContain(GUEST_LOGIN);
    }
  });

  test("removes an entry the board left behind when it did not stop cleanly", async () => {
    const at = await newHome();
    expect((await nf(at, ["serve", "--private", "on"])).code).toBe(0);
    at.tailscale.set({ serve: ours(at.port) });
    expect((await nf(at, ["serve", "--private", "on"])).code).toBe(0);
    expect(at.tailscale.calls().at(-1)).toEqual(["serve", `--http=${at.port}`, "off"]);
    expect(at.tailscale.serveConfig()).toEqual({ TCP: {}, Web: {} });

    at.tailscale.set({ serve: ours(at.port) });
    const stop = await nf(at, ["serve", "stop"]);
    expect(stop.code).toBe(0);
    expect(stop.err).toContain("private access paused until the board starts again");
    expect(at.tailscale.serveConfig()).toEqual({ TCP: {}, Web: {} });
  });

  test("refuses a port published with Funnel or by someone else and changes nothing", async () => {
    const at = await newHome();
    const funnel = {
      ...ours(at.port),
      AllowFunnel: { [privateHost(at.port)]: true },
    };
    const foreign = {
      TCP: { [String(at.port)]: { HTTP: true } },
      Web: { [privateHost(at.port)]: { Handlers: { "/": { Proxy: "http://127.0.0.1:9" } } } },
    };
    for (const [serve, words] of [
      [funnel, "Tailscale Funnel; nf never serves the board there"],
      [foreign, "already serves another target"],
    ] as const) {
      at.tailscale.set({ serve });
      const on = await nf(at, ["serve", "--private", "on"]);
      expect(on.code).toBe(1);
      expect(on.err).toContain(words);
      expect(at.tailscale.serveConfig()).toEqual(serve);
      expect(at.tailscale.calls().some((argv) => argv.includes("--bg"))).toBe(false);
      expect(privateRecord(at)).toBeNull();
    }
  });

  test("off removes only nf's own entry", async () => {
    const at = await newHome();
    expect((await nf(at, ["serve", "--private", "on"])).code).toBe(0);
    at.tailscale.set({ serve: ours(at.port) });
    const off = await nf(at, ["serve", "--private", "off"]);
    expect(off.code).toBe(0);
    expect(off.out).toBe("nf serve: private access off\n");
    expect(at.tailscale.calls().at(-1)).toEqual(["serve", `--http=${at.port}`, "off"]);
    expect(at.tailscale.serveConfig()).toEqual({ TCP: {}, Web: {} });
    expect(privateRecord(at)).toBeNull();

    expect((await nf(at, ["serve", "--private", "on"])).code).toBe(0);
    const replaced = {
      TCP: { [String(at.port)]: { HTTPS: true } },
      Web: { [privateHost(at.port)]: { Handlers: { "/": { Proxy: "http://127.0.0.1:9" } } } },
    };
    at.tailscale.set({ serve: replaced });
    const left = await nf(at, ["serve", "--private", "off"]);
    expect(left.code).toBe(0);
    expect(left.out).toContain("is not the board's, so nf left it");
    expect(at.tailscale.serveConfig()).toEqual(replaced);
    expect(at.tailscale.calls().some((argv) => argv.includes("off"))).toBe(false);
  });

  test("recognises its own entry after the machine is renamed", async () => {
    const at = await newHome();
    const oldHost = "oldbox.example-tailnet.ts.net";
    const oldEntry = {
      TCP: { [String(at.port)]: { HTTP: true } },
      Web: {
        [`${oldHost}:${at.port}`]: { Handlers: { "/": { Proxy: `http://127.0.0.1:${at.port}` } } },
      },
    };
    const inert = { TCP: {}, Web: oldEntry.Web };
    at.tailscale.set({ host: oldHost });
    expect((await nf(at, ["serve", "--private", "on"])).code).toBe(0);
    expect(privateRecord(at)).toEqual({ host: oldHost, port: at.port });

    at.tailscale.set({ serve: oldEntry });
    const status = await nf(at, ["serve", "--private", "status"]);
    expect(status.out).toContain("this machine has another tailnet name now");
    expect(status.out).toContain("left under the machine's old name");
    const on = await nf(at, ["serve", "--private", "on"]);
    expect(on.code).toBe(0);
    expect(on.out).toContain(`private access on at ${privateOrigin(at.port)}/`);
    expect(privateRecord(at)).toEqual({ host: TAILNET_HOST, port: at.port });
    expect(at.tailscale.serveConfig()).toEqual(inert);

    at.tailscale.set({ serve: oldEntry });
    const off = await nf(at, ["serve", "--private", "off"]);
    expect(off.code).toBe(0);
    expect(off.out).toBe("nf serve: private access off\n");
    expect(at.tailscale.serveConfig()).toEqual(inert);
  });

  test("explains a missing, stopped or signed-out Tailscale and keeps the board local", async () => {
    const at = await newHome();
    const absent = { ...at.env, NF_TAILSCALE_CLI: join(at.home, "no-tailscale") };
    const missing = await nf(at, ["serve", "--private", "on"], absent);
    expect(missing.code).toBe(1);
    expect(missing.err).toContain("Tailscale is not installed or nf cannot find it");
    expect(privateRecord(at)).toBeNull();

    at.tailscale.set({ daemon: "down" });
    expect((await nf(at, ["serve", "--private", "on"])).err).toContain(
      "Tailscale is not running on this machine",
    );
    at.tailscale.set({ status: statusJson("NeedsLogin") });
    expect((await nf(at, ["serve", "--private", "on"])).err).toContain(
      "Tailscale is signed out on this machine",
    );
    at.tailscale.set({ status: statusJson("Running", ["tag:server"]) });
    expect((await nf(at, ["serve", "--private", "on"])).err).toContain("tagged Tailscale device");
    expect(privateRecord(at)).toBeNull();

    at.tailscale.set({});
    expect((await nf(at, ["serve", "--private", "on"])).code).toBe(0);
    const offline = await nf(at, ["serve", "--private", "off"], absent);
    expect(offline.code).toBe(0);
    expect(offline.out).toContain(`remove it later with 'tailscale serve --http=${at.port} off'`);
    expect(privateRecord(at)).toBeNull();

    await serveInTerminal({ ...at, env: absent });
    expect((await call(at.port, "/api/health", { Host: `localhost:${at.port}` })).status).toBe(200);
  });
});

describe("tailscale serve", () => {
  test("gives the exact operator command when Linux denies it, without sudo", async () => {
    const tailscale = fakeTailscale();
    dirs.push(tailscale.dir);
    tailscale.set({ refusal: "Access denied: serve config denied" });
    const options = { env: { ...process.env, ...tailscale.env }, platform: "linux" as const };
    const failure = await ensurePublished(options, TAILNET_HOST, 4747).then(
      () => "published",
      (error: unknown) => String(error),
    );
    expect(failure).toContain("run 'sudo tailscale set --operator=$USER' once, then try again");
    expect(tailscale.calls()).toEqual([
      ["serve", "status", "--json"],
      ["serve", "--bg", "--http=4747", "http://127.0.0.1:4747"],
    ]);
  });
});

describe("nf serve with private access", () => {
  test("serves the tailnet address only to the login that owns the machine", async () => {
    const at = await newHome();
    expect((await nf(at, ["serve", "--private", "on"])).code).toBe(0);
    await serveInTerminal(at);
    await until(() => sameJson(at.tailscale.serveConfig(), ours(at.port)));

    expect((await call(at.port, "/", viaTailnet(at.port, OWNER_LOGIN))).status).toBe(200);
    for (const login of [GUEST_LOGIN, null, OWNER_LOGIN.toUpperCase()]) {
      expect((await call(at.port, "/api/board", viaTailnet(at.port, login))).status).toBe(403);
    }
    const funneled = { ...viaTailnet(at.port, OWNER_LOGIN), "Tailscale-Funnel-Request": "?1" };
    expect((await call(at.port, "/", funneled)).status).toBe(403);

    expect((await call(at.port, "/api/health", { Host: `127.0.0.1:${at.port}` })).status).toBe(200);
    expect((await call(at.port, "/api/health", { Host: `localhost:${at.port}` })).status).toBe(200);
    for (const host of ["evil.example", `evil.example:${at.port}`, `${TAILNET_HOST}:1`]) {
      const read = await call(at.port, "/api/board", {
        Host: host,
        "Tailscale-User-Login": OWNER_LOGIN,
      });
      expect(read.status).toBe(403);
    }

    expect((await nf(at, ["serve", "--private", "off"])).code).toBe(0);
    expect((await call(at.port, "/", viaTailnet(at.port, OWNER_LOGIN))).status).toBe(403);
  });

  test("lets the owner's page write from the tailnet address and nobody else", async () => {
    const at = await newHome();
    expect((await nf(at, ["serve", "--private", "on"])).code).toBe(0);
    await serveInTerminal(at);
    await until(() => sameJson(at.tailscale.serveConfig(), ours(at.port)));
    const page = await call(at.port, "/", viaTailnet(at.port, OWNER_LOGIN));
    const token = pageToken(page.body);
    const sync = (headers: Record<string, string>) =>
      call(at.port, "/api/sync", { "X-NF-Board-Token": token, ...headers }, "POST");

    const owner = await sync({
      ...viaTailnet(at.port, OWNER_LOGIN),
      Origin: privateOrigin(at.port),
    });
    expect(owner.status).not.toBe(403);
    const guest = await sync({
      ...viaTailnet(at.port, GUEST_LOGIN),
      Origin: privateOrigin(at.port),
    });
    expect(guest.status).toBe(403);
    const localOrigin = await sync({
      ...viaTailnet(at.port, OWNER_LOGIN),
      Origin: `http://localhost:${at.port}`,
    });
    expect(localOrigin.status).toBe(403);
    const foreignHost = await sync({
      Host: `evil.example:${at.port}`,
      Origin: privateOrigin(at.port),
    });
    expect(foreignHost.status).toBe(403);
    const local = await sync({
      Host: `localhost:${at.port}`,
      Origin: `http://localhost:${at.port}`,
    });
    expect(local.status).not.toBe(403);
  });

  test("the entry lives only while the background board runs, across restarts and a port change", async () => {
    const at = await newHome();
    backgroundHomes.push(at.home);
    expect((await nf(at, ["serve", "--private", "on"])).code).toBe(0);
    const restart = async () => {
      expect((await nf(at, ["serve", "--background"])).code).toBe(0);
      await until(
        () => JSON.stringify(at.tailscale.serveConfig()) === JSON.stringify(ours(at.port)),
      );
      expect((await call(at.port, "/", viaTailnet(at.port, OWNER_LOGIN))).status).toBe(200);
      expect((await nf(at, ["serve", "stop"])).code).toBe(0);
      expect(at.tailscale.serveConfig()).toEqual({ TCP: {}, Web: {} });
    };
    await restart();
    await restart();

    const moved = await freePort();
    expect((await nf(at, ["serve", "--background", "--port", String(moved)])).code).toBe(0);
    await until(() => (privateRecord(at) as { port?: number } | null)?.port === moved);
    expect(at.tailscale.serveConfig()).toEqual(ours(moved));
    expect((await call(moved, "/", viaTailnet(moved, OWNER_LOGIN))).status).toBe(200);
    expect((await call(moved, "/", viaTailnet(moved, GUEST_LOGIN))).status).toBe(403);
    expect((await nf(at, ["serve", "stop"])).code).toBe(0);
    expect(at.tailscale.serveConfig()).toEqual({ TCP: {}, Web: {} });
    const log = readFileSync(join(at.home, "serve", "serve.log"), "utf8");
    expect(log).toContain(`private access at ${privateOrigin(moved)}/`);
    expect(log).toContain("private access paused until the board starts again");
    expect(log).not.toContain(OWNER_LOGIN);
  });
});

const BUSY = "Another client is changing the serve config; please try again.";

const OLD_HOST = "oldbox.example-tailnet.ts.net";

const underOldName = (port: number) => ({
  TCP: { [String(port)]: { HTTP: true } },
  Web: { [`${OLD_HOST}:${port}`]: { Handlers: { "/": { Proxy: `http://127.0.0.1:${port}` } } } },
});

const inertOldName = (port: number) => ({ TCP: {}, Web: underOldName(port).Web });

const writeState = (at: At, name: string, value: unknown) =>
  writeFileSync(join(at.home, "serve", name), JSON.stringify(value));

const sameJson = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

describe("nf's Tailscale entry and the board's lifecycle", () => {
  test("--private on while the board runs publishes, and puts the choice back when that fails", async () => {
    const at = await newHome();
    backgroundHomes.push(at.home);
    expect((await nf(at, ["serve", "--background"])).code).toBe(0);
    const on = await nf(at, ["serve", "--private", "on"]);
    expect(on.code).toBe(0);
    expect(on.out).not.toContain("nothing is published yet");
    expect(at.tailscale.serveConfig()).toEqual(ours(at.port));
    expect((await call(at.port, "/", viaTailnet(at.port, OWNER_LOGIN))).status).toBe(200);

    const previous = { host: OLD_HOST, port: at.port };
    writeState(at, "private.json", previous);
    at.tailscale.set({ refusal: BUSY });
    const failed = await nf(at, ["serve", "--private", "on"]);
    expect(failed.code).toBe(1);
    expect(failed.err).toContain(`tailscale serve failed: ${BUSY}`);
    expect(privateRecord(at)).toEqual(previous);
  });

  test("a terminal board adds the entry once it listens and removes it when it closes", async () => {
    const at = await newHome();
    expect((await nf(at, ["serve", "--private", "on"])).code).toBe(0);
    await serveInTerminal(at);
    await until(() => sameJson(at.tailscale.serveConfig(), ours(at.port)));
    for (const child of children.splice(0)) {
      child.kill();
      if (child.exitCode === null) await new Promise((resume) => child.once("exit", resume));
    }

    const notes: string[] = [];
    const options = { env: { ...process.env, ...at.tailscale.env } };
    const entry = boardEntry(at.home, options, false, (line) => notes.push(line));
    entry.claim(at.port);
    await entry.release();
    expect(at.tailscale.serveConfig()).toEqual({ TCP: {}, Web: {} });
    expect(notes).toEqual([
      `private access at ${privateOrigin(at.port)}/`,
      "private access paused until the board starts again",
    ]);
  });

  test("--private off while the board publishes leaves no entry behind", async () => {
    const at = await newHome();
    backgroundHomes.push(at.home);
    expect((await nf(at, ["serve", "--private", "on"])).code).toBe(0);
    at.tailscale.set({ bgDelayMs: 15_000 });
    const started = nf(at, ["serve", "--background"]);
    await until(() => at.tailscale.calls().some((argv) => argv.includes("--bg")));
    expect((await nf(at, ["serve", "--private", "off"])).code).toBe(0);
    expect(at.tailscale.serveConfig()).toEqual({});
    expect((await started).code).toBe(0);

    await until(
      () =>
        at.tailscale
          .calls()
          .some((argv) => sameJson(argv, ["serve", `--http=${at.port}`, "off"])) &&
        !existsSync(join(at.home, "serve", "tailnet.json")),
    );
    expect(at.tailscale.serveConfig()).toEqual({ TCP: {}, Web: {} });
    expect(privateRecord(at)).toBeNull();
  });

  test("after stop, --background republishes private access before it returns", async () => {
    const at = await newHome();
    backgroundHomes.push(at.home);
    expect((await nf(at, ["serve", "--private", "on"])).code).toBe(0);
    expect((await nf(at, ["serve", "--background"])).code).toBe(0);
    await until(() => sameJson(at.tailscale.serveConfig(), ours(at.port)));
    expect((await nf(at, ["serve", "stop"])).code).toBe(0);
    expect(at.tailscale.serveConfig()).toEqual({ TCP: {}, Web: {} });
    expect(existsSync(join(at.home, "serve", "tailnet.json"))).toBe(false);

    at.tailscale.set({ bgDelayMs: 1_500 });
    expect((await nf(at, ["serve", "--background"])).code).toBe(0);
    expect(at.tailscale.serveConfig()).toEqual(ours(at.port));
    expect((await nf(at, ["serve", "--private", "status"])).out).toContain(
      "published, tailnet only",
    );

    expect((await nf(at, ["serve", "stop"])).code).toBe(0);
    const moved = await freePort();
    at.tailscale.set({ bgDelayMs: 1_500 });
    expect((await nf(at, ["serve", "--background", "--port", String(moved)])).code).toBe(0);
    expect(at.tailscale.serveConfig()).toEqual(ours(moved));
    const status = await nf(at, ["serve", "--private", "status"]);
    expect(status.out).toContain("published, tailnet only");
    expect(status.out).toContain(`private access on at ${privateOrigin(moved)}/`);
  });

  test("--private off followed by stop and start publishes nothing", async () => {
    const at = await newHome();
    backgroundHomes.push(at.home);
    expect((await nf(at, ["serve", "--private", "on"])).code).toBe(0);
    expect((await nf(at, ["serve", "--background"])).code).toBe(0);
    expect(at.tailscale.serveConfig()).toEqual(ours(at.port));
    expect((await nf(at, ["serve", "--private", "off"])).code).toBe(0);
    expect(at.tailscale.serveConfig()).toEqual({ TCP: {}, Web: {} });
    expect((await nf(at, ["serve", "stop"])).code).toBe(0);

    const before = at.tailscale.calls().length;
    expect((await nf(at, ["serve", "--background"])).code).toBe(0);
    const calls = at.tailscale.calls().slice(before);
    expect(calls.some((argv) => argv.includes("--bg"))).toBe(false);
    expect(at.tailscale.serveConfig()).toEqual({ TCP: {}, Web: {} });
    const status = await nf(at, ["serve", "--private", "status"]);
    expect(status.out).toContain("private access off");
  });

  test("a claim Tailscale did not answer retries until it publishes", async () => {
    const at = await newHome();
    backgroundHomes.push(at.home);
    const env = {
      ...at.env,
      NF_TAILSCALE_CHANGE_MS: "1000",
      NF_TAILSCALE_RETRY_MS: "3000",
    };
    at.tailscale.set({ hangBg: 1 });
    expect((await nf(at, ["serve", "--private", "on"], env)).code).toBe(0);
    expect((await nf(at, ["serve", "--background"], env)).code).toBe(0);

    const retrying = await nf(at, ["serve", "--private", "status"], env);
    expect(retrying.out).toContain("missing, retrying (tailscale did not answer)");
    expect(retrying.out).not.toContain("missing: 'nf serve --private on'");

    await until(() => sameJson(at.tailscale.serveConfig(), ours(at.port)), 15_000);
    const status = await nf(at, ["serve", "--private", "status"], env);
    expect(status.out).toContain("published, tailnet only");
    expect(existsSync(join(at.home, "serve", "private-retry.json"))).toBe(false);
    expect(at.tailscale.calls().filter((argv) => argv[1] === "--bg")).toHaveLength(2);
    const log = readFileSync(join(at.home, "serve", "serve.log"), "utf8");
    expect(log).toContain("private access is not available:");
    expect(log).toContain("tailscale did not answer");
    expect(log).toContain(`private access at ${privateOrigin(at.port)}/`);
  });

  test("--background returns while a claim is still waiting", async () => {
    const at = await newHome();
    backgroundHomes.push(at.home);
    const env = {
      ...at.env,
      NF_TAILSCALE_CHANGE_MS: "12000",
      NF_TAILSCALE_RETRY_MS: "1000",
    };
    at.tailscale.set({ hangBg: 1 });
    expect((await nf(at, ["serve", "--private", "on"], env)).code).toBe(0);
    const startedAt = Date.now();
    const started = await nf(at, ["serve", "--background"], env);
    expect(started.code).toBe(0);
    expect(started.out).toContain("private access is publishing in the background");
    expect(Date.now() - startedAt).toBeLessThan(8_000);

    await until(() => sameJson(at.tailscale.serveConfig(), ours(at.port)), 20_000);
    const status = await nf(at, ["serve", "--private", "status"], env);
    expect(status.out).toContain("published, tailnet only");
  });

  test("a terminal board on another port does not stop the background board's retry", async () => {
    const at = await newHome();
    backgroundHomes.push(at.home);
    const env = {
      ...at.env,
      NF_TAILSCALE_CHANGE_MS: "1000",
      NF_TAILSCALE_RETRY_MS: "6000",
    };
    at.tailscale.set({ hangBg: 1 });
    expect((await nf(at, ["serve", "--private", "on"], env)).code).toBe(0);
    expect((await nf(at, ["serve", "--background"], env)).code).toBe(0);
    const retryFile = join(at.home, "serve", "private-retry.json");
    expect(existsSync(retryFile)).toBe(true);

    const other = await freePort();
    const terminal = await serveInTerminal(at, other);
    terminal.kill();
    if (terminal.exitCode === null) {
      await new Promise((resume) => terminal.once("exit", resume));
    }
    expect(existsSync(retryFile)).toBe(true);

    await until(() => sameJson(at.tailscale.serveConfig(), ours(at.port)), 15_000);
    const status = await nf(at, ["serve", "--private", "status"], env);
    expect(status.out).toContain("published, tailnet only");
    expect(existsSync(retryFile)).toBe(false);
  });

  test("timeout overrides are clamped and invalid ones ignored", async () => {
    const at = await newHome();
    backgroundHomes.push(at.home);
    expect((await nf(at, ["serve", "--background"])).code).toBe(0);
    at.tailscale.set({ bgDelayMs: 300 });
    const env = {
      ...at.env,
      NF_TAILSCALE_CHANGE_MS: "9999999999999",
      NF_TAILSCALE_STATUS_MS: "not-a-number",
    };
    const on = await nf(at, ["serve", "--private", "on"], env);
    expect(on.code).toBe(0);
    expect(at.tailscale.serveConfig()).toEqual(ours(at.port));
  });

  test("--private off during a retrying claim does not write retry state again", async () => {
    const at = await newHome();
    backgroundHomes.push(at.home);
    const env = {
      ...at.env,
      NF_TAILSCALE_CHANGE_MS: "3000",
      NF_TAILSCALE_RETRY_MS: "10",
    };
    at.tailscale.set({ hangBg: 2 });
    expect((await nf(at, ["serve", "--private", "on"], env)).code).toBe(0);
    expect((await nf(at, ["serve", "--background"], env)).code).toBe(0);
    const retryFile = join(at.home, "serve", "private-retry.json");
    expect(existsSync(retryFile)).toBe(true);
    expect(at.tailscale.calls().filter((argv) => argv[1] === "--bg")).toHaveLength(1);
    await pause(500);
    expect(at.tailscale.calls().filter((argv) => argv[1] === "--bg")).toHaveLength(1);

    await until(() => at.tailscale.calls().filter((argv) => argv[1] === "--bg").length >= 2, 5_000);
    const off = await nf(at, ["serve", "--private", "off"], env);
    expect(off.code).toBe(0);
    expect(existsSync(retryFile)).toBe(false);
    await pause(2_500);
    expect(existsSync(retryFile)).toBe(false);
  });

  test("a definite claim failure is not retried", async () => {
    const at = await newHome();
    backgroundHomes.push(at.home);
    const env = { ...at.env, NF_TAILSCALE_RETRY_MS: "1000" };
    at.tailscale.set({ refusal: BUSY });
    expect((await nf(at, ["serve", "--private", "on"], env)).code).toBe(0);
    expect((await nf(at, ["serve", "--background"], env)).code).toBe(0);
    await pause(1_500);
    expect(at.tailscale.calls().filter((argv) => argv[1] === "--bg")).toHaveLength(1);
    expect(existsSync(join(at.home, "serve", "private-retry.json"))).toBe(false);
    const status = await nf(at, ["serve", "--private", "status"], env);
    expect(status.out).not.toContain("retrying");
    expect(status.out).toContain("missing: 'nf serve --private on' publishes it again");
    const log = readFileSync(join(at.home, "serve", "serve.log"), "utf8");
    expect(log.match(/private access is not available:/g)).toHaveLength(1);
  });

  test("nf serve stop removes an entry nf added even with private access off", async () => {
    const at = await newHome();
    writeState(at, "tailnet.json", { port: at.port });
    at.tailscale.set({ serve: ours(at.port) });
    const stop = await nf(at, ["serve", "stop"]);
    expect(stop.code).toBe(0);
    expect(stop.err).toContain(
      `removed nf's Tailscale entry on port ${at.port}; private access is off`,
    );
    expect(at.tailscale.serveConfig()).toEqual({ TCP: {}, Web: {} });

    at.tailscale.set({ serve: ours(at.port) });
    const untouched = await nf(at, ["serve", "stop"]);
    expect(untouched.err).toBe("");
    expect(at.tailscale.calls()).toEqual([]);
  });

  test("the next command removes an entry a crash left while another program holds the port", async () => {
    const at = await newHome();
    writeState(at, "private.json", { host: TAILNET_HOST, port: at.port });
    writeState(at, "tailnet.json", { port: at.port });
    at.tailscale.set({ serve: ours(at.port) });
    const other = createServer((_req, res) => res.end("another program"));
    await new Promise<void>((resume) => other.listen(at.port, "127.0.0.1", resume));
    try {
      const status = await nf(at, ["serve", "status"]);
      expect(status.code).toBe(0);
      expect(status.err).toContain("private access paused until the board starts again");
      expect(at.tailscale.serveConfig()).toEqual({ TCP: {}, Web: {} });
      expect(existsSync(join(at.home, "serve", "tailnet.json"))).toBe(false);
      expect(privateRecord(at)).toEqual({ host: TAILNET_HOST, port: at.port });

      at.tailscale.set({ serve: ours(at.port) });
      expect((await nf(at, ["serve", "status"])).err).toBe("");
      expect(at.tailscale.calls()).toEqual([]);

      const repo = tmp("nf-private-repo-");
      execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo });
      const inRepo = { ...at, home: repo };
      expect((await nf(inRepo, ["init", "--prefix", "PV"])).code).toBe(0);
      writeState(at, "tailnet.json", { port: at.port });
      const add = await nf(inRepo, [
        "task",
        "add",
        "--title",
        "Invented",
        "--goal",
        "g",
        "--acceptance",
        "a",
      ]);
      expect(add.code).toBe(0);
      expect(add.err).toContain("private access paused until the board starts again");
      expect(at.tailscale.serveConfig()).toEqual({ TCP: {}, Web: {} });
    } finally {
      await new Promise((resume) => other.close(resume));
    }
  });

  test("the next command leaves the entry of a board of this home that runs", async () => {
    const at = await newHome();
    writeState(at, "private.json", { host: TAILNET_HOST, port: at.port });
    await serveInTerminal(at);
    await until(() => sameJson(at.tailscale.serveConfig(), ours(at.port)));
    at.tailscale.set({ serve: ours(at.port) });
    const status = await nf(at, ["serve", "status"]);
    expect(status.code).toBe(0);
    expect(status.err).toBe("");
    expect(at.tailscale.calls()).toEqual([]);
    expect(at.tailscale.serveConfig()).toEqual(ours(at.port));
  });

  test("a board too busy to answer keeps its entry, and a write waits about a second for it", async () => {
    const at = await newHome();
    writeState(at, "server.json", { port: at.port, pid: process.pid, version: "99.0.0" });
    writeState(at, "private.json", { host: TAILNET_HOST, port: at.port });
    writeFileSync(join(at.home, "config.yaml"), "serve:\n  autoStart: true\n");
    const repo = tmp("nf-private-repo-");
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo });
    const inRepo = { ...at, home: repo };
    expect((await nf(inRepo, ["init", "--prefix", "PV"])).code).toBe(0);
    const add = async () => {
      const started = Date.now();
      const run = await nf(inRepo, [
        "task",
        "add",
        "--title",
        "Busy",
        "--goal",
        "g",
        "--acceptance",
        "a",
      ]);
      return { ...run, ms: Date.now() - started };
    };
    const busy = createServer(() => undefined);
    await new Promise<void>((resume) => busy.listen(at.port, "127.0.0.1", resume));
    try {
      const quiet = await add();
      expect(quiet).toMatchObject({ code: 0, err: "" });

      writeState(at, "tailnet.json", { port: at.port });
      at.tailscale.set({ serve: ours(at.port) });
      const status = await nf(at, ["serve", "status"]);
      expect(status.code).toBe(0);
      expect(status.err).toBe("");
      const write = await add();
      expect(write).toMatchObject({ code: 0, err: "" });
      expect(write.ms - quiet.ms).toBeLessThan(2_500);
      expect(at.tailscale.calls()).toEqual([]);
      expect(at.tailscale.serveConfig()).toEqual(ours(at.port));
      expect(existsSync(join(at.home, "serve", "tailnet.json"))).toBe(true);
    } finally {
      busy.closeAllConnections();
      await new Promise((resume) => busy.close(resume));
    }
    const freed = await nf(at, ["serve", "status"]);
    expect(freed.err).toContain("private access paused until the board starts again");
    expect(at.tailscale.serveConfig()).toEqual({ TCP: {}, Web: {} });
  });

  test("a silent process with no board record loses the entry", async () => {
    const at = await newHome();
    unlinkSync(join(at.home, "serve", "server.json"));
    writeState(at, "private.json", { host: TAILNET_HOST, port: at.port });
    writeState(at, "tailnet.json", { port: at.port });
    at.tailscale.set({ serve: ours(at.port) });
    const repo = tmp("nf-private-repo-");
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo });
    const inRepo = { ...at, home: repo };
    expect((await nf(inRepo, ["init", "--prefix", "PV"])).code).toBe(0);
    const silent = createServer(() => undefined);
    await new Promise<void>((resume) => silent.listen(at.port, "127.0.0.1", resume));
    try {
      const add = await nf(inRepo, [
        "task",
        "add",
        "--title",
        "T",
        "--goal",
        "g",
        "--acceptance",
        "a",
      ]);
      expect(add.code).toBe(0);
      expect(add.err).toContain("private access paused until the board starts again");
      expect(at.tailscale.serveConfig()).toEqual({ TCP: {}, Web: {} });
      expect(existsSync(join(at.home, "serve", "tailnet.json"))).toBe(false);
    } finally {
      silent.closeAllConnections();
      await new Promise((resume) => silent.close(resume));
    }
  });

  test("a board record from before this boot names nothing, whatever runs with its pid", async () => {
    const at = await newHome();
    writeState(at, "server.json", { port: at.port, pid: process.pid, version: "99.0.0" });
    const beforeBoot = new Date(Date.now() - uptime() * 1000 - 60_000);
    utimesSync(join(at.home, "serve", "server.json"), beforeBoot, beforeBoot);
    const silent = createServer(() => undefined);
    await new Promise<void>((resume) => silent.listen(at.port, "127.0.0.1", resume));
    try {
      const status = await nf(at, ["serve", "status"]);
      expect(status.code).toBe(0);
      expect(status.out).toStartWith(
        `nf serve: not running; port ${at.port} is in use by a process that does not answer\n`,
      );
      const background = await nf(at, ["serve", "--background"]);
      expect(background.code).toBe(1);
      expect(background.err).toContain(`port ${at.port} is already in use by another process`);
      const on = await nf(at, ["serve", "--private", "on"]);
      expect(on.code).toBe(0);
      expect(on.out).toContain("the board is not running, so nothing is published yet");
      expect(at.tailscale.calls().some((args) => args.includes("--bg"))).toBe(false);
      expect(JSON.stringify(at.tailscale.serveConfig())).not.toContain(`127.0.0.1:${at.port}`);
      expect(existsSync(join(at.home, "serve", "tailnet.json"))).toBe(false);
    } finally {
      silent.closeAllConnections();
      await new Promise((resume) => silent.close(resume));
    }
  });

  test("--private on with the board down says when it cannot remove a leftover entry", async () => {
    const at = await newHome();
    at.tailscale.set({ serve: ours(at.port), refusal: BUSY });
    const on = await nf(at, ["serve", "--private", "on"]);
    expect(on.code).toBe(0);
    expect(on.err).toContain(`could not remove the Tailscale entry on port ${at.port}`);
    expect(on.err).toContain(`remove it with 'tailscale serve --http=${at.port} off'`);
  });

  test("a rename is handled when the board starts and by nf serve stop", async () => {
    const at = await newHome();
    backgroundHomes.push(at.home);
    writeState(at, "private.json", { host: OLD_HOST, port: at.port });
    at.tailscale.set({ serve: underOldName(at.port) });
    expect((await nf(at, ["serve", "--background"])).code).toBe(0);
    await until(() => (privateRecord(at) as { host?: string } | null)?.host === TAILNET_HOST);
    expect(at.tailscale.serveConfig()).toEqual({
      TCP: ours(at.port).TCP,
      Web: { ...underOldName(at.port).Web, ...ours(at.port).Web },
    });
    expect((await call(at.port, "/", viaTailnet(at.port, OWNER_LOGIN))).status).toBe(200);
    expect((await nf(at, ["serve", "stop"])).code).toBe(0);
    expect(at.tailscale.serveConfig()).toEqual(inertOldName(at.port));

    writeState(at, "private.json", { host: OLD_HOST, port: at.port });
    at.tailscale.set({ serve: underOldName(at.port) });
    const stop = await nf(at, ["serve", "stop"]);
    expect(stop.err).toContain("private access paused until the board starts again");
    expect(at.tailscale.serveConfig()).toEqual(inertOldName(at.port));
  });
});
