// Loads the project's own Bun tests in Node, with `@nf/core` replaced by the copy that mirrors its calls.
import { registerHooks } from "node:module";

const here = (name) => new URL(name, import.meta.url).href;
const CORE = here("../../../packages/core/src/index.ts");

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "bun:test") return { url: here("bun-test.mjs"), format: "module", shortCircuit: true };
    const found = next(specifier, context);
    if (found.url !== CORE || context.parentURL === here("mirrored-core.mjs")) return found;
    return { url: here("mirrored-core.mjs"), format: "module", shortCircuit: true };
  },
  load(url, context, next) {
    const loaded = next(url, context);
    if (!/\/packages\/(?:core|cli)\/test\//.test(url)) return loaded;
    return { ...loaded, source: loaded.source.toString().replaceAll("import.meta.dir,", "import.meta.dirname,") };
  },
});
