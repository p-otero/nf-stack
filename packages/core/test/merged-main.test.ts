import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DEFAULT_UI_REVIEW, decideReview, uiChangeOf } from "../src/index.ts";
import type { Attempt, ReviewGate, StartAttemptInput } from "../src/index.ts";
import { mainMayHoldWork, parseHunks } from "../src/domain/landed-work.ts";
import { addTask, cleanupAll, fixture, startImpl } from "./helpers.ts";
import type { Fixture } from "./helpers.ts";

setDefaultTimeout(60_000);
afterEach(cleanupAll);

const GATE: ReviewGate = { default: "never", always_when: { paths: ["auth/**"] } };

const GIT_IDENTITY = {
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.test",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.test",
};

const lines = (name: string, count: number): string =>
  Array.from({ length: count }, (_, index) => `${name} ${String(index)}\n`).join("");

type Files = Readonly<Record<string, string>>;

/** A repository with one task: `main` at `base`, its work on `feature/parcel`. */
async function lab(baseFiles: Files = { "src/parcel.ts": lines("parcel", 20) }) {
  const f: Fixture = await fixture();
  const tryGit = (...args: string[]) =>
    spawnSync("git", args, {
      cwd: f.root,
      encoding: "utf8",
      env: { ...process.env, ...GIT_IDENTITY },
    });
  const git = (...args: string[]): string => {
    const result = tryGit(...args);
    if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
    return result.stdout.trim();
  };
  const tip = (ref = "HEAD"): string => git("rev-parse", ref);
  const write = (files: Files): void => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(join(f.root, dirname(path)), { recursive: true });
      writeFileSync(join(f.root, path), text, "utf8");
      git("add", path);
    }
  };
  const commit = (files: Files, message = "change"): string => {
    write(files);
    git("commit", "-q", "-m", message);
    return tip();
  };
  const commitOn = (branch: string, files: Files): string => {
    git("checkout", "-q", branch);
    return commit(files);
  };
  /** Merge `ref` into the branch with `files` as the resolution, and return the merge commit. */
  const merge = (branch: string, ref: string, files: Files = {}): string => {
    git("checkout", "-q", branch);
    tryGit("merge", "-q", "--no-ff", "--no-commit", ref);
    write(files);
    git("commit", "-q", "-m", `merge ${ref}`);
    return tip();
  };
  const squash = (branch: string): string => {
    git("checkout", "-q", "main");
    git("merge", "-q", "--squash", branch);
    git("commit", "-q", "-m", `squash ${branch}`);
    return tip();
  };
  git("init", "-q", "-b", "main");
  const base = commit(baseFiles, "base");
  git("branch", "feature/parcel");
  const { key } = await addTask(f, { title: "Parcel labels" });
  const attempt = async (
    commits: readonly string[],
    over: {
      readonly start?: Partial<StartAttemptInput>;
      readonly branch?: string;
      readonly status?: "succeeded" | "failed" | "cancelled";
    } = {},
  ): Promise<Attempt> => {
    const started = await startImpl(f, key, { baseCommit: base, ...over.start });
    await f.store.updateAttempt(f.projectId, started.key, {
      ...(commits.length === 0 ? {} : { addCommits: commits }),
      ...(over.branch === undefined ? {} : { branch: over.branch }),
    });
    const status = over.status ?? "succeeded";
    await f.store.finishAttempt(f.projectId, started.key, { status, outcome: "done" });
    return f.store.getAttempt(f.projectId, started.key);
  };
  const decide = async (
    over: { base?: string; head?: string; defaultBranch?: string; gate?: ReviewGate } = {},
  ) =>
    f.run(
      decideReview({
        task: await f.store.getTask(f.projectId, key),
        attempts: await f.store.listAttempts(f.projectId, key),
        root: f.root,
        gate: GATE,
        ...over,
      }),
    );
  return { f, key, base, git, tip, commit, commitOn, merge, squash, attempt, decide };
}

const PARCEL = { "src/label.ts": lines("label", 3) };
const OTHER = { "auth/session.ts": lines("session", 50) };

const logText = (...added: string[]): string =>
  `${["# Log", ...added, "## Old", "### Added", "- box"].join("\n")}\n`;

describe("the range of a branch that merged main", () => {
  test("no merge keeps the base, also when main moved on", async () => {
    const l = await lab();
    const head = l.commitOn("feature/parcel", PARCEL);
    l.commitOn("main", OTHER);
    await l.attempt([head]);
    expect(await l.decide()).toMatchObject({ base: l.base, head, diff_lines: 3, review: false });
  });

  test("one merge leaves out what main gained", async () => {
    const l = await lab();
    l.commitOn("feature/parcel", PARCEL);
    const main = l.commitOn("main", OTHER);
    l.merge("feature/parcel", "main");
    const head = l.commit({ "src/stamp.ts": lines("stamp", 2) });
    await l.attempt([head], { branch: "feature/parcel" });
    expect(await l.decide()).toMatchObject({ base: main, head, diff_lines: 5, review: false });
  });

  test("a merge before any work of its own counts too", async () => {
    const l = await lab();
    const main = l.commitOn("main", OTHER);
    l.merge("feature/parcel", "main");
    const head = l.commit(PARCEL);
    await l.attempt([head]);
    expect(await l.decide()).toMatchObject({ base: main, head, diff_lines: 3 });
  });

  test("several merges measure from the newest main", async () => {
    const l = await lab();
    l.commitOn("feature/parcel", PARCEL);
    l.commitOn("main", OTHER);
    l.merge("feature/parcel", "main");
    l.commit({ "src/stamp.ts": lines("stamp", 2) });
    const main = l.commitOn("main", { "auth/token.ts": lines("token", 9) });
    const head = l.merge("feature/parcel", "main");
    await l.attempt([head]);
    expect(await l.decide()).toMatchObject({ base: main, head, diff_lines: 5, review: false });
  });

  test("a conflict resolution and an edit inside the merge still count", async () => {
    const l = await lab({ "src/parcel.ts": "width 1\nheight 1\n" });
    l.commitOn("feature/parcel", { "src/parcel.ts": "width 2\nheight 1\n" });
    const main = l.commitOn("main", { "src/parcel.ts": "width 3\nheight 1\n" });
    const head = l.merge("feature/parcel", "main", {
      "src/parcel.ts": "width 5\nheight 1\n",
      "auth/extra.ts": lines("extra", 4),
    });
    await l.attempt([head]);
    expect(await l.decide()).toMatchObject({
      base: main,
      head,
      diff_lines: 6,
      review: true,
      reason: "changed path auth/extra.ts",
    });
  });

  test("a heading both sides added does not hide the lines under it", async () => {
    const l = await lab({ "LOG.md": logText() });
    l.commitOn("feature/parcel", { "LOG.md": logText("### Added", "- label") });
    const main = l.commitOn("main", { "LOG.md": logText("### Added", "- session") });
    const head = l.merge("feature/parcel", "main", {
      "LOG.md": logText("### Added", "- session", "- label"),
    });
    await l.attempt([head]);
    expect(await l.decide()).toMatchObject({ base: main, head, diff_lines: 1 });
  });

  test("a resolution that takes main's version of the task's file keeps the base", async () => {
    const l = await lab();
    l.commitOn("feature/parcel", { "src/parcel.ts": "task\n" });
    l.commitOn("main", { "src/parcel.ts": "main\n" });
    const head = l.merge("feature/parcel", "main", { "src/parcel.ts": "main\n" });
    await l.attempt([head]);
    expect(await l.decide()).toMatchObject({ base: l.base, head });
  });

  test("another branch that carries a newer main keeps the base", async () => {
    const l = await lab();
    l.commitOn("feature/parcel", PARCEL);
    l.commitOn("main", OTHER);
    l.git("checkout", "-q", "-b", "feature/box");
    l.commit({ "src/box.ts": lines("box", 2) });
    const head = l.merge("feature/parcel", "feature/box");
    await l.attempt([head]);
    expect(await l.decide()).toMatchObject({ base: l.base, head });
  });

  test("an explicit base wins, and an explicit head is measured as given", async () => {
    const l = await lab();
    const before = l.commitOn("feature/parcel", PARCEL);
    const main = l.commitOn("main", OTHER);
    const head = l.merge("feature/parcel", "main");
    await l.attempt([head]);
    expect(await l.decide({ base: l.base })).toMatchObject({ base: l.base, head, review: true });
    expect(await l.decide({ base: l.base, head: before })).toMatchObject({
      base: l.base,
      head: before,
    });
    expect(await l.decide({ head: before })).toMatchObject({ base: l.base, head: before });
    expect(await l.decide({ head: "feature/parcel" })).toMatchObject({
      base: main,
      head: "feature/parcel",
    });
  });

  test("a rebase with its old base keeps it, since main's commits could be the task's", async () => {
    const l = await lab();
    const old = l.commitOn("feature/parcel", PARCEL);
    const main = l.commitOn("main", OTHER);
    l.git("checkout", "-q", "feature/parcel");
    l.git("rebase", "-q", "main");
    const head = l.tip();
    await l.attempt([old, head], { branch: "feature/parcel" });
    expect(await l.decide()).toMatchObject({ base: l.base, head, review: true });
    expect(await l.decide({ base: main })).toMatchObject({ base: main, diff_lines: 3 });
  });

  test("a stacked branch over unmerged work keeps its base", async () => {
    const l = await lab();
    const under = l.commitOn("feature/parcel", PARCEL);
    l.git("checkout", "-q", "-b", "feature/stacked");
    l.commit({ "src/stamp.ts": lines("stamp", 2) });
    l.commitOn("main", OTHER);
    const head = l.merge("feature/stacked", "main");
    await l.attempt([head], { start: { baseCommit: under } });
    expect(await l.decide()).toMatchObject({ base: under, head, review: true });
  });
});

describe("which main it measures from", () => {
  test("a local main behind origin/main does not hide the merge", async () => {
    const l = await lab();
    l.commitOn("feature/parcel", PARCEL);
    const main = l.commitOn("main", OTHER);
    l.git("update-ref", "refs/remotes/origin/main", main);
    l.git("reset", "-q", "--hard", l.base);
    const head = l.merge("feature/parcel", "origin/main");
    await l.attempt([head]);
    expect(await l.decide()).toMatchObject({ base: main, head, diff_lines: 3 });
  });

  test("a local main ahead of origin/main counts as main", async () => {
    const l = await lab();
    l.commitOn("feature/parcel", PARCEL);
    l.git("update-ref", "refs/remotes/origin/main", l.base);
    const main = l.commitOn("main", OTHER);
    const head = l.merge("feature/parcel", "main");
    await l.attempt([head]);
    expect(await l.decide()).toMatchObject({ base: main, head, diff_lines: 3 });
  });

  test("the configured default branch counts, and without any main the base stays", async () => {
    const l = await lab();
    l.git("branch", "-m", "main", "trunk");
    l.commitOn("feature/parcel", PARCEL);
    const trunk = l.commitOn("trunk", OTHER);
    const head = l.merge("feature/parcel", "trunk");
    await l.attempt([head]);
    expect(await l.decide()).toMatchObject({ base: l.base, head });
    expect(await l.decide({ defaultBranch: "trunk" })).toMatchObject({ base: trunk, head });
  });

  test("work committed on main itself keeps the base", async () => {
    const l = await lab();
    const first = l.commitOn("main", { "auth/direct.ts": lines("direct", 3) });
    l.git("update-ref", "refs/remotes/origin/main", first);
    const head = l.commit(PARCEL);
    await l.attempt([head]);
    expect(await l.decide()).toMatchObject({ base: l.base, head, diff_lines: 6, review: true });
  });

  test("a branch started from the task's own unpushed commit on main keeps the base", async () => {
    const l = await lab();
    l.commitOn("main", { "auth/direct.ts": lines("direct", 3) });
    l.git("checkout", "-q", "-b", "feature/late");
    const head = l.commit(PARCEL);
    await l.attempt([head]);
    expect(await l.decide()).toMatchObject({ base: l.base, head, review: true });
  });
});

const AUTH = { "auth/label.ts": lines("label", 10) };

describe("work that already landed on main", () => {
  test("a squash followed by a merge of main keeps the base", async () => {
    const l = await lab();
    l.commitOn("feature/parcel", AUTH);
    l.squash("feature/parcel");
    l.merge("feature/parcel", "main");
    const head = l.commit({ "src/fix.ts": "fix\n" });
    await l.attempt([head]);
    expect(await l.decide()).toMatchObject({ base: l.base, head, diff_lines: 11, review: true });
  });

  test("a squash the branch then grew on, with an edit in the merge, keeps the base", async () => {
    const l = await lab();
    l.commitOn("feature/parcel", AUTH);
    l.squash("feature/parcel");
    l.commitOn("feature/parcel", { "auth/label.ts": `${AUTH["auth/label.ts"]}more\n` });
    const head = l.merge("feature/parcel", "main", {
      "auth/label.ts": `${AUTH["auth/label.ts"]}more\n${lines("merged", 20)}`,
    });
    await l.attempt([head]);
    expect(await l.decide()).toMatchObject({ base: l.base, head, diff_lines: 31 });
  });

  test("a cherry-picked part of a file the branch also kept changing keeps the base", async () => {
    const l = await lab();
    const parcel = lines("parcel", 20);
    const picked = l.commitOn("feature/parcel", {
      "src/parcel.ts": `${lines("top", 4)}${parcel}`,
    });
    l.commit({ "src/parcel.ts": `${lines("top", 4)}${parcel}${lines("end", 4)}` });
    l.commitOn("main", { "src/later.ts": "later\n" });
    l.git("cherry-pick", picked);
    const head = l.merge("feature/parcel", "main");
    await l.attempt([head]);
    expect(await l.decide()).toMatchObject({ base: l.base, head, diff_lines: 9 });
  });

  test("landed work the branch undid and the merge brought back keeps the base", async () => {
    const l = await lab();
    l.commitOn("feature/parcel", { ...AUTH, ...PARCEL });
    l.squash("feature/parcel");
    l.git("checkout", "-q", "feature/parcel");
    l.git("rm", "-q", "auth/label.ts");
    l.commit({ "src/label.ts": "other label\n" });
    const head = l.merge("feature/parcel", "main", { "src/label.ts": "other label\n" });
    await l.attempt([head]);
    expect(await l.decide()).toMatchObject({ base: l.base, head, diff_lines: 11, review: true });
  });

  test("a landed deletion keeps the base", async () => {
    const l = await lab({ "src/parcel.ts": lines("parcel", 20) });
    const cut = l.commitOn("feature/parcel", { "src/parcel.ts": lines("parcel", 10) });
    l.commit({ "src/parcel.ts": `top\n${lines("parcel", 10)}` });
    l.commitOn("main", { "src/later.ts": "later\n" });
    l.git("cherry-pick", cut);
    const head = l.merge("feature/parcel", "main", {
      "src/parcel.ts": `top\n${lines("parcel", 10)}`,
    });
    await l.attempt([head]);
    expect(await l.decide()).toMatchObject({ base: l.base, head, diff_lines: 12 });
  });

  test("a merge commit that landed the branch still measures what the branch merged", async () => {
    const l = await lab();
    l.commitOn("feature/parcel", PARCEL);
    const main = l.commitOn("main", OTHER);
    const head = l.merge("feature/parcel", "main");
    await l.attempt([head]);
    l.merge("main", "feature/parcel");
    l.commit({ "src/later.ts": "later\n" });
    expect(await l.decide()).toMatchObject({ base: main, head, diff_lines: 3, review: false });
  });

  test("a branch repaired after its merge commit keeps the base", async () => {
    const l = await lab();
    const landed = l.commitOn("feature/parcel", AUTH);
    l.merge("main", "feature/parcel");
    l.commitOn("feature/parcel", { "src/fix.ts": "fix\n" });
    const head = l.merge("feature/parcel", "main");
    const first = await l.attempt([landed]);
    await l.attempt([head], { start: { baseCommit: landed, repairOf: first.key } });
    expect(await l.decide()).toMatchObject({ base: l.base, head, diff_lines: 11, review: true });
  });

  test("a branch repaired after a fast-forward of main keeps the base", async () => {
    const l = await lab();
    const landed = l.commitOn("feature/parcel", AUTH);
    l.git("checkout", "-q", "main");
    l.git("merge", "-q", "--ff-only", "feature/parcel");
    const main = l.commit(OTHER);
    const fix = l.commitOn("feature/parcel", { "src/fix.ts": "fix\n" });
    const head = l.merge("feature/parcel", "main");
    await l.attempt([fix, head]);
    expect(main).not.toBe(landed);
    expect(await l.decide()).toMatchObject({ base: l.base, head, review: true });
  });

  test("a succeeded integration stops the range at its repair, past the merged main", async () => {
    const l = await lab();
    const landed = l.commitOn("feature/parcel", AUTH);
    const first = await l.attempt([landed]);
    const review = await startImpl(l.f, l.key, { kind: "review", baseCommit: landed });
    await l.f.store.finishAttempt(l.f.projectId, review.key, { status: "succeeded" });
    const integrated = l.merge("main", "feature/parcel");
    await l.attempt([integrated], {
      start: { kind: "integration", branch: "main", baseCommit: l.base },
    });
    const main = l.commit(OTHER);
    l.commitOn("feature/parcel", { "src/fix.ts": "fix\n" });
    const head = l.merge("feature/parcel", "main");
    await l.attempt([head], { start: { baseCommit: landed, repairOf: first.key } });
    expect(await l.decide()).toMatchObject({ base: main, head, diff_lines: 1, review: false });
  });
});

describe("several attempts over a merged main", () => {
  test("a repair that merged main reviews both attempts and nothing of main", async () => {
    const l = await lab();
    const first = l.commitOn("feature/parcel", PARCEL);
    const main = l.commitOn("main", OTHER);
    const started = await l.attempt([first], { branch: "feature/parcel", status: "failed" });
    l.merge("feature/parcel", "main");
    const head = l.commit({ "src/stamp.ts": lines("stamp", 2) });
    await l.attempt([head], { start: { baseCommit: first, repairOf: started.key } });
    expect(await l.decide()).toMatchObject({ base: main, head, diff_lines: 5 });
  });

  test("an earlier attempt whose work is not on the branch keeps the base", async () => {
    const l = await lab();
    l.git("checkout", "-q", "-b", "feature/first");
    const first = l.commit(AUTH);
    l.squash("feature/first");
    l.commitOn("feature/parcel", PARCEL);
    const head = l.merge("feature/parcel", "main");
    await l.attempt([first]);
    await l.attempt([head]);
    expect(await l.decide()).toMatchObject({ base: l.base, head, diff_lines: 13, review: true });
  });

  test("a commit of the task that main holds keeps the base", async () => {
    const l = await lab();
    const direct = l.commitOn("main", AUTH);
    l.commitOn("feature/parcel", PARCEL);
    const head = l.merge("feature/parcel", "main");
    await l.attempt([direct.slice(0, 10), head]);
    expect(await l.decide()).toMatchObject({ base: l.base, head, review: true });
  });

  test("an unrecorded attempt keeps the base only when it succeeded", async () => {
    for (const status of ["succeeded", "cancelled"] as const) {
      const l = await lab();
      l.commitOn("feature/parcel", PARCEL);
      const main = l.commitOn("main", OTHER);
      const head = l.merge("feature/parcel", "main");
      await l.attempt([], { status });
      await l.attempt([head]);
      expect(await l.decide()).toMatchObject({ base: status === "succeeded" ? l.base : main });
    }
  });
});

describe("the UI change of a branch that merged main", () => {
  const review = { ...DEFAULT_UI_REVIEW, paths: ["web/**"] };
  const SCREEN = { "web/pages/Depot.tsx": lines("depot", 90) };
  const change = async (l: Awaited<ReturnType<typeof lab>>) =>
    (
      await l.f.run(
        uiChangeOf({
          root: l.f.root,
          attempts: await l.f.store.listAttempts(l.f.projectId, l.key),
          review,
          events: [],
        }),
      )
    )?.text;

  test("a screen main gained does not make a small change large", async () => {
    const l = await lab({ "web/app.ts": "app\n" });
    l.commitOn("feature/parcel", { "web/app.ts": "app\nlabel\n" });
    l.commitOn("main", SCREEN);
    const head = l.merge("feature/parcel", "main");
    await l.attempt([head]);
    expect(await change(l)).toBe("small (1 line, 1 file)");
  });

  test("the task's own screen stays large after a squash and a merge of main", async () => {
    const l = await lab({ "web/app.ts": "app\n" });
    l.commitOn("feature/parcel", SCREEN);
    l.squash("feature/parcel");
    l.merge("feature/parcel", "main");
    const head = l.commit({ "web/app.ts": "app\nlabel\n" });
    await l.attempt([head]);
    expect(await change(l)).toBe("large (new screen web/pages/Depot.tsx)");
  });

  test("an integration on main keeps its own range", async () => {
    const l = await lab({ "web/app.ts": "app\n" });
    const screen = l.commitOn("feature/parcel", SCREEN);
    await l.attempt([screen]);
    const gate = await startImpl(l.f, l.key, { kind: "review", baseCommit: screen });
    await l.f.store.finishAttempt(l.f.projectId, gate.key, { status: "succeeded" });
    const landed = l.merge("main", "feature/parcel");
    l.commit({ "web/pages/Later.tsx": lines("later", 5) });
    await l.attempt([landed], {
      start: { kind: "integration", branch: "main", baseCommit: l.base },
    });
    expect(await change(l)).toBe("large (new screen web/pages/Depot.tsx)");
  });
});

const patch = (...body: string[]) => parseHunks(["--- a/f", "+++ b/f", ...body].join("\n"));

describe("whether main may hold part of the branch's change to a file", () => {
  const none = patch();

  test("a line both wrote is suspicious unless it is commonplace beside the branch's own", () => {
    const before = "# Log\n### Added\n";
    const own = patch("@@ -1,0 +2,2 @@", "+### Added", "+- label");
    const main = patch("@@ -1,0 +2,2 @@", "+### Added", "+- session");
    const merged = patch("@@ -3,0 +4 @@", "+- label");
    expect(mainMayHoldWork({ before, own, history: own, main, merged })).toBe(false);
    expect(mainMayHoldWork({ before: "# Log\n", own, history: own, main, merged })).toBe(true);
    expect(mainMayHoldWork({ before, own, history: own, main, merged: none })).toBe(true);
  });

  test("a line the branch wrote and undid is suspicious when main still has it", () => {
    const line = patch("@@ -0,0 +1 @@", "+label");
    const undone = parseHunks(
      "diff --git a/f b/f\n--- a/f\n+++ b/f\n@@ -0,0 +1 @@\n+label\n" +
        "diff --git a/f b/f\n--- a/f\n+++ b/f\n@@ -1 +0,0 @@\n-label\n",
    );
    expect(undone).toEqual([
      { removed: [], added: ["label"] },
      { removed: ["label"], added: [] },
    ]);
    const file = { before: "", own: none, main: line, merged: none };
    expect(mainMayHoldWork({ ...file, history: undone })).toBe(true);
    expect(mainMayHoldWork({ ...file, history: none })).toBe(false);
  });

  test("a removed line main rewrote counts through main's version", () => {
    const before = "width 1\n";
    const own = patch("@@ -1 +0,0 @@", "-width 1");
    const main = patch("@@ -1 +1 @@", "-width 1", "+width 2");
    const gone = patch("@@ -1 +0,0 @@", "-width 2");
    expect(mainMayHoldWork({ before, own, history: own, main, merged: gone })).toBe(false);
    expect(mainMayHoldWork({ before, own, history: own, main, merged: none })).toBe(true);
    expect(mainMayHoldWork({ before, own, history: own, main: own, merged: none })).toBe(true);
  });

  test("a line both sides rewrote is harmless unless a commit only removed it", () => {
    const rewrite = patch("@@ -1 +1 @@", "-width 1", "+width 5");
    const removal = patch("@@ -1 +0,0 @@", "-width 1");
    const file = { before: "width 1\n", own: rewrite, main: removal, merged: none };
    expect(mainMayHoldWork({ ...file, history: rewrite })).toBe(false);
    expect(mainMayHoldWork({ ...file, history: [...removal, ...rewrite] })).toBe(true);
  });
});
