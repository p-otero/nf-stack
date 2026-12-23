// Compares this package with the React board over real files, through the built `nf.view.dev`:
// bun blood/view/fixtures/record.mjs compare <program> patches|texts|syntax|speed
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDocumentBuilder, toViewFiles } from "@/components/ui/diff-view-model";
import { loadParser, parserFor, syntaxHighlighter, syntaxToneOf } from "@/components/ui/code-highlight";
import { createCommitGraph, mergeIds, visibleRows } from "@/lib/commit-graph";
import { createLaneLayout } from "@/lib/commit-lanes";
import { intraline } from "@/lib/diff-intraline";
import { diffText } from "@/lib/diff-lines";
import { formatHunks, parsePatch } from "@/lib/diff-patch";
import { highlightTree } from "@lezer/highlight";
import { chain, forBlood, history } from "./histories.mjs";

const [program, mode, only] = process.argv.slice(2);
const folder = mkdtempSync(join(tmpdir(), "nf-view-"));
const git = (...args) => execFileSync("git", ["-c", "core.quotePath=true", ...args], { maxBuffer: 1 << 29 });
const hash = (text) => createHash("sha256").update(text).digest("hex");
const blood = (command, lines) => {
  const list = join(folder, "list.txt");
  writeFileSync(list, lines.join("\n"));
  return execFileSync(program, [command, list], { maxBuffer: 1 << 30 }).toString("utf8").split("\n");
};
const save = (name, content) => {
  const path = join(folder, name).replaceAll("\\", "/");
  writeFileSync(path, content);
  return path;
};
const sample = (list, count) => (list.length <= count ? list : Array.from({ length: count }, (_, i) => list[Math.floor((i * list.length) / count)]));

const side = (x) => (x ? `${x.kind[0]}${x.oldLine ?? 0}:${x.newLine ?? 0}` : "-");
const words = (a, b) => {
  if (!a || !b || a.kind === "context" || b.kind === "context") return "";
  const [before, after] = a.kind === "removed" ? [a.text, b.text] : [b.text, a.text];
  const found = intraline(before, after, { mode: "word" });
  if (!found) return " none";
  return [...found.old.map(([from, to]) => ` <${before.slice(from, to)}>`), ...found.new.map(([from, to]) => ` {${after.slice(from, to)}}`)].join("");
};
const rowsText = (doc) =>
  doc.rows.map((row) => {
    if (row.kind === "gap") return `${row.key} ${row.gap.oldStart} ${row.gap.newStart} ${row.gap.count} ${row.gap.expandable}\n`;
    if (row.kind !== "line" && row.kind !== "pair") return `${row.key}\n`;
    const [left, right] = row.kind === "line" ? [row.line, row.partner] : [row.left, row.right];
    return `${row.key} ${side(left)} ${side(right)} ${left?.text ?? ""}|${right?.text ?? ""}${words(left, right)}\n`;
  }).join("");
const patchTexts = (patch) => {
  const files = toViewFiles(parsePatch(patch));
  const doc = (layout) => createDocumentBuilder()(files, { layout, headers: true, collapsed: new Set(), expanded: new Map() });
  const [unified, split] = [doc("unified"), doc("split")];
  const named = files.map(({ path, diff }) => `${path} ${diff.additions} ${diff.deletions} ${diff.binary} ${diff.hunks.length}\n`).join("");
  return { files, unified, split, named, texts: [named, rowsText(unified), rowsText(split)] };
};

const firstDifference = (ours, theirs) => {
  const [a, b] = [ours.split("\n"), theirs.split("\n")];
  const at = a.findIndex((line, i) => line !== b[i]);
  return `line ${at}\n  ts    ${b[at]?.slice(0, 300)}\n  blood ${a[at]?.slice(0, 300)}`;
};

const commits = git("log", "--all", "--no-merges", "--format=%H").toString().trim().split("\n");
const report = {
  patches() {
    const cases = sample(commits, 400).map((commit, i) => {
      const flags = [["-M"], ["-M", "-U0"], ["-M", "-C", "--function-context"], ["-R", "--no-renames"]][i % 4];
      const patch = git("show", "--format=", "--patch", ...flags, commit);
      return { commit, patch: patch.toString("utf8"), path: save(`${i}.patch`, patch) };
    });
    const lines = blood("patches", cases.map((x) => x.path));
    let [same, files, rows, bytes] = [0, 0, 0, 0];
    for (const [i, { commit, patch, path }] of cases.entries()) {
      const found = patchTexts(patch);
      files += found.files.length;
      rows += found.unified.rows.length + found.split.rows.length;
      bytes += patch.length;
      if (lines[i] === [found.files.length, found.unified.rows.length, found.split.rows.length, ...found.texts.map(hash)].join(" ")) same += 1;
      else console.log(commit, firstDifference(blood("patch", [path]).join("\n"), found.texts.join("\n") + "\n"));
    }
    console.log(`patches: ${same} of ${cases.length} the same; ${files} files, ${rows} rows, ${(bytes / 1e6).toFixed(1)} MB`);
  },
  texts() {
    const pairs = [];
    for (const commit of sample(commits.filter((_, i) => i % 2 === 1), 90)) {
      const changed = git("diff-tree", "-r", "--no-commit-id", "--diff-filter=M", "--no-renames", "--raw", "--abbrev=40", commit).toString().trim().split("\n").filter(Boolean);
      for (const line of sample(changed, 3)) {
        const [, , before, after] = line.split(/[ \t]/);
        const [a, b] = [before, after].map((id) => git("cat-file", "blob", id));
        if (a.length + b.length < 600_000 && !/\.(png|woff2?|lockb|gif|ico)$/.test(line)) pairs.push([a, b, line.split("\t")[1]]);
      }
    }
    const paths = pairs.map(([a, b], i) => `${save(`${i}.a`, a)}\t${save(`${i}.b`, b)}`);
    const lines = blood("texts", paths);
    let [same, changedLines] = [0, 0];
    for (const [i, [a, b, name]] of pairs.entries()) {
      const found = ["histogram", "myers"].map((algorithm) => diffText(a.toString("utf8"), b.toString("utf8"), { algorithm }));
      changedLines += found[0].additions + found[0].deletions;
      if (lines[i] === found.map((x) => `${x.additions} ${x.deletions} ${hash(formatHunks(x.hunks))} `).join("")) same += 1;
      else console.log(name, firstDifference(blood("text", [paths[i]]).join("\n"), found.map((x) => `${formatHunks(x.hunks)}\n`).join("")));
    }
    console.log(`texts: ${same} of ${pairs.length} the same, each by both algorithms; ${changedLines} changed lines`);
  },
  async syntax() {
    const wanted = { ts: ["*.ts", "*.mts"], tsx: ["*.tsx"], js: ["*.js", "*.mjs", "*.cjs"], json: ["*.json"], css: ["*.css"], html: ["*.html"], md: ["*.md"] };
    for (const [language, patterns] of Object.entries(wanted)) {
      if (only && only !== language) continue;
      await loadParser(language);
      const files = sample(git("ls-files", "--", ...patterns).toString().trim().split("\n").filter(Boolean), 60);
      const contents = files.map((file) => git("show", `HEAD:${file}`)).map((x) => x.toString("utf8")).filter((x) => x.length < 200_000);
      const answers = blood("syntax", contents.map((text, i) => `${save(`${language}${i}.txt`, text)}\t${language}`)).join("\n").split("==\n");
      let [visible, equal, coloured, lines, sameLines] = [0, 0, 0, 0, 0];
      const kinds = new Map();
      for (const [i, text] of contents.entries()) {
        const theirs = Array.from({ length: text.length }, () => "");
        highlightTree(parserFor(language).parse(text), syntaxHighlighter, (from, to, classes) => theirs.fill(syntaxToneOf(classes) ?? "", from, to));
        let offset = 0;
        const spans = answers[i].split("\n");
        for (const [at, line] of text.split("\n").entries()) {
          const ours = Array.from({ length: line.length }, () => "");
          const bytes = Buffer.from(line);
          for (const span of spans[at].split(";").filter(Boolean)) {
            const [from, to, tone] = span.split(",");
            const start = bytes.subarray(0, +from).toString().length;
            ours.fill(JSON.parse(tone), start, start + bytes.subarray(+from, +to).toString().length);
          }
          let ok = true;
          for (let c = 0; c < line.length; c += 1) {
            if (/\s/.test(line[c]) || line.length > 2000) continue;
            visible += 1;
            const want = theirs[offset + c];
            if (want) coloured += 1;
            if (want === ours[c]) equal += 1;
            else {
              ok = false;
              const key = `${want || "plain"} → ${ours[c] || "plain"}`;
              const entry = kinds.get(key) ?? { count: 0, examples: new Set() };
              entry.count += 1;
              if (entry.examples.size < 6 && (c === 0 || theirs[offset + c - 1] !== want || ours[c - 1] !== ours[c])) entry.examples.add(`${line.slice(Math.max(0, c - 12), c)}»${line.slice(c, c + 18)}`);
              kinds.set(key, entry);
            }
          }
          lines += 1;
          if (ok) sameLines += 1;
          offset += line.length + 1;
        }
      }
      const percent = (a, b) => `${((100 * a) / b).toFixed(1)} %`;
      console.log(`${language}: ${percent(equal, visible)} of ${visible} characters, ${percent(sameLines, lines)} of ${lines} lines the same (${contents.length} files, ${percent(coloured, visible)} coloured by lezer)`);
      for (const [key, { count, examples }] of [...kinds].sort((a, b) => b[1].count - a[1].count).slice(0, 7)) console.log(`   ${percent(count, visible)} ${key}: ${[...examples].join("  ")}`);
    }
  },
  speed() {
    const best = (task) => {
      let least = Infinity;
      for (let i = 0; i < 9; i += 1) {
        const start = performance.now();
        task();
        least = Math.min(least, performance.now() - start);
      }
      return least.toFixed(2);
    };
    const patch = commits.slice(0, 400).map((commit) => git("show", "--format=", "-M", commit).toString("utf8")).join("").slice(0, 6_000_000);
    const diffs = parsePatch(patch);
    const files = toViewFiles(diffs);
    const build = (layout) => createDocumentBuilder()(files, { layout, headers: true, collapsed: new Set(), expanded: new Map() });
    console.log(`patch of ${(patch.length / 1e6).toFixed(1)} MB, ${files.length} files`);
    console.log(`  ts     parse ${best(() => toViewFiles(parsePatch(patch)))} unified ${best(() => build("unified"))} split ${best(() => build("split"))} rows ${build("split").rows.length}`);
    console.log(`  blood  ${blood("time-patch", [save("big.patch", patch)])[0]}`);
    let seed = 1;
    const branching = () => history(seed, 5000, { lines: 14, most: 4, linear: 5 });
    while (branching().length < 5000) seed += 1;
    for (const [name, list] of [["straight", chain(5000)], ["branching", branching()]]) {
      const rows = () => {
        const graph = createCommitGraph(list);
        return [graph, visibleRows(graph, new Set(mergeIds(graph)))];
      };
      const [graph, visible] = rows();
      const lanes = () => createLaneLayout(graph, visible, {}).at(visible.rows.length - 1);
      console.log(`${name} history of ${list.length}`);
      console.log(`  ts     graph ${best(rows)} lanes ${best(lanes)}`);
      console.log(`  blood  ${blood("time-graph", [save("history.json", JSON.stringify(list.map(forBlood)))])[0]}`);
    }
  },
};
try {
  await report[mode]();
} finally {
  rmSync(folder, { recursive: true });
}
