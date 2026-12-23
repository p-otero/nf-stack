// Runs the CLI tests of the TypeScript nf against a Blood executable:
//   NF_BLOOD=<nf.exe> bun test --preload ./blood/cli/fixtures/on-blood.ts packages/cli/test/serve.test.ts
// The executable has to lie inside the checkout, where it finds the skills and the board's page.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { plugin } from "bun";

const given = process.env["NF_BLOOD"];
if (given === undefined) throw new Error("NF_BLOOD names no executable");
const exe = resolve(given);

plugin({
  name: "nf-on-blood",
  setup(build) {
    build.onLoad({ filter: /packages[\\/]cli[\\/]test[\\/].*\.test\.ts$/ }, ({ path }) => ({
      loader: "ts",
      contents: readFileSync(path, "utf8")
        .replace(/const NODE = .*;/, `const NODE = ${JSON.stringify(exe)};`)
        .replace(/\[\s*BIN,\s*/g, "[")
        .replace("$env:TEST_NODE $env:TEST_BIN", "$env:TEST_NODE"),
    }));
  },
});
