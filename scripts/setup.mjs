#!/usr/bin/env node
// From a checkout to a working nf: builds the package, puts `nf` on the PATH and runs `nf setup`.
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const PACKAGE = join(ROOT, "packages", "nf");
const NF = join(PACKAGE, "bin", "nf.exe");
const BLOOD = process.env.BLOOD ?? "blood";

const out = (text = "") => process.stdout.write(`${text}\n`);
const report = (label, text) => out(`  ${label.padEnd(12)}${text}`);

function fail(message) {
  process.stderr.write(`nf setup: ${message}\n`);
  process.exit(1);
}

function printed(command, args) {
  const result = spawnSync(command, args, { cwd: ROOT, encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : null;
}

function runStep(title, command, args, options = {}) {
  out("");
  out(title);
  const result = spawnSync(command, args, { cwd: ROOT, stdio: "inherit", ...options });
  if (result.error !== undefined) fail(`${title} failed: ${result.error.message}`);
  if (result.status !== 0) fail(`${title} failed with exit code ${String(result.status)}`);
}

out(`nf setup from a checkout  ${ROOT}`);
if (process.platform !== "win32") fail("nf only builds on Windows for now");
out("");
out("prerequisites");
const blood = printed(BLOOD, ["--version"]);
if (blood === null)
  fail("the Blood compiler is required; put `blood` on PATH or its file in BLOOD");
report("blood", blood);
const git = printed("git", ["--version"]);
if (git === null)
  fail("git is required; install it from https://git-scm.com and open a new terminal");
if (printed("git", ["rev-parse", "--show-toplevel"]) === null)
  fail("this directory is not a Git checkout; clone nf-stack with git and rerun setup");
report("git", git.replace(/^git version /, ""));

runStep("nf package", process.execPath, [join(PACKAGE, "scripts", "build.mjs")]);
// npm is a `.cmd` on Windows, which only a shell runs.
runStep("link nf (npm link in packages/nf)", "npm link --no-audit --no-fund", [], {
  cwd: PACKAGE,
  shell: true,
});
runStep("nf setup (skills, store, live board)", NF, ["setup"]);

out("");
out("done: open a new terminal if `nf` is not found");
