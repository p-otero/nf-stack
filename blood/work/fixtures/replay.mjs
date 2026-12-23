// node --import ./replay-hooks.mjs replay.mjs <file> <runner> <runners> <names>: runs its share of the tests of one file with those names.
import { pathToFileURL } from "node:url";
import { runAll } from "./bun-test.mjs";
import { inTest } from "./mirror.mjs";

const [file, runner, of, only] = process.argv.slice(2);
await import(pathToFileURL(file).href);
const { count, failures } = await runAll(inTest, { runner: Number(runner), of: Number(of), only: new RegExp(only) });
process.stdout.write(`\n${JSON.stringify({ count, failures })}\n`, () => process.exit(0));
