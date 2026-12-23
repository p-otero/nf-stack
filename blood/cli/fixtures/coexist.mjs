/**
 * A TypeScript nf and a Blood one that share a home and its `server.json`, with an older, an equal and a
 * newer version on either side, against two TypeScript ones of the same versions.
 *
 *   node --no-warnings blood/cli/fixtures/coexist.mjs <nf executable> <page folder> [--show]
 *
 * Every run has a temporary home, a user folder and a port of its own, and a fake Tailscale.
 */
import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fakeTailscale } from "../../../packages/cli/test/fake-tailscale.ts";

const ROOT = resolve(import.meta.dirname, "../../..");
const [exe, page] = process.argv.slice(2, 4).map((path) => resolve(path));
const show = process.argv.includes("--show");
const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "nf-coexist-")));
const BLOOD_VERSION = execFileSync(exe, ["--version"], { encoding: "utf8" }).trim().split(" ")[1];

const LAUNCHER = `const { main } = await import("../dist/main.js");\nprocess.exitCode = await main(process.argv.slice(2));\n`;
execFileSync("bun", ["build", "packages/cli/src/main.ts", "--target=node", "--format=esm", `--outfile=${join(dir, "main.js")}`, "--external", "sharp"], { cwd: ROOT, stdio: "ignore" });

/** Fills a folder as an npm install of that program would. */
function put(folder, side, version) {
  for (const name of ["bin", "dist/board"]) mkdirSync(join(folder, name), { recursive: true });
  cpSync(join(ROOT, "skills"), join(folder, "skills"), { recursive: true });
  cpSync(join(ROOT, "packages/core/src/policy/model-traits.yaml"), join(folder, "dist/model-traits.yaml"));
  writeFileSync(join(folder, "package.json"), JSON.stringify({ name: "nf", version, type: "module" }));
  if (side === "blood") {
    cpSync(exe, join(folder, "bin/nf.exe"));
    cpSync(page, join(folder, "dist/board"), { recursive: true });
    return [join(folder, "bin/nf.exe")];
  }
  writeFileSync(join(folder, "bin/nf.js"), LAUNCHER);
  cpSync(join(dir, "main.js"), join(folder, "dist/main.js"));
  cpSync(join(ROOT, "packages/board/dist/index.html"), join(folder, "dist/board/index.html"));
  return [process.execPath, "--no-warnings", join(folder, "bin/nf.js")];
}

const installs = new Map();
const install = ([side, version]) => {
  const name = `${side}-${version}`;
  if (!installs.has(name)) installs.set(name, put(join(dir, name), side, version));
  return installs.get(name);
};

const freePort = () =>
  new Promise((found) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => found(port));
    });
  });
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const alive = (pid) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
async function until(what, ms = 20_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await what()) return true;
    await wait(200);
  }
  return false;
}

async function place(name) {
  const root = join(dir, "runs", name);
  const at = { root, home: join(root, "nf"), user: join(root, "user"), port: await freePort(), tailscale: fakeTailscale(), pids: new Map(), lines: [] };
  for (const path of [at.user, join(at.home, "serve")]) mkdirSync(path, { recursive: true });
  writeFileSync(join(at.home, "serve/server.json"), JSON.stringify({ port: at.port, pid: 0, version: "0.0.0" }));
  const kept = Object.entries(process.env).filter(([key]) => !/^(?:NF_|T3CODE_|T3_|PI_|NODE_|HOME$)/i.test(key));
  at.env = {
    ...Object.fromEntries(kept),
    HOME: at.user, USERPROFILE: at.user, NF_HOME: at.home, NF_OFFLINE: "1",
    NF_T3_STATE: join(root, "absent.sqlite"), NF_PI_SESSIONS: join(root, "absent-pi"), NF_PRICES: join(root, "absent-prices.json"),
    NF_T3_CLI: join(root, "absent-t3.cmd"), ...at.tailscale.env, NF_TAILSCALE_CLI: at.tailscale.command,
  };
  return at;
}

const health = (at) => fetch(`http://127.0.0.1:${at.port}/api/health`).then((answer) => answer.json()).catch(() => null);
const record = (at) => {
  const file = join(at.home, "serve/server.json");
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
};
/** Processes are told apart by the order they appear in. */
function settled(at, text) {
  return text
    .replaceAll(JSON.stringify(at.root).slice(1, -1), "ROOT").replaceAll(at.root, "ROOT")
    .replaceAll(String(at.port), "PORT")
    .replaceAll(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "NOW")
    .replaceAll(/(?<="pid":|\bpid +)\d+/g, (pid) => {
      if (!at.pids.has(pid)) at.pids.set(pid, `P${at.pids.size + 1}`);
      return at.pids.get(pid);
    });
}
const note = (at, title, text) => at.lines.push(`${title}: ${settled(at, text).trim()}`);

/** A home that records no port of its own would fall back to the default one, where a person's board may run. */
const nf = (at, program, args) =>
  new Promise((done) => {
    if (at.port === 4646 || record(at)?.port !== at.port) throw new Error(`${args.join(" ")}: the home records no port of its own`);
    const child = spawn(program[0], [...program.slice(1), ...args], { cwd: at.root, env: at.env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let out = "";
    for (const stream of ["stdout", "stderr"]) child[stream].setEncoding("utf8").on("data", (chunk) => (out += chunk));
    child.on("exit", (code) => setTimeout(() => done(`${code} ${out}`), 50));
  });

async function look(at, title) {
  const now = await health(at);
  note(at, `${title}, health`, JSON.stringify(now && { version: now.version, pid: now.pid, background: now.background }));
  note(at, `${title}, server.json`, JSON.stringify(record(at)));
  note(at, `${title}, tailnet`, JSON.stringify(at.tailscale.serveConfig()));
}

/** Both in the background: the second finds the first, and whoever stops it stops the right one. */
async function background(at, first, second) {
  note(at, "first private on", await nf(at, first, ["serve", "--private", "on"]));
  note(at, "first starts", await nf(at, first, ["serve", "--background", "--json"]));
  const before = record(at)?.pid;
  await look(at, "first alone");
  note(at, "second starts", await nf(at, second, ["serve", "--background", "--json"]));
  const replaced = record(at)?.pid !== before;
  note(at, "first server ended", String(replaced ? await until(() => !alive(before)) : !alive(before)));
  await until(() => JSON.stringify(at.tailscale.serveConfig()).includes(String(at.port)), 10_000);
  await look(at, "both");
  note(at, "second status", await nf(at, second, ["serve", "status", "--json"]));
  note(at, "first status", await nf(at, first, ["serve", "status"]));
  note(at, "first starts again", await nf(at, first, ["serve", "--background", "--json"]));
  await look(at, "after both");
  note(at, "second stops", await nf(at, second, ["serve", "stop"]));
  await until(async () => (await health(at)) === null);
  await look(at, "stopped");
  const log = join(at.home, "serve/serve.log");
  note(at, "serve.log", existsSync(log) ? readFileSync(log, "utf8") : "none");
}

/** The first in a terminal: nobody replaces it. */
async function terminal(at, first, second) {
  const child = spawn(first[0], [...first.slice(1), "serve", "--port", String(at.port)], { cwd: at.root, env: at.env, stdio: "ignore", windowsHide: true });
  try {
    await until(async () => (await health(at)) !== null);
    note(at, "second in the background", await nf(at, second, ["serve", "--background", "--port", String(at.port), "--json"]));
    note(at, "second in a terminal", await nf(at, second, ["serve", "--port", String(at.port)]));
    await look(at, "terminal");
  } finally {
    child.kill();
  }
  await until(async () => (await health(at)) === null);
}

/** `npm i -g` puts the second program where the first one runs from. */
async function inPlace(at, [side, version], next) {
  const folder = join(at.root, "installed");
  const first = put(folder, side, version);
  note(at, "first starts", await nf(at, first, ["serve", "--background", "--port", String(at.port), "--json"]));
  const before = record(at)?.pid;
  for (const name of ["bin", "dist", "skills"]) rmSync(join(folder, name), { recursive: true, force: true, maxRetries: 5 });
  const second = put(folder, ...next);
  note(at, "moved on by itself", String(await until(() => record(at)?.pid !== before && !alive(before), 45_000)));
  await until(async () => (await health(at)) !== null);
  await look(at, "after the update");
  note(at, "second starts", await nf(at, second, ["serve", "--background", "--json"]));
  await until(() => record(at)?.pid !== before && !alive(before), 5_000);
  await look(at, "after its own start");
  note(at, "second stops", await nf(at, second, ["serve", "stop"]));
}

const NEXT = [
  ["newer", "0.8.0"],
  ["equal", BLOOD_VERSION],
  ["older", "0.7.0"],
];
const plans = NEXT.flatMap(([name, version]) => [
  { name: `TS ${version} runs, Blood ${BLOOD_VERSION} arrives`, pair: [["ts", version], ["blood", BLOOD_VERSION]], id: `tb-${name}` },
  { name: `Blood ${BLOOD_VERSION} runs, TS ${version} arrives`, pair: [["blood", BLOOD_VERSION], ["ts", version]], id: `bt-${name}` },
]);
const jobs = [];
for (const plan of plans)
  for (const way of [background, terminal]) {
    jobs.push({ ...plan, way, control: false });
    jobs.push({ ...plan, way, control: true });
  }
jobs.push({ name: `TS 0.7.0 updated in place to Blood ${BLOOD_VERSION}`, pair: [["ts", "0.7.0"], ["blood", BLOOD_VERSION]], id: "update", way: inPlace, control: false });

for (const [side, version] of jobs.flatMap(({ pair, control }) => pair.map(([side, version]) => [control ? "ts" : side, version]))) install([side, version]);
const waiting = [...jobs];
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (let job = waiting.shift(); job !== undefined; job = waiting.shift()) {
      const pair = job.pair.map(([side, version]) => [job.control ? "ts" : side, version]);
      const at = await place(`${job.id}-${job.way.name}${job.control ? "-control" : ""}`);
      try {
        await (job.way === inPlace ? inPlace(at, ...pair) : job.way(at, install(pair[0]), install(pair[1])));
      } catch (error) {
        at.lines.push(`failed: ${error.stack}`);
      } finally {
        await nf(at, install(["ts", "0.7.0"]), ["serve", "stop"]);
        rmSync(at.tailscale.dir, { recursive: true, force: true });
      }
      job.lines = at.lines;
    }
  }),
);

let different = 0;
for (const job of jobs.filter(({ control }) => !control)) {
  const control = jobs.find((other) => other.control && other.id === job.id && other.way === job.way)?.lines;
  const same = control === undefined ? "no control" : JSON.stringify(control) === JSON.stringify(job.lines) ? "as TS with TS" : "DIFFERENT";
  if (same === "DIFFERENT") different += 1;
  console.log(`\n## ${job.name}, ${job.way.name}: ${same}`);
  for (const [i, line] of job.lines.entries()) {
    if (show || control === undefined) console.log(`   ${line}`);
    else if (line !== control[i]) console.log(`   ts    ${control[i]}\n   mixed ${line}`);
  }
}
console.log(`\n${different} different of ${jobs.filter(({ control }) => !control).length}`);
process.exitCode = different > 0 ? 1 : 0;
