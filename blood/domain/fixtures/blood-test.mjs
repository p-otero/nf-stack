// Writes one Blood test file from the answers the TS functions give.
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { sourceFile } from "./source-file.mjs";

const core = new URL("../../../packages/core/", import.meta.url);
const { resolve } = createRequire(new URL("package.json", core));
export const coreImport = (name) => import(pathToFileURL(resolve(name)).href);
export const domainImport = (file) => import(new URL(`src/domain/${file}`, core).href);
const Effect = await coreImport("effect/Effect");
const Result = await coreImport("effect/Result");

/** How `support_tests.blood` prints an optional value. */
export const shown = (value) =>
  value === null || value === undefined ? "none" : typeof value === "string" ? `'${value}'` : String(value);
/** What an effect gives, or its refusal as `code: message`. */
export const settle = (effect, print = (x) => x) => {
  const result = Effect.runSync(Effect.result(effect));
  return Result.isSuccess(result) ? print(result.success) : `${result.failure.code}: ${result.failure.message}`;
};

export const lit = (s) =>
  !/["\\$]/.test(s) && !/[\u0000-\u001f\u007f-\u00a0]/.test(s)
    ? `"${s}"`
    : !/[\u0000-\u001f\u007f-\u00a0]/.test(s) && !s.includes('"##')
      ? `r##"${s}"##`
      : `"${[...s].map((c) => (/[\u0000-\u001f\u007f-\u00a0"\\$]/.test(c) ? `\\u{${c.codePointAt(0).toString(16)}}` : c)).join("")}"`;
export const opt = (s) => (s === null || s === undefined ? ".None" : `.Some(${typeof s === "string" ? lit(s) : String(s)})`);
export const list = (items, one = lit) => `[${items.map(one).join(", ")}]`;
export const read = (type, value) => `read<${type}>(${lit(JSON.stringify(value))})`;
export const refusal = (call) => `(try { ${call} } catch { nf.contracts.NfError { code, message } => "$code: $message" })`;

/** The enum variant that stands for a contract text: `not_run` as `.NotRun`. */
export const variant = (s) => `.${s.split("_").map((word) => word[0].toUpperCase() + word.slice(1)).join("")}`;

/** Collects `[expression, expected text]` rows under test names. */
export function suite(module) {
  const tests = [];
  return {
    test(name, rows) {
      tests.push(
        `test ${JSON.stringify(name)} {\n    let wrong = ""\n${rows.map(([expression, expected]) => `    wrong.push(differs(${lit(expression.length > 90 ? `${expression.slice(0, 90)}…` : expression)}, ${expression}, ${lit(String(expected))}))`).join("\n")}\n    assert wrong == ""\n}\n`,
      );
    },
    write(helpers = []) {
      writeFileSync(
        sourceFile(fileURLToPath(new URL("..", import.meta.url)), `${module}_tests.blood`),
        `namespace nf.domain\n\n${[...helpers.map((helper) => `${helper}\n`), ...tests].join("\n")}`,
      );
    },
  };
}
