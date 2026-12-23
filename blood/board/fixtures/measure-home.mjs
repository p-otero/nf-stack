/**
 * Compares the read routes of the TypeScript board and the Blood one over two copies of an NF home, and
 * then measures both servers one after the other. Prints counts, sizes and times, never what the home says.
 *
 *   node blood/board/fixtures/measure-home.mjs <nf executable> <a home with nf.db> [--reads-only]
 *
 * The rows that lead to files are pointed at the temporary folder first, so no server reads the home,
 * the worktrees or the repositories the store was written for.
 */
import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { cpus, freemem, tmpdir, totalmem } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { buildFakeGh } from "./data-home.mjs";
import { BIN, ROOT, send } from "./servers.mjs";

const [exeArg, homeArg, readsOnly] = process.argv.slice(2);
if (exeArg === undefined || homeArg === undefined) throw new Error("usage: measure-home.mjs <nf executable> <a home with nf.db> [--reads-only]");
const exe = resolve(exeArg);
const source = resolve(homeArg);
const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "nf-measure-")));
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

function copyOf(name, repo) {
  const home = join(dir, name);
  mkdirSync(join(home, "artifacts"), { recursive: true });
  copyFileSync(join(source, "nf.db"), join(home, "nf.db"));
  writeFileSync(join(home, "machine-id"), readFileSync(join(source, "machine-id")));
  writeFileSync(join(home, "config.yaml"), "sync:\n  intervalMinutes: 0\n");
  const db = new DatabaseSync(join(home, "nf.db"));
  db.exec("BEGIN");
  db.prepare("SELECT id FROM projects").all().forEach(({ id }, index) => db.prepare("UPDATE projects SET root_path = ? WHERE id = ?").run(index === 0 ? repo : join(dir, `absent-${index}`), id));
  db.prepare("UPDATE attempts SET worktree = ? WHERE worktree IS NOT NULL").run(join(dir, "absent-tree"));
  for (const { id, path } of db.prepare("SELECT id, path FROM attempt_attachments").all()) {
    const file = join(home, "artifacts", `${id}${/\.\w+$/.exec(path)?.[0] ?? ""}`);
    writeFileSync(file, PNG);
    db.prepare("UPDATE attempt_attachments SET path = ? WHERE id = ?").run(file, id);
  }
  db.exec("COMMIT");
  db.close();
  return home;
}

const nowhere = Object.fromEntries(["T3_STATE", "PI_SESSIONS", "PRICES", "T3_CLI", "TAILSCALE_CLI"].map((name) => [`NF_${name}`, join(dir, `absent-${name}`)]));
const kept = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(?:NF_|T3CODE_|T3_|PI_|NODE_|GH_|PATH$)/i.test(key)));
const bin = join(dir, "bin");

function launch(side, home) {
  const [command, ...before] = side === "ts" ? [process.execPath, BIN] : [exe];
  const env = { ...kept, ...nowhere, PATH: `${bin};${process.env.PATH}`, NF_HOME: home, NF_OFFLINE: "1", NF_FAKE_GH_DIR: bin, NF_FAKE_GH_LOG: join(dir, "gh.log"), USERPROFILE: join(dir, "user"), HOME: join(dir, "user") };
  const child = spawn(command, [...before, "serve", "--port", "0"], { cwd: home, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  let out = "";
  return new Promise((found, failed) => {
    child.stderr.on("data", (chunk) => (out += chunk));
    child.stdout.on("data", (chunk) => {
      out += chunk;
      const port = /http:\/\/localhost:(\d+)\//.exec(out)?.[1];
      if (port !== undefined) found({ child, port: Number(port), home });
    });
    child.once("exit", (code) => failed(new Error(`the server of ${side} ended with ${code}`)));
  });
}
const stop = ({ child }) =>
  new Promise((done) => {
    child.removeAllListeners("exit");
    child.once("exit", done);
    child.kill();
  });

const get = (server, path, headers = {}) =>
  send(server.port, Buffer.from([`GET ${path} HTTP/1.1`, `Host: 127.0.0.1:${server.port}`, "Connection: close", ...Object.entries(headers).map(([name, value]) => `${name}: ${value}`), "", ""].join("\r\n"), "latin1"), false, 60_000);
const jsonOf = async (server, path) => JSON.parse((await get(server, path)).body.toString("utf8"));

async function readsOf(server) {
  const board = await jsonOf(server, "/api/board");
  const projects = board.projects.map((project) => project.prefix ?? project.id);
  const paths = ["/api/board", ...projects.map((project) => `/api/board?project=${project}`)];
  for (const project of ["", ...projects.map((name) => `project=${name}&`)]) paths.push(`/api/questions?${project}`, `/api/questions?${project}state=closed`, `/api/questions?${project}state=waiting`);
  for (const project of projects) paths.push(`/api/git/repos?project=${project}`);
  for (const task of board.tasks) paths.push(`/api/tasks/${task.id}/branch`, `/api/git/worktree?task=${task.id}`);
  for (const task of board.tasks) for (const file of task.attachments ?? []) paths.push(file.src, ...(file.srcDark === undefined ? [] : [file.srcDark]));
  return { tasks: board.tasks.map((task) => task.id), paths: [...new Set(paths)].filter((path) => path?.startsWith("/")) };
}

async function compareReads(ts, blood) {
  const since = new Date(Date.now() - 60_000).toISOString();
  const textOf = ({ status, headers, body }, { home }) =>
    [status, headers["content-type"], headers.etag, body.toString("latin1")].join("\n").replaceAll(JSON.stringify(home).slice(1, -1), "HOME").replaceAll(/20\d\d-\d\d-\d\dT[\d:.]+Z/g, (at) => (at >= since ? "NOW" : at));
  const { paths } = await readsOf(ts);
  const counts = {};
  const different = [];
  const work = paths.values();
  const worker = async () => {
    for (const path of work) {
      const [left, right] = await Promise.all([ts, blood].map(async (server) => textOf(await get(server, path), server)));
      const group = path.startsWith("/artifacts/") ? "/artifacts" : path.replace(/\?.*|(?<=tasks\/)[^/]+/g, "");
      counts[group] ??= { same: 0, different: 0, KiB: 0 };
      const status = `status ${left.slice(0, 3)}`;
      counts[group][status] = (counts[group][status] ?? 0) + 1;
      counts[group][left === right ? "same" : "different"] += 1;
      counts[group].KiB += Math.round(left.length / 1024);
      if (left !== right) different.push({ group, sizes: `${left.length} and ${right.length}`, at: [...left].findIndex((char, index) => char !== right[index]) });
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  console.table(counts);
  if (different.length > 0) console.table(different.slice(0, 20));
  return different.length;
}

const median = (list) => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)];
const p95 = (list) => list.toSorted((a, b) => a - b)[Math.floor(list.length * 0.95)];
const ms = (value) => Number(value.toFixed(1));
async function timed(run) {
  const from = performance.now();
  const answer = await run();
  return [performance.now() - from, answer];
}
const memoryOf = ({ child }) =>
  execFileSync("powershell", ["-NoProfile", "-Command", `$p = Get-Process -Id ${child.pid}; "$($p.WorkingSet64) $($p.PrivateMemorySize64)"`], { encoding: "utf8" }).trim().split(" ").map((bytes) => Math.round(Number(bytes) / 1048576));

/** Every measure takes turns between the sides, so what else the machine does weighs on both. */
async function measure(homes) {
  const sides = Object.keys(homes);
  const of = Object.fromEntries(sides.map((side) => [side, { starts: [], colds: [], warm: [], unchanged: [], branches: [], answered: new Set() }]));
  for (let round = 0; round < 9; round += 1) {
    for (const side of sides) {
      const [taken, server] = await timed(() => launch(side, homes[side]));
      const [health] = await timed(() => get(server, "/api/health"));
      const [cold] = await timed(() => get(server, "/api/board"));
      await stop(server);
      if (round === 0) continue;
      of[side].starts.push(taken + health);
      of[side].colds.push(cold);
    }
  }
  for (const side of sides) running.push((of[side].server = await launch(side, homes[side])));
  await new Promise((resume) => setTimeout(resume, 1_500));
  for (const one of Object.values(of)) one.atRest = memoryOf(one.server);
  for (const one of Object.values(of)) {
    const first = await get(one.server, "/api/board");
    one.size = Math.round(first.body.length / 1024);
    one.etag = first.headers.etag;
    one.tasks = (await readsOf(one.server)).tasks;
  }
  const { tasks } = of[sides[0]];
  const board = ({ server }) => get(server, "/api/board");
  const unchanged = ({ server, etag }) => get(server, "/api/board", { "If-None-Match": etag });
  const branch = ({ server }, i) => get(server, `/api/tasks/${tasks[i % tasks.length]}/branch`);
  const turns = async (count, name, run) => {
    for (let i = 0; i < count; i += 1) for (const one of Object.values(of)) one[name].push((await timed(() => run(one, i)))[0]);
  };
  await turns(60, "warm", board);
  await turns(100, "unchanged", async (one) => one.answered.add((await unchanged(one)).status));
  await turns(60, "branches", branch);
  for (const one of Object.values(of)) {
    one.afterFew = memoryOf(one.server);
    for (let i = 0; i < 1_000; i += 1) await (i % 10 === 0 ? board(one) : i % 10 === 1 ? branch(one, i) : unchanged(one));
    one.afterMany = memoryOf(one.server);
  }
  await Promise.all(running.splice(0).map(stop));
  const row = ({ starts, colds, warm, unchanged: same, branches, answered, size, atRest, afterFew, afterMany }) => ({
    "start to first answer, ms": ms(median(starts)),
    "board cold, ms": ms(median(colds)), "board cold, best": ms(Math.min(...colds)),
    "board warm, ms": ms(median(warm)), "board warm p95": ms(p95(warm)),
    "board unchanged, ms": ms(median(same)), "unchanged p95": ms(p95(same)), "unchanged status": [...answered].join(),
    "task branch, ms": ms(median(branches)), "task branch p95": ms(p95(branches)),
    "board KiB": size,
    "memory at rest, MiB (private)": atRest.join(" / "),
    "after some 250 requests": afterFew.join(" / "),
    "after 1,000 more": afterMany.join(" / "),
  });
  return Object.fromEntries(sides.map((side) => [side, row(of[side])]));
}

const load = () => execFileSync("powershell", ["-NoProfile", "-Command", "(Get-CimInstance Win32_Processor | Measure-Object LoadPercentage -Average).Average"], { encoding: "utf8" }).trim();
const machine = () => `${load()} % CPU of ${cpus().length} cores, ${Math.round(freemem() / 2 ** 30)} of ${Math.round(totalmem() / 2 ** 30)} GiB free`;
const running = [];
try {
  mkdirSync(bin);
  mkdirSync(join(dir, "user"));
  buildFakeGh(bin);
  const repo = join(dir, "repo");
  execFileSync("git", ["clone", "-q", "--shared", "--no-checkout", ROOT, repo]);
  if (!existsSync(join(source, "nf.db"))) throw new Error("no nf.db in that home");
  const homes = { ts: copyOf("ts", repo), blood: copyOf("blood", repo) };
  running.push(...(await Promise.all(Object.entries(homes).map(([side, home]) => launch(side, home)))));
  const different = await compareReads(...running);
  await Promise.all(running.splice(0).map(stop));
  process.exitCode = different === 0 ? 0 : 1;
  if (readsOnly === undefined) {
    console.log(`machine before: ${machine()}`);
    const table = await measure(homes);
    console.table(Object.fromEntries(Object.keys(table.ts).map((name) => [name, { ts: table.ts[name], blood: table.blood[name] }])));
    console.log(`machine after: ${machine()}`);
  }
} finally {
  await Promise.all(running.map(stop));
  rmSync(dir, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });
}
