import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import * as Effect from "effect/Effect";
import {
  DEFAULT_UI_REVIEW,
  attachArtifact,
  boardViews,
  classifyUiChange,
  isUiPath,
  loadProjectConfig,
  parseProjectConfig,
  taskUiChange,
  uiChangeOf,
} from "../src/index.ts";
import type {
  Attempt,
  ChangedFile,
  Task,
  TaskEvent,
  UiChange,
  UiReviewPolicy,
} from "../src/index.ts";
import {
  addTask,
  cleanupAll,
  fixture,
  passAll,
  rejection,
  reviewed,
  startImpl,
  tempDir,
} from "./helpers.ts";
import type { Fixture } from "./helpers.ts";

afterEach(cleanupAll);

const AT = "2026-01-01T12:00:00.000Z";

const PNG = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6360000002000100ffff03000006000557bfabd40000000049454e44ae426082",
  "hex",
);

const BOARD_PATHS = ["packages/board/src/**", "!packages/board/src/components/ui/**"];

const policy = (over: Partial<UiReviewPolicy> = {}): UiReviewPolicy => ({
  ...DEFAULT_UI_REVIEW,
  paths: BOARD_PATHS,
  ...over,
});

const changed = (path: string, lines: number, added = false): ChangedFile => ({
  path,
  lines,
  added,
});

const GIT_IDENTITY = {
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.test",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.test",
};

function git(cwd: string, args: string[]): string {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, ...GIT_IDENTITY },
  });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
  return result.stdout.trim();
}

const numbered = (count: number): string =>
  Array.from({ length: count }, (_, index) => `line ${String(index)}\n`).join("");

function commit(repo: string, files: Readonly<Record<string, string>>, message: string): string {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(repo, dirname(path)), { recursive: true });
    writeFileSync(join(repo, path), text, "utf8");
    git(repo, ["add", path]);
  }
  git(repo, ["commit", "-q", "-m", message]);
  return git(repo, ["rev-parse", "HEAD"]);
}

/** The fixture's project root as a git repo: `main` at the base, a feature branch on top. */
function uiBranch(
  f: Fixture,
  baseFiles: Record<string, string>,
  branchFiles: Record<string, string>,
): { base: string; head: string } {
  git(f.root, ["init", "-q", "-b", "main"]);
  const base = commit(f.root, baseFiles, "base");
  git(f.root, ["checkout", "-q", "-b", "feature/ui"]);
  const head = commit(f.root, branchFiles, "ui change");
  git(f.root, ["checkout", "-q", "main"]);
  return { base, head };
}

function writeConfig(f: Fixture, text: string): void {
  mkdirSync(join(f.home, "projects"), { recursive: true });
  writeFileSync(join(f.home, "projects", "T.yaml"), text, "utf8");
}

const parseConfig = (text: string) =>
  Effect.runPromise(parseProjectConfig(text, "T.yaml")).then((config) => config.uiReview);

const configError = async (text: string): Promise<string> =>
  (await rejection(parseConfig(text))).message;

const rejectionMessage = async (promise: Promise<unknown>): Promise<string> =>
  (await rejection(promise)).message;

const review = async (f: Fixture) =>
  (await Effect.runPromise(loadProjectConfig(f.home, "T"))).uiReview;

async function attachScreenshots(f: Fixture, attemptKey: string): Promise<void> {
  for (const theme of ["light", "dark"] as const) {
    const file = join(tempDir("nf-screen-"), `${theme}.png`);
    writeFileSync(file, Buffer.concat([PNG, Buffer.from(theme)]));
    await f.run(
      attachArtifact(f.projectId, attemptKey, {
        home: f.home,
        file,
        kind: "screenshot",
        theme,
        name: "checkout",
      }),
    );
  }
}

async function inReview(f: Fixture, taskKey: string, attemptKey: string): Promise<void> {
  await passAll(f, taskKey);
  await f.store.finishAttempt(f.projectId, attemptKey, { status: "succeeded" });
  await f.store.setStatus(f.projectId, taskKey, "working");
  await f.store.setStatus(f.projectId, taskKey, "review");
}

/** Commit `files` on `branch`, creating it at the current commit when needed, then return to `main`. */
function commitOn(
  f: Fixture,
  branch: string,
  files: Readonly<Record<string, string>>,
  message: string,
): string {
  const exists =
    spawnSync("git", ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], {
      cwd: f.root,
    }).status === 0;
  git(f.root, ["checkout", "-q", ...(exists ? [] : ["-b"]), branch]);
  const sha = commit(f.root, files, message);
  git(f.root, ["checkout", "-q", "main"]);
  return sha;
}

/** Merge `feature/ui` into main and return the merge commit. */
function mergeFeature(f: Fixture, message: string): string {
  git(f.root, ["merge", "-q", "--no-ff", "feature/ui", "-m", message]);
  return git(f.root, ["rev-parse", "HEAD"]);
}

/** Integrate `feature/ui` into main from the commit `base` and record that on the task. */
async function integrateMain(
  f: Fixture,
  taskKey: string,
  base: string,
  message: string,
): Promise<void> {
  const integrated = mergeFeature(f, message);
  const attempt = await startImpl(f, taskKey, {
    kind: "integration",
    baseCommit: base,
    branch: "main",
  });
  await f.store.updateAttempt(f.projectId, attempt.key, { addCommits: [integrated] });
  await f.store.finishAttempt(f.projectId, attempt.key, { status: "succeeded" });
  await attachScreenshots(f, attempt.key);
}

interface IntegratedScreen {
  readonly task: Task;
  readonly screen: string;
  readonly first: Attempt;
  readonly merged: string;
}

/** A large screen on `feature/ui`, reviewed and merged by a succeeded integration. */
async function integratedScreen(f: Fixture): Promise<IntegratedScreen> {
  git(f.root, ["init", "-q", "-b", "main"]);
  const base = commit(f.root, { "packages/board/src/App.tsx": numbered(10) }, "base");
  const task = await addTask(f, { ui: true });
  await passAll(f, task.key);
  const screen = commitOn(
    f,
    "feature/ui",
    {
      "packages/board/src/App.tsx": numbered(10),
      "packages/board/src/components/confirm-dialog.tsx": numbered(20),
    },
    "screen",
  );
  const first = await startImpl(f, task.key, { baseCommit: base });
  await f.store.updateAttempt(f.projectId, first.key, {
    branch: "feature/ui",
    addCommits: [screen],
  });
  await f.store.finishAttempt(f.projectId, first.key, { status: "succeeded" });
  await reviewed(f, task.key);
  const merged = mergeFeature(f, "integrate the screen");
  const integration = await startImpl(f, task.key, {
    kind: "integration",
    baseCommit: base,
    branch: "main",
  });
  await f.store.updateAttempt(f.projectId, integration.key, { addCommits: [merged] });
  await f.store.finishAttempt(f.projectId, integration.key, { status: "succeeded" });
  await attachScreenshots(f, integration.key);
  return { task, screen, first, merged };
}

/** A `ui` task whose attempt recorded a base commit and the feature head on its branch. */
async function uiTaskWithChange(f: Fixture, code: { base: string; head: string }) {
  const task = await addTask(f, { ui: true });
  const attempt = await startImpl(f, task.key, { baseCommit: code.base });
  const updated = await f.store.updateAttempt(f.projectId, attempt.key, {
    branch: "feature/ui",
    addCommits: [code.head],
  });
  return { task, attempt: updated };
}

const changeOf = (
  f: Fixture,
  attempts: readonly Attempt[],
  reviewPolicy: UiReviewPolicy | null,
  events: readonly TaskEvent[] = [],
) => f.run(uiChangeOf({ root: f.root, attempts, review: reviewPolicy, events }));

describe("classifying a UI change", () => {
  test("lines and files over the UI paths decide small or large", () => {
    const small = classifyUiChange(
      [
        changed("packages/board/src/App.tsx", 20),
        changed("packages/board/src/Chart.tsx", 22),
        changed("packages/board/src/components/ui/button.tsx", 400),
        changed("README.md", 30),
      ],
      policy(),
    );
    expect(small).toMatchObject({ size: "small", lines: 42, files: 2, reasons: [] });
    expect(small.text).toBe("small (42 lines, 2 files)");

    const overLines = classifyUiChange(
      [changed("packages/board/src/App.tsx", 120), changed("packages/board/src/Chart.tsx", 40)],
      policy({ maxChangedLines: 150 }),
    );
    expect(overLines.text).toBe("large (160 lines over maxChangedLines 150)");

    const overFiles = classifyUiChange(
      Array.from({ length: 7 }, (_, index) =>
        changed(`packages/board/src/part${String(index)}.tsx`, 2),
      ),
      policy({ maxChangedFiles: 6 }),
    );
    expect(overFiles.text).toBe("large (7 files over maxChangedFiles 6)");
  });

  test("a new route, page, screen, tab or dialog is large", () => {
    const route = classifyUiChange(
      [changed("packages/board/src/routes/settings.tsx", 4, true)],
      policy(),
    );
    expect(route.text).toBe("large (new screen packages/board/src/routes/settings.tsx)");
    const dialog = classifyUiChange(
      [changed("packages/board/src/components/confirm-dialog.tsx", 9, true)],
      policy(),
    );
    expect(dialog.text).toBe("large (new screen packages/board/src/components/confirm-dialog.tsx)");

    expect(
      classifyUiChange([changed("packages/board/src/components/confirm-dialog.tsx", 9)], policy())
        .size,
    ).toBe("small");
    expect(
      classifyUiChange([changed("packages/board/src/table.tsx", 9, true)], policy()).size,
    ).toBe("small");
    expect(
      classifyUiChange([changed("packages/board/src/routes.ts", 9, true)], policy()).size,
    ).toBe("small");
  });

  test("a theme or design-token style is large, and both triggers can be lowered", () => {
    const theme = classifyUiChange([changed("packages/board/src/styles/theme.css", 3)], policy());
    expect(theme.text).toBe("large (theme or tokens packages/board/src/styles/theme.css)");
    const globals = classifyUiChange([changed("packages/board/src/globals.css", 3)], policy());
    expect(globals.text).toBe("large (theme or tokens packages/board/src/globals.css)");

    expect(
      classifyUiChange(
        [changed("packages/board/src/styles/tokens.css", 3)],
        policy({ themeOrTokens: "coordinator" }),
      ).size,
    ).toBe("small");
  });

  test("the path globs apply in order, so a ! glob removes a match", () => {
    expect(isUiPath("packages/board/src/App.tsx", BOARD_PATHS)).toBe(true);
    expect(isUiPath("packages/board/src/components/ui/button.tsx", BOARD_PATHS)).toBe(false);
    expect(isUiPath("README.md", BOARD_PATHS)).toBe(false);
  });

  test("a change with no UI path at all is still small", () => {
    expect(classifyUiChange([changed("README.md", 40)], policy()).text).toBe(
      "small (0 lines, 0 files)",
    );
  });
});

describe("the UI change of an accepted attempt", () => {
  test("is the git diff from base_commit to its last commit over the UI paths", async () => {
    const f = await fixture();
    const code = uiBranch(
      f,
      {
        "packages/board/src/App.tsx": numbered(10),
        "packages/board/src/lib/format.ts": numbered(5),
        "README.md": "readme\n",
      },
      {
        "packages/board/src/App.tsx": numbered(30),
        "packages/board/src/lib/format.ts": numbered(90),
        "README.md": "readme\n\nmore\n",
      },
    );
    const { attempt } = await uiTaskWithChange(f, code);
    const change = await changeOf(
      f,
      [attempt],
      policy({ paths: [...BOARD_PATHS, "!packages/board/src/lib/**"] }),
    );
    expect(change).toMatchObject({ size: "small", lines: 20, files: 1 });
    expect(change?.text).toBe("small (20 lines, 1 file)");
  });

  test("falls back to the recorded branch, and is null without ui.review", async () => {
    const f = await fixture();
    const code = uiBranch(
      f,
      { "packages/board/src/App.tsx": numbered(10) },
      { "packages/board/src/App.tsx": numbered(60) },
    );
    const task = await addTask(f, { ui: true });
    const attempt = await startImpl(f, task.key, { baseCommit: code.base });
    const branchOnly = await f.store.updateAttempt(f.projectId, attempt.key, {
      branch: "feature/ui",
    });
    expect((await changeOf(f, [branchOnly], policy()))?.text).toBe("small (50 lines, 1 file)");
    expect(await changeOf(f, [branchOnly], null)).toBeNull();
  });
});

describe("ui.review in the project config", () => {
  test("is absent by default, which keeps every UI acceptance on the user", async () => {
    const f = await fixture();
    expect(await Effect.runPromise(loadProjectConfig(f.home, "T"))).toMatchObject({
      uiReview: null,
    });
    expect(await parseConfig("ui: { themes: [light] }\n")).toBeNull();
  });

  test("fills the thresholds it leaves out", async () => {
    expect(
      await parseConfig("ui:\n  review:\n    maxChangedLines: 20\n    newScreens: coordinator\n"),
    ).toEqual({
      paths: ["**"],
      maxChangedLines: 20,
      maxChangedFiles: 6,
      newScreens: "coordinator",
      themeOrTokens: "human",
    });
    expect(await parseConfig("ui:\n  review:\n    paths: ['src/**', '!src/vendor/**']\n")).toEqual(
      policy({ paths: ["src/**", "!src/vendor/**"] }),
    );
  });

  test("rejects a negative threshold, an empty path list and an unknown key", async () => {
    expect(await configError("ui:\n  review:\n    maxChangedLines: -1\n")).toMatch(
      /ui\.review\.maxChangedLines: must not be negative/,
    );
    expect(await configError("ui:\n  review:\n    maxChangedFiles: -2\n")).toMatch(
      /ui\.review\.maxChangedFiles: must not be negative/,
    );
    expect(await configError("ui:\n  review:\n    paths: []\n")).toMatch(
      /ui\.review\.paths: list at least one path glob/,
    );
    expect(await configError("ui:\n  review:\n    paths: ['!']\n")).toMatch(
      /ui\.review\.paths: a path glob must not be empty/,
    );
    expect(await configError("ui:\n  review:\n    maxChangedLine: 3\n")).toMatch(
      /ui\.review\.maxChangedLine: unknown key/,
    );
    expect(await configError("ui:\n  review:\n    newScreens: maybe\n")).toMatch(
      /ui\.review\.newScreens/,
    );
  });
});

/** The change both accept tests use: 20 added lines in one board file. */
const smallBranch = (f: Fixture) =>
  uiBranch(
    f,
    { "packages/board/src/App.tsx": numbered(10), "README.md": "readme\n" },
    { "packages/board/src/App.tsx": numbered(30), "README.md": "readme\n\nmore\n" },
  );

describe("accepting a UI change", () => {
  const CONFIG = [
    "ui:",
    "  themes: [light, dark]",
    "  review:",
    "    paths: ['packages/board/src/**']",
    "    maxChangedLines: 100",
    "    maxChangedFiles: 4",
    "",
  ].join("\n");

  test("a small change accepts without the user and records its size", async () => {
    const f = await fixture();
    writeConfig(f, CONFIG);
    const { task, attempt } = await uiTaskWithChange(f, smallBranch(f));
    await inReview(f, task.key, attempt.key);
    const change = await changeOf(f, [attempt], await review(f));

    const noEvidence = await rejectionMessage(
      f.store.acceptTask(f.projectId, task.key, { themes: ["light", "dark"], uiChange: change }),
    );
    expect(noEvidence).toContain("a light screenshot on T-001-A1");
    expect(noEvidence).not.toContain("--approved-by-user");

    await attachScreenshots(f, attempt.key);
    const { task: done } = await f.store.acceptTask(f.projectId, task.key, {
      themes: ["light", "dark"],
      uiChange: change,
    });
    expect(done.status).toBe("done");
    const events = await f.store.listEvents(f.projectId, task.key);
    expect(events.find((event) => event.kind === "ui_change")?.note).toBe(
      "small (20 lines, 1 file)",
    );

    const [view] = await f.run(boardViews(f.projectId, AT, { home: f.home }));
    expect(view?.uiChange).toBe("small (20 lines, 1 file)");
  });

  test("a large change refuses without the user and names the reason", async () => {
    const f = await fixture();
    writeConfig(f, CONFIG);
    const code = uiBranch(
      f,
      { "packages/board/src/App.tsx": numbered(10) },
      {
        "packages/board/src/App.tsx": numbered(12),
        "packages/board/src/components/confirm-dialog.tsx": numbered(20),
      },
    );
    const { task, attempt } = await uiTaskWithChange(f, code);
    await attachScreenshots(f, attempt.key);
    await inReview(f, task.key, attempt.key);

    const attempted = await rejectionMessage(
      f.store.acceptTask(f.projectId, task.key, {
        themes: ["light", "dark"],
        uiChange: await changeOf(f, [attempt], await review(f)),
      }),
    );
    expect(attempted).toContain(
      "a person's approval (UI change: large (new screen packages/board/src/components/confirm-dialog.tsx)): use Approve on the board or 'nf task accept T-001 --approved-by-user'",
    );

    const { task: done } = await f.store.acceptTask(f.projectId, task.key, {
      themes: ["light", "dark"],
      approvedByUser: true,
      uiChange: await changeOf(f, [attempt], await review(f)),
    });
    expect(done.status).toBe("done");
    const events = await f.store.listEvents(f.projectId, task.key);
    expect(events.find((event) => event.kind === "ui_change")?.note).toContain("large (new screen");
  });

  test("a repair based at the previous attempt's head still covers the earlier screen", async () => {
    const f = await fixture();
    writeConfig(f, CONFIG);
    const code = uiBranch(
      f,
      { "packages/board/src/App.tsx": numbered(10) },
      {
        "packages/board/src/App.tsx": numbered(10),
        "packages/board/src/components/confirm-dialog.tsx": numbered(20),
      },
    );
    const task = await addTask(f, { ui: true });
    const first = await startImpl(f, task.key, { baseCommit: code.base });
    await f.store.updateAttempt(f.projectId, first.key, {
      branch: "feature/ui",
      addCommits: [code.head],
    });
    await inReview(f, task.key, first.key);
    await f.store.rejectReview(f.projectId, task.key, "the dialog needs a heading");

    const repair = await startImpl(f, task.key, {
      baseCommit: code.head,
      repairOf: first.key,
    });
    git(f.root, ["checkout", "-q", "feature/ui"]);
    const repairHead = commit(f.root, { "packages/board/src/App.tsx": numbered(12) }, "repair");
    await f.store.updateAttempt(f.projectId, repair.key, {
      branch: "feature/ui",
      addCommits: [repairHead],
    });
    await f.store.finishAttempt(f.projectId, repair.key, { status: "succeeded" });
    await attachScreenshots(f, repair.key);

    const attempts = await f.store.listAttempts(f.projectId, task.key);
    const change = await changeOf(f, attempts, await review(f));
    expect(change?.text).toBe(
      "large (new screen packages/board/src/components/confirm-dialog.tsx)",
    );
    const attempted = await rejectionMessage(
      f.store.acceptTask(f.projectId, task.key, {
        themes: ["light", "dark"],
        uiChange: change,
      }),
    );
    expect(attempted).toContain("a person's approval (UI change: large (new screen");
    expect(attempted).toContain("--approved-by-user");

    const { task: done } = await f.store.acceptTask(f.projectId, task.key, {
      themes: ["light", "dark"],
      approvedByUser: true,
      uiChange: change,
    });
    expect(done.status).toBe("done");
  });

  test("a repair with a short recorded base still covers the earlier screen", async () => {
    const f = await fixture();
    writeConfig(f, CONFIG);
    const code = uiBranch(
      f,
      { "packages/board/src/App.tsx": numbered(10) },
      {
        "packages/board/src/App.tsx": numbered(10),
        "packages/board/src/components/confirm-dialog.tsx": numbered(20),
      },
    );
    const task = await addTask(f, { ui: true });
    const first = await startImpl(f, task.key, { baseCommit: code.base.slice(0, 7) });
    await f.store.updateAttempt(f.projectId, first.key, {
      branch: "feature/ui",
      addCommits: [code.head],
    });
    await inReview(f, task.key, first.key);
    await f.store.rejectReview(f.projectId, task.key, "the dialog needs a heading");

    const repair = await startImpl(f, task.key, {
      baseCommit: code.head.slice(0, 7),
      repairOf: first.key,
    });
    git(f.root, ["checkout", "-q", "feature/ui"]);
    const repairHead = commit(f.root, { "packages/board/src/App.tsx": numbered(12) }, "repair");
    await f.store.updateAttempt(f.projectId, repair.key, {
      branch: "feature/ui",
      addCommits: [repairHead],
    });
    await f.store.finishAttempt(f.projectId, repair.key, { status: "succeeded" });
    await attachScreenshots(f, repair.key);

    const attempts = await f.store.listAttempts(f.projectId, task.key);
    const change = await changeOf(f, attempts, await review(f));
    expect(change?.text).toBe(
      "large (new screen packages/board/src/components/confirm-dialog.tsx)",
    );
    const attempted = await rejectionMessage(
      f.store.acceptTask(f.projectId, task.key, {
        themes: ["light", "dark"],
        uiChange: change,
      }),
    );
    expect(attempted).toContain("--approved-by-user");
  });

  test("a repair on the branch the first attempt recorded still covers its screen", async () => {
    const f = await fixture();
    writeConfig(f, CONFIG);
    const code = uiBranch(
      f,
      { "packages/board/src/App.tsx": numbered(10) },
      {
        "packages/board/src/App.tsx": numbered(10),
        "packages/board/src/components/confirm-dialog.tsx": numbered(20),
      },
    );
    const task = await addTask(f, { ui: true });
    const first = await startImpl(f, task.key, { baseCommit: code.base });
    await f.store.updateAttempt(f.projectId, first.key, { branch: "feature/ui" });
    await f.store.finishAttempt(f.projectId, first.key, { status: "failed" });

    const repair = await startImpl(f, task.key, {
      baseCommit: code.head,
      repairOf: first.key,
    });
    git(f.root, ["checkout", "-q", "feature/ui"]);
    const repairHead = commit(f.root, { "packages/board/src/App.tsx": numbered(12) }, "repair");
    await f.store.updateAttempt(f.projectId, repair.key, {
      branch: "feature/ui",
      addCommits: [repairHead],
    });
    await inReview(f, task.key, repair.key);
    await attachScreenshots(f, repair.key);

    const attempts = await f.store.listAttempts(f.projectId, task.key);
    const change = await changeOf(f, attempts, await review(f));
    expect(change?.text).toBe(
      "large (new screen packages/board/src/components/confirm-dialog.tsx)",
    );
    const attempted = await rejectionMessage(
      f.store.acceptTask(f.projectId, task.key, {
        themes: ["light", "dark"],
        uiChange: change,
      }),
    );
    expect(attempted).toContain("--approved-by-user");
  });

  test("a change whose earlier base does not resolve counts as large", async () => {
    const f = await fixture();
    writeConfig(f, CONFIG);
    const code = uiBranch(
      f,
      { "packages/board/src/App.tsx": numbered(10) },
      {
        "packages/board/src/App.tsx": numbered(10),
        "packages/board/src/components/confirm-dialog.tsx": numbered(20),
      },
    );
    const vanished = "deadbeef".repeat(5);
    const task = await addTask(f, { ui: true });
    const first = await startImpl(f, task.key, { baseCommit: vanished });
    await f.store.updateAttempt(f.projectId, first.key, {
      branch: "feature/ui",
      addCommits: [code.head],
    });
    await f.store.finishAttempt(f.projectId, first.key, { status: "failed" });

    const repair = await startImpl(f, task.key, {
      baseCommit: code.head,
      repairOf: first.key,
    });
    git(f.root, ["checkout", "-q", "feature/ui"]);
    const repairHead = commit(f.root, { "packages/board/src/App.tsx": numbered(12) }, "repair");
    await f.store.updateAttempt(f.projectId, repair.key, { addCommits: [repairHead] });
    await inReview(f, task.key, repair.key);
    await attachScreenshots(f, repair.key);

    const attempts = await f.store.listAttempts(f.projectId, task.key);
    const change = await changeOf(f, attempts, await review(f));
    expect(change).toMatchObject({ size: "large", lines: 0, files: 0 });
    expect(change?.text).toContain(first.key);
    expect(change?.text).toContain(vanished);
    const attempted = await rejectionMessage(
      f.store.acceptTask(f.projectId, task.key, {
        themes: ["light", "dark"],
        uiChange: change,
      }),
    );
    expect(attempted).toContain("--approved-by-user");
  });

  test("a recorded commit behind the branch tip needs the user, never a small size", async () => {
    const f = await fixture();
    writeConfig(f, CONFIG);
    const code = uiBranch(
      f,
      { "packages/board/src/App.tsx": numbered(10) },
      { "packages/board/src/App.tsx": numbered(30) },
    );
    const task = await addTask(f, { ui: true });
    const attempt = await startImpl(f, task.key, { baseCommit: code.base });
    git(f.root, ["checkout", "-q", "feature/ui"]);
    const tip = commit(
      f.root,
      { "packages/board/src/components/confirm-dialog.tsx": numbered(20) },
      "new screen",
    );
    const recorded = await f.store.updateAttempt(f.projectId, attempt.key, {
      branch: "feature/ui",
      addCommits: [code.head],
    });
    await attachScreenshots(f, recorded.key);
    await inReview(f, task.key, recorded.key);

    const change = await changeOf(f, [recorded], await review(f));
    expect(change).toMatchObject({ size: "large", lines: 0, files: 0 });
    expect(change?.text).toContain(code.head);
    expect(change?.text).toContain(tip);

    const attempted = await rejectionMessage(
      f.store.acceptTask(f.projectId, task.key, {
        themes: ["light", "dark"],
        uiChange: change,
      }),
    );
    expect(attempted).toContain("--approved-by-user");
  });

  test("a UI task without ui.review still needs the user", async () => {
    const f = await fixture();
    writeConfig(f, "ui: { themes: [light, dark] }\n");
    const { task, attempt } = await uiTaskWithChange(f, smallBranch(f));
    await attachScreenshots(f, attempt.key);
    await inReview(f, task.key, attempt.key);
    expect(await changeOf(f, [attempt], await review(f))).toBeNull();
    expect(
      await rejectionMessage(
        f.store.acceptTask(f.projectId, task.key, { themes: ["light", "dark"] }),
      ),
    ).toMatch(/--approved-by-user/);
  });

  test("a change NF cannot measure still needs the user", async () => {
    const f = await fixture();
    writeConfig(f, CONFIG);
    const task = await addTask(f, { ui: true });
    const attempt = await startImpl(f, task.key);
    await attachScreenshots(f, attempt.key);
    await inReview(f, task.key, attempt.key);
    expect(await changeOf(f, [attempt], await review(f))).toBeNull();
    expect(
      await rejectionMessage(
        f.store.acceptTask(f.projectId, task.key, { themes: ["light", "dark"] }),
      ),
    ).toMatch(/--approved-by-user/);
  });

  test("the reported text prefers the recorded verdict over a fresh diff", async () => {
    const f = await fixture();
    writeConfig(f, CONFIG);
    const { task, attempt } = await uiTaskWithChange(f, smallBranch(f));
    await attachScreenshots(f, attempt.key);
    await inReview(f, task.key, attempt.key);
    const recorded: UiChange = {
      size: "small",
      lines: 1,
      files: 1,
      reasons: [],
      text: "small (1 line, 1 file)",
    };
    expect((await changeOf(f, [attempt], await review(f)))?.text).toBe("small (20 lines, 1 file)");
    await f.store.acceptTask(f.projectId, task.key, {
      themes: ["light", "dark"],
      uiChange: recorded,
    });
    expect(
      await f.run(
        taskUiChange({
          root: f.root,
          attempts: [attempt],
          review: await review(f),
          events: await f.store.listEvents(f.projectId, task.key),
        }),
      ),
    ).toBe(recorded.text);
  });

  test("a screen an earlier integration took in still needs the user after a repair", async () => {
    const f = await fixture();
    writeConfig(f, CONFIG);
    const setup = await integratedScreen(f);
    await f.store.rejectReview(f.projectId, setup.task.key, "the dialog needs a heading");
    const repair = await startImpl(f, setup.task.key, {
      baseCommit: setup.screen,
      repairOf: setup.first.key,
    });
    const repaired = commitOn(
      f,
      "feature/ui",
      { "packages/board/src/App.tsx": numbered(11) },
      "repair one line",
    );
    await f.store.updateAttempt(f.projectId, repair.key, {
      branch: "feature/ui",
      addCommits: [repaired],
    });
    await f.store.finishAttempt(f.projectId, repair.key, { status: "succeeded" });
    await integrateMain(f, setup.task.key, setup.merged, "integrate the repair");

    const attempts = await f.store.listAttempts(f.projectId, setup.task.key);
    const change = await changeOf(f, attempts, await review(f));
    expect(change?.text).toBe(
      "large (new screen packages/board/src/components/confirm-dialog.tsx)",
    );

    const events = await f.store.listEvents(f.projectId, setup.task.key);
    const text = change?.text ?? "";
    expect(
      await f.run(taskUiChange({ root: f.root, attempts, review: await review(f), events })),
    ).toBe(text);
    const [view] = await f.run(boardViews(f.projectId, AT, { home: f.home }));
    expect(view?.uiChange).toBe(text);

    const attempted = await rejectionMessage(
      f.store.acceptTask(f.projectId, setup.task.key, {
        themes: ["light", "dark"],
        uiChange: change,
      }),
    );
    expect(attempted).toContain("a person's approval (UI change: large (new screen");
    expect(attempted).toContain("--approved-by-user");
  });

  test("main moving after an integration keeps a small change small", async () => {
    const f = await fixture();
    writeConfig(f, CONFIG);
    git(f.root, ["init", "-q", "-b", "main"]);
    const base = commit(f.root, { "packages/board/src/App.tsx": numbered(10) }, "base");
    const task = await addTask(f, { ui: true });
    await passAll(f, task.key);
    const head = commitOn(
      f,
      "feature/ui",
      { "packages/board/src/App.tsx": numbered(16) },
      "six lines",
    );
    const first = await startImpl(f, task.key, { baseCommit: base });
    await f.store.updateAttempt(f.projectId, first.key, {
      branch: "feature/ui",
      addCommits: [head],
    });
    await f.store.finishAttempt(f.projectId, first.key, { status: "succeeded" });
    await reviewed(f, task.key);
    await integrateMain(f, task.key, base, "integrate six lines");
    commit(f.root, { "packages/board/src/pages/Other.tsx": numbered(5) }, "other task");

    const attempts = await f.store.listAttempts(f.projectId, task.key);
    const change = await changeOf(f, attempts, await review(f));
    expect(change?.text).toBe("small (6 lines, 1 file)");
    const { task: done } = await f.store.acceptTask(f.projectId, task.key, {
      themes: ["light", "dark"],
      uiChange: change,
    });
    expect(done.status).toBe("done");
  });

  test("an attempt that wrote nothing does not widen the range", async () => {
    const f = await fixture();
    writeConfig(f, CONFIG);
    git(f.root, ["init", "-q", "-b", "main"]);
    const base = commit(f.root, { "packages/board/src/App.tsx": numbered(10) }, "base");
    const task = await addTask(f, { ui: true });
    await passAll(f, task.key);
    git(f.root, ["branch", "feature/ui"]);
    const empty = await startImpl(f, task.key, { baseCommit: base });
    await f.store.updateAttempt(f.projectId, empty.key, { branch: "feature/ui" });
    await f.store.finishAttempt(f.projectId, empty.key, { status: "failed" });
    const gained = commit(
      f.root,
      { "packages/board/src/pages/Other.tsx": numbered(5) },
      "other task screen",
    );

    const second = await startImpl(f, task.key, { baseCommit: gained });
    const head = commitOn(
      f,
      "feature/second",
      { "packages/board/src/App.tsx": numbered(12) },
      "two lines",
    );
    await f.store.updateAttempt(f.projectId, second.key, {
      branch: "feature/second",
      addCommits: [head],
    });
    await f.store.finishAttempt(f.projectId, second.key, { status: "succeeded" });
    await attachScreenshots(f, second.key);

    const attempts = await f.store.listAttempts(f.projectId, task.key);
    const change = await changeOf(f, attempts, await review(f));
    expect(change?.text).toBe("small (2 lines, 1 file)");
    const { task: done } = await f.store.acceptTask(f.projectId, task.key, {
      themes: ["light", "dark"],
      uiChange: change,
    });
    expect(done.status).toBe("done");
  });

  test("an earlier attempt with commits but no base counts as large", async () => {
    const f = await fixture();
    writeConfig(f, CONFIG);
    git(f.root, ["init", "-q", "-b", "main"]);
    commit(f.root, { "packages/board/src/App.tsx": numbered(10) }, "base");
    const task = await addTask(f, { ui: true });
    await passAll(f, task.key);
    const screen = commitOn(
      f,
      "feature/ui",
      {
        "packages/board/src/App.tsx": numbered(10),
        "packages/board/src/components/confirm-dialog.tsx": numbered(20),
      },
      "screen without a base",
    );
    const first = await startImpl(f, task.key);
    await f.store.updateAttempt(f.projectId, first.key, {
      branch: "feature/ui",
      addCommits: [screen],
    });
    await f.store.finishAttempt(f.projectId, first.key, { status: "succeeded" });
    const second = await startImpl(f, task.key, { baseCommit: screen });
    const head = commitOn(
      f,
      "feature/ui",
      { "packages/board/src/App.tsx": numbered(11) },
      "one line",
    );
    await f.store.updateAttempt(f.projectId, second.key, {
      branch: "feature/ui",
      addCommits: [head],
    });
    await f.store.finishAttempt(f.projectId, second.key, { status: "succeeded" });
    await attachScreenshots(f, second.key);

    const attempts = await f.store.listAttempts(f.projectId, task.key);
    const change = await changeOf(f, attempts, await review(f));
    expect(change).toMatchObject({ size: "large", lines: 0, files: 0 });
    expect(change?.text).toContain(first.key);
    expect(change?.text).toContain("no base");
    const attempted = await rejectionMessage(
      f.store.acceptTask(f.projectId, task.key, {
        themes: ["light", "dark"],
        uiChange: change,
      }),
    );
    expect(attempted).toContain("--approved-by-user");
  });

  test("a reopened task is not asked again for what the user approved", async () => {
    const f = await fixture();
    writeConfig(f, CONFIG);
    const setup = await integratedScreen(f);
    const approved = await changeOf(
      f,
      await f.store.listAttempts(f.projectId, setup.task.key),
      await review(f),
    );
    expect(approved?.size).toBe("large");
    await f.store.acceptTask(f.projectId, setup.task.key, {
      themes: ["light", "dark"],
      approvedByUser: true,
      uiChange: approved,
    });
    await f.store.setStatus(f.projectId, setup.task.key, "todo", { reopen: true });

    const repair = await startImpl(f, setup.task.key, {
      baseCommit: setup.screen,
      repairOf: setup.first.key,
    });
    const repaired = commitOn(
      f,
      "feature/ui",
      { "packages/board/src/App.tsx": numbered(11) },
      "repair one line",
    );
    await f.store.updateAttempt(f.projectId, repair.key, {
      branch: "feature/ui",
      addCommits: [repaired],
    });
    await f.store.finishAttempt(f.projectId, repair.key, { status: "succeeded" });
    await attachScreenshots(f, repair.key);

    const attempts = await f.store.listAttempts(f.projectId, setup.task.key);
    const events = await f.store.listEvents(f.projectId, setup.task.key);
    expect(events.findLast((event) => event.kind === "ui_change")?.note).toContain(
      "large (new screen",
    );
    const change = await changeOf(f, attempts, await review(f), events);
    expect(change?.text).toBe("small (1 line, 1 file)");
    expect(
      await f.run(taskUiChange({ root: f.root, attempts, review: await review(f), events })),
    ).toBe("small (1 line, 1 file)");

    const { task: done } = await f.store.acceptTask(f.projectId, setup.task.key, {
      themes: ["light", "dark"],
      uiChange: change,
    });
    expect(done.status).toBe("done");
    const recorded = await f.store.listEvents(f.projectId, setup.task.key);
    expect(recorded.findLast((event) => event.kind === "ui_change")?.note).toBe(
      "small (1 line, 1 file)",
    );
  });

  test("a small change repaired after an integration stays small", async () => {
    const f = await fixture();
    writeConfig(f, CONFIG);
    git(f.root, ["init", "-q", "-b", "main"]);
    const base = commit(f.root, { "packages/board/src/App.tsx": numbered(10) }, "base");
    const task = await addTask(f, { ui: true });
    await passAll(f, task.key);
    const head = commitOn(
      f,
      "feature/ui",
      { "packages/board/src/App.tsx": numbered(16) },
      "six lines",
    );
    const first = await startImpl(f, task.key, { baseCommit: base });
    await f.store.updateAttempt(f.projectId, first.key, {
      branch: "feature/ui",
      addCommits: [head],
    });
    await f.store.finishAttempt(f.projectId, first.key, { status: "succeeded" });
    await reviewed(f, task.key);
    await integrateMain(f, task.key, base, "integrate six lines");

    await f.store.rejectReview(f.projectId, task.key, "the numbers are off");
    const moved = commit(
      f.root,
      { "packages/board/src/pages/Other.tsx": numbered(5) },
      "other task",
    );
    const repair = await startImpl(f, task.key, { baseCommit: head, repairOf: first.key });
    const repaired = commitOn(
      f,
      "feature/ui",
      { "packages/board/src/App.tsx": numbered(17) },
      "repair one line",
    );
    await f.store.updateAttempt(f.projectId, repair.key, {
      branch: "feature/ui",
      addCommits: [repaired],
    });
    await f.store.finishAttempt(f.projectId, repair.key, { status: "succeeded" });
    await integrateMain(f, task.key, moved, "integrate the repair");

    const attempts = await f.store.listAttempts(f.projectId, task.key);
    const change = await changeOf(f, attempts, await review(f));
    expect(change?.text).toBe("small (6 lines, 1 file)");
    const { task: done } = await f.store.acceptTask(f.projectId, task.key, {
      themes: ["light", "dark"],
      uiChange: change,
    });
    expect(done.status).toBe("done");
  });

  test("a takeover keeps the work main gained in between out of the range", async () => {
    const f = await fixture();
    writeConfig(f, CONFIG);
    git(f.root, ["init", "-q", "-b", "main"]);
    const base = commit(f.root, { "packages/board/src/App.tsx": numbered(10) }, "base");
    const task = await addTask(f, { ui: true });
    await passAll(f, task.key);
    const abandoned = commitOn(
      f,
      "feature/ui",
      { "packages/board/src/App.tsx": numbered(16) },
      "six lines",
    );
    const first = await startImpl(f, task.key, { baseCommit: base });
    await f.store.updateAttempt(f.projectId, first.key, {
      branch: "feature/ui",
      addCommits: [abandoned],
    });
    await f.store.finishAttempt(f.projectId, first.key, { status: "succeeded" });
    const gained = commit(
      f.root,
      { "packages/board/src/pages/Other.tsx": numbered(5) },
      "other task screen",
    );

    const takeover = await startImpl(f, task.key, { baseCommit: gained });
    const head = commitOn(
      f,
      "feature/takeover",
      { "packages/board/src/App.tsx": numbered(12) },
      "takeover",
    );
    await f.store.updateAttempt(f.projectId, takeover.key, {
      branch: "feature/takeover",
      addCommits: [head],
    });
    await f.store.finishAttempt(f.projectId, takeover.key, { status: "succeeded" });
    await attachScreenshots(f, takeover.key);

    const attempts = await f.store.listAttempts(f.projectId, task.key);
    const change = await changeOf(f, attempts, await review(f));
    expect(change?.text).toBe("small (2 lines, 1 file)");
    const { task: done } = await f.store.acceptTask(f.projectId, task.key, {
      themes: ["light", "dark"],
      uiChange: change,
    });
    expect(done.status).toBe("done");
  });
});
