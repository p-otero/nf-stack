// node compare-tests.mjs <probe>: runs the TypeScript tests of these modules in Node and repeats every
// operation they do with `nf.work`, over a copy of the same store. `ONLY` picks files by name.
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const packages = join(here, "../../../packages");
const probe = resolve(process.argv[2]);

/** Each file, how many processes share its tests and which tests; the slowest go first. */
const FILES = [
  ["cli/deliver", 6],
  ["cli/ui", 7],
  ["cli/smoke", 4, "^nf CLI under node"],
  // The tests of these groups build on each other.
  ["cli/smoke", 1, "^task and attempt lifecycle"],
  ["cli/smoke", 1, "^(?!nf CLI under node|task and attempt lifecycle)"],
  ["cli/review", 4],
  ["cli/reconcile", 4],
  ["cli/attempt-route", 4],
  ["core/review-decision", 4],
  ["core/ui-review", 4],
  ["cli/limits", 2],
  ["cli/reuse", 1],
  ["cli/notice", 1],
  ["core/questions", 1],
  ["core/attempt-verdicts", 1],
  ["core/coordinator-notifier", 2],
  ["core/outbox", 1],
  ["core/liveness", 1],
  ["core/notice-drain", 1],
  ["core/attempt-guards", 1],
  ["core/attachments", 1],
  ["core/coordinators", 1],
  ["core/limits", 1],
  ["core/parent-accept", 1],
  ["core/context", 1],
  ["core/reuse", 1],
  ["core/strategy", 1],
];
const CASES = [["attempt-cases", 5], ["message-cases", 4]];

const only = new RegExp(process.env.ONLY ?? "");
const jobs = [
  ...CASES.flatMap(([name, of]) => Array.from({ length: of }, (_, runner) => ({ name, file: join(here, `${name}.mjs`), runner, of, names: "" }))),
  ...FILES.flatMap(([name, of, names = ""]) => {
    const [area, test] = name.split("/");
    return Array.from({ length: of }, (_, runner) => ({ name, file: join(packages, area, "test", `${test}.test.ts`), runner, of, names }));
  }),
].filter(({ name }) => only.test(name));

/** Git for Windows puts a launcher in the path, which starts the real one: half of the processes. */
const gitFolder = resolve(execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim(), "../../bin");
const path = `${gitFolder}${delimiter}${process.env.PATH}`;
const work = mkdtempSync(join(tmpdir(), "nf-replay-"));
const run = (job, index) =>
  new Promise((done) => {
    const log = join(work, `${index}.jsonl`);
    writeFileSync(log, "");
    const started = performance.now();
    const child = spawn(process.execPath, [join(here, "replay.mjs"), job.file, String(job.runner), String(job.of), job.names], {
      env: {
        ...Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toUpperCase() !== "PATH")),
        PATH: path,
        NF_HOME: join(work, `home-${index}`),
        NF_MIRROR_PROBE: probe,
        NF_MIRROR_LOG: log,
        NF_COVER: process.env.NF_COVER ?? "",
        NODE_COMPILE_CACHE: join(work, "compiled"),
        NODE_NO_WARNINGS: "1",
        NODE_OPTIONS: `--import=${pathToFileURL(join(here, "replay-hooks.mjs")).href}`,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (out += chunk));
    child.on("close", () => {
      const last = out.trimEnd().split("\n").at(-1);
      const told = last.startsWith("{") ? JSON.parse(last) : { count: 0, failures: [`${basename(job.file)} ended early: ${out.slice(-1500)}`] };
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
await Promise.all(Array.from({ length: Math.max(2, availableParallelism() - 2) }, worker));
rmSync(work, { recursive: true, force: true, maxRetries: 5 });

const window = (text, other) => {
  let at = 0;
  while (at < text.length && text[at] === other[at]) at += 1;
  return text.slice(Math.max(0, at - 90), at + 110).replaceAll("\n", "\\n");
};
const all = results.flatMap(({ name, calls }) => calls.map((call) => ({ ...call, name })));
const compared = all.filter((call) => call.skipped === undefined);
const different = compared.filter((call) => !call.same);
for (const call of different.slice(0, Number(process.env.SHOW ?? 12)))
  console.log(`DIFFERENT ${call.op} in ${call.name}: ${call.test}\n  ts    ${window(call.ts, call.blood)}\n  blood ${window(call.blood, call.ts)}`);
const tally = (items, key) => {
  const counts = new Map();
  for (const item of items) counts.set(key(item), (counts.get(key(item)) ?? 0) + 1);
  return [...counts].sort(([a], [b]) => (a < b ? -1 : 1));
};
for (const [why, count] of tally(all.filter((call) => call.skipped !== undefined), (call) => `${call.op}: ${call.skipped}`)) console.log(`NOT COMPARED ${count} ${why}`);
for (const [texts, count] of tally(compared.filter((call) => call.below !== undefined), (call) => call.below.map((text) => text.slice(0, 90)).join(" | "))) console.log(`BELOW NF ${count} ${texts}`);
for (const { name, failures } of results) for (const failure of failures) console.log(`TEST FAILED in ${name}: ${failure.slice(0, 700)}`);
for (const [op, count] of tally(compared, (call) => call.op)) {
  const calls = compared.filter((call) => call.op === op);
  const mean = (part) => Math.round(calls.reduce((sum, call) => sum + call.ms[part], 0) / calls.length);
  const times = process.env.TIMES === undefined ? "" : `, ms: copy ${mean("copy")}, ts ${mean("ts")}, blood ${mean("blood")}`;
  console.log(`${op.padEnd(26)}${String(count).padStart(5)} calls, ${calls.filter((call) => call.failed !== undefined).length} refused, ${calls.filter((call) => call.wrote).length} wrote, ${calls.filter((call) => !call.same).length} different${times}`);
}
if (process.env.TIMES !== undefined) for (const { name, runner, ms } of results.toSorted((a, b) => b.ms - a.ms).slice(0, 12)) console.log(`${Math.round(ms)} ms ${name} ${runner}`);
const tests = results.reduce((sum, { count }) => sum + count, 0);
const failed = results.reduce((sum, { failures }) => sum + failures.length, 0);
console.log(`${compared.length - different.length} of ${compared.length} equal in ${tests} tests (${failed} failed), ${Math.round((performance.now() - started) / 1000)} s`);
process.exitCode = different.length === 0 && failed === 0 && compared.length > 0 ? 0 : 1;
