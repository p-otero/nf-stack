/**
 * Runs `nf board`, `nf setup`, the `nf serve` commands and those that read a git that fails of the TypeScript CLI and of the Blood one in
 * twin folders and compares exit code, output, and the files each left behind.
 *
 *   node blood/cli/fixtures/compare-commands.mjs <nf executable> [--only <text>] [--home <folder>] [--show]
 *
 * `--home` keeps the invented home of the board for the next run. The executable has to lie inside the
 * checkout. Every server has a temporary home and a port of its own.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { buildTool, copyHome, dataHome } from "../../board/fixtures/data-home.mjs";
import { BIN, ROOT } from "../../board/fixtures/servers.mjs";
import { coverWhole, heard } from "../../work/fixtures/cover.mjs";

const { values: flags, positionals } = parseArgs({ allowPositionals: true, options: { only: { type: "string" }, home: { type: "string" }, show: { type: "boolean" } } });
const exe = resolve(positionals[0] ?? "");
if (!existsSync(exe) || !exe.startsWith(ROOT)) throw new Error("usage: compare-commands.mjs <nf executable inside the checkout>");
const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "nf-cmd-")));
const SIDES = { ts: [process.execPath, BIN], blood: [exe] };

const freePort = () =>
  new Promise((found) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => found(port));
    });
  });

/** A twin folder: its own user folder, NF home, project and port, and nothing of this machine. */
async function twin(name, side) {
  const root = join(dir, `${name}-${side}`);
  const at = { side, root, home: join(root, "nf"), user: join(root, "user"), cwd: join(root, "repo"), port: await freePort(), since: new Date().toISOString() };
  for (const path of [at.user, at.cwd]) mkdirSync(path, { recursive: true });
  const kept = Object.entries(process.env).filter(([key]) => !/^(?:NF_|T3CODE_|T3_|PI_|NODE_|HOME$)/i.test(key));
  at.env = {
    ...Object.fromEntries(kept),
    HOME: at.user, USERPROFILE: at.user, NF_HOME: at.home, NF_OFFLINE: "1",
    NF_T3_STATE: join(root, "absent.sqlite"), NF_PI_SESSIONS: join(root, "absent-pi"), NF_PRICES: join(root, "absent-prices.json"),
    NF_T3_CLI: join(root, "absent-t3.cmd"), NF_TAILSCALE_CLI: join(root, "absent-tailscale"),
  };
  spawnSync("git", ["init", "-q", "-b", "main"], { cwd: at.cwd });
  return at;
}

const recorded = (at) => {
  const file = join(at.home, "serve/server.json");
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")).port : undefined;
};
const asksForItsPort = (args) => args.includes("--port") || args.includes("--private") || args.includes("--nope") || args[1] === "later";
/** Refuses a line that could fall back to the default port, where a person's own board may run. */
function keepOffTheDefaultPort(at, args) {
  const config = join(at.home, "config.yaml");
  const startsAlone = args[0] !== "serve" && existsSync(config) && readFileSync(config, "utf8").includes("autoStart: true");
  const usesRecord = args[0] === "serve" && (["status", "stop"].includes(args[1]) || args.includes("--background"));
  if (args[0] !== "serve" && !startsAlone) return;
  if ((usesRecord || startsAlone) && recorded(at) !== at.port) throw new Error(`${args.join(" ")}: the home records no port of its own`);
  if (!usesRecord && !startsAlone && !asksForItsPort(args)) throw new Error(`${args.join(" ")}: would take the default port`);
}

const nf = async (at, args, env = {}) => {
  keepOffTheDefaultPort(at, args);
  return new Promise((done) => {
    const [command, ...before] = SIDES[at.side];
    const words = [...before, ...args];
    const [given, seen] = at.side === "ts" ? coverWhole(words, { ...at.env, ...env }) : [words, { ...at.env, ...env }];
    const child = spawn(command, given, { cwd: at.cwd, env: seen, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const out = { stdout: "", stderr: "" };
    for (const stream of ["stdout", "stderr"]) child[stream].setEncoding("utf8").on("data", (chunk) => (out[stream] += chunk));
    child.on("exit", (code) => setTimeout(() => done({ code, ...out }), 50));
  });
};

/** What may differ between two runs of the same line. */
function settled(text, at) {
  const inJson = JSON.stringify(at.root).slice(1, -1);
  return text
    .replaceAll(JSON.stringify(inJson).slice(1, -1), "ROOT").replaceAll(inJson, "ROOT").replaceAll(at.root, "ROOT").replaceAll(at.root.replaceAll("\\", "/"), "ROOT")
    .replaceAll(new RegExp(`\\b${at.port || "no port"}\\b`, "g"), "PORT")
    .replaceAll(/data:image\/jpeg;base64,[A-Za-z0-9+/=]+/g, "a thumbnail")
    .replaceAll(/\b20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/g, (moment) => (moment >= at.since ? "NOW" : moment))
    .replaceAll(/\b20\d{6}T\d{6}Z/g, "STAMP")
    .replaceAll(/(?<=ok on port )\d+/g, "FREE")
    .replaceAll(/(?<="pid":)\d+|(?<=\bpid +)\d+/g, "PID")
    .replaceAll(/(?<="bytes":)\d+/g, "BYTES")
    // A Blood install has no Node, so its first section has one row less.
    .replaceAll(/^ {2}node {8}.*\n/gm, "");
}

function filesOf(at, folder) {
  const found = [];
  const walk = (path, name) => {
    const entry = lstatSync(path);
    if (entry.isSymbolicLink()) found.push(`${name} -> ${readlinkSync(path)}`);
    else if (entry.isDirectory()) for (const child of readdirSync(path)) walk(join(path, child), `${name}/${child}`);
    else {
      const text = settled(readFileSync(path, "utf8"), at);
      found.push(`${settled(name, at)} ${text.length < 4_000 ? text : createHash("sha256").update(text).digest("hex")}`);
    }
  };
  if (existsSync(folder)) walk(folder, "");
  return found.toSorted().join("\n");
}

const results = [];
/** The same line on both sides, which has to end with `code`; `look` adds what else it left. */
async function same(name, twins, args, { code: expected = 0, env = () => ({}), look = () => "", loose = (text) => text } = {}) {
  const [ts, blood] = await Promise.all(
    twins.map(async (at) => {
      const { code, stdout, stderr } = await nf(at, typeof args === "function" ? args(at) : args, env(at));
      return loose(settled(`exit ${code}\n${stdout}\n--- err\n${stderr}\n--- left\n`, at) + settled(await look(at), at));
    }),
  );
  const asked = ts.startsWith(`exit ${expected}\n`);
  results.push({ name: asked ? name : `${name}, which should end with ${expected}`, same: ts === blood && asked, ts, blood });
  if (ts === blood) heard(name, [ts], []);
}

const twins = (name) => Promise.all(["ts", "blood"].map((side) => twin(name, side)));
const POLICY = readFileSync(join(ROOT, "skills/nf-meta/references/policy.example.yaml"), "utf8");
const writePolicy = (at, text = POLICY) => {
  mkdirSync(at.home, { recursive: true });
  writeFileSync(join(at.home, "policy.yaml"), text);
};

const linked = (at) => filesOf(at, at.user);
const SETUPS = {
  "a new machine, twice": async (both) => {
    await same("setup: a new machine", both, ["setup"], { look: linked });
    await same("setup: again", both, ["setup"], { look: linked });
    await same("setup: asked for JSON", both, ["setup", "--json"], { look: linked });
  },
  "a registered project with a policy": async (both) => {
    for (const at of both) writePolicy(at);
    await same("setup: init", both, ["init", "--prefix", "BX"]);
    await same("setup: a registered project with a policy", both, ["setup"], { look: linked });
  },
  "a skill target that is a real folder": async (both) => {
    for (const at of both) {
      for (const agent of [".claude", ".agents", ".codex"]) {
        mkdirSync(join(at.user, agent, "skills/nf-meta"), { recursive: true });
        writeFileSync(join(at.user, agent, "skills/nf-meta/own.txt"), "mine\n");
      }
    }
    await same("setup: a skill target that is a real folder", both, ["setup"], { look: linked });
    await same("setup: then forced", both, ["skills", "link", "--force"], { look: linked });
  },
  "a stale policy": async (both) => {
    for (const at of both) writePolicy(at, POLICY.replaceAll(/glm-[\w.]+|deepseek-[\w.]+/g, "gone-model"));
    await same("setup: a stale policy", both, ["setup"], { code: 1 });
  },
  "an invalid policy and an extra word": async (both) => {
    for (const at of both) writePolicy(at, "profiles: 3\n");
    await same("setup: an invalid policy", both, ["setup"], { code: 1 });
    await same("setup: an extra word", both, ["setup", "now"], { code: 2 });
    await same("setup: an unknown flag", both, ["setup", "--force"], { code: 2 });
  },
  "an invalid machine config": async (both) => {
    for (const at of both) {
      mkdirSync(at.home, { recursive: true });
      writeFileSync(join(at.home, "config.yaml"), "serve:\n  autoStart: later\n");
    }
    await same("setup: an invalid machine config", both, ["setup"], { code: 1 });
  },
  "no git": async (both) => {
    await same("setup: no git", both, ["setup"], { code: 1, env: (at) => ({ PATH: at.root, Path: at.root }) });
  },
  "a store that is not one": async (both) => {
    for (const at of both) {
      mkdirSync(at.home, { recursive: true });
      writeFileSync(join(at.home, "nf.db"), "not a database, only a text that is long enough to be read as one".repeat(20));
    }
    await same("setup: a store that is not one", both, ["setup"], { code: 1 });
  },
};

const health = (port) => fetch(`http://127.0.0.1:${port}/api/health`, { headers: { Connection: "close" } }).then((answer) => answer.json(), () => null);
const until = async (check, side) => {
  for (let i = 0; i < 150; i += 1) {
    if (await check()) return;
    await new Promise((resume) => setTimeout(resume, 100));
  }
  throw new Error(`the board of ${side} never came`);
};
/** A record of an older board that is gone gives the home its own port, never the default one. */
const ownPort = (at, config = "serve:\n  autoStart: true\n") => {
  mkdirSync(join(at.home, "serve"), { recursive: true });
  writeFileSync(join(at.home, "serve/server.json"), JSON.stringify({ port: at.port, pid: 0, version: "99.0.0" }));
  writeFileSync(join(at.home, "config.yaml"), config);
};
const TASK = ["task", "add", "--title", "T", "--goal", "g", "--acceptance", "a"];

const ATTEMPT = ["attempt", "start", "BX-001", "--kind", "implementation", "--mechanism", "delegate_task", "--provider", "pi", "--model", "small/model"];
const DELIVERABLE = `version: 1
analysis_mode: review
profiles:
  bounded:
    - { provider: pi, model: small/model }
disabled: []
context_transfer: { default: fresh, never_reuse_for: [ review ] }
recovery: { pi_usage_limit_with_reset: schedule_task, max_repair_cycles: 2, reasoning_escalations: 1 }
review_gate: { default: never }
`;
const SAME_COMMITS = Object.fromEntries(["AUTHOR", "COMMITTER"].flatMap((who) => [[`GIT_${who}_NAME`, "Test"], [`GIT_${who}_EMAIL`, "test@example.test"], [`GIT_${who}_DATE`, "2026-01-02T03:04:05Z"]]));
const git = (cwd, ...args) => execFileSync("git", ["-c", "core.autocrlf=false", ...args], { cwd, encoding: "utf8", env: { ...process.env, ...SAME_COMMITS } }).trim();

/** The write says it starts the board, and the board of each side comes. */
async function startsWith(both, name, args) {
  for (const at of both) ownPort(at);
  await same(`start: ${name}`, both, args);
  await Promise.all(both.map((at) => until(() => health(at.port), at.side)));
  await same(`start: stop after ${name}`, both, ["serve", "stop"]);
}

const SERVES = {
  "a background board from start to stop": async (both) => {
    for (const at of both) ownPort(at, "sync:\n  intervalMinutes: 0\n");
    await same("serve: status with nothing", both, ["serve", "status"]);
    await same("serve: stop with nothing", both, ["serve", "stop"]);
    await same("serve: status after a stop", both, ["serve", "status", "--json"]);
    await same("serve: background", both, ["serve", "--background"]);
    await same("serve: background again", both, ["serve", "--background", "--json"]);
    await same("serve: another port", both, ["serve", "--background", "--port", "1"], { code: 1 });
    await same("serve: in the terminal while it runs", both, (at) => ["serve", "--port", String(at.port)]);
    await same("serve: status while it runs", both, ["serve", "status"]);
    await same("serve: status while it runs, JSON", both, ["serve", "status", "--json"]);
    await same("serve: stop", both, ["serve", "stop"]);
    await same("serve: stop again", both, ["serve", "stop", "--json"]);
    await same("serve: what stays off", both, ["serve", "--background", "--unless-stopped"]);
  },
  "wrong words": async (both) => {
    for (const at of both) ownPort(at);
    for (const words of [["serve", "--port", "x"], ["serve", "--port", "70000"], ["serve", "--port", "-1"], ["serve", "--nope"], ["serve", "status", "x"], ["serve", "stop", "--port", "3"], ["serve", "later"], ["serve", "--private", "maybe"], ["serve", "--private", "on", "--background"]])
      await same(words.join(" "), both, words, { code: 2 });
  },
  "a write that starts the board": async (both) => {
    await same("start: init", both, ["init", "--prefix", "BX"]);
    for (const at of both) ownPort(at);
    await same("start: task add", both, TASK);
    await Promise.all(both.map((at) => until(() => health(at.port), at.side)));
    await same("start: task add while it runs", both, TASK);
    await same("start: stop", both, ["serve", "stop"]);
    await same("start: attempt start after a stop", both, ATTEMPT);
  },
  "registering a coordinator": async (both) => {
    await same("start: init for a coordinator", both, ["init", "--prefix", "BX"]);
    await startsWith(both, "coordinator register", ["coordinator", "register", "--thread", "thread-1"]);
  },
  "starting an attempt": async (both) => {
    await same("start: init for an attempt", both, ["init", "--prefix", "BX"]);
    await same("start: its task", both, TASK);
    await startsWith(both, "attempt start", ATTEMPT);
  },
  "delivering a task": async (both) => {
    for (const at of both) {
      writePolicy(at, DELIVERABLE);
      writeFileSync(join(at.cwd, "lamp.txt"), "off\n");
      writeFileSync(join(at.cwd, "report.txt"), "done\n");
      git(at.cwd, "add", "lamp.txt");
      git(at.cwd, "commit", "-q", "-m", "lamp");
    }
    const base = git(both[0].cwd, "rev-parse", "HEAD");
    await same("start: init for a delivery", both, ["init", "--prefix", "BX"]);
    await same("start: the task to deliver", both, TASK);
    await same("start: its attempt", both, [...ATTEMPT, "--base-commit", base]);
    for (const at of both) {
      git(at.cwd, "switch", "-q", "-c", "feat/lamp");
      writeFileSync(join(at.cwd, "lamp.txt"), "on\n");
      git(at.cwd, "commit", "-q", "-am", "light");
    }
    await same("start: its report", both, ["attempt", "report", "BX-001-A1", "--kind", "result", "--file", "report.txt", "--check", "1=cmd: seen"]);
    await startsWith(both, "task deliver", ["task", "deliver", "BX-001"]);
  },
  "automatic start turned off": async (both) => {
    await same("off: init", both, ["init", "--prefix", "BX"]);
    for (const [name, config] of [["false", "serve:\n  autoStart: false\n"], ["not said, with a home of its own", ""], ["not valid", "serve:\n  autoStart: later\n"]]) {
      for (const at of both) ownPort(at, config);
      await same(`off: task add, ${name}`, both, TASK);
      await same(`off: status, ${name}`, both, ["serve", "status", "--json"], { code: name === "not valid" ? 1 : 0 });
    }
  },
};

/** The seeded screenshots have a wrong checksum, which `pkg/image` refuses and sharp reads. */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
function repairScreenshots(home) {
  for (const name of readdirSync(join(home, "artifacts"), { recursive: true })) {
    const file = join(home, "artifacts", name);
    if (name.endsWith(".png") && !readFileSync(file).subarray(0, PNG.length).equals(PNG)) writeFileSync(file, PNG);
  }
}

/** `nf board` over two copies of the invented home of the server's comparison. */
async function compareBoards() {
  const kept = flags.home === undefined ? join(dir, "data") : resolve(flags.home);
  mkdirSync(kept, { recursive: true });
  const saved = join(kept, "data.json");
  const data = existsSync(saved) ? JSON.parse(readFileSync(saved, "utf8")) : await dataHome(kept);
  writeFileSync(saved, JSON.stringify(data));
  const since = new Date().toISOString();
  const both = ["ts", "blood"].map((side) => {
    const name = `cmd-${side}-${process.pid}`;
    const { home, env } = copyHome(data, name);
    repairScreenshots(home);
    const user = join(dir, "board-user");
    mkdirSync(user, { recursive: true });
    return { side, root: home, home, cwd: home, env: { ...env, HOME: user, USERPROFILE: user }, since, port: 0 };
  });
  const boards = (at) => {
    const text = filesOf(at, join(at.home, "boards"));
    rmSync(join(at.home, "boards"), { recursive: true, force: true });
    return text;
  };
  const inside = (name) => ({ look: (at) => (existsSync(join(at.home, name)) ? readFileSync(join(at.home, name), "utf8") : "nothing") });
  try {
    await Promise.all([
      same("board: the page of every kind of task", both, ["board", "--project", "box", "--out", "box.html"], inside("box.html")),
      same("board: only the tasks", both, ["board", "--project", "box", "--json-only", "--out", "deep/er/box.json"], inside("deep/er/box.json")),
      same("board: screenshots", both, ["board", "--project", "amber-app", "--out", "amber.html", "--json"], inside("amber.html")),
      same("board: no such project", both, ["board", "--project", "NOPE"], { code: 1 }),
      same("board: no project here", both, ["board"], { code: 1 }),
      same("board: over a folder", both, ["board", "--project", "box", "--json-only", "--out", "projects"], { code: 1, loose: (text) => text.replace(/(nf: ).*(?=\n)/, "$1<a refusal of the system>") }),
      same("board: an unknown flag", both, ["board", "--html"], { code: 2 }),
    ]);
    await same("board: under its own name", both, ["board", "--project", "birch-app"], { look: boards });
    await same("board: tasks under its own name", both, ["board", "--project", "birch-app", "--json-only", "--json"], { look: boards });
  } finally {
    for (const at of both) rmSync(at.home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

const WHEN = { GIT_AUTHOR_NAME: "Fixture", GIT_AUTHOR_EMAIL: "fixture@example.test", GIT_COMMITTER_NAME: "Fixture", GIT_COMMITTER_EMAIL: "fixture@example.test", GIT_AUTHOR_DATE: "1795000000 +0000", GIT_COMMITTER_DATE: "1795000000 +0000" };
const commit = (at, file, text = file) => {
  writeFileSync(join(at.cwd, file), text);
  const git = (...args) => execFileSync("git", args, { cwd: at.cwd, encoding: "utf8", env: { ...process.env, ...WHEN } }).trim();
  git("add", "-A");
  git("commit", "-q", "-m", file);
  return git("rev-parse", "HEAD");
};
const GITS = {
  "a git that fails halfway": async (both) => {
    const bin = join(dir, "git-bin");
    mkdirSync(bin);
    buildTool(join(bin, "git.exe"), join(import.meta.dirname, "fake-git.cs"));
    const [real] = execFileSync("where", ["git"], { encoding: "utf8" }).split(/\r?\n/);
    const refusing = (pattern) => ({ env: (at) => ({ PATH: `${bin};${process.env.PATH}`, Path: `${bin};${process.env.PATH}`, NF_REAL_GIT: real, NF_GIT_REFUSES: pattern, ...at.extra }) });
    const heads = both.map((at) => {
      const base = commit(at, "a.ts");
      return [base, commit(at, "b.ts")].join(" ");
    });
    if (heads[0] !== heads[1]) throw new Error("the twin repositories differ");
    const [base] = heads[0].split(" ");
    for (const at of both) {
      mkdirSync(join(at.home, "projects"), { recursive: true });
      writeFileSync(join(at.home, "projects/BX.yaml"), "ui:\n  review:\n    maxChangedLines: 5\n");
      writePolicy(at, `${POLICY}\nreview_gate:\n  always_when:\n    module_collision: true\n    manifest_changed: any\n  default: never\n`);
      writeFileSync(join(at.cwd, "note.txt"), "half way\n");
      writeFileSync(join(at.root, "light.png"), "light");
    }
    const say = (line, options) => same(`git: ${line}`, both, line.split(" "), options);
    const report = (task, pattern) => say(`attempt report ${task}-A1 --kind checkpoint --file note.txt`, refusing(pattern));
    await say("init --prefix BX");
    const start = `--kind implementation --mechanism direct --provider pi --model small/model --base-commit ${base}`;
    for (const task of ["BX-001", "BX-002"]) {
      await say(`task add --title ${task} --goal g --acceptance a --ui`);
      await say(`attempt start ${task} ${start}`);
    }
    await report("BX-001", "^status|HEAD");
    await report("BX-001", "^rev-list");
    await report("BX-001", "^merge-base");
    await report("BX-001", "");
    await report("BX-002", "");
    for (const pattern of ["^ls-tree", "^diff", "^rev-parse"]) await say("review decide BX-001", { ...refusing(pattern), code: 1 });
    for (const pattern of ["^merge-base", "^show", ""]) await say("review decide BX-001", refusing(pattern));
    await say("task check BX-001 --item 1 --result pass --evidence cmd:ok");
    for (const theme of ["light", "dark"]) await say(`attempt attach BX-001-A1 --file ../light.png --kind screenshot --theme ${theme} --name screen`);
    await say("attempt finish BX-001-A1 --status succeeded");
    for (const pattern of ["^diff", "^rev-parse", ""]) {
      await say("task show BX-001", refusing(pattern));
      await say("task accept BX-001", { ...refusing(pattern), code: pattern === "" ? 0 : 1 });
    }
    await say("task deliver BX-002 --pass all", { ...refusing("^status"), code: 1 });
    await say("setup", { ...refusing("^--version"), code: 1 });
    await say("status", refusing("."));
  },
};

const started = performance.now();
const wanted = (name) => flags.only === undefined || name.includes(flags.only);
const all = [];
try {
  const scenarios = [...Object.entries(SETUPS).map(([name, run]) => [`setup: ${name}`, run]), ...Object.entries(SERVES).map(([name, run]) => [`serve: ${name}`, run]), ...Object.entries(GITS).map(([name, run]) => [`git: ${name}`, run])].filter(([name]) => wanted(name));
  const runs = scenarios.map(async ([name, run], index) => {
    const both = await twins(`s${index}`);
    all.push(...both);
    await run(both).catch((error) => results.push({ name: `${name} ended early`, same: false, ts: String(error.stack), blood: "" }));
  });
  if (wanted("board")) runs.push(compareBoards());
  await Promise.all(runs);
} finally {
  await Promise.all(all.filter((at) => recorded(at) === at.port).map((at) => nf({ ...at, side: "ts" }, ["serve", "stop"])));
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
const realHome = join(homedir(), ".nf");
const named = results.filter(({ ts, blood }) => [ts, blood].some((text) => text.includes(realHome) || text.includes(JSON.stringify(realHome).slice(1, -1))));
if (named.length > 0) throw new Error(`the real home is named by: ${named.map(({ name, ts }) => `${name} (${ts.includes(realHome) ? "ts" : "blood"})`).join(", ")}`);
const different = results.filter((one) => !one.same);
for (const { name, ts, blood } of different) {
  const other = [...blood];
  const at = Math.max(0, [...ts].findIndex((char, index) => char !== other[index]));
  console.log(`DIFFERENT ${name}\n--- ts\n${ts.slice(Math.max(0, at - 200), at + 400)}\n--- blood\n${blood.slice(Math.max(0, at - 200), at + 400)}\n`);
}
if (flags.show) for (const { name, blood } of results) console.log(`== ${name}\n${blood.slice(0, 700)}`);
console.log(`${results.length - different.length} of ${results.length} lines equal in ${((performance.now() - started) / 1000).toFixed(0)} s`);
process.exitCode = different.length === 0 && results.length > 0 ? 0 : 1;
