// node compare-git.mjs <probe> [repository]: the same git reads by both implementations.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { compare, core, shown } from "./compare.mjs";
import { parseWorktreeList, listWorktrees, worktreeAt, worktreeChanges } from "../../../packages/core/src/git/git-worktree.ts";
import { listRepos } from "../../../packages/core/src/git/git-repos.ts";
import { generatedPaths } from "../../../packages/core/src/git/git-attributes.ts";
import { changedFiles, gitInfo, treePaths } from "../../../packages/core/src/system/git.ts";
import * as Effect from "../../../packages/core/node_modules/effect/dist/Effect.js";

const [probe, existing] = process.argv.slice(2);
void parseWorktreeList;

let clock = 1_790_000_000;
const git = (cwd, ...args) => {
  clock += 60;
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Ana Peña",
      GIT_AUTHOR_EMAIL: "ana@example.test",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.test",
      GIT_AUTHOR_DATE: `${clock} +0200`,
      GIT_COMMITTER_DATE: `${clock} +0200`,
    },
  }).trim();
};
const write = (path, text) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};
const init = (path) => {
  mkdirSync(path, { recursive: true });
  git(path, "init", "-q", "-b", "main");
  git(path, "config", "commit.gpgsign", "false");
  git(path, "config", "core.autocrlf", "false");
  return path;
};
const commit = (repo, files, message) => {
  for (const [name, text] of Object.entries(files)) write(join(repo, name), text);
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "--allow-empty", "-m", message);
  return git(repo, "rev-parse", "HEAD");
};

const build = () => {
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), "nf-git-")));
  const root = join(base, "work space");
  const remote = join(base, "remote.git");
  mkdirSync(remote);
  git(remote, "init", "-q", "--bare", "-b", "main");
  const api = init(join(root, "api repo"));
  commit(api, { "README.md": "# api\n", "src/app.ts": "export const a = 1;\n", "año/niño 😀.txt": "ñ\n" }, "Initial commit");
  git(api, "remote", "add", "origin", remote);
  git(api, "remote", "add", "other.name", "https://github.com/example/api.git");
  git(api, "push", "-q", "-u", "origin", "main");
  for (const branch of ["behind", "gone", "--output=x", "ünïcode"]) git(api, "update-ref", `refs/heads/${branch}`, "HEAD");
  git(api, "push", "-q", "-u", "origin", "gone");
  git(api, "push", "-q", "origin", "--delete", "gone");
  git(api, "switch", "-q", "-c", "feature");
  git(api, "mv", "src/app.ts", "src/main app.ts");
  commit(api, { "feature.txt": "feature\n", "logo.png": Buffer.from([137, 80, 78, 71, 0, 1]) }, "Feature work\n\nWith a body\n\n- and a list\n\n\n");
  git(api, "push", "-q", "-u", "origin", "feature");
  commit(api, { "latin.txt": Buffer.from([0x61, 0xe9, 0x62, 0x0a, 0xf0, 0x9f, 0x0a]) }, "Not UTF-8");
  git(api, "switch", "-q", "main");
  commit(api, { "README.md": "# api\n\nmain\n", ".gitattributes": "*.gen.ts linguist-generated\nplain.gen.ts -linguist-generated\n" }, "Main work");
  git(api, "merge", "-q", "--no-ff", "-m", "Merge feature", "feature");
  const merge = git(api, "rev-parse", "HEAD");
  git(api, "tag", "v1.0.0");
  git(api, "tag", "-a", "v1.0.1", "-m", "annotated");
  const many = {};
  for (let n = 0; n <= 301; n += 1) many[`many/file ${n}.txt`] = `${n}\n`;
  const wide = commit(api, many, "Many files");
  const big = `${"x".repeat(99)}\n`.repeat(9_000);
  const heavy = commit(api, { "big/one.txt": big, "big/two.txt": big, "big/three.txt": big }, "Big");
  rmSync(join(api, "many"), { recursive: true });
  const empty = commit(api, { "README.md": "" }, "Delete many");
  git(api, "switch", "-q", "--orphan", "lonely");
  const lonely = commit(api, { "alone.txt": "no newline" }, "Lonely");
  git(api, "switch", "-q", "main");
  const linked = join(base, "linked worktree ñ");
  git(api, "worktree", "add", "-q", "-b", "feat/linked", linked);
  commit(linked, { "linked.txt": "l\n" }, "Linked commit");
  git(linked, "push", "-q", "-u", "origin", "feat/linked");
  commit(linked, { "linked.txt": "l\nm\n" }, "Unpushed");
  write(join(linked, "dirty.txt"), "d\n");
  const detached = join(base, "detached worktree");
  git(api, "worktree", "add", "-q", "--detach", detached);
  git(api, "worktree", "lock", "--reason", "kept", detached);
  const lost = join(base, "lost worktree");
  git(api, "worktree", "add", "-q", "-b", "lost", lost);
  rmSync(lost, { recursive: true });
  write(join(api, "README.md"), "staged\n");
  git(api, "add", "README.md");
  write(join(api, "README.md"), "staged\nand unstaged\n");
  rmSync(join(api, "src", "main app.ts"));
  for (let n = 0; n < 30; n += 1) write(join(api, "new", `file ñ ${n}.txt`), "a\nb\n".repeat(n));
  write(join(api, "new", "binary.bin"), Buffer.from([0, 1, 2, 3]));
  write(join(api, "new", "noeol.txt"), "one\ntwo");
  const cli = init(join(root, "tools", "cli"));
  commit(cli, { "main.go": "package main\n" }, "CLI");
  for (let n = 0; n < 310; n += 1) write(join(cli, `u${n}.txt`), `${n}\n`);
  const conflicted = init(join(root, "tools", "conflicted"));
  commit(conflicted, { "x.txt": "base\n" }, "Base");
  git(conflicted, "switch", "-q", "-c", "left");
  commit(conflicted, { "x.txt": "left\n" }, "Left");
  git(conflicted, "switch", "-q", "main");
  commit(conflicted, { "x.txt": "right\n" }, "Right");
  try {
    git(conflicted, "merge", "-q", "left");
  } catch {}
  init(join(root, "blank"));
  init(join(root, "node_modules", "dep"));
  const outsider = init(join(base, "outsider"));
  commit(outsider, { "x.txt": "x\n" }, "Outside");
  mkdirSync(join(root, "pointer"));
  writeFileSync(join(root, "pointer", ".git"), `gitdir: ${join(outsider, ".git")}\n`);
  mkdirSync(join(root, "plain folder"));
  return { base, root, api, cli, conflicted, outsider, linked, detached, merge, wide, heavy, empty, lonely };
};

const none = (text) => (text === "-" ? null : text);
const answer = (a) => {
  const cwd = a[1];
  switch (a[0]) {
    case "repos": return shown(listRepos(cwd));
    case "branches": return shown(core.listBranches(cwd, none(a[2])));
    case "branches-old": return shown(core.listBranches(cwd, none(a[2]), { aheadBehind: false }));
    case "log": return shown(core.commitLog(cwd, { branch: none(a[2]), all: a[3] === "all", cursor: none(a[4]), limit: none(a[5]) }));
    case "commit": return shown(core.commitDetail(cwd, a[2]));
    case "compare": return shown(core.compareRefs(cwd, a[2], a[3]));
    case "worktrees": return shown(listWorktrees(cwd));
    case "worktree": return shown(worktreeChanges(cwd, a[2]));
    case "worktree-at": return shown(worktreeAt(cwd, none(a[2])));
    case "resolve-repo": return shown(core.resolveRepo(cwd, a[2]));
    case "worktree-repo": return shown(core.worktreeRepository(cwd, a[2]));
    case "info": {
      const info = gitInfo(cwd);
      return JSON.stringify(info === null ? null : [info.root, info.remoteUrl]);
    }
    case "changed": return shown(changedFiles(cwd, a[2], a[3]));
    case "tree": return shown(treePaths(cwd, a[2], [a[3]]));
    case "generated": return shown(generatedPaths(cwd, a.slice(2)).pipe(Effect.map((set) => [...set].toSorted())));
    case "root": return JSON.stringify(core.workspaceRootOf(cwd, [a[2], a[3]]));
  }
};

let good = true;
if (existing === undefined) {
  const r = build();
  const questions = [
    ["repos", r.root], ["repos", r.outsider], ["repos", join(r.base, "nowhere")],
    ["root", r.api, r.base, r.root], ["root", r.api.toUpperCase(), join(r.root, "tools"), r.root], ["root", r.outsider, r.root, ""],
    ...["-", "feature", "nothing", "--output=x"].flatMap((base) => [["branches", r.api, base], ["branches-old", r.api, base]]),
    ["branches", r.cli, "-"], ["branches", join(r.root, "blank"), "-"], ["branches", r.linked, "-"], ["branches", r.base, "-"],
    ["log", r.api, "-", "one", "-", "-"], ["log", r.api, "-", "all", "-", "-"], ["log", r.api, "-", "all", "3", "4"], ["log", r.api, "-", "all", "99", "4"],
    ["log", r.api, "feature", "one", "-", "2"], ["log", r.api, "--output=x", "one", "-", "2"], ["log", r.api, "refs/heads/--output=x", "one", "-", "2"],
    ["log", r.api, "ünïcode", "one", "-", "2"], ["log", r.api, "a..b", "one", "-", "2"], ["log", r.api, "nope", "one", "-", "2"],
    ["log", r.api, "-", "one", "-1", "2"], ["log", r.api, "-", "one", "1e3", "2"], ["log", r.api, "-", "one", "-", "0"], ["log", r.api, "-", "one", "-", "501"],
    ["log", r.api, "-", "one", "-", "4x"], ["log", join(r.root, "blank"), "-", "one", "-", "-"], ["log", join(r.root, "blank"), "-", "all", "-", "-"],
    ...[r.merge, r.wide, r.heavy, r.empty, r.lonely, "HEAD~3", "feature", "feature~1", "v1.0.1", "HEAD^{tree}", ":x", "a b", "x".repeat(257)].map((sha) => ["commit", r.api, sha]),
    ["compare", r.api, "main", "feat/linked"], ["compare", r.api, "main~5", "feature"], ["compare", r.api, "lonely", "main"], ["compare", r.api, "main", "main"], ["compare", r.api, "nope", "main"],
    ["worktrees", r.api], ["worktrees", r.linked], ["worktrees", r.base],
    ["worktree", r.api, r.api], ["worktree", r.api, r.linked], ["worktree", r.api, r.detached], ["worktree", r.cli, r.cli], ["worktree", r.conflicted, r.conflicted],
    ["worktree", "blank", join(r.root, "blank")], ["worktree", "none", join(r.base, "none")],
    ["worktree-at", r.api, "-"], ["worktree-at", r.api, r.linked], ["worktree-at", r.api, r.linked.toUpperCase()], ["worktree-at", r.api, r.outsider], ["worktree-at", r.api, "../outsider"], ["worktree-at", r.api, join(r.api, "src")],
    ...["api repo", ".", "tools/cli", "TOOLS/CLI", "../outsider", "pointer", "plain folder", "missing", "api repo/src", r.outsider, r.api, "", "api repo/"].map((repo) => ["resolve-repo", r.root, repo]),
    ["worktree-repo", r.root, r.linked], ["worktree-repo", r.root, r.outsider], ["worktree-repo", r.root, r.base], ["worktree-repo", r.root, r.detached],
    ...[r.api, r.linked, join(r.api, "src"), join(r.base, "remote.git"), r.base, r.outsider, join(r.base, "nowhere")].map((cwd) => ["info", cwd]),
    ["changed", r.api, "main~5", "feature"], ["changed", r.api, "main~3", "main"], ["changed", r.api, "nope", "main"], ["changed", r.api, "feature~2", "feature"],
    ["tree", r.api, "main", "*.txt"], ["tree", r.api, "feature", "año"], ["tree", r.api, "nope", "."],
    ["generated", r.api, "a.gen.ts", "plain.gen.ts", "b.ts", "año.gen.ts"], ["generated", r.api, ...Array.from({ length: 230 }, (_, n) => `d/${n}.${n % 3 === 0 ? "gen." : ""}ts`)],
  ];
  good = await compare(probe, "git", questions, answer);
  const before = JSON.stringify(await answer(["worktree", r.linked, r.linked]));
  write(join(r.linked, "later.txt"), "l\n");
  const after = JSON.stringify(await answer(["worktree", r.linked, r.linked]));
  if (before === after) throw new Error("a new file was not seen");
  console.log(`repositories kept in ${r.base}`);
} else {
  const shas = git(existing, "rev-list", "--all", "--max-count=400").split("\n").filter((_, at) => at % 40 === 0);
  const questions = [
    ["branches", existing, "-"], ["branches-old", existing, "-"], ["log", existing, "-", "all", "-", "500"], ["log", existing, "-", "all", "500", "500"],
    ["log", existing, "-", "one", "-", "-"], ["worktrees", existing], ["worktree", ".", existing], ["info", existing],
    ["compare", existing, shas.at(-1), "HEAD"], ["compare", existing, "HEAD", shas.at(-1)], ["changed", existing, shas.at(-1), "HEAD"], ["tree", existing, "HEAD", "*.ts"],
    ...shas.map((sha) => ["commit", existing, sha]),
  ];
  good = await compare(probe, "git", questions, answer);
}
process.exit(good ? 0 : 1);
