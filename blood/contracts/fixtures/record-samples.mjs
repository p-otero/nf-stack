// Writes `samples_tests.blood`: a full and a minimal value of every contract, accepted by the TS schemas.
// Run from the repository root: node blood/contracts/fixtures/record-samples.mjs
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const root = pathToFileURL(`${process.cwd()}/`);
const require = createRequire(new URL("packages/contracts/package.json", root));
const Schema = await import(pathToFileURL(require.resolve("effect/Schema")).href);
const modules = ["task", "attempt", "usage", "question", "notice", "prices", "subagent", "machine-config", "project-config", "board", "git", "policy", "telemetry"];

const FLOAT = /^(value|cost_usd|.*_rate|.*_per_m|cost|tokens|cacheShare|cost_per_accepted_task)$/;
const TEXTS = ['a "quoted" \\ line\nnext\tcol', "ñandú 😀 \u0001\u007f/", "", "plain"];
const FLOATS = [0.1, 1234.5, 1e-7, 5, 0];
let turn = 0;
const pick = (list) => list[turn++ % list.length];

function value(ast, name, full) {
  switch (ast._tag) {
    case "String": return pick(TEXTS);
    case "Boolean": return pick([true, false]);
    case "Number": return FLOAT.test(name) ? pick(FLOATS) : pick([1, 2, 3, 4, 5]);
    case "Null": return null;
    case "Literal": return ast.literal;
    case "Unknown": return full ? pick([{ b: 1.5, a: [null, true, "x"] }, ["x", { n: 1e21 }]]) : null;
    case "Arrays": return full ? [value(ast.rest[0], name, true), value(ast.rest[0], name, false)] : [];
    case "Union": {
      const nullable = ast.types.some((type) => type._tag === "Null");
      if (nullable && !full) return null;
      return value(pick(ast.types.filter((type) => type._tag !== "Null" && type._tag !== "Undefined")), name, full);
    }
    case "Objects": {
      if (ast.indexSignatures.length > 0) return full ? { zeta: value(ast.indexSignatures[0].type, name, true), alpha: value(ast.indexSignatures[0].type, name, false) } : {};
      return Object.fromEntries(ast.propertySignatures.filter((p) => full || !p.type.context?.isOptional).map((p) => [p.name, value(p.type, String(p.name), full)]));
    }
    default: throw new Error(`${name}: ${ast._tag}`);
  }
}

/** The board adds a task's notice to its finished view, so it is written last. */
function asWritten(node) {
  if (Array.isArray(node)) return node.map(asWritten);
  if (node === null || typeof node !== "object") return node;
  const out = Object.fromEntries(Object.entries(node).map(([key, own]) => [key, asWritten(own)]));
  if (!("notice" in out && "updatedAt" in out && "acceptance" in out)) return out;
  const { notice, ...rest } = out;
  return { ...rest, notice };
}

let out = "namespace nf.contracts\n\npriv fn round_trip<T: std.Json>(json: str) -> str fails { std.json.Bad } { encode(std.json.decode<T>(json)?) }\n";
for (const file of modules) {
  const contracts = await import(new URL(`packages/contracts/src/${file}.ts`, root).href);
  const lines = [];
  for (const [name, schema] of Object.entries(contracts)) {
    if (schema?.ast?._tag !== "Objects" || schema.ast.indexSignatures.length > 0) continue;
    for (const full of [true, false]) {
      const json = JSON.stringify(asWritten(Schema.decodeUnknownSync(schema)(value(schema.ast, name, full))));
      if (lines.at(-1)?.includes(`<${name}>(r##"${json}"##)`)) continue;
      lines.push(`    assert round_trip<${name}>(r##"${json}"##)? == r##"${json}"##`);
    }
  }
  if (lines.length > 0) out += `\ntest "${file} contracts keep their JSON" {\n${lines.join("\n")}\n}\n`;
}
writeFileSync(new URL("blood/contracts/samples_tests.blood", root), out);
