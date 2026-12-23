// node compare-raw-git.mjs <probe> <repository> [commits]: what nf.git answers, byte by byte, against
// the installed git. `commits` is how many commits get their changes compared.
import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { join } from "node:path";
import { COMMIT_FORMAT } from "../../../packages/core/src/git/git-diff.ts";

const [probe, repository, wanted = "200"] = process.argv.slice(2);
const READ_ONLY = ["--no-optional-locks", "-c", "core.quotepath=false", "-c", "core.fsmonitor=false", "-c", "color.ui=never", "-c", "log.showSignature=false", "-c", "diff.noprefix=false", "-c", "diff.mnemonicPrefix=false", "-c", "diff.relative=false"];
const LIMIT = 1 << 30;
const env = { ...process.env, LC_ALL: "C", GIT_PAGER: "cat" };
const git = (...args) => execFileSync("git", [...READ_ONLY, ...args], { cwd: repository, encoding: "utf8", maxBuffer: LIMIT, env }).trim();
const lines = (text) => text.split("\n").filter(Boolean);

const all = lines(git("rev-list", "--all"));
const step = Math.max(1, Math.floor(all.length / Number(wanted)));
const some = all.filter((_, at) => at % step === 0);
const heads = lines(git("for-each-ref", "--format=%(objectname) %(refname)", "refs/heads", "refs/remotes")).map((line) => line.split(" "));
if (all.length === 0) {
  console.log(`${repository}: no commits`);
  process.exit(0);
}
const head = git("rev-parse", "HEAD");
const DIFF = ["--no-color", "--no-ext-diff", "--no-textconv", "--find-renames", "--src-prefix=a/", "--dst-prefix=b/"];
const LOG = ["log", "--topo-order", "--shortstat", COMMIT_FORMAT];
const BRANCHES = "--format=%(refname:short)%00%(objectname)%00%(upstream)%00%(upstream:short)%00%(upstream:track,nobracket)%00%(committerdate:iso-strict)%00%(authorname)%00%(HEAD)";

const questions = [
  ["rev-parse", "--show-toplevel"],
  ["rev-parse", "--is-bare-repository"],
  ["rev-parse", "--path-format=absolute", "--git-common-dir"],
  ["symbolic-ref", "--quiet", "HEAD"],
  ["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"],
  ["config", "--get", "remote.origin.url"],
  ["config", "--get", "remote.missing.url"],
  ["config", "--get-regexp", "^remote\\..*\\.url$"],
  ["worktree", "list", "--porcelain"],
  ["for-each-ref", "--format=%(refname)%00%(objectname)"],
  ["for-each-ref", "--format=%(refname)%00%(objectname)", "refs/heads", "refs/remotes"],
  ["for-each-ref", "--sort=-committerdate", "--count=200", BRANCHES, "refs/heads"],
  ["for-each-ref", "--format=%(refname)%00%(upstream)%00%(upstream:short)%00%(upstream:remotename)%00%(upstream:track,nobracket)", "refs/heads"],
  ["for-each-ref", "--format=%(refname)%00%(upstream:remotename)", "refs/heads/main"],
  ["rev-list", "--count", "--branches", "--remotes", "--tags", "--end-of-options", "--"],
  [...LOG, "--skip=0", `--max-count=${wanted}`, "--branches", "--remotes", "--tags", "--end-of-options", "--"],
  [...LOG, `--skip=${wanted}`, "--max-count=51", "--branches", "--remotes", "--tags", "--end-of-options", "--"],
  [...LOG, "--skip=0", `--max-count=${wanted}`, "--end-of-options", head, "--"],
  ["rev-list", "--count", "--end-of-options", head, "--"],
  ["rev-list", "--end-of-options", head, "--"],
  ["rev-list", "--not", "--remotes", "--not", "--end-of-options", head, "--"],
  ["rev-list", "--count", "--not", "--remotes", "--not", "--end-of-options", head, "--"],
  ["ls-tree", "-r", "--name-only", "-z", head],
  ["rev-parse", "--verify", "--quiet", "--end-of-options", "no-such-branch^{commit}"],
];
for (const [id, name] of heads.slice(0, 40)) {
  questions.push(["rev-parse", "--verify", "--quiet", "--end-of-options", `${name}^{commit}`]);
  questions.push(["rev-parse", "--verify", "--quiet", "--end-of-options", `${name.split("/").slice(2).join("/")}^{commit}`]);
  questions.push(["rev-parse", "--verify", "--quiet", "--end-of-options", `${id.slice(0, 10)}^{commit}`]);
  questions.push(["merge-base", head, id]);
  questions.push(["rev-list", "--left-right", "--count", "--end-of-options", `${head}...${id}`, "--"]);
  questions.push(["rev-list", "--end-of-options", `${id}..${head}`, "--"]);
  questions.push([...LOG, "--max-count=101", "--end-of-options", `${id}..${head}`, "--"]);
}
for (const id of some) {
  const parents = lines(git("rev-list", "--parents", "-1", id))[0].split(" ").slice(1);
  const between = parents.length > 0 ? [parents[0], id] : ["--root", "--no-commit-id", id];
  questions.push(["log", "-1", "--shortstat", COMMIT_FORMAT, "--end-of-options", id, "--"]);
  for (const output of [["--name-status", "-z"], ["--numstat", "-z"], ["--patch"]]) questions.push(["diff-tree", "-r", ...between, ...DIFF, ...output]);
}

const folder = mkdtempSync(join(tmpdir(), "nf-raw-"));
const file = join(folder, "questions");
writeFileSync(file, questions.map((words) => [repository, ...words].join("\t")).join("\n"));
const started = performance.now();
const printed = execFileSync(probe, [file, "raw"], { maxBuffer: LIMIT, env });
const direct = performance.now() - started;
rmSync(folder, { recursive: true });
const answers = [];
const times = [];
for (let at = 0; at < printed.length; ) {
  const end = printed.indexOf(10, at);
  const [word, took] = printed.toString("latin1", at, end).split(" ");
  times.push(Number(took));
  at = end + 1;
  if (word === "-" || word === "?") {
    answers.push(word);
    continue;
  }
  answers.push(printed.subarray(at, at + Number(word)));
  at += Number(word);
}

const ask = (words) => new Promise((done) => {
  execFile("git", [...READ_ONLY, ...words], { cwd: repository, encoding: "buffer", maxBuffer: LIMIT, env }, (failure, out) => done(failure ? (failure.code === 1 && out.length === 0 ? "-" : `! ${failure.code}`) : out));
});
// The patch names each side by a short id whose length depends on the repository.
const plain = (answer, words) => (typeof answer === "string" ? answer : words.includes("--patch") ? answer.toString("latin1").replace(/^index .*$/gm, "index") : answer.toString("latin1"));

// Two diffs of the same change may pair other lines. Ours is as good when its patch turns the old
// file into the new one and it marks no more lines than git's.
const FIGURES = /(\d+) (insertion|deletion)s?\([+-]\)/g;
const without = (text) => text.replace(FIGURES, "N $2");
const figures = (text) => [...text.matchAll(FIGURES)].map((found) => Number(found[1]));
const rowsOf = (text) => text.split("\0").map((field) => /^(\d+)\t(\d+)(\t.*)$/s.exec(field) ?? field);
const filesOf = (patch) => patch.split(/^(?=diff --git )/m).filter(Boolean);
const headOf = (file) => file.split(/^@@ /m)[0];
const changedIn = (file) => file.slice(headOf(file).length).split("\n").filter((line) => /^[+-]/.test(line)).length;
const blob = async (revision, path) => {
  const out = await ask(["cat-file", "blob", `${revision}:${path}`]);
  return typeof out === "string" ? "" : out.toString("latin1");
};
const linesOf = (text) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
const applied = (file, before) => {
  const [old, out] = [linesOf(before), []];
  let at = 0;
  const parts = file.slice(headOf(file).length).split("\n");
  for (let i = 0; i < parts.length; i++) {
    const line = parts[i];
    const hunk = /^@@ -(\d+)(?:,(\d+))? /.exec(line);
    if (hunk) {
      const start = Number(hunk[1]) - (hunk[2] === "0" ? 0 : 1);
      while (at < start) out.push(old[at++]);
      continue;
    }
    if (line === "" || line.startsWith("\\")) continue;
    const text = line.slice(1) + (parts[i + 1]?.startsWith("\\") ? "" : "\n");
    if (line[0] !== "+" && old[at++] !== text) return undefined;
    if (line[0] !== "-") out.push(text);
  }
  while (at < old.length) out.push(old[at++]);
  return out.join("");
};
const isAsGood = async (words, expected, got) => {
  if (typeof got === "string" && got.length < 2) return false;
  if (words[0] === "log") {
    const [theirs, ours] = [figures(expected), figures(got)];
    return without(expected) === without(got) && ours.every((figure, at) => figure <= theirs[at]);
  }
  if (words[0] !== "diff-tree") return false;
  if (words.includes("--numstat")) {
    const [theirs, ours] = [rowsOf(expected), rowsOf(got)];
    return theirs.length === ours.length && ours.every((row, at) => typeof row === "string" ? row === theirs[at] : row[3] === theirs[at][3] && Number(row[1]) <= Number(theirs[at][1]) && Number(row[2]) <= Number(theirs[at][2]));
  }
  const [theirs, ours] = [filesOf(expected), filesOf(got)];
  if (theirs.length !== ours.length) return false;
  const [from, to] = words.includes("--root") ? [undefined, words[4]] : words.slice(2, 4);
  for (let i = 0; i < ours.length; i++) {
    if (ours[i] === theirs[i]) continue;
    if (headOf(ours[i]) !== headOf(theirs[i]) || changedIn(ours[i]) > changedIn(theirs[i])) return false;
    const names = /^--- (?:a\/)?(.*?)\t?\n\+\+\+ (?:b\/)?(.*?)\t?$/m.exec(ours[i]);
    if (!names || names[1].startsWith('"')) return false;
    const [before, after] = names.slice(1).map((name) => Buffer.from(name, "latin1").toString());
    if (applied(ours[i], await blob(from, before)) !== (await blob(to, after))) return false;
  }
  return true;
};
const tally = {};
let next = 0;
const worker = async () => {
  while (next < questions.length) {
    const at = next++;
    const words = questions[at];
    const kind = words[0] + (words[0] === "diff-tree" ? words.at(-1) === "-z" ? words.at(-2) : words.at(-1) : "");
    const count = (tally[kind] ??= { same: 0, asGood: 0, left: 0, different: 0 });
    if (answers[at] === "?") {
      count.left++;
      if (process.env.LEFT) console.log("LEFT", words.join(" ").slice(0, 200));
      continue;
    }
    const expected = plain(await ask(words), words);
    const got = plain(answers[at], words);
    if (expected === got) {
      count.same++;
      continue;
    }
    if (await isAsGood(words, expected, got)) {
      count.asGood++;
      continue;
    }
    count.different++;
    if (count.different > Number(process.env.SHOW ?? 2)) continue;
    let where = 0;
    while (where < got.length && got[where] === expected[where]) where++;
    const near = (text) => JSON.stringify(Buffer.from(text.slice(Math.max(0, where - 60), where + 100), "latin1").toString());
    console.log(`DIFFERENT ${words.join(" ").replace(COMMIT_FORMAT, "FORMAT").slice(0, 260)}\n  git ${near(expected)}\n  nf  ${near(got)}`);
  }
};
await Promise.all(Array.from({ length: Math.max(2, cpus().length >> 1) }, worker));
console.log(`${repository}: ${questions.length} questions, nf.git took ${Math.round(direct)} ms`);
console.table(tally);
const slowest = times.map((took, at) => [took, at]).sort((a, b) => b[0] - a[0]).slice(0, 5);
for (const [took, at] of slowest) console.log(`${took} ms  ${questions[at].join(" ").replace(COMMIT_FORMAT, "FORMAT").slice(0, 160)}`);
process.exitCode = Object.values(tally).some((count) => count.different > 0) ? 1 : 0;
