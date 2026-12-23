// Which parts of the TypeScript a comparison ran: with `NF_COVER=<folder>` every compared operation
// leaves there the characters of `packages/*/src` it executed, for `cover-report.mjs`.
import { randomUUID } from "node:crypto";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { Session } from "node:inspector";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const COVER = process.env.NF_COVER ?? "";
const SOURCE = /\/packages\/(?:core|cli|contracts)\/src\/.*\.ts$/;

const files = new Map();
const marksOf = (url) => {
  if (!files.has(url)) files.set(url, new Uint8Array(readFileSync(fileURLToPath(url), "utf8").length));
  return files.get(url);
};

/** Adds the functions of one report that ran; an inner range overrides the one around it. */
const mark = (scripts) => {
  for (const { url, functions } of scripts) {
    if (!SOURCE.test(url)) continue;
    const marks = marksOf(url);
    const ran = new Uint8Array(marks.length);
    for (const { ranges } of functions)
      for (const { startOffset, endOffset, count } of ranges) if (startOffset > 0 || endOffset < marks.length - 1) ran.fill(count > 0 ? 1 : 0, startOffset, endOffset);
    for (let at = 0; at < ran.length; at += 1) marks[at] |= ran[at];
  }
};
const intervals = (marks) => {
  const found = [];
  for (let at = 0; at < marks.length; at += 1) if (marks[at] === 1 && marks[at - 1] !== 1) found.push([at, marks.indexOf(0, at) === -1 ? marks.length : marks.indexOf(0, at)]);
  return found;
};
const save = () => {
  if (files.size > 0) writeFileSync(join(COVER, `ran-${randomUUID()}.json`), JSON.stringify([...files].map(([url, marks]) => [fileURLToPath(url), intervals(marks)])));
};

const said = join(COVER, `said-${randomUUID()}.jsonl`);
/** The words that make a new process of Node cover itself. */
export const coverWhole = (words, env) => (COVER === "" ? [words, env] : [["--import", import.meta.url, ...words], { ...env, NF_COVER: COVER, NF_COVER_WHOLE: "1" }]);
/** Keeps what an equal call answered and wrote. */
export const heard = (op, lines, before) => {
  if (COVER === "") return;
  const old = new Set(before);
  appendFileSync(said, `${JSON.stringify([op, ...lines.filter((line) => !old.has(line))])}\n`);
};

let session;
const take = () => {
  let found = [];
  session.post("Profiler.takePreciseCoverage", (error, answer) => {
    if (error) throw error;
    found = answer.result;
  });
  return found;
};
const watch = () => {
  session = new Session();
  session.connect();
  session.post("Profiler.enable");
  session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });
};
/** Runs `operation` and keeps what it executed. */
export const covered = async (operation) => {
  if (COVER === "") return operation();
  if (session === undefined) {
    watch();
    process.on("exit", save);
  }
  take();
  try {
    return await operation();
  } finally {
    mark(take());
  }
};

/** Imported by a whole `nf` process, all of which is compared. */
if (process.env.NF_COVER_WHOLE === "1") {
  watch();
  process.on("exit", () => {
    mark(take());
    save();
  });
}
