#!/usr/bin/env node
// Builds the published package: the nf program, the board's page and the model traits it reads beside
// it, the nf-* skills, the licence and the third-party notices.
// BLOOD names the Blood compiler, `blood` on PATH without it.
import { execFile } from "node:child_process";
import {
  copyFileSync,
  cpSync,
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
import { promisify } from "node:util";

const PACKAGE = resolve(import.meta.dirname, "..");
const ROOT = resolve(PACKAGE, "..", "..");
const BIN = join(PACKAGE, "bin");
const DIST = join(PACKAGE, "dist");
const SKILLS = join(ROOT, "skills");
const BLOOD = process.env.BLOOD ?? "blood";

const run = promisify(execFile);
const describe = (path) => `${(statSync(path).size / 1024).toFixed(0)} KiB`;

/** Blood cannot build from a long path on Windows, nor twice at once in one folder. */
function sources() {
  const folder = mkdtempSync(join(tmpdir(), "nf-"));
  cpSync(join(ROOT, "blood"), join(folder, "blood"), { recursive: true });
  for (const name of ["workspace.blood", "package.lock"])
    copyFileSync(join(ROOT, name), join(folder, name));
  return folder;
}

async function inSources(work) {
  const folder = sources();
  try {
    await work(folder);
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  }
}

async function step(title, command, args, cwd) {
  try {
    await run(command, args, { cwd, env: { ...process.env, BLOOD }, maxBuffer: 64 * 1024 * 1024 });
  } catch (error) {
    throw new Error(
      `${title} failed: ${error.message}\n${error.stdout ?? ""}${error.stderr ?? ""}`,
      { cause: error },
    );
  }
}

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

const program = () =>
  inSources(async (folder) => {
    await step("nf", BLOOD, ["build", "nf.main", "--release", "-o", "nf.exe"], folder);
    putProgram(join(folder, "nf.exe"));
    console.log(`${join(BIN, "nf.exe")}: ${describe(join(BIN, "nf.exe"))}`);
  });

const page = () =>
  inSources(async (folder) => {
    await step(
      "board page",
      process.execPath,
      [join(folder, "blood", "web", "build.mjs"), "page"],
      folder,
    );
    const target = join(DIST, "board");
    // Its invented board only serves the page's own checks.
    cpSync(join(folder, "page"), target, {
      recursive: true,
      filter: (path) => !path.endsWith("board.json"),
    });
    for (const name of ["surface.wasm", "snapshot.html"])
      console.log(`${join(target, name)}: ${describe(join(target, name))}`);
  });

function files() {
  copyFileSync(
    join(ROOT, "packages", "core", "src", "policy", "model-traits.yaml"),
    join(DIST, "model-traits.yaml"),
  );
  cpSync(join(ROOT, "blood", "assets", "notices"), join(DIST, "notices"), { recursive: true });
  const target = join(PACKAGE, "skills");
  for (const name of readdirSync(SKILLS).filter((entry) => entry.startsWith("nf-"))) {
    cpSync(join(SKILLS, name), join(target, name), { recursive: true });
  }
  for (const name of ["LICENSE", "THIRD-PARTY-NOTICES.md", "README.md"])
    copyFileSync(join(ROOT, name), join(PACKAGE, name));
}

for (const folder of [DIST, join(PACKAGE, "skills")])
  rmSync(folder, { recursive: true, force: true });
mkdirSync(DIST, { recursive: true });
const built = await Promise.allSettled([program(), page()]);
const failed = built.filter(({ status }) => status === "rejected");
for (const { reason } of failed) process.stderr.write(`nf package: ${reason.message}\n`);
if (failed.length > 0) process.exit(1);
files();
