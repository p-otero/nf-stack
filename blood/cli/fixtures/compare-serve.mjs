/**
 * What `nf serve` does with the machine around it, in the TypeScript CLI and in the Blood one: a port
 * that something else holds, servers that never leave, unfinished starts, every state of Tailscale, the
 * files a terminal server answers with and a store that another process has locked.
 *
 *   node --no-warnings blood/cli/fixtures/compare-serve.mjs <nf executable> [--only <text>] [--show]
 *
 * Every server has a temporary home and a port of its own, and Tailscale is always a fake.
 */
import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { createServer as createHttp, request } from "node:http";
import { connect, createServer } from "node:net";
import { networkInterfaces } from "node:os";
import { basename, join, resolve } from "node:path";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { parseArgs } from "node:util";
import { fakeTailscale, statusJson } from "../../../packages/cli/test/fake-tailscale.ts";
import { buildFake, buildFakeGh } from "../../board/fixtures/data-home.mjs";
import { oddState } from "../../sources/fixtures/odd-t3.mjs";
import { inCheckout, openTwins } from "./twins.mjs";

const sharp = createRequire(resolve(import.meta.dirname, "../../../packages/core/package.json"))("sharp");
const { values: flags, positionals } = parseArgs({ allowPositionals: true, options: { only: { type: "string" }, show: { type: "boolean" } } });
const exe = resolve(positionals[0] ?? "");
if (!inCheckout(exe)) throw new Error("usage: compare-serve.mjs <nf executable inside the checkout>");
const { SIDES, twins, same, equal, settled, results, close, report } = openTwins(exe);

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(check, what) {
  for (let i = 0; i < 200; i += 1) {
    if (await check()) return;
    await wait(100);
  }
  throw new Error(`never came: ${what}`);
}

const state = (at, name) => join(at.home, "serve", name);
const ownPort = (at, { config = "serve:\n  autoStart: true\nsync:\n  intervalMinutes: 0\n", pid = 0, version = "99.0.0" } = {}) => {
  mkdirSync(join(at.home, "serve"), { recursive: true });
  writeFileSync(state(at, "server.json"), JSON.stringify({ port: at.port, pid, version }));
  writeFileSync(join(at.home, "config.yaml"), config);
};
const answers = (at) => fetch(`http://127.0.0.1:${at.port}/api/health`, { headers: { Connection: "close" } }).then((answer) => answer.json(), () => null);
const get = (at, path, headers = {}) =>
  new Promise((done, failed) => {
    request({ host: "127.0.0.1", port: at.port, path, headers, agent: false }, (answer) => {
      const parts = [];
      answer.on("data", (part) => parts.push(part)).on("end", () => {
        const { "content-type": type, "content-length": length, "accept-ranges": ranges } = answer.headers;
        const body = Buffer.concat(parts).toString("latin1");
        done(`${answer.statusCode} ${type} ${ranges} ${path.startsWith("/api/board") ? "" : `${length} ${body}`}`);
      });
    }).on("error", failed).end();
  });

/** Only what it carries: the folders of the two sides differ in length. */
const body = async (at, path) => {
  const from = performance.now();
  const answer = await fetch(`http://127.0.0.1:${at.port}${path}`);
  const text = `${answer.status} ${await answer.text()}`;
  if (flags.show) console.log(`${at.side} ${path}: ${Math.round(performance.now() - from)} ms, ${text.match(/"[a-zA-Z]*[tT]runcated":true/g) ?? "whole"}`);
  return text;
};

const terminals = [];
/** A server in a terminal, with what it printed; `end` closes it. */
async function terminal(at, args = []) {
  const [command, ...before] = SIDES[at.side];
  const child = spawn(command, [...before, "serve", "--port", String(at.port), ...args], { cwd: at.cwd, env: at.env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  terminals.push(child);
  const said = { out: "", err: "" };
  child.stdout.setEncoding("utf8").on("data", (text) => (said.out += text));
  child.stderr.setEncoding("utf8").on("data", (text) => (said.err += text));
  await until(() => said.out.endsWith("\n"), `the terminal server of ${at.side}: ${said.err}`);
  return {
    said,
    end: () => new Promise((done) => {
      child.once("exit", done);
      child.kill();
    }),
  };
}

const reaches = (host, port) =>
  new Promise((done) => {
    const socket = connect({ host, port, timeout: 2_000 }, () => done(true));
    for (const event of ["error", "timeout"]) socket.on(event, () => done(false));
    socket.on("connect", () => socket.destroy());
  });

/** Something else on each side's port, while `run` lasts. */
async function held(both, listen, run) {
  const servers = await Promise.all(both.map((at) => new Promise((done) => {
    const server = listen(at);
    server.sockets = new Set();
    server.on("connection", (socket) => {
      server.sockets.add(socket.on("error", () => undefined));
    });
    server.listen(at.port, "127.0.0.1", () => done(server));
  })));
  try {
    await run();
  } finally {
    for (const server of servers) {
      for (const socket of server.sockets) socket.destroy();
      server.close();
    }
  }
}
const says = (status, body) => (at) => createHttp((_ask, answer) => answer.writeHead(status, { "Content-Type": "application/json" }).end(typeof body === "function" ? JSON.stringify(body(at)) : body));
const nfAt = (more) => (at) => ({ app: "nf", version: "0.7.1", nfHome: at.home, background: true, pid: 4, ...more });

const HOLDERS = {
  "another program": says(200, "hello"),
  "an answer that is too long": says(200, (at) => ({ ...nfAt({})(at), padding: "x".repeat(2_000_000) })),
  "health with an error status": says(500, nfAt({})),
  "an nf that names no pid": says(200, (at) => ({ app: "nf", version: "0.5.0", nfHome: at.home })),
  "an nf of another home": says(200, nfAt({ nfHome: "Q:\\elsewhere" })),
  "an nf in a terminal": says(200, nfAt({ background: false })),
};

const RECORDS = {
  "of a live process": { pid: process.pid },
  "of a process nobody may signal": { pid: 4 },
  "of a process that is gone": { pid: 999_999 },
  "from before the boot": { pid: process.pid, old: true },
};

const TAILNET = "nfbox.example-tailnet.ts.net";
const web = (port, proxy, host = TAILNET) => ({ TCP: { [port]: { HTTP: true } }, Web: { [`${host}:${port}`]: { Handlers: { "/": { Proxy: proxy } } } } });
const own = (port) => `http://127.0.0.1:${port}`;
const user = (change) => JSON.stringify({ ...JSON.parse(statusJson()), ...change });
const TAILSCALES = {
  "is ready": () => ({}),
  "is not running": () => ({ daemon: "down" }),
  "is stopped": () => ({ status: statusJson("Stopped") }),
  "needs a login": () => ({ status: statusJson("NeedsLogin") }),
  "needs an approval": () => ({ status: statusJson("NeedsMachineAuth") }),
  "is starting": () => ({ status: statusJson("Starting") }),
  "is on a tagged machine": () => ({ status: statusJson("Running", ["tag:server"]) }),
  "has no names": () => ({ status: user({ CurrentTailnet: { MagicDNSEnabled: false } }) }),
  "knows no owner": () => ({ status: user({ User: {} }) }),
  "answers no JSON": () => ({ status: "a text" }),
  "publishes the board already": (port) => ({ serve: web(port, own(port)) }),
  "publishes another program": (port) => ({ serve: web(port, "http://127.0.0.1:1") }),
  "publishes on another path": (port) => ({ serve: { TCP: { [port]: { HTTP: true } }, Web: { [`${TAILNET}:${port}`]: { Handlers: { "/": { Proxy: own(port) }, "/x": { Text: "x" } } } } } }),
  "publishes with TLS": (port) => ({ serve: { TCP: { [port]: { HTTPS: true } }, Web: web(port, own(port)).Web } }),
  "publishes to the internet": (port) => ({ serve: { ...web(port, own(port)), AllowFunnel: { [`${TAILNET}:${port}`]: true } } }),
  "publishes under an old name": (port) => ({ serve: web(port, own(port), "old.example-tailnet.ts.net") }),
  "keeps a name without a port": (port) => ({ serve: { Web: web(port, "http://127.0.0.1:1").Web } }),
  "publishes from a terminal": (port) => ({ serve: { Foreground: { one: web(port, own(port)) } } }),
  "publishes from a terminal to the internet": (port) => ({ serve: { Foreground: { one: { ...web(port, own(port)), AllowFunnel: { [`${TAILNET}:${port}`]: true } } } } }),
  "refuses the change": () => ({ refusal: "Access denied: serve config denied\nUse 'sudo tailscale serve'" }),
  "fails for another reason": () => ({ refusal: "error: the disk is full\nsecond line" }),
};
const withTailscale = (both) => {
  for (const at of both) {
    at.tailscale = fakeTailscale();
    Object.assign(at.env, at.tailscale.env);
  }
};
const asked = (at) => `${JSON.stringify(at.tailscale.calls())}\n${JSON.stringify(at.tailscale.serveConfig())}\n${["private.json", "tailnet.json"].map((name) => (existsSync(state(at, name)) ? readFileSync(state(at, name), "utf8") : "none")).join("\n")}`;

const TASK = ["task", "add", "--title", "T", "--goal", "g", "--acceptance", "a"];
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

/** Pictures of every kind a thumbnail is made from, and more of them than a page may carry. */
async function drawPictures() {
  const scene = (width, height, background = "#204080") =>
    sharp({ create: { width, height, channels: 4, background } }).composite([
      { input: { create: { width: Math.ceil(width / 3), height: Math.ceil(height / 4), channels: 4, background: "#e06020" } }, left: 0, top: 0 },
      { input: { create: { width: Math.ceil(width / 5), height: Math.ceil(height / 5), channels: 4, background: "#40c040" } }, left: Math.floor(width / 2), top: Math.floor(height / 2) },
    ]);
  const pictures = new Map();
  pictures.set("wide.png", await scene(800, 401).png().toBuffer());
  pictures.set("tall.png", await scene(500, 1700).png().toBuffer());
  pictures.set("small.png", await scene(31, 17).png().toBuffer());
  pictures.set("clear.png", await scene(640, 480, "#00000000").png().toBuffer());
  pictures.set("half.png", await scene(640, 480, "#ffffff80").png().toBuffer());
  pictures.set("palette.png", await scene(640, 480).png({ palette: true }).toBuffer());
  pictures.set("gray.png", await scene(640, 480).grayscale().png().toBuffer());
  pictures.set("plain.webp", await scene(700, 300).webp({ quality: 95 }).toBuffer());
  pictures.set("exact.webp", await scene(700, 300).webp({ lossless: true }).toBuffer());
  pictures.set("still.gif", await scene(700, 300).gif().toBuffer());
  const frames = Buffer.concat(await Promise.all(["#d02020", "#2020d0"].map((color) => sharp({ create: { width: 400, height: 200, channels: 4, background: color } }).raw().toBuffer())));
  pictures.set("moving.gif", await sharp(frames, { raw: { width: 400, height: 400, channels: 4, pageHeight: 200 } }).gif({ loop: 0, delay: [100, 100] }).toBuffer());
  pictures.set("moving.webp", await sharp(frames, { raw: { width: 400, height: 400, channels: 4, pageHeight: 200 } }).webp({ loop: 0, delay: [100, 100], lossless: true }).toBuffer());
  for (let orientation = 1; orientation <= 8; orientation += 1) pictures.set(`turned-${orientation}.jpg`, await scene(600, 250).jpeg({ quality: 95 }).withMetadata({ orientation }).toBuffer());
  pictures.set("narrow-turned.jpg", await scene(200, 900).jpeg({ quality: 95 }).withMetadata({ orientation: 6 }).toBuffer());
  pictures.set("progressive.jpg", await scene(600, 250).jpeg({ quality: 95, progressive: true }).toBuffer());
  pictures.set("text.png", Buffer.from("not a picture"));
  pictures.set("drawing.svg", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>'));
  const noise = await sharp({ create: { width: 320, height: 4_000, channels: 3, background: "#808080", noise: { type: "gaussian", mean: 128, sigma: 90 } } }).png().toBuffer();
  for (let index = 10; index < 26; index += 1) pictures.set(`noise-${index}.png`, noise);
  pictures.set("last.png", await scene(400, 300).png().toBuffer());
  return pictures;
}

/** Puts the `git` that writes down what it is asked first in the path, and has it do every read. */
function useFakeGit(at) {
  const bin = join(at.root, "bin");
  mkdirSync(bin);
  buildFake(join(bin, "git.exe"), join(import.meta.dirname, "fake-git.cs"));
  const [path] = Object.keys(at.env).filter((name) => name.toUpperCase() === "PATH");
  const [real] = execFileSync("where", ["git"], { encoding: "utf8" }).split(/\r?\n/);
  Object.assign(at.env, { [path]: `${bin};${at.env[path]}`, NF_REAL_GIT: real, NF_GIT: "installed", NF_FAKE_GIT_LOG: join(at.root, "git-log") });
}
/** The commands; the port leaves out the diffs of a worktree that its status says are empty. */
const askedOfGit = (at) => [...new Set(settled(readFileSync(at.env.NF_FAKE_GIT_LOG, "utf8"), at).split("\n"))].toSorted().join("\n");

/** A repository with one more of each thing than a git read answers. */
function crowdedRepository(at) {
  const lines = [];
  let clock = 1_790_000_000;
  const mark = (ref, from, text, files = []) => {
    clock += 60;
    lines.push(`commit ${ref}`, `author Ana <ana@example.test> ${clock} +0200`, `committer Test <test@example.test> ${clock} +0200`, `data ${text.length}`, text);
    if (from !== null) lines.push(`from ${from}`);
    lines.push(...files.map((file) => `M ${file}`), "");
  };
  lines.push("blob", "mark :1", "data 6", "a.txt\n");
  mark("refs/heads/main", null, "First", ["100644 :1 a.txt", "100644 :1 kept.txt"]);
  mark("refs/heads/main", null, "A link now", ["120000 :1 a.txt"]);
  mark("refs/heads/long", "refs/heads/main", "Long 0");
  for (let n = 1; n < 305; n += 1) mark("refs/heads/long", null, `Long ${n}`);
  for (let n = 0; n < 205; n += 1) mark(`refs/heads/side-${n}`, "refs/heads/main", `Side ${n}`);
  mark("refs/heads/wide", "refs/heads/main", "Wide", Array.from({ length: 45_000 }, (_, n) => `100644 :1 wide/${n % 100}/${"x".repeat(90)}-${n}.txt`));
  execFileSync("git", ["fast-import", "--quiet"], { cwd: at.cwd, input: `${lines.join("\n")}\n` });
  execFileSync("git", ["-c", "core.symlinks=false", "reset", "-q", "--hard", "main"], { cwd: at.cwd });
  mkdirSync(join(at.cwd, "loose"));
  for (let n = 0; n < 2_003; n += 1) writeFileSync(join(at.cwd, "loose", `${String(n).padStart(4, "0")}.txt`), "a\n".repeat(n % 7));
  for (const path of ["one/two/three/four", "one/two/three/four/five", "vendor/lib", ".hidden/lib"]) {
    mkdirSync(join(at.cwd, path), { recursive: true });
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: join(at.cwd, path) });
  }
}

/** Presses Ctrl+C in the console of `pid`, which is not this one. */
const PRESS_CTRL_C = `
$console = Add-Type -PassThru -Name Console -Namespace Fixture -MemberDefinition '
[DllImport("kernel32.dll")] public static extern bool FreeConsole();
[DllImport("kernel32.dll")] public static extern bool AttachConsole(uint pid);
[DllImport("kernel32.dll")] public static extern bool SetConsoleCtrlHandler(IntPtr handler, bool add);
[DllImport("kernel32.dll")] public static extern bool GenerateConsoleCtrlEvent(uint kind, uint group);'
# A process that ignores Ctrl+C passes it on to what it starts.
$null = $console::SetConsoleCtrlHandler([IntPtr]::Zero, $false)
$server = Start-Process -FilePath $env:SERVER -ArgumentList $env:SERVER_ARGS -WorkingDirectory $env:SERVER_CWD -WindowStyle Hidden -RedirectStandardOutput $env:SERVER_OUT -RedirectStandardError $env:SERVER_ERR -PassThru
$null = $server.Handle
while (-not (Test-Path $env:READY)) { Start-Sleep -Milliseconds 50 }
$null = $console::FreeConsole(); $null = $console::AttachConsole($server.Id); $null = $console::SetConsoleCtrlHandler([IntPtr]::Zero, $true)
$null = $console::GenerateConsoleCtrlEvent(0, 0)
$left = $server.WaitForExit(20000)
[IO.File]::WriteAllText($env:ENDED, "left $left with $($server.ExitCode)")
if (-not $left) { $server.Kill() }`;

const SCENARIOS = {
  ...(process.platform === "win32" && {
    "Ctrl+C in the terminal": async (both) => {
      withTailscale(both);
      for (const at of both) ownPort(at);
      await same("Ctrl+C: private access", both, ["serve", "--private", "on"]);
      await Promise.all(both.map(async (at) => {
        const [command, ...before] = SIDES[at.side];
        const file = (name) => join(at.root, name);
        const quoted = [...before, "serve", "--port", String(at.port)].map((word) => `"${word}"`).join(" ");
        const env = { ...at.env, SERVER: command, SERVER_ARGS: quoted, SERVER_CWD: at.cwd, SERVER_OUT: file("out"), SERVER_ERR: file("err"), READY: file("ready"), ENDED: file("ended") };
        const pressing = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", PRESS_CTRL_C], { env, stdio: "ignore", windowsHide: true });
        const over = new Promise((done) => pressing.once("exit", done));
        await until(async () => Object.keys(at.tailscale.serveConfig()).length > 0 && (await answers(at)) !== null, "the published board");
        writeFileSync(file("ready"), "");
        await over;
      }));
      const read = (at) => ["ended", "out", "err"].map((name) => readFileSync(join(at.root, name), "utf8")).join("\n");
      equal("Ctrl+C: how it ends and what it says", both, both.map(read));
      equal("Ctrl+C: the entry it takes away", both, both.map(asked));
    },
  }),
  "a repository past every limit": async (both) => {
    for (const at of both) crowdedRepository(at);
    await same("limits: init", both, ["init", "--prefix", "BX"]);
    await same("limits: task", both, TASK);
    await same("limits: attempt", both, ["attempt", "start", "BX-001", "--kind", "implementation", "--mechanism", "delegate_task", "--provider", "pi", "--model", "small/model", "--branch", "long"]);
    const servers = await Promise.all(both.map((at) => terminal(at)));
    const git = (route, query = "") => `/api/git/${route}?project=BX&repo=.${query}`;
    const asked = {
      "repositories": "/api/git/repos?project=BX", "branches": git("branches"), "a full page": git("log", "&branch=long&limit=300"), "the page after": git("log", "&branch=long&limit=300&cursor=300"),
      "a type that changed": git("commit", "&sha=main"), "a tree of 4 MiB": git("commit", "&sha=wide"), "301 commits apart": git("compare", "&base=main&head=long"),
      "2,003 new files": git("worktree"), "the branch of a task": "/api/tasks/BX-001/branch",
    };
    for (const [name, path] of Object.entries(asked)) equal(`limits: ${name}`, both, await Promise.all(both.map((at) => body(at, path))));
    await Promise.all(servers.map(({ end }) => end()));
  },
  "what git is asked": async (both) => {
    await Promise.all(both.map(crowdedRepository));
    await same("git: init", both, ["init", "--prefix", "BX"]);
    await same("git: task", both, TASK);
    await same("git: attempt", both, ["attempt", "start", "BX-001", "--kind", "implementation", "--mechanism", "delegate_task", "--provider", "pi", "--model", "small/model", "--branch", "long"]);
    for (const at of both) {
      useFakeGit(at);
      Object.assign(at.env, { GIT_DIR: join(at.root, "nowhere"), GIT_WORK_TREE: at.root, GIT_INDEX_FILE: join(at.root, "no-index"), PAGER: "less", LC_ALL: "es_ES.UTF-8" });
    }
    const git = (route, query = "") => `/api/git/${route}?project=BX&repo=.${query}`;
    const ask = async (name, env, paths) => {
      for (const at of both) {
        Object.assign(at.env, env);
        rmSync(at.env.NF_FAKE_GIT_LOG, { force: true });
      }
      const servers = await Promise.all(both.map((at) => terminal(at)));
      for (const path of paths) equal(`git: ${name}, ${path}`, both, await Promise.all(both.map((at) => body(at, path))));
      await Promise.all(servers.map(({ end }) => end()));
      const [ts, blood] = both.map(askedOfGit);
      const needless = (line) => / diff (--cached )?--no-color [^|]*--dst-prefix=b\/ (--(name-status|numstat|raw|patch)[^|]*)?\|/.test(line) && !line.includes("--no-index") && !blood.split("\n").includes(line);
      equal(`git: ${name}, the commands`, both, [ts.split("\n").filter((line) => !needless(line)).join("\n"), blood]);
    };
    await ask("each read", {}, ["/api/git/repos?project=BX", git("worktrees"), git("branches"), git("log", "&all=1"), git("log", "&branch=long&limit=3"), git("commit", "&sha=main"), git("compare", "&base=main&head=long"), git("worktree"), "/api/tasks/BX-001/branch"]);
    await ask("one that takes a minute", { NF_FAKE_GIT_WORD: "log", NF_FAKE_GIT_WAIT: "60000" }, [git("log")]);
    await ask("one that says 80 MiB", { NF_FAKE_GIT_WORD: "worktree", NF_FAKE_GIT_WAIT: "", NF_FAKE_GIT_MB: "80" }, [git("worktrees")]);
  },
  "a workspace of 5,000 folders": async (both) => {
    for (const at of both) {
      for (let n = 0; n < 5_003; n += 1) mkdirSync(join(at.cwd, `f${String(n).padStart(4, "0")}`));
      for (const name of ["aa-first", "f4998", "f4999", "zz-last"]) {
        mkdirSync(join(at.cwd, name), { recursive: true });
        execFileSync("git", ["init", "-q", "-b", "main"], { cwd: join(at.cwd, name) });
      }
    }
    await same("folders: init", both, ["init", "--prefix", "BX"]);
    const servers = await Promise.all(both.map((at) => terminal(at)));
    equal("folders: repositories", both, await Promise.all(both.map((at) => body(at, "/api/git/repos?project=BX"))));
    await Promise.all(servers.map(({ end }) => end()));
  },
  "a server in a terminal": async (both) => {
    await same("terminal: init", both, ["init", "--prefix", "BX"]);
    for (const at of both) writeFileSync(join(at.home, "config.yaml"), "sync:\n  intervalMinutes: 0\n");
    const servers = await Promise.all(both.map((at) => terminal(at)));
    equal("terminal: what it says", both, servers.map(({ said }) => `${said.out}\n${said.err}`));
    equal("terminal: it leaves no record", both, both.map((at) => String(existsSync(state(at, "server.json")))));
    const outside = Object.values(networkInterfaces()).flat().find((one) => one.family === "IPv4" && !one.internal)?.address ?? "127.0.0.2";
    equal("terminal: only loopback IPv4 reaches it", both, await Promise.all(both.map(async (at) => JSON.stringify([await reaches("127.0.0.1", at.port), await reaches("::1", at.port), await reaches(outside, at.port)]))));
    for (const at of both) ownPort(at, { config: "sync:\n  intervalMinutes: never\n" });
    equal("terminal: the configuration is read once", both, await Promise.all(both.map((at) => get(at, "/api/board"))));
    for (const at of both) ownPort(at);
    await same("terminal: status", both, ["serve", "status"]);
    await same("terminal: status, JSON", both, ["serve", "status", "--json"]);
    await same("terminal: in the background", both, ["serve", "--background"]);
    await same("terminal: stop", both, ["serve", "stop"], { code: 1, look: (at) => String(existsSync(state(at, "stopped"))) });
    await same("terminal: another one", both, (at) => ["serve", "--port", String(at.port), "--json"]);
    await Promise.all(servers.map(({ end }) => end()));
    const again = await Promise.all(both.map((at) => terminal(at, ["--json"])));
    equal("terminal: what it says, JSON", both, again.map(({ said }) => `${said.out}\n${said.err}`));
    await Promise.all(again.map(({ end }) => end()));
  },
  "a background server's process": async (both) => {
    await same("process: init", both, ["init", "--prefix", "BX"]);
    for (const at of both) {
      ownPort(at);
      useFakeGit(at);
    }
    await same("process: background", both, ["serve", "--background"]);
    const lines = both.map((at) => {
      const { pid } = JSON.parse(readFileSync(state(at, "server.json"), "utf8"));
      const found = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine`], { encoding: "utf8", windowsHide: true });
      return found.slice(found.indexOf("serve")).replace(/(?<==)[0-9a-f]{64}\b/, "STAMP");
    });
    equal("process: its command line", both, lines);
    for (const at of both) rmSync(at.env.NF_FAKE_GIT_LOG, { force: true });
    equal("process: its repositories", both, await Promise.all(both.map((at) => body(at, "/api/git/repos?project=BX"))));
    equal("process: git gets no window", both, both.map((at) => `${askedOfGit(at).includes("WINDOW") ? "A WINDOW\n" : ""}${askedOfGit(at)}`));
    await same("process: stop", both, ["serve", "stop"]);
  },
  "a silent port": async (both) => {
    await held(both, () => createServer(), async () => {
      for (const [name, { pid, old }] of Object.entries(RECORDS)) {
        for (const at of both) {
          ownPort(at, { pid });
          if (old) utimesSync(state(at, "server.json"), 1, 1);
        }
        await same(`silent: status with a record ${name}`, both, ["serve", "status"]);
        await same(`silent: background with a record ${name}`, both, ["serve", "--background", "--json"], { code: null });
      }
      await same("silent: a write", both, TASK, { code: null });
    });
  },
  "a server that does not stop": async (both) => {
    for (const at of both) ownPort(at, { pid: 4, version: "0.7.1" });
    await held(both, says(200, nfAt({})), () => same("stuck: stop", both, ["serve", "stop"], { code: 1 }));
  },
  "an older server that does not leave": async (both) => {
    for (const at of both) ownPort(at, { pid: 4, version: "0.1.0" });
    await held(both, says(200, nfAt({ version: "0.1.0" })), () => same("stuck: background over an older one", both, ["serve", "--background"], { code: 1, loose: (text) => text.replace(/\d{4}-[\d-]+T[\d:.]+Z/g, "NOW") }));
  },
  "unfinished starts": async (both) => {
    await same("starting: init", both, ["init", "--prefix", "BX"]);
    for (const at of both) {
      ownPort(at);
      writeFileSync(state(at, "starting"), "");
    }
    await same("starting: a write while another start goes on", both, TASK);
    await wait(1_500);
    equal("starting: it started nothing", both, await Promise.all(both.map(async (at) => JSON.stringify(await answers(at)))));
    const past = Date.now() / 1000 - 180;
    for (const at of both) utimesSync(state(at, "starting"), past, past);
    await same("starting: a write after one that never finished", both, TASK);
    await Promise.all(both.map((at) => until(() => answers(at), `the board of ${at.side}`)));
    equal("starting: the mark is gone", both, both.map((at) => String(existsSync(state(at, "starting")))));
    await same("starting: stop", both, ["serve", "stop"]);
    await same("starting: why it stays off", both, ["serve", "status"]);
    for (const at of both) writeFileSync(state(at, "starting"), "");
    await same("starting: a person does not wait for the other start", both, ["serve", "--background"]);
    await same("starting: stop again", both, ["serve", "stop"]);
  },
  "private access without a board": async (both) => {
    withTailscale(both);
    for (const at of both) ownPort(at);
    await same("private: status while off", both, ["serve", "--private", "status", "--json"], { look: asked });
    await same("private: off while off", both, ["serve", "--private", "off", "--json"], { look: asked });
    for (const [name, make] of Object.entries(TAILSCALES)) {
      const put = () => both.forEach((at) => at.tailscale.set(make(at.port)));
      put();
      await same(`private: on when Tailscale ${name}`, both, ["serve", "--private", "on"], { code: null, look: asked });
      put();
      await same(`private: status when Tailscale ${name}`, both, ["serve", "--private", "status"], { code: null, look: asked });
      for (const at of both) if (existsSync(state(at, "private.json"))) writeFileSync(state(at, "tailnet.json"), JSON.stringify({ port: at.port }));
      put();
      await same(`private: off when Tailscale ${name}`, both, ["serve", "--private", "off"], { code: null, look: asked });
    }
  },
  "private access with a board": async (both) => {
    withTailscale(both);
    for (const at of both) ownPort(at);
    await same("private board: background", both, ["serve", "--background"]);
    await same("private board: on", both, ["serve", "--private", "on"], { look: asked });
    await same("private board: status", both, ["serve", "--private", "status"]);
    await same("private board: status, JSON", both, ["serve", "--private", "status", "--json"]);
    await same("private board: on again", both, ["serve", "--private", "on", "--json"], { look: asked });
    await same("private board: off", both, ["serve", "--private", "off", "--json"], { look: asked });
    for (const at of both) at.tailscale.set(TAILSCALES["refuses the change"]());
    await same("private board: refused", both, ["serve", "--private", "on"], { code: 1, look: asked });
    await same("private board: stop", both, ["serve", "stop"]);
  },
  "attachments of every kind": async (both) => {
    await same("files: init", both, ["init", "--prefix", "BX"]);
    await same("files: task", both, TASK);
    await same("files: attempt", both, ["attempt", "start", "BX-001", "--kind", "implementation", "--mechanism", "delegate_task", "--provider", "pi", "--model", "small/model"]);
    for (const at of both) writeFileSync(join(at.cwd, "one.png"), PNG);
    await same("files: attach", both, ["attempt", "attach", "BX-001-A1", "--file", "one.png", "--kind", "screenshot", "--theme", "light", "--name", "one"]);
    const names = ["a.png", "a.jpg", "a.JPEG", "a.webp", "a.gif", "a.webm", "a.mp4", "a.mov", "a.mkv", "a.svg", "a.html", "a.txt", "a", "a.tar.png"];
    const more = { upper: (tree) => join(tree, "a.png").toUpperCase(), dots: (tree) => `${tree}\\x\\..\\a.png`, linked: (tree) => join(tree, "linked/secret.png"), beside: (tree) => `${tree}-beside.png`, folder: (tree) => tree, absent: (tree) => join(tree, "absent.png") };
    for (const at of both) {
      const tree = join(at.home, "artifacts");
      const outside = join(at.root, "outside");
      mkdirSync(outside);
      writeFileSync(join(outside, "secret.png"), "outside");
      symlinkSync(outside, join(tree, "linked"), "junction");
      writeFileSync(`${tree}-beside.png`, "beside");
      const db = new DatabaseSync(join(at.home, "nf.db"));
      const put = (id, path) => db.prepare("INSERT INTO attempt_attachments SELECT ?, machine_id, attempt_id, 'file', NULL, name, ?, bytes, sha256, created_at FROM attempt_attachments WHERE kind = 'screenshot'").run(id, path);
      names.forEach((name, index) => {
        writeFileSync(join(tree, name), `bytes of ${name}`);
        put(`N${index}`, join(tree, name));
      });
      for (const [id, path] of Object.entries(more)) put(id, path(tree));
      db.close();
    }
    const servers = await Promise.all(both.map((at) => terminal(at)));
    for (const [index, name] of names.entries()) equal(`files: ${name}`, both, await Promise.all(both.map((at) => get(at, `/artifacts/N${index}`))));
    for (const id of Object.keys(more)) equal(`files: a path that is ${id}`, both, await Promise.all(both.map((at) => get(at, `/artifacts/${id}`))));
    equal("files: part of one", both, await Promise.all(both.map((at) => get(at, "/artifacts/N0", { Range: "bytes=0-3" }))));
    await Promise.all(servers.map(({ end }) => end()));
  },
  "a board of rare rows": async ([ts, blood]) => {
    const both = [ts, blood];
    await same("rare: init", both, ["init", "--prefix", "BX"]);
    const file = oddState(join(ts.root, "t3.sqlite"), { seed: 7, strange: 0, rows: 400 });
    for (const at of both) at.env.NF_T3_STATE = file;
    const t3 = new DatabaseSync(file);
    const now = new Date();
    const ago = (minutes) => new Date(now - minutes * 60_000).toISOString();
    for (const [thread, minutes] of [[1, 1], [2, 30], [3, 90], [4, 500]]) {
      t3.prepare("UPDATE orchestration_v2_projection_runs SET status = 'running', requested_at = ?, completed_at = NULL WHERE thread_id = ?").run(ago(minutes), `thread-${thread}`);
      t3.prepare("UPDATE orchestration_v2_projection_turn_items SET updated_at = ? WHERE thread_id = ?").run(ago(minutes), `thread-${thread}`);
      t3.prepare("UPDATE orchestration_v2_projection_threads SET deleted_at = NULL, archived_at = NULL WHERE thread_id = ?").run(`thread-${thread}`);
    }
    t3.prepare("UPDATE orchestration_v2_projection_threads SET title = NULL WHERE thread_id IN ('thread-21', 'thread-22')").run();
    t3.close();

    const db = new DatabaseSync(join(ts.home, "nf.db"));
    const { id: project, machine_id: machine } = db.prepare("SELECT id, machine_id FROM projects").get();
    db.prepare("UPDATE projects SET coordinator_environment_id = 'env-main'").run();
    const insert = (table, row) => db.prepare(`INSERT INTO ${table} (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map(() => "?").join(", ")})`).run(...Object.values(row));
    const id = (kind, n) => `${kind}${String(n).padStart(24, "0")}`;
    const task = (n, more) => insert("tasks", { id: id("TK", n), machine_id: machine, project_id: project, seq: n, key: `BX-${String(n).padStart(3, "0")}`, title: `Task ${n}`, goal: `Goal ${n}`, created_at: ago(9_000), updated_at: ago(60 + n), ...more });
    const attempts = [
      { model: null, provider_instance_id: null, executed_model: "seen/model", options: '{"deep":{"a":1},"effort":"high","b":2}' },
      { model: "small/model", executed_model: "other/model", options: '{"thinking":true}', environment_id: "env-own" },
      { model: null, provider_instance_id: null, options: "[1,2]", thread_link: "t3-thread://env-link/thread-3" },
      { fallbacks: JSON.stringify([{ agent: { provider: "pi", model: "a" }, reason: "quota" }, { agent: { provider: "pi" }, reason: "x" }, 7, { agent: { provider: "pi", model: "b", effort: { name: "n", value: "v" } }, reason: "again" }]) },
      { thread_id: null, thread_link: "https://example.test/thread" },
      { thread_id: "thread:odd id/ñ?", thread_link: null },
      { status: "failed", ended_at: ago(5), failure_class: "quota", failure_detail: "no more", retry_at: ago(-60) },
      { status: "failed", ended_at: ago(5), outcome: "only the outcome" },
      { status: "failed", ended_at: ago(5) },
      { status: "cancelled", ended_at: ago(5), failure_detail: "not a blocker" },
      { status: "superseded", ended_at: ago(5), source_thread_id: "thread-9", context_mode: "fork", reason: "a reason", commits: '["abc1234def"]', checks: '[{"command":"bun test","result":"pass","detail":null},{"command":"lint","result":"fail","detail":"3 errors"}]' },
      ...["dispatching", "active", "unknown"].flatMap((status) => [1, 60, 500].map((minutes) => ({ status, thread_id: null, started_at: ago(minutes) }))),
      { status: "active", thread_id: null, started_at: "not a time" },
      ...["dispatching", "active", "unknown"].flatMap((status) => [1, 2, 3, 4, 11, 12, 13, 14].map((thread) => ({ status, thread_id: `thread-${thread}` }))),
    ];
    const columns = new Set(db.prepare("SELECT name FROM pragma_table_info('attempts')").all().map(({ name }) => name));
    attempts.forEach((more, n) => {
      if (n % 5 === 0) task(1 + n / 5, { status: ["working", "review", "todo", "blocked"][(n / 5) % 4], profile: n % 2 ? null : "bounded" });
      const seq = (n % 5) + 1;
      const row = {
        id: id("AT", n), machine_id: machine, task_id: id("TK", 1 + Math.floor(n / 5)), seq, key: `BX-${String(1 + Math.floor(n / 5)).padStart(3, "0")}-A${seq}`, kind: "research", status: "active", mechanism: "delegate_task",
        thread_id: `thread-${n % 40}`, provider_instance_id: "pi", model: "small/model", started_at: ago(700 - n), created_at: ago(700 - n), updated_at: ago(700 - n), ...more,
      };
      insert("attempts", Object.fromEntries(Object.entries(row).filter(([name]) => columns.has(name))));
    });
    const thread = ["thread-20", "thread-21", "thread-22", "thread-99", "thread-98"];
    thread.forEach((name, n) => {
      insert("questions", { id: id("QU", n), project_id: project, seq: n + 1, machine_id: machine, environment_id: n === 1 ? "env-ask" : null, thread_id: name, thread_title: n === 2 || n === 3 ? "Kept title" : null, title: `Which ${n}?`, state: "waiting", options: '[{"id":"o1","label":"One"},{"id":"o2","label":"Two","detail":"more"}]', recommended: n === 0 ? "o2" : null, recommendation_reason: n === 0 ? "because" : null, asked_at: `2026-0${n + 1}-0${n + 2}T23:30:00.000Z`, updated_at: ago(1) });
    });
    for (let month = 1; month <= 12; month += 1) {
      insert("questions", { id: id("QM", month), project_id: project, seq: 20 + month, machine_id: machine, thread_id: `untitled-${month}`, title: `Month ${month}`, state: "waiting", options: '[{"id":"o1","label":"One"},{"id":"o2","label":"Two"}]', asked_at: `2026-${String(month).padStart(2, "0")}-14T12:00:00.000Z`, updated_at: ago(1) });
    }
    insert("question_blocks", { question_id: id("QU", 0), task_id: id("TK", 1) });
    ["unreachable", "thread_not_found", "rejected"].forEach((kind, n) => {
      insert("coordinator_messages", { id: id("ME", n), project_id: project, machine_id: machine, thread_id: n === 0 ? "thread-97" : "thread-20", text: "1 answer from the board.", state: "failed", error_kind: kind, reason: `why ${n}`, created_at: ago(5_000), updated_at: ago(5_000) });
    });
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    db.close();
    copyFileSync(join(ts.home, "nf.db"), join(blood.home, "nf.db"));
    copyFileSync(join(ts.home, "machine-id"), join(blood.home, "machine-id"));
    const moved = new DatabaseSync(join(blood.home, "nf.db"));
    moved.prepare("UPDATE projects SET root_path = replace(root_path, ?, ?)").run(basename(ts.root), basename(blood.root));
    moved.close();

    const servers = await Promise.all(both.map((at) => terminal(at)));
    const board = await Promise.all(both.map((at) => fetch(`http://127.0.0.1:${at.port}/api/board`).then((answer) => answer.json())));
    for (const data of board) {
      for (const name of ["generatedAt", "sync"]) delete data[name];
      for (const view of Object.values(data.telemetry)) delete view.range;
    }
    for (const [at, own] of board[0].tasks.entries()) equal(`rare: ${own.id}`, both, board.map(({ tasks }) => JSON.stringify(tasks[at])));
    equal("rare: the inbox", both, board.map(({ inbox }) => JSON.stringify(inbox)));
    equal("rare: the rest", both, board.map((data) => JSON.stringify({ ...data, tasks: data.tasks.length, inbox: 0 })));
    for (const at of both) {
      mkdirSync(join(at.home, "projects"), { recursive: true });
      writeFileSync(join(at.home, "projects/BX.yaml"), "defaultBranch: 7\nstages: x\n");
    }
    equal("rare: a project config that is not valid", both, await Promise.all(both.map((at) => body(at, "/api/board"))));
    await Promise.all(servers.map(({ end }) => end()));
  },
  "thumbnails": async (both) => {
    await same("thumbnails: init", both, ["init", "--prefix", "BX"]);
    await same("thumbnails: task", both, TASK);
    await same("thumbnails: attempt", both, ["attempt", "start", "BX-001", "--kind", "implementation", "--mechanism", "delegate_task", "--provider", "pi", "--model", "small/model"]);
    const pictures = await drawPictures();
    for (const at of both) {
      writeFileSync(join(at.cwd, "one.png"), PNG);
    }
    await same("thumbnails: attach", both, ["attempt", "attach", "BX-001-A1", "--file", "one.png", "--kind", "screenshot", "--theme", "light", "--name", "one"]);
    for (const at of both) {
      const db = new DatabaseSync(join(at.home, "nf.db"));
      let index = 0;
      for (const [name, bytes] of pictures) {
        const path = join(at.home, "artifacts", name);
        writeFileSync(path, bytes);
        db.prepare("INSERT INTO attempt_attachments SELECT ?, machine_id, attempt_id, 'file', NULL, ?, ?, bytes, sha256, created_at FROM attempt_attachments WHERE kind = 'screenshot'").run(`P${String(index++).padStart(3, "0")}`, name, path);
      }
      db.close();
    }
    await same("thumbnails: board", both, ["board", "--json-only", "--out", "board.json"]);
    const made = both.map((at) => new Map(JSON.parse(readFileSync(join(at.cwd, "board.json"), "utf8"))[0].attachments.map((one) => [one.name, one.thumbnail])));
    for (const [name] of pictures) {
      const texts = await Promise.all(made.map(async (all) => (all.get(name) === undefined ? null : sharp(Buffer.from(all.get(name).split(",")[1], "base64")).removeAlpha().raw().toBuffer({ resolveWithObject: true }))));
      const sizes = texts.map((one) => (one === null ? "none" : `${one.info.width}x${one.info.height}`));
      if (sizes[0] !== sizes[1] || texts[0] === null) {
        equal(`thumbnails: ${name}`, both, sizes);
        continue;
      }
      const [a, b] = texts.map(({ data }) => data);
      let apart = 0;
      for (let at = 0; at < a.length; at += 1) apart += Math.abs(a[at] - b[at]);
      const mean = apart / a.length;
      if (flags.show) console.log(`${name}: ${sizes[0]}, ${mean.toFixed(2)} levels apart`);
      equal(`thumbnails: ${name}`, both, [`${sizes[0]} close`, `${sizes[1]} ${mean < 3 ? "close" : `${mean.toFixed(1)} levels apart`}`]);
    }
  },
  "a gh that is late or says too much": async (both) => {
    for (const at of both) {
      const gh = join(at.root, "gh");
      mkdirSync(gh);
      buildFakeGh(gh);
      const [path] = Object.keys(at.env).filter((name) => name.toUpperCase() === "PATH");
      Object.assign(at.env, { [path]: `${gh};${at.env[path]}`, NF_FAKE_GH_DIR: gh, NF_FAKE_GH_LOG: join(gh, "log") });
      execFileSync("git", ["remote", "add", "origin", "https://github.com/example/box.git"], { cwd: at.cwd });
      const pull = { number: 5, url: "https://github.com/example/box/pull/5", state: "OPEN", isDraft: false, baseRefName: "main", headRefName: "feat/x", mergedAt: null };
      writeFileSync(join(gh, "pr-list-repo-example-box.json"), JSON.stringify([pull]));
    }
    await same("gh: init", both, ["init", "--prefix", "BX"]);
    await same("gh: task", both, TASK);
    await same("gh: attempt", both, ["attempt", "start", "BX-001", "--kind", "implementation", "--mechanism", "delegate_task", "--provider", "pi", "--model", "small/model", "--branch", "feat/x"]);
    await same("gh: its pull request", both, ["attempt", "update", "BX-001-A1", "--pr", "https://github.com/example/box/pull/5"]);
    const links = async (name, env, least) => {
      const from = performance.now();
      const look = (at) => {
        const [task] = JSON.parse(readFileSync(join(at.cwd, "board.json"), "utf8"));
        const seconds = (performance.now() - from) / 1000;
        return `${JSON.stringify([task.links, task.location])}\n${readFileSync(join(at.root, "gh/log"), "utf8").split("\n").toSorted().join("\n")}\n${seconds >= least && seconds < 20 ? "in time" : `${seconds} s`}`;
      };
      await same(`gh: ${name}`, both, ["board", "--json-only", "--out", "board.json"], { env: () => env, look });
    };
    await links("answers", {}, 0);
    await links("takes a minute", { NF_FAKE_GH_WAIT: "60000" }, 4);
    for (const at of both) {
      const file = join(at.root, "gh/pr-list-repo-example-box.json");
      writeFileSync(file, readFileSync(file, "utf8") + " ".repeat(9 * 1024 * 1024));
    }
    await links("says 9 MiB", {}, 0);
  },
  "a store that is locked": async (both) => {
    await same("locked: init", both, ["init", "--prefix", "BX"]);
    const locks = both.map((at) => {
      const db = new DatabaseSync(join(at.home, "nf.db"));
      db.exec("BEGIN EXCLUSIVE");
      return db;
    });
    await same("locked: a write", both, TASK, { code: 1 });
    for (const db of locks) db.close();
    await same("locked: the write again", both, TASK);
  },
  "the usage sources of the user's folder": async (both) => {
    for (const at of both) mkdirSync(join(at.user, ".pi/agent/sessions"), { recursive: true });
    await same("sources: init", both, ["init", "--prefix", "BX"]);
    const env = () => ({ NF_T3_STATE: undefined, NF_PI_SESSIONS: undefined, NF_PRICES: undefined });
    await same("sources: Pi only", both, ["sync", "--json"], { code: null, env });
    await same("sources: T3 only", both, ["sync", "--source", "t3"], { code: null, env });
    await same("sources: setup", both, ["setup"], { code: null, env });
  },
};
for (const [name, listen] of Object.entries(HOLDERS)) {
  SCENARIOS[`the port held by ${name}`] = async (both) => {
    for (const at of both) ownPort(at);
    await held(both, listen, async () => {
      const told = { code: null };
      await same(`held by ${name}: status`, both, ["serve", "status"], told);
      await same(`held by ${name}: status, JSON`, both, ["serve", "status", "--json"], told);
      await same(`held by ${name}: background`, both, ["serve", "--background"], told);
      await same(`held by ${name}: in a terminal`, both, (at) => ["serve", "--port", String(at.port)], told);
      await same(`held by ${name}: a write`, both, TASK, told);
      if (!name.includes("no pid")) return;
      await same(`held by ${name}: stop`, both, ["serve", "stop"], told);
    });
  };
}

const started = performance.now();
const wanted = Object.entries(SCENARIOS).filter(([name]) => flags.only === undefined || name.includes(flags.only)).values();
let index = 0;
try {
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (const [name, run] of wanted) await run(await twins(`s${index++}`)).catch((error) => results.push({ name: `${name} ended early`, same: false, ts: String(error.stack), blood: "" }));
  }));
} finally {
  for (const child of terminals) child.kill();
  await wait(500);
  await close();
}
report(started, flags.show);
