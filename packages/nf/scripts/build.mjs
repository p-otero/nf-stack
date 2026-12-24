#!/usr/bin/env node
// Builds the published package: nf.exe, which carries its window, the board's page, the nf-* skills
// and its notices, and the documents that npm shows beside it. Needs Python for `blood/pack/pack.py`.
// BLOOD names the Blood compiler, `blood` on PATH without it.
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const PACKAGE = resolve(import.meta.dirname, "..");
const ROOT = resolve(PACKAGE, "..", "..");
const BIN = join(PACKAGE, "bin");

/** Windows lets a program that runs change its name, not be replaced. */
function putProgram(from) {
  const target = join(BIN, "nf.exe");
  mkdirSync(BIN, { recursive: true });
  for (const name of readdirSync(BIN).filter((entry) => entry.endsWith(".old"))) {
    try {
      rmSync(join(BIN, name));
    } catch {
      // It still runs: the next build takes it away.
    }
  }
  if (existsSync(target)) renameSync(target, `${target}.${Date.now()}.old`);
  copyFileSync(from, target);
}

const folder = mkdtempSync(join(tmpdir(), "nf-"));
let done = false;
try {
  const built = join(folder, "nf.exe");
  const packed = spawnSync("python", [join(ROOT, "blood", "pack", "pack.py"), built], {
    stdio: ["ignore", "ignore", "inherit"],
  });
  if (packed.error !== undefined) throw packed.error;
  done = packed.status === 0;
  if (done) putProgram(built);
} finally {
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
}
if (!done) process.exit(1);
for (const name of ["LICENSE", "THIRD-PARTY-NOTICES.md", "README.md"])
  copyFileSync(join(ROOT, name), join(PACKAGE, name));
const size = (statSync(join(BIN, "nf.exe")).size / 1024 / 1024).toFixed(1);
console.log(`${join(BIN, "nf.exe")}: ${size} MiB`);
