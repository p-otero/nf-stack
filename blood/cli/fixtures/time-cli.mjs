// node time-cli.mjs <nf.exe> <the package's bin/nf.js> [runs]: how long each side takes over the same
// invented home, in turns, as the median of its runs. The first run of each is left out.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { oddSessions, oddState } from "../../sources/fixtures/odd-t3.mjs";
import { RATES, fillStore } from "../../usage/fixtures/odd-store.mjs";

const [exe, launcher, runs = "30"] = process.argv.slice(2);
const work = realpathSync.native(mkdtempSync(join(tmpdir(), "nf-time-")));
const at = (name) => join(work, name);
for (const name of ["home", "user", "repo", "empty"]) mkdirSync(at(name));
oddState(at("state.sqlite"), { rows: 3000, strange: 0 });
oddSessions(at("pi"), (path, text) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
});
writeFileSync(at("rates.json"), JSON.stringify({ fetchedAtMs: Date.UTC(2026, 0, 4), document: RATES }));
execFileSync("git", ["init", "-q"], { cwd: at("repo") });
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:NF_|T3|NODE_)/.test(name))),
  HOME: at("user"), USERPROFILE: at("user"), NF_HOME: at("home"), NF_OFFLINE: "1", NF_T3_STATE: at("state.sqlite"), NF_PI_SESSIONS: at("pi"), NF_PRICES: at("rates.json"), NF_T3_CLI: at("none.cmd"),
};
const sides = { ts: ["node", [resolve(launcher)]], blood: [resolve(exe), []] };
const once = (side, args) => {
  const started = performance.now();
  const done = spawnSync(sides[side][0], [...sides[side][1], ...args], { cwd: at("repo"), env, encoding: "utf8" });
  const ms = performance.now() - started;
  if (done.status !== 0) throw new Error(`${side} nf ${args.join(" ")}: ${done.stderr}`);
  return { ms, out: done.stdout };
};
once("ts", ["init", "--prefix", "LA", "--name", "lamp"]);
fillStore(join(at("home"), "nf.db"), { tasks: 150, events: 5000, spawns: 400 });

const busy = () => {
  const of = cpus().map(({ times }) => times);
  const idle = of.reduce((sum, one) => sum + one.idle, 0);
  return { idle, all: of.reduce((sum, one) => sum + Object.values(one).reduce((a, b) => a + b, 0), 0) };
};
const load = async () => {
  const before = busy();
  await new Promise((done) => setTimeout(done, 2000));
  const after = busy();
  return Math.round(100 - (100 * (after.idle - before.idle)) / (after.all - before.all));
};
console.log(`other programs use ${await load()}% of ${cpus().length} threads`);
const middle = (values) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];
for (const args of [["--version"], ["status"], ["task", "list"], ["task", "show", "T-001"], ["stats"], ["task", "check", "T-001", "--item", "1", "--result", "pass"]].map((words) => (words[0] === "--version" ? words : [...words, "--project", "Demo"]))) {
  const taken = { ts: [], blood: [] };
  let same = true;
  if (args.includes("check")) for (const side of ["ts"]) execFileSync(sides[side][0], [...sides[side][1], "task", "set", "T-001", "--reopen", "--status", "todo", "--add-acceptance", "x", "--project", "Demo"], { cwd: at("repo"), env, stdio: "ignore" });
  for (let n = 0; n <= Number(runs); n += 1) {
    const [ts, blood] = [once("ts", args), once("blood", args)];
    if (n === 0) same = ts.out === blood.out;
    else [taken.ts, taken.blood].forEach((list, index) => list.push([ts, blood][index].ms));
  }
  const [ts, blood] = [middle(taken.ts), middle(taken.blood)];
  console.log(`${args.join(" ").padEnd(60)} ts ${ts.toFixed(0).padStart(5)} ms   blood ${blood.toFixed(0).padStart(5)} ms   ${(ts / blood).toFixed(1)}x${same ? "" : "   (the answers differ)"}`);
}
console.log(`other programs use ${await load()}% of ${cpus().length} threads`);
rmSync(work, { recursive: true, force: true, maxRetries: 5 });
