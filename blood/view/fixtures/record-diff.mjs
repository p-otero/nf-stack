import { createElement } from "react";
import { diffFiles } from "@/components/nf/git/diff-files";
import { firstDiffPath } from "@/components/nf/git/git-model";
import { toPatchSet, truncationOf } from "@/components/nf/git/patch-set";
import { PatchTotals } from "@/components/nf/patch-totals";
import { TruncationNotice } from "@/components/nf/truncation-notice";
import { FilePath } from "@/components/ui/diff-file-header";
import { diffLabels } from "@/components/ui/diff-labels";
import { barBlocks, FileChange } from "@/components/ui/diff-stat";
import { createDocumentBuilder, findableOf, toViewFiles } from "@/components/ui/diff-view-model";
import { hunkHeader, loneSide, splitAtToneAndHighlightBoundaries, srLabel } from "@/components/ui/diff-view-rows";
import { itemsOf } from "@/components/ui/git-diff-tree";
import { intraline } from "@/lib/diff-intraline";
import { diffFile, diffText } from "@/lib/diff-lines";
import { formatHunks, parsePatch } from "@/lib/diff-patch";
import { sequenceDiff } from "@/lib/diff-sequence";
import { lit, opt, read, suite, variant, wire } from "./blood-test.mjs";
import { file, hunk, rowText } from "./diff-shapes.mjs";
import { seeded } from "./histories.mjs";

const { test, write } = suite("diff");
const joined = (...lines) => lines.join("\n");
const patches = {
  empty: "",
  prose: "nothing here\n@@ -1 +1 @@\n-a\n+b\n",
  modified: joined("From abc", "Subject: x", "", "diff --git a/src/a.ts b/src/a.ts", "index 1234567..89abcde 100644", "--- a/src/a.ts", "+++ b/src/a.ts", "@@ -1,4 +1,5 @@ export function ñandú() {", " one", "-two 😀", "+two 😀!", "+2.5", " three", " four", "@@ -20,2 +21 @@", " last", "--- not a header", ""),
  crlf: "diff --git a/w.txt b/w.txt\r\nindex 1..2 100644\r\n--- a/w.txt\r\n+++ b/w.txt\r\n@@ -1,2 +1,2 @@ head\r\n a\r\n-b\r\n+c\r\n",
  noNewline: joined("diff --git a/a b/a", "--- a/a", "+++ b/a", "@@ -1 +1 @@", "-a", "\\ No newline at end of file", "+b", "\\ No newline at end of file"),
  addedDeleted: joined("diff --git a/new.ts b/new.ts", "new file mode 100755", "index 0000000..e69de29", "--- /dev/null", "+++ b/new.ts", "@@ -0,0 +1,2 @@", "+a", "+", "diff --git a/old.ts b/old.ts", "deleted file mode 100644", "index 1..0", "--- a/old.ts", "+++ /dev/null", "@@ -1 +0,0 @@", "-a", "diff --git a/empty b/empty", "new file mode 100644", "index 0..1", ""),
  renames: joined("diff --git a/docs/a.md b/docs/b.md", "similarity index 100%", "rename from docs/a.md", "rename to docs/b.md", "diff --git a/x/index.ts b/y/index.ts", "similarity index 88%", "rename from x/index.ts", "rename to y/index.ts", "index 1..2 100644", "--- a/x/index.ts", "+++ b/y/index.ts", "@@ -1 +1 @@", "-a", "+b", "diff --git a/k b/l", "similarity index 90%", "copy from k", "copy to l"),
  modes: joined("diff --git a/run.sh b/run.sh", "old mode 100644", "new mode 100755", "diff --git a/both.sh b/both.sh", "old mode 100644", "new mode 100755", "index 1..2", "--- a/both.sh", "+++ b/both.sh", "@@ -1 +1 @@", "-a", "+b"),
  binary: joined("diff --git a/logo.png b/logo.png", "index 1..2 100644", "Binary files a/logo.png and b/logo.png differ", "diff --git a/b.bin b/b.bin", "index 1..2 100644", "GIT binary patch", "delta 12", "zcmV", "", "literal 0", ""),
  spaces: joined("diff --git a/my file.txt b/my file.txt", "index 1..2 100644", "--- a/my file.txt\t", "+++ b/my file.txt\t", "@@ -1 +1 @@", "-a", "+b", "diff --git a/año nuevo b/año nuevo", "new file mode 100644", "diff --git a/one two b/three four", "similarity index 100%", "rename from one two", "rename to three four"),
  quoted: joined('diff --git "a/caf\\303\\251.txt" "b/caf\\303\\251.txt"', "index 1..2 100644", '--- "a/caf\\303\\251.txt"', '+++ "b/caf\\303\\251.txt"', "@@ -1 +1 @@", "-a", "+b", 'diff --git a/x "b/tab\\there"', 'rename from x', 'rename to "tab\\there"', 'diff --git "a/q\\"q" "b/q\\"q"', "new file mode 100644", 'diff --git "a/open b/open'),
  plain: joined("--- old.txt\t2024-01-01 00:00:00", "+++ new.txt\t2024-01-02 00:00:00", "@@ -1 +1 @@", "-a", "+b", "--- second", "+++ second", "@@ -1 +1 @@", "-c", "+d"),
  noPrefix: joined("diff --git src/a.ts src/a.ts", "index 1..2 100644", "--- src/a.ts", "+++ src/a.ts", "@@ -1 +1 @@", "-a", "+b"),
  combined: joined("diff --cc src/a.ts", "index 1,2..3", "--- a/src/a.ts", "+++ b/src/a.ts", "@@@ -1,2 -1,2 +1,2 @@@", "- a", " -b", "++c", "diff --git a/z b/z", "--- a/z", "+++ b/z", "@@ -1 +1 @@", "-a", "+b"),
  short: joined("diff --git a/a b/a", "--- a/a", "+++ b/a", "@@ -1,9 +1,9 @@", " a", "", "?stop", "-b", "@@ -30,0 +31 @@", "+x"),
  repeated: joined("diff --git a/a.ts b/a.ts", "--- a/a.ts", "+++ b/a.ts", "@@ -1 +1 @@", "-a", "+b", "diff --git a/a.ts b/a.ts", "--- a/a.ts", "+++ b/a.ts", "@@ -9,0 +10,2 @@", "+\tc", "+d", "diff --git a/lib/.env b/lib/.env", "--- a/lib/.env", "+++ b/lib/.env", "@@ -5,2 +4,0 @@", "-x", "-y"),
};
test("a patch as files", Object.values(patches).map((text) => [`files_json(parse_patch(${lit(text)}))`, wire(parsePatch(text).map(file))]));
test("hunks written back", Object.values(patches).map((text) => [
  `std.text.join([format_hunks(file.hunks) for file in parse_patch(${lit(text)})], "\\n--\\n")`, parsePatch(text).map((x) => formatHunks(x.hunks)).join("\n--\n"),
]));
test("the first file of a patch", Object.values(patches).map((text) => [`first_diff_path(view_files(parse_patch(${lit(text)}))) ?? "none"`, firstDiffPath(text) ?? "none"]));

const next = seeded(77);
const ids = (n, kinds) => Array.from({ length: n }, () => next(kinds));
{
  const rows = [];
  for (const [n, kinds] of [[0, 1], [5, 3], [12, 4], [40, 6], [40, 30], [90, 12], [150, 3]]) for (let i = 0; i < 4; i += 1) {
    const a = ids(n, kinds);
    const b = i % 2 === 0 ? ids(Math.max(0, n - 2 + next(4)), kinds) : a.flatMap((x) => (next(5) === 0 ? [] : next(6) === 0 ? [x, next(kinds)] : [x]));
    for (const algorithm of ["histogram", "myers"]) for (const cost of [0, 3]) {
      const out = Array.from(sequenceDiff.match(Int32Array.from(a), Int32Array.from(b), algorithm, cost || undefined));
      rows.push([`json(nf.diff.sequence_match(${wire(a)}, ${wire(b)}, ${variant(algorithm)}, ${cost}))`, wire(out)]);
    }
  }
  test("two lists matched", rows);
}

const words = ["", "", "  return x;", "}", "{", "function a() {", "\tif (b) {", "const ñ = 1;", "  }", "x", "class B {", "end 😀"];
const text = (n, end = "\n") => { const list = Array.from({ length: n }, () => words[next(words.length)]); return list.length === 0 ? "" : list.join("\n") + end; };
const edited = (source) => source.split("\n").flatMap((x) => { const k = next(9); return k === 0 ? [] : k === 1 ? [x, words[next(words.length)]] : k === 2 ? [`${x} `] : [x]; }).join("\n");
const pairs = [["", ""], ["", "a\n"], ["a", ""], ["a", "a\n"], ["a\r\nb\r\n", "a\nb"], ["a\u0000b", "a"], ["one", "two"], ["a\nb\nc\n", "a\nb\nb\nc\n"], ["  a\n\tb \n", "a\nb\n"]];
for (const n of [6, 20, 60]) for (let i = 0; i < 4; i += 1) { const source = text(n, i === 2 ? "" : "\n"); pairs.push([source, edited(source)]); }
{
  const rows = [];
  for (const [before, after] of pairs) for (const [extra, options] of [
    ["", {}], [", DiffOptions { algorithm: .Myers, context: 0 }", { algorithm: "myers", context: 0 }],
    [", DiffOptions { ignore_spaces: .All, context: 1 }", { ignoreWhitespace: "all", context: 1 }], [", DiffOptions { ignore_spaces: .Change }", { ignoreWhitespace: "change" }],
    [", DiffOptions { ignore_spaces: .Trailing, most_lines: 50 }", { ignoreWhitespace: "trailing", maxLines: 50 }],
  ]) {
    const { status, hunks, additions, deletions, oldLineCount, newLineCount } = diffText(before, after, options);
    rows.push([`json(diff_text(${lit(before)}, ${lit(after)}${extra}))`, wire({ status, hunks: hunks.map(hunk), additions, deletions, old_line_count: oldLineCount, new_line_count: newLineCount })]);
  }
  test("two texts compared", rows);
}
{
  const lines = [
    ["a", "a"], ["", "x"], ["const total = 1;", "const sum = 1;"], ["  return a + b;", "  return a - b + c;"], ["año nuevo 😀 x", "año viejo 😎 x"], ["foo bar baz", "foo qux quux baz"], ["a b c", "x y z"],
    ["日本語 テキスト", "日本 テキスト"], ["one  two", "one two"], ["x".repeat(1001), "y"], ["value: 1", "value: 1,"], ["aⅧb ½", "aⅧc ½"], ["e\u0301a", "e\u0301b"], ["a\u00a0b c", "a\u00a0c c"], ["foo.bar(baz)", "foo.bar(baz, qux)"], ["😀😀😀", "😀😎😀"], ["𝒜bc d", "𝒜bd d"],
  ];
  const cut = (source, ranges) => (ranges ?? []).map(([from, to]) => source.slice(from, to));
  const rows = [];
  for (const [before, after] of lines) for (const [first, second] of [[before, after], [after, before]]) for (const mode of ["word", "char"]) {
    const found = intraline(first, second, { mode });
    rows.push([`changed_text(${lit(first)}, ${lit(second)}, ${variant(mode)})`, found === null ? "none" : wire([cut(first, found.old), cut(second, found.new)])]);
  }
  test("what changed inside a line", rows);
}

{
  const whole = [
    diffFile(text(40), text(38), { oldPath: "src/a.ts", newPath: "src/a.ts" }), diffFile("a\n".repeat(30), `${"a\n".repeat(12)}b\n${"a\n".repeat(17)}c\n`, { oldPath: "x/Año.TS", newPath: "y/Año.TS" }),
    diffFile("", "a\nb\n", { newPath: "n.md" }), diffFile("a\u0000", "b", { oldPath: "bin", newPath: "bin" }), diffFile("same\n", "same\n", { oldPath: "same", newPath: "same" }),
  ];
  const forBlood = (x) => ({ ...file(x), old_text: x.oldText, new_text: x.newText });
  const build = createDocumentBuilder();
  const scenes = [...["modified", "addedDeleted", "renames", "binary", "repeated", "noNewline"].map((name) => [`parse_patch(${lit(patches[name])})`, parsePatch(patches[name])]), [read("Vec<FileDiff>", whole.map(forBlood)), whole]];
  const rows = [];
  const small = [];
  for (const [expression, diffs] of scenes) for (const layout of ["unified", "split"]) for (const headers of [true, false]) for (const state of ["plain", "changed"]) {
    const files = toViewFiles(diffs);
    const collapsed = new Set(state === "changed" ? files.slice(1, 2).map((x) => x.path) : []);
    const expanded = new Map(state === "changed" ? files.flatMap((x) => { const ids = x.gaps.filter((gap) => gap.expandable && gap.id % 2 === 0).map((gap) => gap.id); return ids.length > 0 ? [[x.path, new Set(ids)]] : []; }) : []);
    const doc = build(files, { layout, headers, collapsed, expanded });
    const setup = `document(${expression}, ${variant(layout)}, ${headers}, ${state === "changed"})`;
    rows.push([`document_text(${setup})`, joined(...doc.rows.map((row) => rowText(files, row)), wire([doc.fileStart, doc.hunkRows, doc.longest, doc.maxLine]))]);
    if (layout === "split" && headers) small.push([`findable_text(${setup})`, wire(doc.rows.map((row) => findableOf(files, row, collapsed)))]);
  }
  test("the rows of a diff", rows);
  test("the text a find looks for", small);
}

{
  const all = Object.values(patches).flatMap((x) => parsePatch(x));
  const files = toViewFiles(all).map((x, i) => (i % 3 === 0 ? { ...x, group: "Staged" } : x));
  const rows = [];
  for (const [index, item] of files.entries()) {
    const path = await globalThis.draw(createElement(FilePath, { file: item, labels: diffLabels }), 500);
    const change = await globalThis.draw(createElement(FileChange, { diff: item.diff, labels: diffLabels }), 500);
    const bar = barBlocks(item.diff.additions, item.diff.deletions);
    rows.push([`header_text(files[${index}])`, wire([path.firstElementChild.title, path.textContent, change.textContent, bar.added, bar.removed, item.gaps.map((gap) => hunkHeader(item, gap)), loneSide(item) === null ? "both" : loneSide(item) === 1 ? "new" : "old", item.diff.hunks.flatMap((x) => x.lines.slice(0, 3).map((x) => srLabel(x, diffLabels)))])]);
  }
  test("the line over a file", rows, [`let diffs: Vec<FileDiff> = []`, `for patch in [${Object.values(patches).map(lit).join(", ")}] { for file in parse_patch(patch) { diffs.push(file.clone()) } }`, `let files = view_files(move diffs, [if i % 3 == 0 { "Staged" } else { "" } for i in 0..${files.length}])`]);
}
test("the squares of a change", [[0, 0], [1, 0], [2, 3], [5, 1], [100, 1], [1, 100], [50, 50], [7, 3], [0, 9], [9, 0]].map(([a, b]) => [`json(ChangeBar.of(${a}, ${b}))`, wire(barBlocks(a, b))]));

{
  const groups = [{ label: "Staged", patch: joined(patches.renames, patches.repeated) }, { label: "Unstaged", patch: patches.repeated }, { label: "Untracked", patch: patches.addedDeleted }];
  const flat = (items, byPath, level = 1, out = []) => {
    for (const item of items) {
      const at = out.push([item.value, item.label, level]) - 1;
      if (item.children) flat(item.children, byPath, level + 1, out);
      out[at].push(out.length, item.count ?? -1, item.children ? -1 : byPath.indexOf(item.value));
    }
    return out;
  };
  const tree = ({ files, groups: sections }) => wire(flat(itemsOf(files, sections), files.map((x) => x.path)));
  const blood = `[${groups.map(({ label, patch }) => `DiffGroup { label: ${lit(label)}, patch: ${lit(patch)} }`).join(", ")}]`;
  test("the tree beside a diff", [
    [`tree_rows(diff_tree(view_files(parse_patch(${lit(joined(patches.renames, patches.repeated, patches.modified))}))))`, tree(diffFiles(joined(patches.renames, patches.repeated, patches.modified), undefined))],
    [`tree_rows(diff_tree(grouped_files(${blood}), ["Staged", "Unstaged", "Untracked"]))`, tree(diffFiles(undefined, groups))],
  ]);
}

test("colours and changes cut a line", [
  ["const a = 1;", [[0, 5, "keyword"], [10, 11, "number"], [11, 12, "punctuation"]], [[6, 7], [10, 12]]], ["abc", [], []], ["abc", [[0, 3, "string"]], [[1, 2]]], ["", [], []], ["a b c", [[0, 1, "type"]], [[0, 5]]],
].map(([source, spans, changed]) => [
  `pieces_text(${lit(source)}, [${spans.map(([from, to, tone]) => `CodeSpan { from: ${from}, to: ${to}, tone: ${variant(tone)} }`).join(", ")}], [${changed.map(([from, to]) => `TextRange { from: ${from}, to: ${to} }`).join(", ")}])`,
  wire(splitAtToneAndHighlightBoundaries(source, spans.map(([from, to, tone]) => ({ from, to, tone })), changed).filter((x) => x.to > x.from).map(({ from, to, tone, changed: marked }) => [from, to, tone ?? null, marked])),
]));

{
  const change = (path, additions = 1, deletions = 2) => ({ path, status: "modified", from: null, additions, deletions });
  const sets = [
    { files: [change("src/a.ts")], patch: patches.modified, truncated: false }, { files: [change("src/a.ts"), change("b.ts", null, null)], patch: patches.modified, truncated: true }, { files: [change("src/a.ts")], patch: patches.modified, truncated: true },
    { files: Array.from({ length: 9 }, (_, i) => change(`f${i}.ts`)), patch: "", truncated: true }, { files: [change("caf\\303\\251.txt"), change("x")], patch: patches.quoted, truncated: true },
  ];
  const rows = [];
  for (const set of sets) {
    const notice = await globalThis.draw(createElement(TruncationNotice, { what: "The staged diff", truncation: truncationOf(set) }), 500);
    const totals = await globalThis.draw(createElement(PatchTotals, { set: toPatchSet(set) }), 500);
    rows.push([`cut_text(${read("nf.contracts.GitChangeSet", set)})`, wire([[...notice.querySelectorAll("p")].map((x) => x.textContent).join("|"), totals.textContent])]);
  }
  test("what the API cut", rows);
}

write([
  `priv fn files_json(files: Vec<FileDiff>) -> str { items([json(file).replace(",\\"old_text\\":null,\\"new_text\\":null", "") for file in files]) }`,
  `priv fn changed_text(before: str, after: str, mode: IntralineMode) -> str {
    let found = intraline(before, after, mode)
    if found is .Some(both) {
        items([json(["\${before[r.from..r.to]}" for r in both.old]), json(["\${after[r.from..r.to]}" for r in both.new])])
    } else { "none" }
}`,
  `priv fn document(diffs: Vec<FileDiff>, layout: DiffLayout, headers: bool, changed: bool) -> DiffDocument {
    let doc = DiffDocument.new(view_files(diffs.clone()), if changed { .Unified } else { layout }, headers)
    if !changed { return doc }
    if doc.files.len() > 1 { DiffDocument.close_file(mut doc, 1, true) }
    for file in 0..doc.files.len() { for gap in 0..doc.files[file].gaps.len() { if gap % 2 == 0 { DiffDocument.open_gap(mut doc, file, gap) } } }
    DiffDocument.set_layout(mut doc, layout)
    doc
}`,
  `priv fn side_text(line: Option<DiffLine>) -> str {
    let .Some(x) = line else { return "-" }
    let mark = match x.kind {
        .Added => "a",
        .Removed => "r",
        .Context => "c",
    }
    "$mark\${x.old_line}:\${x.new_line}"
}`,
  `priv fn document_text(doc: DiffDocument) -> str {
    let lines: Vec<str> = []
    for at in 0..doc.rows.len() {
        let row = doc.rows[at]
        let file = doc.files[row.file]
        let key = doc.key(at)
        let (left, right) = (file.line(row, if row.kind == .Line || row.kind == .Pair { row.left } else { -1 }), file.line(row, if row.kind == .Line || row.kind == .Pair { row.right } else { -1 }))
        lines.push(match row.kind {
            .File => key.clone(),
            .Notice => "$key \${json(file.diff.notice()).replace("\\"", "")}",
            .Gap => "$key gap \${file.gaps[row.gap.to_u64()].old_start} \${file.gaps[row.gap.to_u64()].new_start} \${file.gaps[row.gap.to_u64()].count} \${file.gaps[row.gap.to_u64()].expandable}",
            .Line => "$key line \${side_text(left)} \${side_text(right)} \${text_of_side(left)}",
            .Pair => "$key pair \${side_text(left)} \${side_text(right)} \${text_of_side(left)}|\${text_of_side(right)}",
        })
    }
    lines.push(items([json(doc.file_start), json(doc.hunk_rows), json(doc.longest), json(doc.highest_line)]))
    std.text.join(lines, "\\n")
}`,
  `priv fn text_of_side(line: Option<DiffLine>) -> str { if line is .Some(x) { x.text.clone() } else { "" } }`,
  `priv fn findable_text(doc: DiffDocument) -> str { items([json(doc.findable(row)) for row in 0..doc.rows.len()]) }`,
  `priv fn header_text(file: DiffFile) -> str {
    let head = DiffFileHeader.of(file)
    let change = head.change.clone()
    let text = if change.binary { "Binary" } else { "\${change.mode}\${change.mode_spoken}\${if change.counted { "\${change.spoken}\${change.additions}\${change.deletions}" } else { "" }}" }
    let spoken: Vec<str> = []
    for hunk in file.diff.hunks { for i in 0..hunk.lines.len() { if i < 3 { spoken.push(hunk.lines[i].spoken()) } } }
    items([json(head.title), json("\${head.path}\${head.spoken}"), json(text), json(change.bar.added), json(change.bar.removed), json([file.gap_header(gap) for gap in 0..file.gaps.len()]), json(DiffSides.of(file.diff)), json(spoken)])
}`,
  `priv fn tree_rows(rows: Vec<DiffTreeRow>) -> str { items([items([json(r.key), json(r.label), json(r.level), json(r.end), json(r.count), json(r.file)]) for r in rows]) }`,
  `priv fn pieces_text(text: str, spans: Vec<CodeSpan>, changed: Vec<TextRange>) -> str { items([items([json(p.from), json(p.to), json(p.tone), json(p.changed)]) for p in code_pieces(text, spans, changed)]) }`,
  `priv fn cut_text(set: nf.contracts.GitChangeSet) -> str {
    let notice = ""
    if Truncation.of(set.files, set.patch, set.truncated) is .Some(cut) {
        let (first, second) = cut.text("The staged diff")
        notice = if second.len() > 0 { "$first|$second" } else { first }
    }
    let (files, additions, deletions) = PatchTotals.of(set.files).text()
    items([json(notice), json("$files$additions$deletions")])
}`,
]);
process.exit(0);
