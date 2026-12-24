// Runs the TS CLI and a Blood build over the same command lines and compares stdout, stderr and exit code
// byte by byte. Neither run sees the real home: every one gets a temporary NF_HOME, HOME and USERPROFILE.
// Usage: node blood/cli/fixtures/compare-cli.mjs <nf.exe> [filter | part/parts]
// The TS answers from its `main` in this process; one line in fifty also runs through its launcher.
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { cliImport } from "./blood-test.mjs";
import { covered, heard } from "../../work/fixtures/cover.mjs";

const exe = resolve(process.argv[2] ?? "");
const share = /^(\d+)\/(\d+)$/.exec(process.argv[3] ?? "");
const [part, parts] = share === null ? [1, 1] : [Number(share[1]), Number(share[2])];
const filter = share === null ? process.argv[3] : undefined;
if (!existsSync(exe)) throw new Error(`no executable at ${exe}`);

const root = fileURLToPath(new URL("../../../", import.meta.url));
const launcher = join(root, "packages/cli/bin/nf.js");
const { HELP_COMMANDS } = await cliImport("help.ts");
const { COMMAND_SPECS } = await cliImport("command-specs.ts");
const { dispatchedPaths, COMMANDS } = await cliImport("dispatch.ts");

const work = realpathSync(mkdtempSync(join(tmpdir(), "nf-cmp-")));
process.on("exit", () => {
  process.chdir(tmpdir());
  rmSync(work, { recursive: true, force: true, maxRetries: 5 });
});
const place = (name) => {
  const path = join(work, name);
  mkdirSync(path, { recursive: true });
  return path;
};
const user = place("user");
const repo = place("repo");
const homes = { ts: place("ts-home"), blood: place("bl-home") };
const kept = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !/^(NF_|T3CODE_|T3_|GIT_|NODE_)/i.test(name)),
);
const envOf = (home, more = {}) => ({
  ...kept, HOME: user, USERPROFILE: user, NF_HOME: home, NF_OFFLINE: "1",
  NF_T3_STATE: join(user, "statev2.sqlite"), NF_PRICES: join(user, "prices.json"), NF_PI_SESSIONS: join(user, "sessions"), NF_T3_CLI: join(user, "no-t3.cmd"), ...more,
});

const run = (command, args, { env, input }) =>
  new Promise((done) => {
    const child = spawn(command, args, { cwd: repo, env, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"] });
    const out = [], err = [];
    child.stdout.on("data", (chunk) => out.push(chunk));
    child.stderr.on("data", (chunk) => err.push(chunk));
    const late = setTimeout(() => child.kill(), 30_000);
    child.on("close", (code) => done({ code, out: Buffer.concat(out).toString("latin1"), err: Buffer.concat(err).toString("latin1") }, clearTimeout(late)));
    if (input !== undefined) {
      child.stdin.on("error", () => undefined);
      child.stdin.end(input);
    }
  });

const files = { "source.md": "Do it.\nNever touch the port.\n", "same.md": "- Never touch the port.\n", "more.md": "Never touch the port.\nDo not use año 😀 names.\n\tMust not wait.\n", "empty.md": "", "body.md": "done\n" };
for (const [name, text] of Object.entries(files)) writeFileSync(join(repo, name), text);
writeFileSync(join(repo, "bad.md"), Buffer.from([0x4e, 0x65, 0x76, 0x65, 0x72, 0x20, 0xff, 0xfe, 0x0a]));

/** The window is only in the Blood program: its lines leave the help before it is compared. */
const withoutApp = (text) => text
  .replace(/^  app +open the live board in its own window\n/m, "")
  .replace(/^nf app - [\s\S]*?\n(?=nf serve - )/m, "")
  .replace(/,?\{"path":"app",.*?\}(?=,\{"path":"serve")/, "");

/** Command lines both must answer alike. */
const cases = [];
const add = (args, options = {}) => cases.push({ args, ...options });
const paths = dispatchedPaths();

for (const args of [[], ["help"], ["--help"], ["-h"], ["--version"], ["-v"], ["version"], ["version", "--nope"], ["-v", "x"], ["help", "--all"], ["help", "--all", "--json"], ["help", "--all", "task"], ["help", "--json"], ["help", "--actor", "user"], ["help", "--actor"], ["help", "--project=x", "task", "set"], ["help", "task", "set", "--project", "demo"], ["help", "--json", "task", "set"], ["help", "--nope"], ["help", "-x", "task"], ["help", "--", "task"], ["help", "--all", "--nope"], ["help", "frobnicate"], ["help", "frobnicate", "x y"], ["help", "año"], ["help", ""], ["help", "task", ""], ["help", "task", "foo"], ["help", "task", "set", "more"], ["help", "help"], ["help", "version"], ["help", "constructor"], ["help", "status", "x"], ["help", "-h"], ["help", "--help", "task"]]) add(args);
for (const path of HELP_COMMANDS) {
  add(["help", ...path.split(" ")]);
  if (path !== "help") add([...path.split(" "), "--help"]);
  if (path !== "help") add([...path.split(" "), "word", "-h", "--json"]);
}
for (const args of [["frobnicate"], ["frobnicate", "--help"], ["frobnicate", "x", "-h"], ["ñandú"], ["😀", "a"], ["a b"], [""], ["-x"], ["--json"], ["--project", "x"], ["--nope", "--help"], ["constructor"], ["toString"], ["__proto__"], ["TASK"]]) add(args);
for (const [name, { subcommands }] of Object.entries(COMMANDS)) {
  if (subcommands === undefined || name === "serve") continue;
  for (const rest of [[], [""], ["foo"], ["año", "x"], ["--json"], ["constructor"], ["__proto__", "--x"], ["foo", "--help"]]) add([name, ...rest]);
}

const flagsOf = (path) => Object.entries(COMMAND_SPECS[path] ?? {});
for (const path of paths) {
  if (COMMAND_SPECS[path] === undefined) continue;
  const words = path.split(" ");
  for (const rest of [["--nope"], ["--nope=1"], ["-x"], ["-año"], ["--ñ"], ["--json=1"], ["--project"], ["--actor"], ["--project", "--json"], ["a", "b", "c", "d"], ["--", "--nope", "b", "c"], ["--help=1"]]) add([...words, ...rest]);
  for (const [flag, { type }] of flagsOf(path)) {
    if (type === "string") {
      add([...words, `--${flag}`]);
      add([...words, `--${flag}`, "--json"]);
      add([...words, `--${flag}`, "a", `--${flag}`, "-h", "--nope"]);
    } else add([...words, `--${flag}=x`]);
  }
}

const task = "HV-001";
const attempt = "HV-001-A1";
for (const line of [
  ["project", "set"],
  ["question", "ask"], ["question", "ask", "--thread", ""], ["question", "ask", "--thread", "t"],
  ["question", "list", "--all", "--state", "waiting"], ["question", "list", "--state", "x"], ["question", "list", "--state", ""], ["question", "list", "--all-projects", "--state", "año"],
  ["question", "withdraw"], ["question", "withdraw", "Q-1"], ["question", "withdraw", "Q-1", "--reason", "x", "--actor", "me"],
  ["question", "answered"], ["question", "answered", "Q-1", "--actor", ""],
  ["task", "add"], ["task", "add", "--goal", "g"], ["task", "add", "--title", "t"], ["task", "add", "--title", "", "--goal", "g"], ["task", "add", "--title", "t", "--goal", "g", "--ui", "--no-ui"], ["task", "add", "--title", "t", "--goal", "g", "--actor", "ñ"],
  ["task", "list", "--status", "x"], ["task", "list", "--status", "todo", "--status", "nope"],
  ["task", "show"], ["task", "set"], ["task", "set", task], ["task", "set", task, "--json"], ["task", "set", task, "--reopen"], ["task", "set", task, "--reason", "x"],
  ["task", "set", task, "--ui", "--no-ui"], ["task", "set", task, "--blocker", "{no"], ["task", "set", task, "--blocker", " "],
  ["task", "set", task, "--acceptance", "a", "--add-acceptance", "b"], ["task", "set", task, "--acceptance", "a", "--remove-acceptance", "x"],
  ["task", "set", task, "--remove-acceptance", "x"], ["task", "set", task, "--remove-acceptance", ""], ["task", "set", task, "--remove-acceptance", "-1"], ["task", "set", task, "--remove-acceptance", "1", "--remove-acceptance", "1.5"],
  ["task", "set", task, "--status", "todo", "--actor", "me"], ["task", "set", task, "--status", "todo", "--override"], ["task", "set", task, "--status", "todo", "--override", "--reason", " \u00a0"],
  ["task", "approve"], ["task", "approve", task, "--actor", "x"], ["task", "accept"], ["task", "accept", task, "--actor", "x"], ["task", "accept", task, "--override"],
  ["task", "reject"], ["task", "reject", task], ["task", "reject", task, "--comment", ""], ["task", "reject", task, "--comment", "c", "--actor", "x"],
  ["task", "intervene"], ["task", "intervene", task], ["task", "intervene", task, "--note", "n", "--actor", "x"],
  ["task", "check"], ["task", "check", task, "--item", "x"], ["task", "check", task, "--item", "1.0"], ["task", "check", "--item", "1"], ["task", "check", task, "--item", "1"], ["task", "check", task, "--item", "1", "--result", "pass", "--actor", "x"],
  ["task", "depend"], ["task", "depend", task], ["task", "depend", task, "--on", task, "--actor", "x"], ["task", "depend", task, "--on", task, "--kind", "x"], ["task", "depend", task, "--on", task, "--kind", "needs", "--parent"],
  ["task", "deliver"], ...["", "x", "1,", ",1", "1 2", "1;2", "ALL", "-1"].map((pass) => ["task", "deliver", task, "--pass", pass]), ["task", "deliver", task, "--pass", " 1 , 2 ", "--actor", "x"], ["task", "deliver", task, "--pass", " all ", "--actor", "x"],
  ["attempt", "start"], ["attempt", "start", task], ["attempt", "start", task, "--repair-of"], ["attempt", "start", task, "--repair-of", "--json"], ["attempt", "start", task, "--repair-of", " "], ["attempt", "start", task, "--repair-of="], ["attempt", "start", task, "--repair-off", "x"], ["attempt", "start", task, "--repair-of", attempt, "--actor", "x"],
  ["attempt", "start", task, "--kind", "review", "--provider", "p", "--model", "m"], ["attempt", "start", task, "--kind", "review", "--mechanism", "x", "--provider", "p", "--model", "m", "--options", "{no"], ["attempt", "start", task, "--kind", "review", "--mechanism", "x", "--provider", "p", "--model", "m", "--actor", "x"], ["attempt", "start", task, "--mechanism", "x"],
  ["attempt", "update"], ["attempt", "update", attempt, "--actor", "x"], ["attempt", "update", attempt, "--add-fallback", "{no"],
  ...["{no", "{}", "[]", "null", "1", '{"command":"x"}', '{"command":1,"result":"pass"}', '{"command":"x","result":null}', '{"command":"x","result":"pass","detail":1}'].map((check) => ["attempt", "update", attempt, "--add-check", check]), ["attempt", "update", "--add-check", '{"command":"x","result":"pass","detail":null,"more":1}'],
  ["attempt", "finish"], ["attempt", "finish", "--override"], ["attempt", "finish", attempt], ["attempt", "finish", attempt, "--status", "completed", "--actor", "x"],
  ["attempt", "report"], ["attempt", "report", attempt], ["attempt", "report", attempt, "--kind", "checkpoint", "--file", "missing año.md"], ["attempt", "report", attempt, "--kind", "checkpoint", "--file", "."], ["attempt", "report", attempt, "--kind", "checkpoint", "--file", "body.md", "--actor", "x"],
  ...["", "1", "1=", "1= ", "=x", "x=1", "# 1=x", "1 2=x", "-1=x"].map((check) => ["attempt", "report", attempt, "--kind", "checkpoint", "--check", check]), ["attempt", "report", attempt, "--kind", "checkpoint", "--check", " #1 = a", "--check", "01=b"], ["attempt", "report", attempt, "--kind", "checkpoint", "--check", "1=a\nb", "--check", "2=b", "--file", "body.md", "--actor", "x"],
  ["attempt", "reconcile", "--stall-minutes", "0"], ["attempt", "reconcile", "--stall-minutes", "x"], ["attempt", "reconcile", "--stall-minutes", "00"],
  ["attempt", "attach"], ["attempt", "attach", "--file", "body.md"], ["attempt", "attach", attempt, "--file", "body.md", "--actor", "x"],
  ["attempt", "detach"], ["attempt", "detach", attempt], ["attempt", "detach", attempt, "x", "--actor", "x"], ["attempt", "show"],
  ["sync", "--source", "x"], ["sync", "--source", ""], ["sync", "--source", "T3"],
  ["stats", "x"], ["stats", "task"], ["stats", "task", task, "--by", "model"], ["stats", "task", task, "--profile-breakdown"], ["stats", "task", task, "--all-projects"], ["stats", "--by", "x"], ["stats", "--by", ""], ["stats", "--by", "x", "--project"], ["stats", "--project", "--by", "x"],
  ...["task", "review", "context", "strategy", "x"].map((by) => ["stats", "--by", by, "--profile-breakdown"]), ["stats", "--profile-breakdown"], ["stats", "a", "b", "c"],
  ["serve", "foo"], ["serve", "--private", "x"], ["serve", "--private", ""], ["serve", "--private", "on", "--port", "1"], ["serve", "--private", "on", "--background"], ...["x", "-1", "65536", "1.5", "0x1ffff"].map((port) => ["serve", "--port", port]),
  ...["x", "0", "65536", "", "1e9"].map((port) => ["t3", "init", "--port", port]),
  ["policy", "check", "--file", "missing.json"], ["policy", "propose", "--file", "missing.json"], ["policy", "check", "--file", "."], ["policy", "apply", "--file", "missing.json"], ["policy", "apply"],
  ["policy", "resolve"], ["policy", "resolve", "p", "--exclude", "x"], ["policy", "resolve", "p", "--exclude", "a:b", "--exclude", ":b"], ["policy", "resolve", "p", "--exclude", "a:"],
  ["review", "decide"],
  ["route", "block"], ["route", "block", "--provider", "p"], ["route", "block", "--provider", "p", "--model", "m"], ["route", "block", "--provider", "p", "--model", "m", "--reason", "x"], ...["x", "", "2026-13-01", "2026-02-30T00:00:00Z", "2026-1-1x"].map((at) => ["route", "block", "--provider", "p", "--model", "m", "--reason", "quota", "--reset-at", at]),
  ["route", "unblock"], ["route", "unblock", "--provider", "p"], ["route", "unblock", "--model", "m"], ["route", "unblock", "--all", "--model", "m"],
  ["route", "probe-result"], ["route", "probe-result", "ok"], ["route", "probe-result", "--provider", "p", "--model", "m"], ["route", "probe-result", "x", "--provider", "p", "--model", "m"],
  ["clean", "--older-than", "x"], ["clean", "--keep-backups", "0"], ["clean", "--keep-boards", "x"], ["clean", "--keep-backups", "-1"], ["clean", "--older-than", ""],
  ["backup", "x"], ["skills", "link", "x"], ["setup", "x"], ["init", "x"], ["status", "x"],
  ["brief", "lint"], ["brief", "lint", "same.md"], ["brief", "lint", "--source", "source.md"], ["brief", "lint", "same.md", "--source", "missing.md"], ["brief", "lint", "missing año.md", "--source", "source.md"], ["brief", "lint", ".", "--source", "source.md"],
  ...["same.md", "more.md", "empty.md", "source.md", "bad.md"].flatMap((worker) => [["brief", "lint", worker, "--source", "source.md"], ["brief", "lint", worker, "--source", "source.md", "--json"]]), ["brief", "lint", "source.md", "--source", "empty.md"], ["brief", "lint", "more.md", "--source", "empty.md", "--json"], ["brief", "lint", "same.md", "--source", "source.md", "--attempt", attempt, "--actor", "x"],
]) add(line);
add(["attempt", "report", attempt, "--kind", "checkpoint", "--actor", "x"], { input: "" });
add(["attempt", "report", attempt, "--kind", "checkpoint", "--actor", "x"], { input: "ñandú 😀\n".repeat(20_000) });
add(["question", "ask", "--thread", "t", "--title", "t", "--context", "-", "--actor", "x", "--nope"], { input: "x" });

const wanted = cases.filter(({ args }) => filter === undefined || args.join(" ").includes(filter)).filter((_, index) => index % parts === part - 1);

spawnSync("git", ["init", "-q", "-b", "main"], { cwd: repo });
for (const name of Object.keys(process.env)) if (kept[name] === undefined) delete process.env[name];
Object.assign(process.env, envOf(homes.ts));
process.chdir(repo);
process.emitWarning = () => undefined;
const { main } = await cliImport("main.ts");
const runTs = async ({ args, input = "" }, env = process.env) => {
  const result = { code: 0, out: "", err: "" };
  const latin1 = (text) => Buffer.from(text, "utf8").toString("latin1");
  const io = { out: (text) => (result.out += latin1(text)), err: (text) => (result.err += latin1(text)), readStdin: async () => input };
  result.code = await covered(() => main([...args], io, { ...env }, repo));
  return result;
};
for (const args of [["init", "--prefix", "HV", "--name", "havana"], ["task", "add", "--title", "one", "--goal", "g", "--acceptance", "a"]]) {
  const done = await runTs({ args });
  if (done.code !== 0) throw new Error(`nf ${args.join(" ")}: ${done.err}`);
}
for (const name of readdirSync(homes.ts)) copyFileSync(join(homes.ts, name), join(homes.blood, name));

/** The temporary folders are the only thing a run may name that changes between runs. */
const settled = (result, home) => {
  const clean = (text) => {
    let out = text;
    for (const [path, name] of [[home, "<HOME>"], [repo, "<REPO>"], [user, "<USER>"], [work, "<WORK>"]])
      for (const form of [path, JSON.stringify(path).slice(1, -1)]) out = out.replaceAll(Buffer.from(form, "utf8").toString("latin1"), name);
    return out;
  };
  return { code: result.code, out: clean(result.out), err: clean(result.err) };
};

const differences = [];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const each = async (items, width, work) => {
  const next = items.values();
  await Promise.all(Array.from({ length: width }, async () => { for (const item of next) await work(item); }));
};
const started = Date.now();
const answers = [];
for (const one of wanted) answers.push({ one, ts: settled(await runTs(one), homes.ts) });
const launched = answers.filter((_, index) => index % 50 === 0);
const throughLauncher = each(launched, 3, async ({ one, ts }) => {
  const found = settled(await run("node", [launcher, ...one.args], { env: envOf(homes.ts), input: one.input }), homes.ts);
  if (!same(found, ts)) throw new Error(`the TS launcher and its main differ on ${JSON.stringify(one.args)}: ${JSON.stringify([found, ts])}`);
});
await each(answers, 4, async ({ one, ts }) => {
  const found = settled(await run(exe, one.args, { env: envOf(homes.blood), input: one.input }), homes.blood);
  if (one.args.some((word) => /help|^-h$/.test(word)) || one.args.length === 0) found.out = withoutApp(found.out);
  if (!same(found, ts)) differences.push({ args: one.args, wanted: ts, found });
  else heard(one.args.join(" ").slice(0, 200), [ts.out, ts.err], []);
});
await throughLauncher;
const timed = Date.now();
/** What both write into a home, with the names of the backups it ends up with. */
const inHome = async (name, prepare, lines) => {
  const outcome = {};
  for (const side of ["ts", "blood"]) {
    const home = join(work, `store-${side}`, `${stored} ${name.replaceAll('"', "")}`.trim());
    mkdirSync(home, { recursive: true });
    const { env = {}, release = () => undefined, known } = (await prepare(home)) ?? {};
    const results = [];
    for (const args of lines) {
      const full = envOf(env.NF_HOME ?? home, env);
      const result = side === "ts" ? await runTs({ args }, full) : await run(exe, args, { env: full });
      results.push(settled(result, home));
    }
    release();
    outcome.known = known;
    const backups = readdirSync(home, { recursive: true }).filter((path) => path.startsWith("backups")).toSorted();
    outcome[side] = JSON.parse(JSON.stringify({ results, backups }).replaceAll(/\d{8}T\d{6}Z(-\d+)?/g, "<STAMP>"));
  }
  stored += 1;
  if (!same(outcome.ts, outcome.blood)) storeDifferences.push({ name, ...outcome });
  else heard(name, outcome.ts.results.flatMap(({ out, err }) => [out, err]), []);
};
let stored = 0;
const storeDifferences = [];
const NODE_WORDS = "the words of Node for an error of the system";
const twice = [["backup"], ["backup", "--json"]];
const fixtures = join(root, "packages/core/test/fixtures");
const oldStore = (home) => {
  copyFileSync(join(fixtures, "nf-v2.db"), join(home, "nf.db"));
  copyFileSync(join(fixtures, "nf-v2.machine-id"), join(home, "machine-id"));
};
const versioned = (home, version) => {
  const db = new DatabaseSync(join(home, "nf.db"));
  db.exec(`CREATE TABLE t (a); PRAGMA user_version = ${version}`);
  db.close();
};
const old = (count) => (home) => {
  mkdirSync(join(home, "backups"));
  for (let day = 10; day < 10 + count; day += 1) writeFileSync(join(home, "backups", `nf-202501${day}T000000Z.db`), "x");
};
if (part === parts && (filter === undefined || "backup".includes(filter))) {
  await inHome("new home", () => undefined, twice);
  await inHome("año 日本 home", () => undefined, twice);
  await inHome("forward slashes", (home) => ({ env: { NF_HOME: home.replaceAll("\\", "/") } }), [...twice, ["policy", "apply"]]);
  await inHome("trailing slash", (home) => ({ env: { NF_HOME: `${home}\\` } }), twice);
  await inHome("dots", (home) => ({ env: { NF_HOME: `${home}\\x\\..\\.` } }), [...twice, ["policy", "apply"]]);
  await inHome("missing folders", (home) => ({ env: { NF_HOME: join(home, "a", "b") } }), twice);
  await inHome("old store", oldStore, twice);
  await inHome("newer store", (home) => versioned(home, 99), twice);
  await inHome("not a database", (home) => writeFileSync(join(home, "nf.db"), "x".repeat(5000)), [["backup"]]);
  await inHome("empty file", (home) => writeFileSync(join(home, "nf.db"), ""), [["backup"]]);
  await inHome("home is a file", (home) => { writeFileSync(join(home, "f"), ""); return { known: NODE_WORDS, env: { NF_HOME: join(home, "f") } }; }, [["backup"]]);
  await inHome("backups is a file", (home) => { writeFileSync(join(home, "backups"), ""); return { known: NODE_WORDS }; }, [["backup"]]);
  for (const keep of ["1", "3", "0", "-1", "x", "", " 2 ", "1e1", "2.5", "0x2"]) await inHome(`keep ${JSON.stringify(keep)}`, (home) => { old(12)(home); return { env: { NF_BACKUP_KEEP: keep } }; }, [["backup"]]);
  await inHome("locked", (home) => {
    const db = new DatabaseSync(join(home, "nf.db"));
    db.exec("CREATE TABLE t (a); BEGIN EXCLUSIVE");
    return { release: () => db.close() };
  }, [["backup"]]);
}

const waiting = differences.filter(({ found }) => found.err.includes("does not work in this build yet"));
const real = differences.filter((one) => !waiting.includes(one));
const shown = (text) => JSON.stringify(Buffer.from(text, "latin1").toString("utf8").slice(0, 700));
for (const { args, wanted: ts, found } of real.slice(0, 40)) {
  console.log(`\nnf ${args.map((arg) => JSON.stringify(arg)).join(" ")}`);
  for (const part of ["code", "out", "err"]) if (ts[part] !== found[part]) console.log(`  ${part}\n    ts    ${shown(String(ts[part]))}\n    blood ${shown(String(found[part]))}`);
}
for (const { name, ts, blood, known } of storeDifferences) console.log(`\nstore: ${name}${known === undefined ? "" : ` (known: ${known})`}\n    ts    ${shown(JSON.stringify(ts))}\n    blood ${shown(JSON.stringify(blood))}`);
console.log(`\n${wanted.length} command lines: ${wanted.length - differences.length} identical, ${real.length} different, ${waiting.length} wait for the board server`);
for (const { args } of waiting) console.log(`  waiting: nf ${args.map((arg) => JSON.stringify(arg)).join(" ")}`);
const unknown = storeDifferences.filter(({ known }) => known === undefined).length;
console.log(`${stored} stores: ${stored - storeDifferences.length} identical, ${unknown} different, ${storeDifferences.length - unknown} with a known difference`);
console.log(`${launched.length} lines also ran through the TS launcher; ${((timed - started) / 1000).toFixed(0)} s for the lines, ${((Date.now() - timed) / 1000).toFixed(0)} s for the stores`);
process.exitCode = real.length + unknown === 0 ? 0 : 1;
