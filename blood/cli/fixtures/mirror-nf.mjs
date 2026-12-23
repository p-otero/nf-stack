// Stands in for `nf` in the tests of the CLI: the Blood executable answers the test and works on its
// home, while the TypeScript CLI gets the same line over a copy of that home taken just before. The
// answers, every row, the files of the home and what `t3` was sent are then compared.
import * as processes from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmdirSync, symlinkSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { pageData } from "../../board/fixtures/page-data.mjs";
import { copyStore, launcherFor, linesOf, record, rowsOf } from "../../work/fixtures/mirror.mjs";
import { coverWhole, covered, heard } from "../../work/fixtures/cover.mjs";
import { main as tsMain } from "../../../packages/cli/src/main.ts";

export * from "node:child_process";
const { parse: parseYaml } = createRequire(new URL("../../../packages/core/src/index.ts", import.meta.url))("yaml");

const EXE = process.env.NF_MIRROR_EXE;
const LAUNCHER = fileURLToPath(new URL("../../../packages/cli/bin/nf.js", import.meta.url));
const WORLD = realpathSync.native(tmpdir());
const SCRATCH = process.env.NF_MIRROR_SCRATCH;

/** These write outside the home, or look at its backups: both sides then run in the same place. */
const IN_PLACE = [/^clean\b/, /^backup\b/, /^policy\b/, /^t3 init\b/, /^skills link\b/, /^setup\b/, /^board\b/];
const wordsOf = (args) => args.slice(0, 2).join(" ");

/** Links are copied and removed as links: what they lead to stays out of it. */
const copyTree = (from, to) => {
  const found = lstatSync(from);
  if (found.isSymbolicLink()) return symlinkSync(readlinkSync(from), to, "junction");
  if (!found.isDirectory()) return copyFileSync(from, to);
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from)) copyTree(join(from, name), join(to, name));
};
const removeTree = (path) => {
  const found = lstatSync(path);
  if (!found.isDirectory()) return unlinkSync(path);
  for (const name of readdirSync(path)) removeTree(join(path, name));
  rmdirSync(path);
};

const latin1 = (text) => Buffer.from(text ?? "", "utf8").toString("latin1");
const escaped = (text, times) => (times === 0 ? text : escaped(JSON.stringify(text).slice(1, -1), times - 1));
const ID = /[0-9A-HJKMNP-TV-Z]{26}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const INSTANT = /\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z/g;
const STAMP = /\d{8}T\d{6}Z(?:-\d+)?/g;

/** Differences both teams know about; a call that only differs in these is counted apart. */
const KNOWN = [
  ["the words of `JSON.parse`", /json: (?:not valid JSON|Expected [^\n]*|Unexpected [^\n]*|Unterminated [^\n]*|Bad [^\n]*)/g, "json: <syntax>"],
  ["the words of the YAML parser", /yaml: [^\n]*?(?= at line \d+, column \d+:)/g, "yaml: <syntax>"],
  ["the bytes of a thumbnail", /data:image\/jpeg;base64,[A-Za-z0-9+/=]+/g, "<thumbnail>"],
];

/** Dates outside ISO 8601 that `Date.parse` of V8 still takes. */
const LOOSE_DATE = /--reset-at (?:\d+\/|[A-Z][a-z]+ \d)/;

/** New ids become their order of appearance, the moments of the run one word, and each home another. */
const settle = (lines, { known, homes, since }) => {
  const forms = homes.flatMap((home) => [...[3, 2, 1, 0].map((times) => escaped(home, times)), home.replaceAll("\\", "/")]).flatMap((form) => [form, latin1(form)]);
  const fresh = new Map();
  return lines.map((line) =>
    forms
      .reduce((text, form) => text.replaceAll(form, "<home>"), line)
      .replaceAll(ID, (id) => {
        if (known.has(id)) return id;
        if (!fresh.has(id)) fresh.set(id, `<new ${fresh.size + 1}>`);
        return fresh.get(id);
      })
      .replaceAll(INSTANT, (text) => {
        const after = Date.parse(text) - since;
        if (known.has(text) || after < 0) return text;
        return after < 30_000 ? "<now>" : `<now and ${Math.round(after / 60_000)} min>`;
      })
      .replaceAll(STAMP, (text) => {
        const at = Date.parse(text.replace(/^(....)(..)(..)T(..)(..)(..)Z.*$/, "$1-$2-$3T$4:$5:$6Z"));
        return at >= since - 1000 ? "<stamp>" : text;
      })
      // Each version puts its own page around the same data.
      .replaceAll(/(?<=\.html","tasks":\d+,"bytes":)\d+/g, "<bytes>")
      .replaceAll(/"age_ms":\d+/g, '"age_ms":<ms>'),
  );
};

const SKIPPED = /(?:^|[\\/])(?:nf\.db(?:-wal|-shm)?|index|\.git[\\/]logs.*)$/;
const policyIn = (text) => {
  try {
    return JSON.stringify(parseYaml(text));
  } catch {
    return text;
  }
};
const filesIn = (dir) =>
  existsSync(dir)
    ? readdirSync(dir, { recursive: true, withFileTypes: true })
        .map((entry) => ({ entry, path: join(entry.parentPath, entry.name) }))
        .map(({ entry, path }) => ({ entry, path, name: path.slice(dir.length + 1) }))
        .filter(({ name }) => !SKIPPED.test(name))
        .map(({ entry, path, name }) => {
          if (entry.isSymbolicLink()) return `link ${name} -> ${realpathSync.native(path)}`;
          if (!entry.isFile()) return `folder ${name}`;
          if (/backups[\\/].*\.db$/.test(name)) return `backup ${name}`;
          const bytes = readFileSync(path);
          // TypeScript writes the policy again with its YAML library; Blood edits the text in place.
          if (/policy\.yaml$/.test(name)) return `file ${name} ${policyIn(bytes.toString("utf8"))}`;
          if (name.endsWith(".html")) return `file ${name} ${pageData(bytes.toString("latin1")) ?? bytes.toString("latin1")}`;
          return `file ${name} ${bytes.length < 50_000 && !name.includes(".git") ? bytes.toString("latin1") : createHash("sha256").update(bytes).digest("hex")}`;
        })
        .sort()
    : [];
const rowsIn = (home) => (existsSync(join(home, "nf.db")) ? rowsOf(join(home, "nf.db")) : ["no store"]);

/** A copy of `home` to work on, or undefined while somebody writes in its store. */
const copyHome = (home, work) => {
  const copy = join(work, "home");
  if (!existsSync(home)) return copy;
  if (!existsSync(join(home, "nf.db"))) return copyTree(home, copy), copy;
  try {
    const stored = copyStore(join(home, "nf.db"));
    if (stored !== undefined && existsSync(join(home, "backups"))) copyTree(join(home, "backups"), join(stored, "backups"));
    return stored;
  } catch {
    // A store of an older version, or none at all.
    return copyTree(home, copy), copy;
  }
};

/** A task that is still open is as old as the moment each side looked at it. */
const ELAPSED = /(?<=_ms(?:_excluding_blocks)?":)\d+/g;
const alike = (one, other) => {
  if (one === other) return true;
  if (one === undefined || other === undefined || one.replaceAll(ELAPSED, "#") !== other.replaceAll(ELAPSED, "#")) return false;
  const [a, b] = [one, other].map((line) => [...line.matchAll(ELAPSED)].map(([text]) => Number(text)));
  return a.every((ms, index) => Math.abs(ms - b[index]) < 5000);
};

const compare = ({ args, before, since, homes, ts, blood }) => {
  const seen = before.join("\n").concat("\n", args.join("\n"));
  const known = new Set([ID, INSTANT].flatMap((pattern) => [...seen.matchAll(pattern)].map(([text]) => text)));
  const lines = ({ result, state, sent }) => settle([`exit ${result.code}`, `out ${result.out}`, `err ${result.err}`, ...state, ...sent], { known, homes, since });
  let [a, b] = [lines(ts), lines(blood)];
  const equal = () => a.length === b.length && a.every((line, index) => alike(line, b[index]));
  let excused = LOOSE_DATE.test(args.join(" ")) && !equal() ? "a date only V8 reads" : undefined;
  for (const [name, pattern, words] of KNOWN) {
    if (equal()) break;
    [a, b] = [a, b].map((side) => side.map((line) => line.replaceAll(pattern, words)));
    if (equal()) excused = name;
  }
  const at = a.findIndex((line, index) => !alike(line, b[index]));
  const same = excused !== undefined || equal();
  if (same) heard(args.join(" "), [ts.result.out, ts.result.err].map((text) => Buffer.from(text, "latin1").toString("utf8")).concat(ts.state, ts.sent), before);
  record({
    op: wordsOf(args), args, same, excused, code: blood.result.code, wrote: before.join("\n") !== blood.state.join("\n"), json: args.includes("--json"), said: blood.result.err.slice(0, 200),
    ...(same ? {} : { ts: a[at === -1 ? b.length : at] ?? "nothing", blood: b[at === -1 ? a.length : at] ?? "nothing" }),
  });
};

/** Both sides one after the other in the same folders, which the executable's changes stay in. */
const inPlace = ({ args, env, home, runTs, runBlood }) => {
  const kept = join(mkdtempSync(join(SCRATCH, "world-")), "w");
  copyTree(WORLD, kept);
  const before = [...rowsIn(home), ...filesIn(WORLD)];
  const since = Date.now() - 1;
  const state = () => [...rowsIn(home), ...filesIn(WORLD)];
  const finish = (result) => {
    const ts = { result, state: state(), sent: [] };
    for (const name of readdirSync(WORLD)) removeTree(join(WORLD, name));
    for (const name of readdirSync(kept)) copyTree(join(kept, name), join(WORLD, name));
    const blood = { result: runBlood(env), state: state(), sent: [] };
    compare({ args, before, since, homes: [home, home], ts, blood });
    removeTree(kept);
    return blood.result;
  };
  const result = runTs(env);
  return result instanceof Promise ? result.then(finish) : finish(result);
};

/** `together` starts the executable without waiting, so both sides can run at the same time. */
const mirrored = ({ args, env, cwd, runTs, runBlood, together }) => {
  const home = resolve(cwd, env.NF_HOME);
  const words = args.join(" ");
  if (IN_PLACE.some((pattern) => pattern.test(words)) && !args.includes("--help")) return inPlace({ args, env, home, runTs, runBlood });
  const work = mkdtempSync(join(SCRATCH, "call-"));
  const copy = copyHome(home, work);
  if (copy === undefined) {
    record({ op: wordsOf(args), args, skipped: "somebody else is writing in the store" });
    const result = runBlood(env);
    removeTree(work);
    return result;
  }
  const before = [...rowsIn(copy), ...filesIn(copy)];
  const launcher = launcherFor({ ...process.env, ...env }, work);
  const callsBefore = linesOf(launcher.log).length;
  const since = Date.now() - 1;
  const finish = ([result, answer]) => {
    const ts = { result, state: [...rowsIn(copy), ...filesIn(copy)], sent: linesOf(launcher.mine) };
    const blood = { result: answer, state: [...rowsIn(home), ...filesIn(home)], sent: linesOf(launcher.log).slice(callsBefore) };
    compare({ args, before, since, homes: [copy, home], ts, blood });
    removeTree(work);
    if (existsSync(copy)) removeTree(copy);
    return answer;
  };
  const own = { ...env, NF_HOME: copy, ...(launcher.mine === undefined ? {} : launcher.values) };
  if (together === undefined) return finish([runTs(own), runBlood(env)]);
  return Promise.all([runTs(own), together(env)]).then(finish);
};

const outside = (env) => Object.fromEntries(Object.entries(env).filter(([name]) => !/^(?:NODE_OPTIONS|NF_MIRROR_.*)$/.test(name)));
const started = (command, words, { cwd, env, input }) => {
  const done = processes.spawnSync(command, words, { cwd, env: outside(env), input: Buffer.from(input ?? "", "utf8"), encoding: "buffer", windowsHide: true, maxBuffer: 1 << 28 });
  if (done.error !== undefined) throw done.error;
  return { code: done.status, out: done.stdout.toString("latin1"), err: done.stderr.toString("latin1") };
};
const startedTogether = (command, words, { cwd, env, input }) =>
  new Promise((done, failed) => {
    const child = processes.spawn(command, words, { cwd, env: outside(env), windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    const [out, err] = [[], []];
    child.stdout.on("data", (chunk) => out.push(chunk));
    child.stderr.on("data", (chunk) => err.push(chunk));
    child.on("error", failed);
    child.on("close", (code) => done({ code, out: Buffer.concat(out).toString("latin1"), err: Buffer.concat(err).toString("latin1") }));
    child.stdin.on("error", () => undefined);
    child.stdin.end(Buffer.from(input, "utf8"));
  });
const utf8 = (text) => Buffer.from(text, "latin1").toString("utf8");

export const main = async (args, io, env = process.env, cwd = process.cwd()) => {
  const input = (await io.readStdin()) ?? "";
  const runTs = async (own) => {
    const result = { code: 0, out: "", err: "" };
    const before = process.cwd();
    process.chdir(cwd);
    result.code = await covered(() => tsMain([...args], { out: (text) => (result.out += latin1(text)), err: (text) => (result.err += latin1(text)), readStdin: async () => input }, own, cwd)).finally(() => process.chdir(before));
    return result;
  };
  const answer = await mirrored({
    args, env, cwd, runTs,
    runBlood: (own) => started(EXE, args, { cwd, env: own, input }),
    together: (own) => startedTogether(EXE, args, { cwd, env: own, input }),
  });
  io.out(utf8(answer.out));
  io.err(utf8(answer.err));
  return answer.code;
};

export const spawnSync = (command, words, options) => {
  if (!Array.isArray(words) || resolve(words[0] ?? "") !== LAUNCHER) return processes.spawnSync(command, words, options);
  const args = words.slice(1);
  const { cwd = process.cwd(), env = process.env, input } = options;
  const answer = mirrored({
    args, env, cwd,
    runTs: (own) => {
      const [covering, values] = coverWhole(words, own);
      return started(command, covering, { cwd, env: values, input });
    },
    runBlood: (own) => started(EXE, args, { cwd, env: own, input }),
  });
  return { status: answer.code, stdout: utf8(answer.out), stderr: utf8(answer.err) };
};
