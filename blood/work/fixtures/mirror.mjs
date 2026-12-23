// Runs an operation of the TypeScript core and the same one of `nf.work` over a copy of the store
// taken just before, and compares the answer, every row, the artifacts and what `t3` was sent.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { covered, heard } from "./cover.mjs";

const PROBE = process.env.NF_MIRROR_PROBE;
const LOG = process.env.NF_MIRROR_LOG;
const TEST = "NF_MIRROR_TEST";

/** The name of the running test, which child processes inherit. */
export const inTest = (name) => {
  process.env[TEST] = name;
};
export const record = (entry) => appendFileSync(LOG, `${JSON.stringify({ ...entry, test: process.env[TEST] })}\n`);

const realNow = Date.now;
let frozen;
Date.now = () => frozen ?? realNow();

let probe;
const waiting = [];
const connect = () => {
  const child = spawn(PROBE, [], { stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
  const handles = [child, child.stdin, child.stdout];
  createInterface({ input: child.stdout }).on("line", (line) => waiting.shift()?.resolve(JSON.parse(line)));
  child.on("exit", (code) => {
    probe = undefined;
    for (const { reject } of waiting.splice(0)) reject(new Error(`the probe exited with ${code}`));
  });
  const hold = (on) => handles.forEach((handle) => (on ? handle.ref?.() : handle.unref?.()));
  hold(false);
  return { child, hold };
};
const ask = async (request) => {
  probe ??= connect();
  const { child, hold } = probe;
  hold(true);
  try {
    return await new Promise((resolve, reject) => {
      waiting.push({ resolve, reject });
      child.stdin.write(`${JSON.stringify(request)}\n`);
    });
  } finally {
    hold(false);
  }
};

export const rowsOf = (file) => {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
    return tables.flatMap(({ name }) => db.prepare(`SELECT * FROM "${name}" ORDER BY rowid`).all().map((row) => `${name} ${JSON.stringify(row)}`));
  } finally {
    db.close();
  }
};
export const filesUnder = (dir) =>
  existsSync(dir)
    ? readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name))
        .map((file) => `${file.slice(dir.length)} ${createHash("sha256").update(readFileSync(file)).digest("hex")}`)
        .sort()
    : [];

/** `cpSync` ends the process on Windows when a path is not ASCII. */
export const copyTree = (from, to) => {
  if (!statSync(from).isDirectory()) return copyFileSync(from, to);
  mkdirSync(to);
  for (const name of readdirSync(from)) copyTree(join(from, name), join(to, name));
};
export const removeTree = (path) => {
  if (statSync(path).isDirectory()) {
    for (const name of readdirSync(path)) removeTree(join(path, name));
    rmdirSync(path);
  } else unlinkSync(path);
};

/** A copy of the store as committed; undefined while somebody writes in it. */
export const copyStore = (file) => {
  const home = mkdtempSync(join(tmpdir(), "nf-mirror-"));
  const db = new DatabaseSync(file, { timeout: 0 });
  try {
    db.exec("BEGIN IMMEDIATE; COMMIT");
    db.prepare("VACUUM INTO ?").run(join(home, "nf.db"));
  } catch {
    removeTree(home);
    return undefined;
  } finally {
    db.close();
  }
  const source = dirname(file);
  for (const name of readdirSync(source))
    if (!name.startsWith("nf.db") && name !== "backups") copyTree(join(source, name), join(home, name));
  const copy = new DatabaseSync(join(home, "nf.db"));
  copy.prepare("UPDATE attempt_attachments SET path = replace(path, ?, ?)").run(source, home);
  copy.close();
  return home;
};

const ULID = /[0-9A-HJKMNP-TV-Z]{26}/g;
/** Ids that did not exist before the call become their order of appearance, and each home the same word. */
const comparable = (lines, known, homes) => {
  const fresh = new Map();
  return lines.map((line) => {
    let text = line;
    for (const home of homes) {
      const escaped = JSON.stringify(home).slice(1, -1);
      text = text.replaceAll(escaped, "<home>").replaceAll(home, "<home>").replaceAll(home.replaceAll("\\", "/"), "<home>");
    }
    return text.replaceAll(ULID, (id) => {
      if (known.has(id)) return id;
      if (!fresh.has(id)) fresh.set(id, `<new ${fresh.size + 1}>`);
      return fresh.get(id);
    });
  });
};

/** The fake `t3` of `env`, in a folder of the same name and with a log of its own. */
export const launcherFor = (env, dir) => {
  const values = { NF_T3_CLI: env.NF_T3_CLI ?? "", T3CODE_CLI_PATH: env.T3CODE_CLI_PATH ?? "" };
  const name = values.NF_T3_CLI !== "" ? "NF_T3_CLI" : "T3CODE_CLI_PATH";
  const log = process.env.NF_FAKE_T3_LOG;
  if (log === undefined || !values[name].endsWith(".cmd") || !existsSync(values[name])) return { values };
  const folder = join(dir, basename(dirname(values[name])));
  mkdirSync(folder);
  const own = join(folder, basename(values[name]));
  const [mine, config] = [join(dir, "calls.jsonl"), join(dir, "config.json")];
  copyFileSync(process.env.NF_FAKE_T3_CONFIG, config);
  writeFileSync(own, `@echo off\r\nset "NF_FAKE_T3_LOG=${mine}"\r\nset "NF_FAKE_T3_CONFIG=${config}"\r\n${readFileSync(values[name], "utf8")}`);
  return { values: { ...values, [name]: own }, log, mine };
};
export const linesOf = (file) => (file !== undefined && existsSync(file) ? readFileSync(file, "utf8").split("\n").filter((line) => line !== "") : []);

/** The same JSON with its keys in alphabetical order. */
const sorted = (text) =>
  JSON.stringify(JSON.parse(text), (_, value) => (value === null || typeof value !== "object" || Array.isArray(value) ? value : Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))));

/** What fails below NF says it in the words of its own system. */
const BELOW = ["broken", "io", "store_failed"];
/**
 * Runs `operation`, which answers `{ value }` or `{ error }`, and compares it with the probe's answer
 * to `request`. `store` is the database file, `t3` the sender's environment; `anyOrder` leaves the
 * order of the answer's keys out.
 */
export const compareCall = async ({ request, store, t3, now, operation, render, anyOrder = false }) => {
  const entered = performance.now();
  const work = mkdtempSync(join(tmpdir(), "nf-mirror-t3-"));
  let home;
  try {
    home = store === undefined ? undefined : copyStore(store);
    if (store !== undefined && home === undefined) {
      record({ op: request.op, skipped: "inside another write" });
      return await operation();
    }
    const before = home === undefined ? [] : rowsOf(join(home, "nf.db"));
    const launcher = t3 === undefined ? { values: {} } : launcherFor(t3, work);
    const callsBefore = linesOf(launcher.log).length;
    const started = performance.now();
    const ms = { copy: started - entered };
    const timed = async (side, answer) => {
      const value = await answer;
      ms[side] = performance.now() - started;
      return value;
    };
    frozen = now;
    const [outcome, reply] = await Promise.all([
      timed("ts", covered(operation)),
      timed("blood", ask({ ...request, now, env: launcher.values, ...(home === undefined ? {} : { db: join(home, "nf.db"), home }) })),
    ]);
    frozen = undefined;
    if (reply.code === "bad_request") {
      record({ op: request.op, skipped: reply.answer });
      return outcome;
    }
    const known = new Set([...before.join("\n").matchAll(ULID)].map(([id]) => id));
    const below = BELOW.includes(outcome.error?.code) && BELOW.includes(reply.code);
    const told = (side) => below ? "failed below nf" : (side.code === undefined || side.code === null ? (anyOrder ? sorted(side.answer) : side.answer) : JSON.stringify({ code: side.code, message: side.answer }));
    const ts = outcome.error === undefined ? { answer: render(outcome.value) } : outcome.error;
    // Which side's `t3` got to read its message before the time ran out is chance.
    const late = [told(ts), told(reply)].some((text) => text.includes("t3 did not answer within")) || (store !== undefined && t3 !== undefined && rowsOf(store).some((row) => row.includes("t3 did not answer within")));
    const [sent, resent] = late ? [[], []] : [linesOf(launcher.log).slice(callsBefore), linesOf(launcher.mine)];
    const left = [told(ts), ...(home === undefined ? [] : [...rowsOf(store), ...filesUnder(join(dirname(store), "artifacts"))]), ...sent];
    const right = [told(reply), ...(home === undefined ? [] : [...rowsOf(join(home, "nf.db")), ...filesUnder(join(home, "artifacts"))]), ...resent];
    const homes = home === undefined ? [] : [dirname(store), home];
    const [a, b] = [comparable(left, known, homes), comparable(right, known, homes)];
    const at = a.findIndex((line, i) => line !== b[i]);
    const same = at === -1 && a.length === b.length;
    if (same) heard(request.op, left, before);
    record({
      op: request.op,
      ms,
      same,
      failed: outcome.error?.code,
      ...(below ? { below: [outcome.error.answer, reply.answer] } : {}),
      wrote: home !== undefined && before.join("\n") !== rowsOf(join(home, "nf.db")).join("\n"),
      ...(same ? {} : { ts: a[at === -1 ? b.length : at] ?? "nothing", blood: b[at === -1 ? a.length : at] ?? "nothing", target: request.target }),
    });
    return outcome;
  } finally {
    frozen = undefined;
    for (const dir of [home, work]) if (dir !== undefined) removeTree(dir);
  }
};
export const skip = (op, why) => record({ op, skipped: why });
