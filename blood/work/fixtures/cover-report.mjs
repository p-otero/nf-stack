// node cover-report.mjs <folder> <parity.md> [section]: for each point of a parity list, whether the
// comparisons that left their coverage in the folder ran the TypeScript lines it cites and heard
// the words it quotes. `node cover-report.mjs <folder> --missing [file]` prints what never ran.
import { readFileSync, readdirSync } from "node:fs";
import { Session } from "node:inspector";
import { dirname, join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const [folder, list, picked = ""] = process.argv.slice(2);
const slashed = (path) => path.replaceAll("\\", "/");
const sources = ["core", "cli", "contracts"].flatMap((name) =>
  readdirSync(join(root, "packages", name, "src"), { recursive: true })
    .filter((path) => path.endsWith(".ts"))
    .map((path) => slashed(join("packages", name, "src", path))),
);

/** Everything inside a function: the rest runs on import, or is only types. */
const session = new Session();
session.connect();
session.post("Profiler.enable");
session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });
for (const path of sources) await import(pathToFileURL(join(root, path)).href);
const inside = new Map();
session.post("Profiler.takePreciseCoverage", (_, { result }) => {
  for (const { url, functions } of result) {
    if (!url.startsWith("file:")) continue;
    const path = slashed(relative(root, fileURLToPath(url)));
    if (!sources.includes(path)) continue;
    const text = readFileSync(join(root, path), "utf8");
    const marks = new Uint8Array(text.length);
    for (const { ranges } of functions) if (ranges[0].startOffset > 0 || ranges[0].endOffset < text.length - 1) marks.fill(1, ranges[0].startOffset, ranges[0].endOffset);
    inside.set(path, marks);
  }
});

const ran = new Map();
const said = new Set();
for (const name of readdirSync(folder)) {
  const text = readFileSync(join(folder, name), "utf8");
  if (name.startsWith("said-")) for (const line of text.split("\n")) if (line !== "") for (const part of JSON.parse(line)) said.add(part);
  if (!name.startsWith("ran-")) continue;
  for (const [file, ranges] of JSON.parse(text)) {
    const path = slashed(relative(root, file));
    if (!ran.has(path)) ran.set(path, new Uint8Array(readFileSync(file, "utf8").length));
    for (const [start, end] of ranges) ran.get(path).fill(1, start, end);
  }
}
const corpus = [...said].join("\n");

/** One state per line: `run`, `part`, `never`, or `flat` when it holds nothing to run. */
const states = new Map();
const statesOf = (path) => {
  if (states.has(path)) return states.get(path);
  const text = readFileSync(join(root, path), "utf8");
  const [marks, zone] = [ran.get(path) ?? new Uint8Array(text.length), inside.get(path) ?? new Uint8Array(text.length)];
  let at = 0;
  const lines = text.split("\n").map((line) => {
    const start = at;
    at += line.length + 1;
    const code = /^\s*(?:\/\/|\/\*|\*)/.test(line) ? "" : line;
    let [yes, no] = [0, 0];
    for (let index = 0; index < code.length; index += 1) if (/[\w`"'?:]/.test(code[index]) && zone[start + index] === 1) marks[start + index] === 1 ? (yes += 1) : (no += 1);
    return { line, state: yes + no === 0 ? "flat" : no === 0 ? "run" : yes === 0 ? "never" : "part" };
  });
  states.set(path, lines);
  return lines;
};

if (list === "--missing") {
  for (const path of sources.filter((path) => path.includes(picked))) {
    const lines = statesOf(path);
    const missing = lines.map((it, index) => ({ ...it, index })).filter(({ state }) => state === "never" || state === "part");
    if (missing.length === 0) continue;
    console.log(`\n${path}: ${missing.length} of ${lines.filter(({ state }) => state !== "flat").length}`);
    for (const { line, state, index } of missing) console.log(`${String(index + 1).padStart(5)} ${state === "part" ? "~" : " "} ${line}`);
  }
  process.exit(0);
}

const SHORT = { P: "packages/core/src/persistence", D: "packages/core/src/domain", A: "packages/core/src/attempts", C: "packages/core/src/coordination", K: "packages/contracts/src", S: "packages/core/src/sources", Y: "packages/core/src/system", R: "packages/core/src/policy/route-block.ts", T: "packages/core/test", cli: "packages/cli/src", core: "packages/core/src", contracts: "packages/contracts/src", test: "packages/cli/test" };
const resolved = (ref) => {
  const [head, ...rest] = ref.split("/");
  const base = [SHORT[head] ?? head, ...rest].join("/");
  return [base, `${base}.ts`, `${base}.persistence.ts`, base.replace(/\.ts$/, ".persistence.ts")].find((path) => sources.includes(path));
};
let section = "";
readFileSync(list, "utf8").split("\n").forEach((line, index) => {
  if (line.startsWith("#")) section = line.replace(/^#+ /, "");
  if (!/^\s*- \[[ x]\]/.test(line) || !section.startsWith(picked)) return;
  const tail = line.slice(line.lastIndexOf(" — ") + 3);
  const counts = { run: 0, part: 0, never: 0, flat: 0 };
  const never = [];
  let known = false;
  for (const [, ref, numbers] of tail.matchAll(/([\w./-]+):(\d[\d,-]*)/g)) {
    const path = resolved(ref);
    if (path === undefined) continue;
    known = true;
    for (const range of numbers.split(",").filter((it) => it !== "")) {
      const [from, to = from] = range.split("-").map(Number);
      statesOf(path).slice(from - 1, to).forEach(({ state }, offset) => {
        counts[state] += 1;
        if (state === "never" || state === "part") never.push(`${path.split("/").at(-1)}:${from + offset}${state === "part" ? "~" : ""}`);
      });
    }
  }
  const quoted = [...line.slice(0, line.lastIndexOf(" — ")).matchAll(/`([^`]*(?:`\$\{[^`]*)?)`/g)].map(([, text]) => text).filter((text) => / /.test(text));
  const unheard = quoted.filter((text) => !text.split(/\$\{[^}]*\}|<[^>]*>|…|'x'/).every((part) => corpus.includes(part)));
  const verdict = !known ? "?" : counts.never + counts.part === 0 ? (counts.run > 0 ? "run" : "flat") : counts.run + counts.part === 0 ? "NEVER" : "part";
  console.log(`${index + 1} ${verdict}${never.length > 0 ? ` [${never.slice(0, 8).join(" ")}${never.length > 8 ? ` +${never.length - 8}` : ""}]` : ""}${unheard.length > 0 ? ` UNHEARD ${JSON.stringify(unheard)}` : ""} | ${line.trim().slice(6, 150)}`);
});
