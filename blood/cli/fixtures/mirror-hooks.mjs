// Loads the project's own CLI tests in Node, with every way they start `nf` replaced by `mirror-nf.mjs`.
import { registerHooks } from "node:module";

const here = (name) => new URL(name, import.meta.url).href;
const MAIN = here("../../../packages/cli/src/main.ts");
const STAND_IN = here("mirror-nf.mjs");
const isTest = (url = "") => /\/packages\/cli\/test\//.test(url) || url === here("workflow-cases.mjs");

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "bun:test") return { url: here("../../work/fixtures/bun-test.mjs"), format: "module", shortCircuit: true };
    const found = next(specifier, context);
    if (!isTest(context.parentURL) || (found.url !== MAIN && specifier !== "node:child_process")) return found;
    return { url: STAND_IN, format: "module", shortCircuit: true };
  },
  load(url, context, next) {
    const loaded = next(url, context);
    if (!/\/packages\/(?:core|cli)\/test\//.test(url)) return loaded;
    return { ...loaded, source: loaded.source.toString().replaceAll("import.meta.dir,", "import.meta.dirname,") };
  },
});
