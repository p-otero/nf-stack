// Writes `js_semantics_tests.blood`: what the running Node answers for the JavaScript NF depends on.
// Run from the repository root: node blood/domain/fixtures/record-js.mjs
import { writeFileSync } from "node:fs";
import path from "node:path";

const text = (s) => `r##"${s}"##`;
const escaped = (s) => `"${[...s].map((c) => (/[A-Za-z0-9 ]/.test(c) ? c : `\\u{${c.codePointAt(0).toString(16)}}`)).join("")}"`;
const shown = (s) => escaped(Buffer.from(s, "utf8").toString("utf8"));
const bits = (x) => {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, x);
  return `0x${view.getBigUint64(0).toString(16)}`;
};
let seed = 20261223;
const random = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 2 ** 32;
};
const table = (name, row, fields, rows, check) =>
  `priv struct ${row} { ${fields} }\n\npriv const ${name}: [${row}; ${rows.length}] = [\n${rows.map((r) => `    ${row} { ${r} },`).join("\n")}\n]\n\n${check}\n`;

const numbers = [0, -0, 1, -1, 0.5, 1.5, 2.5, -0.5, -2.5, 0.05, 0.15, 0.25, 0.35, 1.005, 1.45, 8.345, 10.235, 1e-6, 1e-7, 1.5e-7, -1e-7, 123456789.125, 0.1 + 0.2, 1 / 3, 2 / 3, 99.995, 999.9999995, 1e15, 1e16, 123456789012345680000, 1e20, 1e21, 1.5e21, -1e21, 2 ** 53, 2 ** 53 + 2, 2 ** 63, -(2 ** 63), 5e-324, 2.2250738585072014e-308, 1.7976931348623157e308, 0.000001234, 100, 1200000, 4.35, 1.255, 0.045, 0.00005, 0.000049999, NaN, Infinity, -Infinity];
for (let i = 0; i < 150; i++) numbers.push((random() - 0.3) * 10 ** Math.floor(random() * 24 - 9));
for (let i = 0; i < 50; i++) numbers.push(Math.round(random() * 1e6) / 1000 + 0.0005);
const DIGITS = [0, 1, 2, 4, 6, 12];
const numberRows = numbers.map((x) => `bits: ${bits(x)}, plain: "${String(x)}", fixed: [${DIGITS.map((d) => `"${x.toFixed(d)}"`).join(", ")}]`);

const dates = ["2026-01-02", "2026-01-02T03:04", "2026-01-02T03:04:05", "2026-01-02 03:04:05", "2026-01-02T03:04:05z", "2026-01-02T03:04:05Z", "2026-01-02T03:04:05.1Z", "2026-01-02T03:04:05.12Z", "2026-01-02T24:00:00Z", "2026-01-02T24:00:01Z", "2026-01-02T03:04:05.123456Z", "2026-01-02T03:04:05,5Z", "2026-02-29", "2026-02-30", "2024-02-29", "2026-02-30T00:00:00Z", "2026-04-31T10:00:00Z", "2026-02-32", "2026-01-00", "2026-00-10", "2026-01-02T03:04:05+0200", "2026-01-02T03:04:05+02:00", "2026-01-02T03:04:05-05:30", "2026-01-02T03:04:05+02", "2026-01-02T03:04:05.5+14:00", "2026", "2026-01", "tomorrow", "", " ", "null", "2026-1-2", "2026-01-02T03Z", "+002026-01-02T00:00:00Z", "-000001-01-01T00:00:00Z", "-000000-01-01T00:00:00Z", " 2026-01-02 ", "2026-01-02 03:04:05 UTC", "2026-01-02 03:04:05Z", "2026-01-02 03:04", "2026-01-02 03:04:05+02:00", "2026-01-02T03:04:60Z", "2026-01-02T03:60:00Z", "2026-13-01", "2026-01-02T03:04:05+25:00", "2026-01-02T03:04:05.Z", "0001-01-01T00:00:00Z", "9999-12-31T23:59:59.999Z", "+275760-09-13T00:00:00.000Z", "+275760-09-13T00:00:00.001Z", "1969-12-31T23:59:59.999Z", "1970-01-01T00:00:00Z", "2026-01-02T03:04:05Z trailing", "2026-06-15T23:59", "x2026-01-02", "2026-01-02T3:04:05Z", "1900-02-29T00:00:00Z", " 2026-01-02T03:04:05Z", "2026-01-02T03:04:05Z ", "2026-01-02T03:04:05+02:00 ", " 2026-01-02 03:04:05Z", "2026-01-02 03:04:05Z "];
const parsedIn = (zone, value) => {
  process.env.TZ = zone;
  return Date.parse(value);
};
const dateRows = dates.map((value) => {
  const [utc, east] = [parsedIn("UTC", value), parsedIn("Etc/GMT-5", value)];
  const kind = Number.isNaN(utc) ? ".None" : utc === east ? `.Some(.Utc(${utc}))` : `.Some(.Local(${utc}))`;
  return `text: "${value}", parsed: ${kind}, iso: "${Number.isNaN(utc) ? "" : new Date(utc).toISOString()}"`;
});

const words = ["a", "A", "á", "Á", "ä", "b", "B", "ab", "aB", "Ab", "a b", "a-b", "a_b", "a.b", "a/b", "aa", "ae", "æ", "af", "ñ", "n", "nz", "o", "ss", "ß", "st", "src/a.ts", "src/a", "src/A", "src/index", "src-old", "", "1", "10", "2", "01", "T-001-A1", "T-001-A10", "T-001-A2", "2026-01-02T00:00:00.000Z", "2026-01-02T00:00:00.001Z", "always_when.kinds", "always_when.paths", "default", "no_decision", "gpt-6", "gpt-6-luna", "GPT-6", "zai/glm-5.3", "é", "e", "E", "ê", "résumé", "resume", "Resume", "resumé", "…", "–", "~", "$", "ø", "đ", "ij"];
const compare = new Intl.Collator("en").compare;
const orderRows = words.toSorted(compare).map(shown);

const texts = ["", "plain", "ñandú", "😀", "a😀b", "👩‍👩‍👧", "é", "日本語", "a\u0301", "𝒳y", "x😀"];
const sliceRows = texts.flatMap((value) => [[0, 1], [0, 2], [1, 3], [2, 9], [0, 99], [3, 1]].map(([from, to]) => `text: ${shown(value)}, len: ${value.length}, from: ${from}, to: ${to}, slice: ${shown(value.slice(from, to))}`));
const units = ["😀", "\uffee", "\ue000", "z", "é", "日", "a", "ab", "", "Z", "𝒳", "😀a", "\ud7a3"];
const trims = ["  a b \n", "\u00a0x\u00a0", "\ufeffx", "\u0085x", "\u2028x\u3000", "\u180ex", "", " \t "];
const jsonTexts = ["\u0000\u0001\b\t\n\u000b\f\r\u001f \"\\/\u007f\u0080\u2028\u2029😀é<>&'"];
const documents = ['{"b":1,"a":2}', '{"2":"b","1":"a","x":0,"01":3}', '{"a":1,"b":2,"a":3}', "[1.0,1e3,-0,0.10,1E+2,12345678901234567890,1e-7,-1.50e1]", ' { "a" : [ ] , "b" : { } } ', '"1.0 {2.0}"', '{"4294967295":1,"4294967294":2,"a":{"b":[{"1":1.0,"0":2}]}}', "nul", "[1,]", "01", "", '"\\u00e9\\ud83d\\ude00\\/"', "1e400"];

const globs = ["**", "*", "*.ts", "**/*.ts", "src/**", "src/*", "src/**/*.ts", "**/globals.css", "**/themes/**", "**/*theme*.css", "docs/*.md", "SRC/*.TS", "SRC/a.ts", "{src,docs}/**", "src/?.ts", "src/[ab].ts", "src/[!a].ts", "src/[a-c].ts", ".github/**", "**/.env", "src", "src/", "/src/a.ts", "a{b,c{d,e}}f", "file{1..3}.txt", "@(a|b).ts", "!(a).ts", "+(ab).ts", "?(a)b.ts", "*(a|b).ts", "**/a/**/b", "**.ts", "a**b", "[.ts", "\\*.ts", "src/**/", "./src/a.ts", "***", "*.{ts,tsx}", "src/.*", "**/src", "", "a/../b", "{a}.ts", "[]a].ts", "[^a].ts"];
const paths = ["a.ts", "b.ts", "ab.ts", "src/a.ts", "src/b.ts", "src/x/a.ts", "src", "src/.hidden/a.ts", "src/.env", ".env", ".github/workflows/ci.yml", "docs/readme.md", "docs/x/readme.md", "src/themes/dark.css", "src/dark-theme.css", "SRC/A.TS", "src/A.TS", "globals.css", "app/globals.css", "themes/x", "abf", "acdf", "file2.txt", "file4.txt", "a/b", "a/x/y/b", "x/a/b", "a.tsx", "*.ts", "[.ts", ".ts", "", "acb", "b", "].ts"];
const globRows = globs.map((glob) => `glob: ${text(glob)}, matches: "${paths.map((p) => (path.matchesGlob(p, glob) ? "1" : "0")).join("")}"`);

const out = [
  "namespace nf.domain\n",
  table("NUMBERS", "NumberCase", `bits: u64, plain: str, fixed: [str; ${DIGITS.length}]`, numberRows, `test "numbers print and round like Node" {\n    let digits: [u64; ${DIGITS.length}] = [${DIGITS.join(", ")}]\n    let wrong = ""\n    for row in NUMBERS {\n        let x = std.f64.from_bits(row.bits)\n        wrong.push(differs("String", nf.contracts.number_text(x), row.plain))\n        for i in 0..digits.len() { wrong.push(differs("\${row.plain}.\${digits[i]}", to_fixed(x, digits[i]), row.fixed[i])) }\n    }\n    assert wrong == ""\n}`),
  table("DATES", "DateCase", "text: str, parsed: Option<ParsedDate>, iso: str", dateRows, `test "dates parse and print like Node" {\n    let wrong = ""\n    for row in DATES {\n        let found = parse_date(row.text)\n        wrong.push(differs(row.text, "\${found}", "\${row.parsed}"))\n        if row.parsed is .Some(.Utc(ms) | .Local(ms)) { wrong.push(differs("iso \${row.text}", iso_text(ms), row.iso)) }\n    }\n    assert wrong == ""\n}`),
  table("SLICES", "SliceCase", "text: str, len: u64, from: u64, to: u64, slice: str", sliceRows, `test "text is measured and cut in UTF-16 units" {\n    for row in SLICES {\n        assert utf16_len(row.text) == row.len\n        assert utf16_slice(row.text, row.from, row.to) == row.slice\n    }\n}`),
  `test "localeCompare orders like Node's root collation" {\n    let words: Vec<str> = [${orderRows.join(", ")}]\n    let wrong = ""\n    for i in 0..words.len() {\n        for j in 0..words.len() { wrong.push(differs("\${words[i]} \${words[j]}", "\${locale_compare(words[i], words[j])}", "\${i.cmp(j)}")) }\n    }\n    assert wrong == ""\n}\n`,
  `test "sort orders by UTF-16 units" {\n    let given: Vec<str> = [${units.map(shown).join(", ")}]\n    let sorted: Vec<str> = [${units.toSorted().map(shown).join(", ")}]\n    assert sorted_units(given) == sorted\n}\n`,
  `test "trim takes JavaScript's white space" {\n${trims.map((s) => `    assert js_trim(${shown(s)}) == ${shown(s.trim())}`).join("\n")}\n}\n`,
  `test "case changes like Node" {\n${["Straße", "ñÑáÉ", "İx", "ABC abc 1", "ǅ", "ÿ", "日本"].map((s) => `    assert js_upper(${shown(s)}) == ${shown(s.toUpperCase())}\n    assert js_lower(${shown(s)}) == ${shown(s.toLowerCase())}`).join("\n")}\n}\n`,
  `test "JSON text is written like Node" {\n${jsonTexts.map((s) => `    assert nf.contracts.encode(${shown(s)}) == ${shown(JSON.stringify(s))}`).join("\n")}\n}\n`,
  `priv fn reprinted(text: str) -> str {\n    if nf.contracts.parse_json(text) is .Some(value) { nf.contracts.encode(value) } else { "invalid" }\n}\n\ntest "JSON documents are read and written like Node" {\n${documents.map((d) => { let r; try { r = JSON.stringify(JSON.parse(d)); } catch { r = "invalid"; } return `    assert reprinted(${text(d)}) == ${text(r)}`; }).join("\n")}\n}\n`,
  table("GLOBS", "GlobCase", "glob: str, matches: str", globRows, `test "globs match like node:path on Windows" {\n    let paths: Vec<str> = [${paths.map(text).join(", ")}]\n    let wrong = ""\n    for row in GLOBS {\n        let found = ""\n        for path in paths { found.push(if matches_glob(path, row.glob, true) { "1" } else { "0" }) }\n        wrong.push(differs(row.glob, found, row.matches))\n    }\n    assert wrong == ""\n}`),
];
writeFileSync(new URL("../javascript/js_semantics_tests.blood", import.meta.url), out.join("\n"));
