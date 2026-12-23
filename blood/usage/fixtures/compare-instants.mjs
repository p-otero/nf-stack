import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Asks both sides for the instant of dates without a zone, close to every clock change of this machine's zone.
 * Windows keeps no rule older than the current one, so it starts where Europe's current rule does.
 */
const probe = process.argv[2];
const folder = mkdtempSync(join(tmpdir(), "nf-instants-"));
const HOUR = 3_600_000;
const texts = ["2026-01-30", "2026-02-30T00:00", "soon", "", "2026-13-01T00:00", "2026-01-30T24:00", "2026-01-30T10:00Z", "2026-01-30T10:00+05:30", "2026-01-30T10:00:00.1234567"];
let changes = 0;
const wall = (ms) => new Date(ms).toISOString();
for (let at = Date.UTC(1997, 0, 1); at < Date.UTC(2038, 0, 1); at += HOUR * 24) {
  texts.push(wall(at + 12.5 * HOUR).slice(0, 16));
  const [before, after] = [at, at + 24 * HOUR].map((ms) => new Date(ms).getTimezoneOffset());
  if (before === after) continue;
  changes += 1;
  for (let minutes = -240; minutes < 24 * 60 + 240; minutes += 15) {
    const text = wall(at + minutes * 60_000);
    texts.push(text.slice(0, 19), text.slice(0, 23).replace("T", " "));
  }
}
const file = join(folder, "questions.txt");
const lines = [];
for (let at = 0; at < texts.length; at += 500) lines.push(["0", "instant", ...texts.slice(at, at + 500).map((text) => JSON.stringify(text))].join("\t"));
writeFileSync(file, lines.join("\n"));
const run = spawnSync(probe, [file, folder], { env: { ...process.env, NF_HOME: folder }, maxBuffer: 1 << 28, encoding: "utf8" });
if (run.status !== 0) throw new Error(run.stderr);
const got = run.stdout.trimEnd().split("\n").flatMap((line) => JSON.parse(line.split("\t")[1]));
let equal = 0;
for (const [at, text] of texts.entries()) {
  const expected = Number.isNaN(Date.parse(text)) ? null : Date.parse(text);
  if (expected === got[at]) equal += 1;
  else if (at - equal < 5) console.log(`DIFFERENT '${text}' ts ${expected} blood ${got[at]}`);
}
rmSync(folder, { recursive: true, force: true });
console.log(`${Intl.DateTimeFormat().resolvedOptions().timeZone}: ${equal} of ${texts.length} instants equal, ${changes} clock changes`);
process.exitCode = equal === texts.length ? 0 : 1;
