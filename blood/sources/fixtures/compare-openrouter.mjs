// node --no-warnings compare-openrouter.mjs <probe>: the public catalogue over both HTTPS clients
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { core, shown } from "./compare.mjs";

const run = promisify(execFile);
const now = new Date();
let equal = 0;
const times = [];
for (let at = 0; at < 5; at += 1) {
  const started = performance.now();
  const node = shown(core.fetchOpenRouterModels(now)).then((text) => ({ text, ms: performance.now() - started }));
  const blood = run(process.argv[2], [String(now.getTime()), "fetch"], { maxBuffer: 2 ** 26 }).then(({ stdout }) => ({ text: stdout.trimEnd(), ms: performance.now() - started }));
  const [left, right] = await Promise.all([node, blood]);
  if (left.text === right.text) equal += 1;
  else console.log(`DIFFERENT ${left.text.length}/${right.text.length}: ${right.text.slice(0, 200)}`);
  times.push(`${Math.round(left.ms)}/${Math.round(right.ms)}`);
  if (at === 0) console.log(`${Object.keys(JSON.parse(left.text).models ?? {}).length} models`);
}
console.log(`openrouter: ${equal} of 5 equal, node/blood ms: ${times.join(" ")}`);
process.exit(equal === 5 ? 0 : 1);
