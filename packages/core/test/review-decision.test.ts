import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { REVIEW_DECISION_EVENT, decideReview } from "../src/index.ts";
import type { ReviewDecision, ReviewGate } from "../src/index.ts";
import { addTask, cleanupAll, fixture, startImpl } from "./helpers.ts";
import type { Fixture } from "./helpers.ts";

afterEach(cleanupAll);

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

const BASE_FILES = {
  "src/app.ts": "base\n",
  "src/schema.gen.ts": "gen\n",
  "packages/app/package.json": '{"name":"app"}\n',
  "packages/ui/button.tsx": "button\n",
  "docs/guide.md": "guide\n",
  "dist/bundle.js": "old;\n",
  "bun.lock": "lock-v1\n",
  ".gitattributes": "*.gen.ts linguist-generated\n",
};

const HEAD_FILES = {
  "src/app.ts": numbered(5),
  "src/schema.gen.ts": numbered(10),
  "packages/app/package.json": '{"name":"app","version":"1.0.0"}\n',
  "packages/ui/button.tsx": "button updated\n",
  "docs/guide.md": numbered(4),
  "dist/bundle.js": numbered(20),
  "bun.lock": "lock-v2\n",
};

/** A task whose attempt records the base commit, with a feature branch on top of it. */
async function gatedTask(f: Fixture): Promise<{ taskKey: string; base: string; head: string }> {
  git(f.root, ["init", "-q", "-b", "main"]);
  const base = commit(f.root, BASE_FILES, "base");
  const task = await addTask(f, {
    title: "Gated change",
    acceptance: ["the suite passes", "the service starts"],
  });
  await f.store.checkItem(f.projectId, task.key, 1, "pass", "cmd: bun test");
  await f.store.checkItem(f.projectId, task.key, 2, "pass", "the service started by hand");
  await startImpl(f, task.key, { baseCommit: base });
  git(f.root, ["checkout", "-q", "-b", "feature/gated"]);
  const head = commit(f.root, HEAD_FILES, "gated change");
  return { taskKey: task.key, base, head };
}

const GATE: ReviewGate = {
  default: "never",
  ignore_paths: ["**/*.md"],
  note_paths: ["packages/ui/**"],
};

describe("nf review decide", () => {
  test("counts no lockfiles, build output, generated paths or ignored paths", async () => {
    const f = await fixture();
    const { taskKey } = await gatedTask(f);
    const task = await f.store.getTask(f.projectId, taskKey);
    const attempts = await f.store.listAttempts(f.projectId, taskKey);

    const decision = await f.run(decideReview({ task, attempts, root: f.root, gate: GATE }));
    expect(decision).toEqual({
      review: false,
      rule: "default",
      reason: "default never",
      diff_lines: 10,
      touched_note_paths: ["packages/ui/button.tsx"],
    });

    const events = await f.store.listEvents(f.projectId, taskKey);
    const recorded = events.filter((event) => event.kind === REVIEW_DECISION_EVENT);
    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.actor_role).toBe("coordinator");
    expect(JSON.parse(recorded[0]?.note ?? "") as ReviewDecision).toEqual(decision);
  });

  test("lockfile_changed still sees a lockfile the counts leave out", async () => {
    const f = await fixture();
    const { taskKey } = await gatedTask(f);
    const task = await f.store.getTask(f.projectId, taskKey);
    const attempts = await f.store.listAttempts(f.projectId, taskKey);

    const decision = await f.run(
      decideReview({
        task,
        attempts,
        root: f.root,
        gate: { ...GATE, always_when: { lockfile_changed: true } },
      }),
    );
    expect(decision).toEqual({
      review: true,
      rule: "always_when.lockfile_changed",
      reason: "lockfile changed bun.lock",
      diff_lines: 10,
      touched_note_paths: ["packages/ui/button.tsx"],
    });
  });

  test("uses the newest attempt's base commit and HEAD by default", async () => {
    const f = await fixture();
    const { taskKey, base, head } = await gatedTask(f);
    const task = await f.store.getTask(f.projectId, taskKey);
    const attempts = await f.store.listAttempts(f.projectId, taskKey);
    expect(attempts.at(-1)?.base_commit).toBe(base);
    expect(git(f.root, ["rev-parse", "HEAD"])).toBe(head);

    const shifted = await f.run(
      decideReview({
        task,
        attempts,
        root: f.root,
        gate: { ...GATE, always_when: { diff_lines_over: 5 } },
        base: head,
      }),
    );
    expect(shifted).toEqual({
      review: false,
      rule: "default",
      reason: "default never",
      diff_lines: 0,
      touched_note_paths: [],
    });
  });

  test("a task without a recorded base commit needs --base", async () => {
    const f = await fixture();
    const task = await addTask(f);
    await startImpl(f, task.key);
    const attempts = await f.store.listAttempts(f.projectId, task.key);
    const failure = await f.run(decideReview({ task, attempts, root: f.root, gate: GATE })).then(
      () => null,
      (error: unknown) => error as Error,
    );
    expect(failure?.message).toContain("has no attempt with a base commit; pass --base");
  });

  test("no review_gate reviews without needing git", async () => {
    const f = await fixture();
    const task = await addTask(f);
    const decision = await f.run(decideReview({ task, attempts: [], root: f.root, gate: null }));
    expect(decision).toEqual({
      review: true,
      rule: "default",
      reason: "no review_gate in the policy",
      diff_lines: 0,
      touched_note_paths: [],
    });
  });
});
