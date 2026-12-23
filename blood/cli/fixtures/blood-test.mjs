// What the recorders share: the TS modules of the CLI and one Blood test file out of their answers.
import { writeFileSync } from "node:fs";
import { coreImport, list, lit, opt, variant } from "../../domain/fixtures/blood-test.mjs";

export { coreImport, list, lit, opt, variant };
export const cliImport = (file) => import(new URL(`../../../packages/cli/src/${file}`, import.meta.url).href);
export const read = (type, value) => `read<${type}>(${lit(JSON.stringify(value))})`;

/** Collects `[expression, expected text]` rows under test names. */
export function suite(module) {
  const tests = [];
  return {
    test(name, rows) {
      const lines = rows.map(([expression, expected], index) => `    wrong.push(differs("${index + 1}", ${expression}, ${lit(String(expected))}))`);
      tests.push(`test ${JSON.stringify(name)} {\n    let wrong = ""\n${lines.join("\n")}\n    assert wrong == ""\n}\n`);
    },
    write(helpers = []) {
      writeFileSync(new URL(`../${module}_tests.blood`, import.meta.url), `namespace nf\n\n${[...helpers.map((helper) => `${helper}\n`), ...tests].join("\n")}`);
    },
  };
}
