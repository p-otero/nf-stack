// Writes `collation_table.blood` from the root collation of the running Node.
// Run from the repository root: node blood/domain/fixtures/record-collation.mjs
import { writeFileSync } from "node:fs";

const by = (sensitivity) => new Intl.Collator("en", { sensitivity }).compare;
const [base, accent, variant] = [by("base"), by("accent"), by("variant")];
const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => String.fromCodePoint(from + i));
const RANGES = { LATIN: [0x20, 0x17f], PUNCTUATION: [0x2010, 0x2027] };
const letters = range(0x61, 0x7a);
const pairs = letters.flatMap((a) => letters.map((b) => a + b));
const ascii = range(0x20, 0x7e);
const chars = Object.values(RANGES).flatMap(([from, to]) => range(from, to));
const ignored = (c) => variant(c, "") === 0;
const expansion = (c) => (ascii.some((a) => base(a, c) === 0) ? undefined : pairs.find((pair) => base(pair, c) === 0));
const plain = chars.filter((c) => !ignored(c) && expansion(c) === undefined).toSorted(variant);

const keys = new Map();
let [primary, secondary, tertiary] = [0, 0, 0];
plain.forEach((c, i) => {
  const before = plain[i - 1];
  if (before === undefined || base(before, c) !== 0) [primary, secondary, tertiary] = [primary + 1, 0, 0];
  else if (accent(before, c) !== 0) [secondary, tertiary] = [secondary + 1, 0];
  else if (variant(before, c) !== 0) tertiary += 1;
  keys.set(c, (primary << 16) | (secondary << 8) | tertiary);
});

const tables = Object.entries(RANGES).map(([name, [from, to]]) => {
  const values = range(from, to).map((c) => keys.get(c) ?? 0);
  const rows = [];
  for (let i = 0; i < values.length; i += 8) rows.push(`    ${values.slice(i, i + 8).join(", ")},`);
  return `priv const ${name}_FROM: u32 = ${from}\npriv const ${name}_KEYS: [u32; ${values.length}] = [\n${rows.join("\n")}\n]\n`;
});
const expansions = chars.flatMap((c) => {
  const text = ignored(c) ? undefined : expansion(c);
  return text === undefined ? [] : [`        ${c.codePointAt(0)} => "${text}",`];
});
writeFileSync(
  new URL("../javascript/collation_table.blood", import.meta.url),
  `namespace nf.domain\n\n/// Primary, accent and case rank of each character, packed as \`primary << 16 | accent << 8 | case\`; 0 is ignored.\n${tables.join("\n")}\n/// Characters that sort as two letters.\npriv fn expansion(c: u32) -> str {\n    match c {\n${expansions.join("\n")}\n        _ => "",\n    }\n}\n`,
);
