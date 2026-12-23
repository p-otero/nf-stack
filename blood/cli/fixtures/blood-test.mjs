// What the recorders share: the TS modules of the CLI and one Blood test file out of their answers.
import { writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import { coreImport, list, lit, opt, variant } from "../../domain/fixtures/blood-test.mjs";
import { sourceFile } from "../../domain/fixtures/source-file.mjs";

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
      writeFileSync(sourceFile(fileURLToPath(new URL("..", import.meta.url)), `${module}_tests.blood`), `namespace nf\n\n${[...helpers.map((helper) => `${helper}\n`), ...tests].join("\n")}`);
    },
  };
}

/** Imports a TS module of the CLI with names it keeps to itself. */
export async function privateImport(file, names) {
  const wanted = new URL(`../../../packages/cli/src/${file}`, import.meta.url).href;
  const hook = registerHooks({
    load(url, context, nextLoad) {
      const loaded = nextLoad(url, context);
      if (url !== `${wanted}?private`) return loaded;
      return { ...loaded, source: `${loaded.source}\nexport { ${names.join(", ")} };\n` };
    },
  });
  try {
    return await import(`${wanted}?private`);
  } finally {
    hook.deregister();
  }
}
