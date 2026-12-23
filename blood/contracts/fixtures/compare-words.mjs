// node compare-words.mjs: every list of words of the TypeScript contracts next to the Blood enums, in order,
// and the codes both versions give their errors.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const contracts = await import("../../../packages/contracts/src/index.ts");
const enums = new Map();
for (const file of readdirSync(join(here, "..")).filter((name) => name.endsWith(".blood"))) {
  const code = readFileSync(join(here, "..", file), "utf8");
  for (const [, name, all, texts] of code.matchAll(/impl Literal for (\w+) \{\s*fn all\(\) -> Vec<Self> \{ \[([^\]]*)\] \}\s*fn text\(x: Self\) -> str \{\s*match x \{([^}]*)\}/g)) {
    const words = new Map([...texts.matchAll(/\.(\w+) => "([^"]*)"/g)].map(([, variant, word]) => [variant, word]));
    enums.set(name, all.split(",").map((variant) => words.get(variant.trim().slice(1))));
  }
}
const code = readdirSync(join(here, "../.."), { recursive: true }).filter((name) => name.endsWith(".blood") && !name.endsWith("_tests.blood")).map((name) => readFileSync(join(here, "../..", name), "utf8")).join("\n");
const written = (words) => code.includes(words.map((word) => `"${word}"`).join(", "));
const within = (words) => [...enums].filter(([, list]) => JSON.stringify(list.filter((word) => words.includes(word))) === JSON.stringify(words)).map(([type]) => type);
// `nf stats --by x` names them, and the CLI comparison reads that message.
const COMPOSED = new Set(["STATS_GROUPS"]);
const told = new Set();
let missing = 0;
for (const [name, value] of Object.entries(contracts)) {
  if (value === null || typeof value !== "object" || !/^[A-Z_0-9]+$/.test(name)) continue;
  const words = Object.values(value);
  if (words.length === 0 || !words.every((word) => typeof word === "string")) continue;
  const found = [...enums].filter(([, list]) => JSON.stringify(list) === JSON.stringify(words)).map(([type]) => type);
  for (const type of found) told.add(type);
  const verdict = found.length > 0 ? "same   " : written(words) ? "written" : within(words).length > 0 ? "some of" : COMPOSED.has(name) ? "message" : "MISSING";
  if (verdict === "MISSING") missing += 1;
  console.log(`${verdict} ${name} ${(found.length > 0 ? found : within(words)).join(" ")} ${words.join("|")}`);
}
for (const [name, list] of enums) if (!told.has(name)) console.log(`only in Blood: ${name} ${list.join("|")}`);
const root = join(here, "../../..");
const typescript = ["core", "cli"].flatMap((name) => readdirSync(join(root, "packages", name, "src"), { recursive: true }).filter((file) => file.endsWith(".ts")).map((file) => readFileSync(join(root, "packages", name, "src", file), "utf8"))).join("\n");
const codes = new Set([...typescript.matchAll(/\bcode: "([a-z_0-9]+)"|\b(?:fail|refuse|refused)\(\s*"([a-z_0-9]+)"/g)].map(([, own, thrown]) => own ?? thrown));
// The page of Blood is built by `blood/web/build.mjs`, never by nf.
const absent = [...codes].filter((word) => word !== "board_build_failed" && !code.includes(`"${word}"`));
console.log(`${codes.size} error codes, ${absent.length} not in Blood ${absent.join(" ")}`);
missing += absent.length;
process.exitCode = missing === 0 ? 0 : 1;
