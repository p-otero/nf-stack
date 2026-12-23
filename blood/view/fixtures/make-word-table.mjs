// Writes the ranges of what `\p{L}`, `\p{N}` and `_` match outside ASCII.
import { writeFileSync } from "node:fs";

const word = /[\p{L}\p{N}_]/u;
const ranges = [];
let from = -1;
for (let c = 128; c <= 0x110000; c += 1) {
  const inside = c < 0x110000 && !(c >= 0xd800 && c < 0xe000) && word.test(String.fromCodePoint(c));
  if (inside && from < 0) from = c;
  if (!inside && from >= 0) {
    ranges.push(from, c);
    from = -1;
  }
}
const lines = [];
for (let i = 0; i < ranges.length; i += 12) lines.push(`    ${ranges.slice(i, i + 12).join(", ")},`);
writeFileSync(
  "blood/view/text/word_table.blood",
  `namespace nf.view

/// Letters and numbers outside ASCII, in Unicode ${process.versions.unicode}: where each run starts and one past its end.
priv const WORD_RUNS: [u32; ${ranges.length}] = [
${lines.join("\n")}
]
`,
);
