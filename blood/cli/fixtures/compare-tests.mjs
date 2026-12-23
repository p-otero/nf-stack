// node compare-tests.mjs <nf.exe>: runs the project's own CLI tests with the Blood executable in place
// of `nf`, and compares each of its answers with the TypeScript CLI's. `ONLY` picks files
// by name and `TESTS` tests of the workflow cases.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const tests = join(here, "../../../packages/cli/test");
const exe = resolve(process.argv[2] ?? "");
if (!existsSync(exe)) throw new Error(`no executable at ${exe}`);

/** Each file, how many processes share its tests and which tests; the slowest go first. */
const FILES = [
  ["deliver", 12],
  ["ui", 11],
  ["smoke", 4, "^nf CLI under node"],
  // The tests of these groups build on each other.
  ["smoke", 1, "^task and attempt lifecycle"],
  ["smoke", 1, "^(?!nf CLI under node|task and attempt lifecycle)"],
  ["review", 5],
  ["reconcile", 5],
  ["attempt-route", 5],
  ["clean", 5],
  ["golden", 5],
  ["policy", 5],
  ["design", 3],
  ["route", 4],
  ["t3", 3],
  ["limits", 2],
  ["task-brief", 2],
  ["reuse", 1],
  ["notice", 1],
  ["brief-lint", 1],
  ["busy", 1],
  ["coordinator", 1],
  ["skills", 1],
];
const only = new RegExp(process.env.ONLY ?? "");
const share = (name, file, of, names) => Array.from({ length: of }, (_, runner) => ({ name, file, runner, of, names }));
const jobs = [
  ...share("workflow-cases", join(here, "workflow-cases.mjs"), 13, process.env.TESTS ?? ""),
  ...share("workflow-json", join(here, "workflow-cases.mjs"), 7, "^(?:projects|tasks|attempts|questions|policy)"),
  ...FILES.flatMap(([name, of, names = ""]) => share(name, join(tests, `${name}.test.ts`), of, names)),
].filter(({ name }) => only.test(name));

/** Git for Windows puts a launcher in the path, which starts the real one: half of the processes. */
const gitFolder = resolve(execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim(), "../../bin");
const path = `${gitFolder}${delimiter}${process.env.PATH}`;
const kept = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:NF_|T3CODE_|T3_|PI_|GIT_|NODE_|PATH$|TEMP$|TMP$|TMPDIR$)/i.test(name)));
const work = realpathSync.native(mkdtempSync(join(tmpdir(), "nft-")));
const run = (job, index) =>
  new Promise((done) => {
    const place = (name) => {
      const folder = join(work, String(index), name);
      mkdirSync(folder, { recursive: true });
      return folder;
    };
    const [world, user, scratch] = [place("w"), place("user"), place("s")];
    const log = join(work, `${index}.jsonl`);
    writeFileSync(log, "");
    const started = performance.now();
    const child = spawn(process.execPath, [join(here, "../../work/fixtures/replay.mjs"), job.file, String(job.runner), String(job.of), job.names], {
      env: {
        ...kept,
        PATH: path,
        TEMP: world, TMP: world, TMPDIR: world,
        HOME: user, USERPROFILE: user, APPDATA: user, LOCALAPPDATA: user,
        NF_HOME: join(user, "nf"),
        NF_OFFLINE: "1",
        NF_T3_STATE: join(user, "statev2.sqlite"),
        NF_PRICES: join(user, "prices.json"),
        NF_PI_SESSIONS: join(user, "sessions"),
        NF_T3_CLI: join(user, "no-t3.cmd"),
        NF_CASES_JSON: job.name === "workflow-json" ? "1" : "",
        NF_MIRROR_EXE: exe,
        NF_MIRROR_LOG: log,
        NF_COVER: process.env.NF_COVER ?? "",
        NF_MIRROR_SCRATCH: scratch,
        NODE_COMPILE_CACHE: join(work, "compiled"),
        NODE_NO_WARNINGS: "1",
        NODE_OPTIONS: `--import=${pathToFileURL(join(here, "mirror-hooks.mjs")).href}`,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (out += chunk));
    child.on("close", () => {
      const last = out.trimEnd().split("\n").at(-1);
      const told = last.startsWith("{") ? JSON.parse(last) : { count: 0, failures: [`ended early: ${out.slice(-1500)}`] };
      const calls = readFileSync(log, "utf8").split("\n").filter((line) => line !== "").map((line) => JSON.parse(line));
      done({ ...job, ...told, calls, ms: performance.now() - started });
    });
  });

const results = [];
let next = 0;
const worker = async () => {
  while (next < jobs.length) {
    const index = next++;
    results.push(await run(jobs[index], index));
  }
};
const started = performance.now();
await Promise.all(Array.from({ length: Number(process.env.WIDTH ?? Math.max(2, availableParallelism() - 3)) }, worker));
rmSync(work, { recursive: true, force: true, maxRetries: 5 });

const window = (text, other) => {
  let at = 0;
  while (at < text.length && text[at] === other[at]) at += 1;
  return text.slice(Math.max(0, at - 90), at + 160).replaceAll("\n", "\\n");
};
const all = results.flatMap(({ name, calls }) => calls.map((call) => ({ ...call, name })));
const compared = all.filter((call) => call.skipped === undefined);
const different = compared.filter((call) => !call.same);
for (const call of different.slice(0, Number(process.env.SHOW ?? 12)))
  console.log(`DIFFERENT nf ${call.args.join(" ").slice(0, 200)}\n  in ${call.name}: ${call.test}\n  ts    ${window(call.ts, call.blood)}\n  blood ${window(call.blood, call.ts)}`);
for (const call of all) if (call.skipped !== undefined) console.log(`NOT COMPARED nf ${call.args.join(" ").slice(0, 80)}: ${call.skipped}`);
for (const { name, failures } of results) for (const failure of failures) console.log(`TEST FAILED in ${name}: ${failure.slice(0, 700)}`);
const tally = (items, key) => {
  const groups = Map.groupBy(items, key);
  return [...groups].sort(([a], [b]) => (a < b ? -1 : 1));
};
for (const [why, calls] of tally(compared.filter((call) => call.excused !== undefined), (call) => call.excused)) console.log(`KNOWN ${calls.length} calls only differ in ${why}`);
if (process.env.OPS !== undefined)
  for (const [op, calls] of tally(compared, (call) => call.op.replace(/ (?:[A-Z]+-\d+.*|-.*)$/, "")))
    console.log(`${op.padEnd(26)}${String(calls.length).padStart(5)} calls, ${calls.filter((call) => call.json).length} json, ${calls.filter((call) => call.code !== 0).length} refused, ${calls.filter((call) => call.wrote).length} wrote, ${calls.filter((call) => !call.same).length} different`);
if (process.env.REFUSALS !== undefined)
  for (const [said, calls] of tally(compared.filter((call) => call.code !== 0), (call) => `${call.op.replace(/ (?:[A-Z]+-\d+.*|-.*)$/, "")}: ${call.said.trim()}`)) console.log(`REFUSED ${String(calls.length).padStart(4)} ${said}`);
for (const [name, runs] of tally(results, ({ name }) => name)) {
  const [count, failed] = [runs.reduce((sum, one) => sum + one.count, 0), runs.reduce((sum, one) => sum + one.failures.length, 0)];
  const calls = compared.filter((call) => call.name === name);
  console.log(`${name.padEnd(16)}${String(count - failed).padStart(4)} of ${count} tests pass, ${calls.filter((call) => call.same).length} of ${calls.length} calls equal, slowest part ${Math.round(Math.max(...runs.map(({ ms }) => ms)) / 1000)} s`);
}
const failed = results.reduce((sum, { failures }) => sum + failures.length, 0);
console.log(`${compared.length - different.length} of ${compared.length} calls equal, ${failed} tests failed, ${Math.round((performance.now() - started) / 1000)} s`);
process.exitCode = different.length === 0 && failed === 0 && compared.length > 0 ? 0 : 1;
