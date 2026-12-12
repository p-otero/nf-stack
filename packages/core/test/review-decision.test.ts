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
    const { taskKey, base, head } = await gatedTask(f);
    const task = await f.store.getTask(f.projectId, taskKey);
    const attempts = await f.store.listAttempts(f.projectId, taskKey);

    const decision = await f.run(decideReview({ task, attempts, root: f.root, gate: GATE }));
    expect(decision).toEqual({
      review: false,
      rule: "default",
      reason: "default never",
      diff_lines: 10,
      touched_note_paths: ["packages/ui/button.tsx"],
      base,
      head,
      module_collisions: [],
    });

    const events = await f.store.listEvents(f.projectId, taskKey);
    const recorded = events.filter((event) => event.kind === REVIEW_DECISION_EVENT);
    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.actor_role).toBe("coordinator");
    expect(JSON.parse(recorded[0]?.note ?? "") as ReviewDecision).toEqual(decision);
  });

  test("lockfile_changed still sees a lockfile the counts leave out", async () => {
    const f = await fixture();
    const { taskKey, base, head } = await gatedTask(f);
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
      base,
      head,
      module_collisions: [],
    });
  });

  test("a lockfile the change creates only forces a review with created_too", async () => {
    const f = await fixture();
    git(f.root, ["init", "-q", "-b", "main"]);
    const base = commit(f.root, { "src/app.ts": "base\n" }, "base");
    const task = await addTask(f, { title: "Scaffolded app" });
    await startImpl(f, task.key, { baseCommit: base });
    git(f.root, ["checkout", "-q", "-b", "feature/scaffold"]);
    commit(f.root, { "src/app.ts": numbered(3), "bun.lock": "lock-v1\n" }, "scaffold");
    const attempts = await f.store.listAttempts(f.projectId, task.key);

    const existing = await f.run(
      decideReview({
        task,
        attempts,
        root: f.root,
        gate: { ...GATE, always_when: { lockfile_changed: true } },
      }),
    );
    expect(existing.review).toBe(false);
    expect(existing.rule).toBe("default");

    const createdToo = await f.run(
      decideReview({
        task,
        attempts,
        root: f.root,
        gate: { ...GATE, always_when: { lockfile_changed: "created_too" } },
      }),
    );
    expect(createdToo).toMatchObject({
      review: true,
      rule: "always_when.lockfile_changed",
      reason: "lockfile created bun.lock",
    });
  });

  test("manifest_changed tells registry installs from hand-made package.json edits", async () => {
    const f = await fixture();
    git(f.root, ["init", "-q", "-b", "main"]);
    const base = commit(
      f.root,
      {
        "src/app.ts": "base\n",
        "packages/app/package.json": '{"name":"app","dependencies":{"effect":"4.1.2"}}\n',
        "bun.lock": "lock-v1\n",
      },
      "base",
    );
    const task = await addTask(f, { title: "Dependency bump" });
    await startImpl(f, task.key, { baseCommit: base });
    git(f.root, ["checkout", "-q", "-b", "feature/bump"]);
    const bumped = commit(
      f.root,
      {
        "src/app.ts": "changed\n",
        "packages/app/package.json":
          '{"name":"app","dependencies":{"effect":"4.1.3","@nf/contracts":"^0.4.0"}}\n',
        "bun.lock": "lock-v2\n",
      },
      "bump",
    );
    const attempts = await f.store.listAttempts(f.projectId, task.key);
    const gate: ReviewGate = {
      default: "never",
      always_when: { manifest_changed: "non_registry" },
    };

    const registryOnly = await f.run(decideReview({ task, attempts, root: f.root, gate }));
    expect(registryOnly).toMatchObject({
      review: false,
      rule: "default",
      base,
      head: bumped,
    });

    const handMade = commit(
      f.root,
      {
        "packages/app/package.json":
          '{"name":"app","dependencies":{"effect":"4.1.3","@nf/contracts":"^0.4.0","lib":"git+https://github.com/acme/lib.git#v1"},"scripts":{"test":"bun test"}}\n',
      },
      "hand made",
    );
    const forced = await f.run(decideReview({ task, attempts, root: f.root, gate }));
    expect(forced).toMatchObject({
      review: true,
      rule: "always_when.manifest_changed",
      base,
      head: handMade,
    });
    expect(forced.reason).toBe(
      "package.json changed beyond registry dependencies: packages/app/package.json (dependencies, scripts)",
    );
  });

  test("reports module collisions at head and forces a review when configured", async () => {
    const f = await fixture();
    git(f.root, ["init", "-q", "-b", "main"]);
    const base = commit(
      f.root,
      {
        "src/app.ts": "base\n",
        "src/helper.ts": "helper\n",
        "src/deep/a.ts": "deep\n",
        "src/deep/a.tsx": "deep tsx\n",
      },
      "base",
    );
    const task = await addTask(f, { title: "Side by side files" });
    await startImpl(f, task.key, { baseCommit: base });
    git(f.root, ["checkout", "-q", "-b", "feature/collide"]);
    commit(
      f.root,
      {
        "src/app.ts": numbered(3),
        "src/members.ts": "members\n",
        "src/members.tsx": "members tsx\n",
        "src/helper/index.ts": "helper index\n",
      },
      "collide",
    );
    const attempts = await f.store.listAttempts(f.projectId, task.key);
    const collisions = [
      { module: "src/helper", paths: ["src/helper.ts", "src/helper/index.ts"] },
      { module: "src/members", paths: ["src/members.ts", "src/members.tsx"] },
    ];

    const reported = await f.run(decideReview({ task, attempts, root: f.root, gate: GATE }));
    expect(reported.review).toBe(false);
    expect(reported.module_collisions).toEqual(collisions);
    const events = await f.store.listEvents(f.projectId, task.key);
    const recorded = events.find((event) => event.kind === REVIEW_DECISION_EVENT);
    expect(JSON.parse(recorded?.note ?? "")).toMatchObject({ module_collisions: collisions });

    const forced = await f.run(
      decideReview({
        task,
        attempts,
        root: f.root,
        gate: { ...GATE, always_when: { module_collision: true } },
      }),
    );
    expect(forced).toMatchObject({
      review: true,
      rule: "always_when.module_collision",
      reason: "module collision src/helper, src/members",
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
      base: head,
      head,
      module_collisions: [],
    });
  });

  test("the default range ignores later review and integration attempts", async () => {
    const f = await fixture();
    git(f.root, ["init", "-q", "-b", "main"]);
    const projectBase = commit(f.root, BASE_FILES, "base");
    const task = await addTask(f, { title: "Gated change" });
    const impl = await startImpl(f, task.key, { baseCommit: projectBase });
    await f.store.finishAttempt(f.projectId, impl.key, { status: "succeeded", outcome: "ok" });
    git(f.root, ["checkout", "-q", "-b", "feature/gated"]);
    const implHead = commit(f.root, HEAD_FILES, "gated change");
    await f.store.updateAttempt(f.projectId, impl.key, {
      branch: "feature/gated",
      addCommits: [implHead],
    });
    const review = await startImpl(f, task.key, { kind: "review", baseCommit: implHead });
    await f.store.finishAttempt(f.projectId, review.key, { status: "succeeded" });
    await startImpl(f, task.key, {
      kind: "integration",
      baseCommit: implHead,
      branch: "main",
    });
    const attempts = await f.store.listAttempts(f.projectId, task.key);

    const decision = await f.run(
      decideReview({
        task,
        attempts,
        root: f.root,
        gate: { ...GATE, always_when: { diff_lines_over: 5 } },
      }),
    );
    expect(decision.base).toBe(projectBase);
    expect(decision.head).toBe(implHead);
    expect(decision.diff_lines).toBe(10);
  });

  test("a failed later attempt leaves the default base on the newest succeeded one", async () => {
    const f = await fixture();
    git(f.root, ["init", "-q", "-b", "main"]);
    const base = commit(f.root, BASE_FILES, "base");
    const task = await addTask(f, { title: "Gated change" });
    const first = await startImpl(f, task.key, { baseCommit: base });
    await f.store.finishAttempt(f.projectId, first.key, { status: "succeeded", outcome: "ok" });
    const firstHead = commit(f.root, HEAD_FILES, "gated change");
    await f.store.updateAttempt(f.projectId, first.key, { addCommits: [firstHead] });
    const later = commit(f.root, { "docs/later.md": "later\n" }, "later");
    const failed = await startImpl(f, task.key, { baseCommit: later });
    await f.store.finishAttempt(f.projectId, failed.key, { status: "failed", outcome: "no" });
    const attempts = await f.store.listAttempts(f.projectId, task.key);

    const decision = await f.run(decideReview({ task, attempts, root: f.root, gate: GATE }));
    expect(decision.base).toBe(base);
    expect(decision.head).toBe(firstHead);
  });

  test("a succeeded repair sets the default base and head", async () => {
    const f = await fixture();
    git(f.root, ["init", "-q", "-b", "main"]);
    const base = commit(f.root, BASE_FILES, "base");
    const task = await addTask(f, { title: "Repaired change" });
    const failed = await startImpl(f, task.key, { baseCommit: base });
    await f.store.finishAttempt(f.projectId, failed.key, { status: "failed", outcome: "no" });
    const repairBase = commit(f.root, { "docs/start.md": "start\n" }, "repair start");
    const repair = await startImpl(f, task.key, { baseCommit: repairBase, repairOf: failed.key });
    await f.store.finishAttempt(f.projectId, repair.key, {
      status: "succeeded",
      outcome: "ok",
    });
    const repairHead = commit(f.root, { "src/app.ts": numbered(4) }, "repair");
    await f.store.updateAttempt(f.projectId, repair.key, { addCommits: [repairHead] });
    const attempts = await f.store.listAttempts(f.projectId, task.key);

    const decision = await f.run(decideReview({ task, attempts, root: f.root, gate: GATE }));
    expect(decision.base).toBe(repairBase);
    expect(decision.head).toBe(repairHead);
  });

  test("a reuse repair without its own base takes the range it continues", async () => {
    const f = await fixture();
    git(f.root, ["init", "-q", "-b", "main"]);
    const base = commit(f.root, BASE_FILES, "base");
    const task = await addTask(f, { title: "Reused repair" });
    const first = await startImpl(f, task.key, { baseCommit: base });
    await f.store.updateAttempt(f.projectId, first.key, { thread_id: "thread-first" });
    await f.store.finishAttempt(f.projectId, first.key, { status: "failed", outcome: "no" });
    git(f.root, ["checkout", "-q", "-b", "feature/first"]);
    const firstHead = commit(f.root, HEAD_FILES, "first change");
    await f.store.updateAttempt(f.projectId, first.key, { addCommits: [firstHead] });
    const repair = await startImpl(f, task.key, {
      contextMode: "reuse",
      sourceThread: "thread-first",
      repairOf: first.key,
      reason: "continue the failed thread",
    });
    await f.store.finishAttempt(f.projectId, repair.key, { status: "succeeded", outcome: "ok" });
    git(f.root, ["checkout", "-q", "-b", "feature/reuse"]);
    const reuseHead = commit(f.root, { "src/app.ts": numbered(3) }, "reused repair");
    await f.store.updateAttempt(f.projectId, repair.key, { addCommits: [reuseHead] });
    git(f.root, ["checkout", "-q", "main"]);
    const attempts = await f.store.listAttempts(f.projectId, task.key);

    const decided = await f.run(decideReview({ task, attempts, root: f.root, gate: GATE }));
    const explicit = await f.run(
      decideReview({ task, attempts, root: f.root, gate: GATE, base, head: reuseHead }),
    );
    expect(decided).toEqual(explicit);
    expect(decided).toMatchObject({ base, head: reuseHead });
  });

  test("a reuse attempt without commits uses the head it continues", async () => {
    const f = await fixture();
    git(f.root, ["init", "-q", "-b", "main"]);
    const base = commit(f.root, BASE_FILES, "base");
    const task = await addTask(f, { title: "Reused thread" });
    const first = await startImpl(f, task.key, { baseCommit: base });
    await f.store.updateAttempt(f.projectId, first.key, {
      thread_id: "thread-first",
      branch: "feature/first",
    });
    await f.store.finishAttempt(f.projectId, first.key, { status: "succeeded", outcome: "ok" });
    git(f.root, ["checkout", "-q", "-b", "feature/first"]);
    const firstHead = commit(f.root, HEAD_FILES, "first change");
    await f.store.updateAttempt(f.projectId, first.key, { addCommits: [firstHead] });
    const reuse = await startImpl(f, task.key, {
      contextMode: "reuse",
      sourceThread: "thread-first",
      reason: "continue in the same thread",
    });
    await f.store.finishAttempt(f.projectId, reuse.key, { status: "succeeded", outcome: "ok" });
    const attempts = await f.store.listAttempts(f.projectId, task.key);

    const decision = await f.run(decideReview({ task, attempts, root: f.root, gate: GATE }));
    expect(decision).toMatchObject({ base, head: firstHead, diff_lines: 10 });
  });

  test("a reuse attempt with nothing recorded asks for --head instead of the checkout", async () => {
    const f = await fixture();
    git(f.root, ["init", "-q", "-b", "main"]);
    const base = commit(f.root, BASE_FILES, "base");
    const task = await addTask(f, { title: "Reused thread" });
    const first = await startImpl(f, task.key, { baseCommit: base });
    await f.store.updateAttempt(f.projectId, first.key, { thread_id: "thread-first" });
    await f.store.finishAttempt(f.projectId, first.key, { status: "succeeded", outcome: "ok" });
    const reuse = await startImpl(f, task.key, {
      contextMode: "reuse",
      sourceThread: "thread-first",
      reason: "continue in the same thread",
    });
    await f.store.finishAttempt(f.projectId, reuse.key, { status: "succeeded", outcome: "ok" });
    const attempts = await f.store.listAttempts(f.projectId, task.key);

    const failure = await f.run(decideReview({ task, attempts, root: f.root, gate: GATE })).then(
      () => null,
      (error: unknown) => error as Error,
    );
    expect(failure?.message).toContain(reuse.key);
    expect(failure?.message).toContain("pass --head");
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
      base: null,
      head: null,
      module_collisions: [],
    });
  });
});
