import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

const NODE = process.env["NF_TEST_NODE"] ?? "node";
const BIN = join(import.meta.dir, "..", "bin", "nf.js");

setDefaultTimeout(120_000);

const homes: string[] = [];
const dirs: string[] = [];
const servers: Server[] = [];

interface Run {
  code: number;
  out: string;
  err: string;
}

interface Health {
  pid: number;
  background: boolean;
  nfHome: string;
}

const environment = (home: string): NodeJS.ProcessEnv => ({
  ...process.env,
  NF_HOME: home,
  NF_OFFLINE: "1",
  NF_T3_STATE: join(home, "absent.sqlite"),
  NF_PI_SESSIONS: join(home, "pi"),
  NF_PRICES: join(home, "absent-rates.json"),
  NF_T3_CLI: join(home, "absent-t3"),
});

/** Resolves once the command's pipes close, as a caller that captures its output waits for. */
function nf(home: string, cwd: string, args: readonly string[]): Promise<Run> {
  return new Promise((resume) => {
    const child = spawn(NODE, [BIN, ...args], {
      cwd,
      env: environment(home),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (out += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (err += chunk));
    child.on("close", (code) => resume({ code: code ?? -1, out, err }));
  });
}

const pause = (ms: number) => new Promise<void>((resume) => setTimeout(resume, ms));

async function until<T>(read: () => Promise<T | null>, ms = 30_000): Promise<T> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const value = await read();
    if (value !== null) return value;
    await pause(100);
  }
  throw new Error("timed out");
}

const health = (port: number): Promise<Health | null> =>
  fetch(`http://127.0.0.1:${port}/api/health`, { headers: { Connection: "close" } }).then(
    (response) => response.json() as Promise<Health>,
    () => null,
  );

const gone = (port: number): Promise<true | null> =>
  health(port).then((found) => (found === null ? true : null));

function listen(server: Server, port = 0): Promise<number> {
  servers.push(server);
  return new Promise((resume) =>
    server.listen(port, "127.0.0.1", () => resume((server.address() as { port: number }).port)),
  );
}

const close = (server: Server): Promise<void> =>
  new Promise((resume) => {
    server.closeAllConnections();
    server.close(() => resume());
  });

async function freePort(): Promise<number> {
  const server = createServer();
  const port = await listen(server);
  await close(server);
  return port;
}

function tmp(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  dirs.push(dir);
  return dir;
}

interface Home {
  readonly home: string;
  readonly cwd: string;
  readonly port: number;
}

/** A home with one project whose background board uses a free port, never the default one. */
async function newHome(config: string | null, holder?: Server): Promise<Home> {
  const home = tmp("nf-background-home-");
  const cwd = tmp("nf-background-repo-");
  const port = holder === undefined ? await freePort() : await listen(holder);
  homes.push(home);
  mkdirSync(join(home, "serve"));
  writeFileSync(
    join(home, "serve", "server.json"),
    JSON.stringify({ port, pid: 0, version: "99.0.0" }),
  );
  if (config !== null) writeFileSync(join(home, "config.yaml"), config);
  spawnSync("git", ["init", "-q", "-b", "main"], { cwd });
  expect((await nf(home, cwd, ["init", "--prefix", "BG"])).code).toBe(0);
  return { home, cwd, port };
}

const AUTO = "serve:\n  autoStart: true\n";

const addTask = (at: Home, title = "Invented") =>
  nf(at.home, at.cwd, ["task", "add", "--title", title, "--goal", "g", "--acceptance", "a"]);

const state = (at: Home, name: string): string => join(at.home, "serve", name);

afterEach(async () => {
  for (const server of servers.splice(0)) await close(server);
  for (const home of homes.splice(0)) {
    const { port } = JSON.parse(readFileSync(join(home, "serve", "server.json"), "utf8")) as {
      port: number;
    };
    await nf(home, home, ["serve", "stop"]);
    expect(await health(port)).toBeNull();
  }
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

describe("nf serve --background", () => {
  test("starts once, says where it runs, syncs telemetry and stops", async () => {
    const at = await newHome(null);
    mkdirSync(join(at.home, "pi"));
    const worktree = tmp("nf-background-worktree-");

    const started = await nf(at.home, worktree, ["serve", "--background", "--json"]);
    expect(started.err).toBe("");
    const server = JSON.parse(started.out) as { port: number; pid: number; reused: boolean };
    expect(server).toMatchObject({ port: at.port, reused: false });
    expect(await health(at.port)).toMatchObject({
      pid: server.pid,
      background: true,
      nfHome: at.home,
    });
    rmSync(worktree, { recursive: true });

    const again = await nf(at.home, at.cwd, ["serve", "--background", "--json"]);
    expect(JSON.parse(again.out)).toMatchObject({ pid: server.pid, reused: true });
    const plain = await nf(at.home, at.cwd, ["serve", "--port", String(at.port)]);
    expect(plain.out).toContain("already running at");
    const moved = await nf(at.home, at.cwd, ["serve", "--background", "--port", "1"]);
    expect(moved.code).toBe(1);
    expect(moved.err).toContain("nf serve stop");

    const status = await nf(at.home, at.cwd, ["serve", "status", "--json"]);
    expect(JSON.parse(status.out)).toMatchObject({
      running: true,
      url: `http://localhost:${at.port}/`,
      pid: server.pid,
      nfHome: at.home,
      background: true,
      stop: "nf serve stop",
      autoStart: false,
    });

    const lastRunAt = await until(async () => {
      const board = await fetch(`http://127.0.0.1:${at.port}/api/board`);
      return ((await board.json()) as { sync: { lastRunAt: string | null } }).sync.lastRunAt;
    });
    expect(lastRunAt).toMatch(/^\d{4}-/);

    const stopped = await nf(at.home, at.cwd, ["serve", "stop"]);
    expect(stopped.code).toBe(0);
    expect(await health(at.port)).toBeNull();
    const after = await nf(at.home, at.cwd, ["serve", "status"]);
    expect(after.out).toContain("not running");
    expect(readFileSync(state(at, "serve.log"), "utf8")).toContain("ended: stopped");
  });

  test("leaves when its home names another server", async () => {
    const at = await newHome(null);
    expect((await nf(at.home, at.cwd, ["serve", "--background"])).code).toBe(0);
    writeFileSync(
      state(at, "server.json"),
      JSON.stringify({ port: at.port, pid: 0, version: "99.0.0" }),
    );
    expect(await until(() => gone(at.port))).toBe(true);
  });

  test("never stops a server that runs in a terminal", async () => {
    const at = await newHome(AUTO);
    const terminal = spawn(NODE, [BIN, "serve", "--port", String(at.port)], {
      cwd: at.home,
      env: environment(at.home),
      stdio: "ignore",
    });
    try {
      const running = await until(() => health(at.port));
      expect(running).toMatchObject({ pid: terminal.pid, background: false });
      const refused = await nf(at.home, at.cwd, ["serve", "stop"]);
      expect(refused.code).toBe(1);
      expect(refused.err).toContain("runs in a terminal");
      expect(existsSync(state(at, "stopped"))).toBe(false);
      expect((await addTask(at)).err).toBe("");
      expect((await health(at.port))?.pid).toBe(terminal.pid as number);
    } finally {
      const ended = new Promise((resume) => terminal.once("exit", resume));
      terminal.kill();
      await ended;
    }
  });
});

describe("a coordinator's write", () => {
  test("starts one board even when two commands find it down", async () => {
    const at = await newHome(AUTO);
    expect((await nf(at.home, at.cwd, ["task", "list"])).err).toBe("");
    expect(await health(at.port)).toBeNull();

    const runs = await Promise.all([addTask(at, "One"), addTask(at, "Two")]);
    expect(runs.map((run) => run.code)).toEqual([0, 0]);
    for (const run of runs) expect(run.out).toMatch(/^BG-00[12] +todo +(One|Two)\n$/);
    expect(runs.filter((run) => run.err.includes("starting the live board"))).toHaveLength(1);

    const first = await until(() => health(at.port));
    expect(first.background).toBe(true);
    const later = await addTask(at, "Three");
    expect(later.err).toBe("");
    expect((await health(at.port))?.pid).toBe(first.pid);
    expect(readFileSync(state(at, "serve.log"), "utf8").match(/nf serve: /g)).toHaveLength(1);
  });

  test("leaves the board off after nf serve stop, until it is started again", async () => {
    const at = await newHome(AUTO);
    await addTask(at);
    await until(() => health(at.port));
    expect((await nf(at.home, at.cwd, ["serve", "stop"])).code).toBe(0);

    expect((await addTask(at)).err).toBe("");
    expect(existsSync(state(at, "starting"))).toBe(false);
    const status = await nf(at.home, at.cwd, ["serve", "status"]);
    expect(status.out).toContain("off (stopped with 'nf serve stop'");

    expect((await nf(at.home, at.cwd, ["serve", "--background"])).code).toBe(0);
    expect(existsSync(state(at, "stopped"))).toBe(false);
  });

  test.each([
    ["NF_HOME is set and the config says nothing", null],
    ["serve.autoStart is false", "serve:\n  autoStart: false\n"],
    ["the config is invalid", "serve:\n  autoStart: later\n"],
  ])("starts nothing when %s", async (_name, config) => {
    const at = await newHome(config);
    expect(await addTask(at)).toMatchObject({ code: 0, err: "" });
    expect(existsSync(state(at, "starting"))).toBe(false);
    expect(existsSync(state(at, "serve.log"))).toBe(false);
    rmSync(join(at.home, "config.yaml"), { force: true });
  });

  test("says once that a start failed, not on every command", async () => {
    const at = await newHome(AUTO);
    writeFileSync(state(at, "starting"), "");
    expect((await addTask(at)).err).toBe("");
    const past = new Date(Date.now() - 60 * 60_000);
    utimesSync(state(at, "starting"), past, past);
    expect((await addTask(at)).err).toContain("did not start last time");
    await until(() => health(at.port));
  });

  test("is quiet when something else holds the port, and --background says what", async () => {
    let body = "not nf";
    const at = await newHome(
      AUTO,
      createServer((_request, response) => response.end(body)),
    );
    const background = () => nf(at.home, at.cwd, ["serve", "--background"]);
    expect(await addTask(at)).toMatchObject({ code: 0, err: "" });
    const program = await background();
    expect(program.code).toBe(1);
    expect(program.err).toContain(`port ${at.port} is already in use by another process`);

    const other = tmp("nf-background-other-");
    body = JSON.stringify({ app: "nf", version: "0.0.1", nfHome: other, background: true });
    expect(await addTask(at)).toMatchObject({ code: 0, err: "" });
    const foreign = await background();
    expect(foreign.code).toBe(1);
    expect(foreign.err).toContain(`with NF_HOME ${other}`);
    expect((await nf(at.home, at.cwd, ["serve", "status"])).out).toContain(`serves NF_HOME`);
    expect(existsSync(state(at, "starting"))).toBe(false);
    await Promise.all(servers.splice(0).map(close));
  });
});
