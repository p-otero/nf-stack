import { loadParser } from "@/components/ui/code-highlight";
import { createDiffSyntax } from "@/components/ui/diff-syntax";
import { toViewFiles } from "@/components/ui/diff-view-model";
import { parsePatch } from "@/lib/diff-patch";
import { lit, suite } from "./blood-test.mjs";

const { test, write } = suite("syntax");
const code = {
  ts: `import { readFile, type Store } from "node:fs";
/** Año 😀 */
export interface Task {
  id: string;
  size?: number | null;
}
const total = 12.5; // end
const text = \`año \${task.name} and \${count(1)} 😀\`;
class Desk {
  private open: boolean = false;
}
/* two
lines */ return new Map(entries);
if (a === null) throw new Error('no "x"');
const lines = \`first
second\`;`,
  tsx: `const Row = ({ open }: { open: boolean }) => (
  <div className="row" hidden={open}>
    <Button size="sm" onClick={() => close(1)} />
  </div>
);`,
  js: `const list = [1, 2, 3].map((n) => n * 2);
export function run(name) {
  return { name: "x", "other-key": true, size: list.length };
}`,
  json: `{ "id": "añ😀", "n": -1.5e3, "ok": true, "none": null, "list": [1, "a"] }`,
  css: `/* two
lines */ :root { --gap: 12px; color: #fff; }
.row > a:hover, #main::before, input[type="text" i] { width: calc(100% - 2 * var(--gap)); margin: -1px auto !important }
@media (min-width: 600px) and (pointer: coarse) { h1 + p { font: 12px/1.5 Geist, "Mono" } }
@keyframes spin { from { opacity: 0 } 50% { opacity: .5 } to { transform: rotate(1turn) } }
@font-face { src: url(fonts/a.ttf) }
@utility wash { @apply flex p-2; &:where(.dark, .dark *) { inset: 0 } }
a,
b { background: linear-gradient( to right, red, RED ) }`,
  html: `<!doctype html>
<!-- año
b --><meta charset=utf-8>
<p class="x" hidden data-a='b'>a &amp; &#12; c</p>
<style>.a { color: red }
b { top: 0 }</style>
<script type="module">const a = 1; // x
let b = "c"</script>
<a href="x"
   title="y
z">t</a><br/>`,
  md: `# Title \`code\`
Año *emph* and **strong** \`code\` [link](http://a.b "t") ![img](a.png) <http://x.y> http://auto.link. end\\* &amp; ~~gone~~

Setext
======
> quote *a*
more

- one
- two **b** [x](y)
  - three

1. first
   continued

\`\`\`ts title
const a = 1
\`\`\`

    indented

| a | b |
| - | :-: |
| 1 | \`2\` |

***
[ref]: http://a.b "title"
text [ref] and a_b_c 2 * 3
<div class="x">html</div>`,
  sh: "ls -la",
  txt: "return 1",
};
for (const language of ["ts", "tsx", "js", "json", "css", "html", "md"]) await loadParser(language);

const joined = (spans) => {
  const out = [];
  for (const { from, to, tone } of spans) {
    const last = out.at(-1);
    if (last?.to === from && last.tone === tone) last.to = to;
    else out.push({ from, to, tone });
  }
  return out;
};
const FIRST = { json: ["[1]", "[2]"], css: ["a { top: 1px }", "a { top: 2px }"], html: ["<i>1</i>", "<b>2</b>"], md: ["## Old", "## New"] };
const patchOf = (name, source) => {
  const [before, after] = FIRST[name] ?? ["let old = 1;", "let fresh = 2;"];
  const lines = source.split("\n");
  return `--- a/x.${name}\n+++ b/x.${name}\n@@ -1,${lines.length + 1} +1,${lines.length + 1} @@\n-${before}\n+${after}\n${lines.map((x) => ` ${x}`).join("\n")}`;
};
const colours = async (patch) => {
  const [file] = toViewFiles(parsePatch(patch));
  const waiting = [];
  const syntax = createDiffSyntax(() => waiting.splice(0).forEach((done) => done()));
  const out = [];
  for (const side of ["old", "new"]) for (const line of file.diff.hunks[0].lines) {
    let spans = syntax.spans(file, line, side);
    while (spans === null) {
      await new Promise((done) => waiting.push(done));
      spans = syntax.spans(file, line, side);
    }
    out.push(joined(spans).map(({ from, to, tone }) => `${tone}:${line.text.slice(from, to).trim()}`).join(" "));
  }
  return out.join("\n");
};
const rows = [];
for (const [name, source] of Object.entries(code)) {
  const patch = patchOf(name, source);
  rows.push([`side_colours(${lit(patch)})`, await colours(patch)]);
}
test("the colours of a file's two sides", rows);
test("a very long line stays plain", [[`json([line.len() for line in code_colours(["let a = 1;", "let b = \\"${"x".repeat(2000)}\\";", "let c = 3;"], .Ts)])`, "[4,0,4]"]]);
test("the language of a file", ["ts", " TypeScript  title", "mts", "TSX", "cjs", "jsonc", "svg", "zsh", "mdx", "patch", "txt", "", "rs"].map((name) => [`json(CodeLanguage.of(${lit(name)}))`, JSON.stringify({ ts: "ts", " TypeScript  title": "ts", mts: "ts", TSX: "tsx", cjs: "js", jsonc: "json", svg: "html", zsh: "bash", mdx: "md", patch: "diff" }[name] ?? "plaintext")]));

write([
  `priv fn side_colours(patch: str) -> str {
    let files = view_files(parse_patch(patch))
    let file = files[0]
    let out: Vec<str> = []
    for old in [true, false] {
        let colours = SideColours.of(file, old)
        for line in file.diff.hunks[0].lines {
            let spans = colours.line(if old { line.old_line } else { line.new_line })
            out.push(std.text.join(["\${json(s.tone).replace("\\"", "")}:\${line.text[s.from..s.to].trim()}" for s in spans], " "))
        }
    }
    std.text.join(out, "\\n")
}`,
]);
process.exit(0);
