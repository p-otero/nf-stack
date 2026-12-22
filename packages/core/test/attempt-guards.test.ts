import { afterEach, describe, expect, test } from "bun:test";
import { NfError } from "../src/index.ts";
import {
  addTask,
  cleanupAll,
  fixture,
  type Fixture,
  implementedAndReviewed,
  passAll,
  reviewed,
  startImpl,
} from "./helpers.ts";

afterEach(cleanupAll);

async function rejects(fn: () => Promise<unknown>, code: string, match?: RegExp): Promise<NfError> {
  try {
    await fn();
  } catch (err) {
    expect(err).toBeInstanceOf(NfError);
    expect((err as NfError).code).toBe(code);
    if (match) expect((err as NfError).message).toMatch(match);
    return err as NfError;
  }
  throw new Error(`expected NfError(${code}), nothing thrown`);
}

async function decide(f: Fixture, taskKey: string, review: boolean, head?: string): Promise<void> {
  const task = await f.store.getTask(f.projectId, taskKey);
  const decision = {
    review,
    rule: "default",
    reason: review ? "default always" : "default never",
    diff_lines: 0,
    touched_note_paths: [],
    ...(head === undefined ? {} : { head }),
  };
  await f.store.event(task.id, "review_decision", "coordinator", {
    note: JSON.stringify(decision),
  });
}

const HEAD = "a".repeat(40);
const NEWER = "b".repeat(40);

const startIntegration = (f: Fixture, taskKey: string) =>
  startImpl(f, taskKey, { kind: "integration", branch: "main" });

/** A succeeded implementation, or repair, that recorded `commit`. */
async function implemented(
  f: Fixture,
  taskKey: string,
  commit: string | null,
  repairOf?: string,
): Promise<string> {
  const attempt = await startImpl(f, taskKey, { repairOf });
  if (commit !== null)
    await f.store.updateAttempt(f.projectId, attempt.key, { addCommits: [commit] });
  await f.store.finishAttempt(f.projectId, attempt.key, { status: "succeeded" });
  return attempt.key;
}

async function closeDone(f: Fixture, taskKey: string): Promise<void> {
  await passAll(f, taskKey);
  await f.store.setStatus(f.projectId, taskKey, "working");
  await f.store.setStatus(f.projectId, taskKey, "review");
  await f.store.acceptTask(f.projectId, taskKey);
}

describe("integration requires review", () => {
  test("without a succeeded review or a skipping decision the integration is refused", async () => {
    const f = await fixture();
    const t = await addTask(f);
    await rejects(
      () => startImpl(f, t.key, { kind: "integration", branch: "main" }),
      "review_required",
      /no succeeded review attempt/,
    );
    await decide(f, t.key, true);
    await rejects(
      () => startImpl(f, t.key, { kind: "integration", branch: "main" }),
      "review_required",
    );
    await startImpl(f, t.key);
  });

  test("an accepted review of the current head lets the integration start", async () => {
    const f = await fixture();
    const t = await addTask(f);
    await implementedAndReviewed(f, t.key);
    const attempt = await startImpl(f, t.key, { kind: "integration", branch: "main" });
    expect(attempt.kind).toBe("integration");
    expect(attempt.branch).toBe("main");
  });

  test("a review_decision with review=false lets it start; a later one with review=true refuses", async () => {
    const f = await fixture();
    const t = await addTask(f);
    await decide(f, t.key, false);
    const attempt = await startImpl(f, t.key, { kind: "integration", branch: "main" });
    await f.store.finishAttempt(f.projectId, attempt.key, { status: "succeeded" });
    await decide(f, t.key, true);
    await rejects(
      () => startImpl(f, t.key, { kind: "integration", branch: "main" }),
      "review_required",
      /review it first/,
    );
  });

  test("a skip stops counting once a later attempt starts, until review decide runs again", async () => {
    const f = await fixture();
    const t = await addTask(f);
    const first = await implemented(f, t.key, HEAD);
    await decide(f, t.key, false, HEAD);
    const repair = await implemented(f, t.key, NEWER, first);
    await rejects(
      () => startIntegration(f, t.key),
      "review_required",
      new RegExp(`${repair} started.*run 'nf review decide ${t.key}' again`),
    );
    await decide(f, t.key, false, NEWER);
    expect((await startIntegration(f, t.key)).kind).toBe("integration");
  });

  test("a skip stops counting once the attempt records another commit", async () => {
    const f = await fixture();
    const t = await addTask(f);
    const first = await implemented(f, t.key, HEAD);
    await decide(f, t.key, false, HEAD);
    await f.store.updateAttempt(f.projectId, first, { addCommits: [NEWER] });
    await rejects(
      () => startIntegration(f, t.key),
      "review_required",
      new RegExp(`${first} recorded a commit.*run 'nf review decide ${t.key}' again`),
    );
  });

  test("a skip stops counting when another commit is recorded before the decided one", async () => {
    for (const updates of [[[NEWER, HEAD]], [[NEWER], [HEAD]]]) {
      const f = await fixture();
      const t = await addTask(f);
      const first = await implemented(f, t.key, null);
      await decide(f, t.key, false, HEAD);
      for (const addCommits of updates)
        await f.store.updateAttempt(f.projectId, first, { addCommits });
      await rejects(
        () => startIntegration(f, t.key),
        "review_required",
        new RegExp(`${first} recorded a commit.*run 'nf review decide ${t.key}' again`),
      );
    }
  });

  test("a commit recorded before the decision does not void the skip", async () => {
    const f = await fixture();
    const t = await addTask(f);
    const first = await implemented(f, t.key, NEWER);
    await decide(f, t.key, false, HEAD);
    await f.store.updateAttempt(f.projectId, first, { addCommits: [HEAD], branch: "feature/one" });
    expect((await startIntegration(f, t.key)).kind).toBe("integration");
  });

  test("bookkeeping that leaves the covered commit as it was keeps the skip", async () => {
    const f = await fixture();
    const t = await addTask(f);
    const first = await implemented(f, t.key, null);
    await decide(f, t.key, false, HEAD);
    await f.store.updateAttempt(f.projectId, first, {
      addCommits: [HEAD.slice(0, 8)],
      thread_id: "thread-1",
      branch: "feature/one",
    });
    const research = await startImpl(f, t.key, { kind: "research" });
    await f.store.finishAttempt(f.projectId, research.key, { status: "succeeded" });
    const failed = await startIntegration(f, t.key);
    await f.store.updateAttempt(f.projectId, failed.key, { addCommits: [NEWER] });
    await f.store.finishAttempt(f.projectId, failed.key, { status: "failed" });
    expect((await startIntegration(f, t.key)).kind).toBe("integration");
  });

  test("an accepted review does not open the integration after a repair", async () => {
    const f = await fixture();
    const t = await addTask(f);
    const first = await implemented(f, t.key, HEAD);
    await reviewed(f, t.key);
    const repair = await implemented(f, t.key, NEWER, first);
    await rejects(
      () => startIntegration(f, t.key),
      "review_required",
      new RegExp(`reviewed ${HEAD}, but ${repair} is at ${NEWER}; review it again`),
    );
  });

  test("a malformed review_decision note never counts as a skipping decision", async () => {
    const f = await fixture();
    const t = await addTask(f);
    const task = await f.store.getTask(f.projectId, t.key);
    await f.store.event(task.id, "review_decision", "coordinator", { note: "not json" });
    await rejects(
      () => startImpl(f, t.key, { kind: "integration", branch: "main" }),
      "review_required",
    );
  });
});

describe("explicit dependencies must be done", () => {
  test("parent edges never block an attempt", async () => {
    const f = await fixture();
    const parent = await addTask(f);
    const child = await addTask(f, { title: "Child", parent: parent.key });
    expect((await f.store.getTask(f.projectId, child.key)).dependencies).toEqual([
      { key: parent.key, kind: "parent" },
    ]);
    await startImpl(f, child.key);
  });

  test("a parent edge and a needs edge added together keep their kinds; only needs blocks", async () => {
    const f = await fixture();
    const app = await addTask(f, { title: "App" });
    const dependency = await addTask(f, { title: "Dependency" });
    const child = await addTask(f, {
      title: "Child",
      dependsOn: [dependency.key],
      parent: app.key,
    });
    expect((await f.store.getTask(f.projectId, child.key)).dependencies).toEqual([
      { key: app.key, kind: "parent" },
      { key: dependency.key, kind: "needs" },
    ]);
    await rejects(
      () => startImpl(f, child.key),
      "dependency_not_done",
      new RegExp(`${child.key} waits on ${dependency.key} \\(todo\\)`),
    );
    await closeDone(f, dependency.key);
    const attempt = await startImpl(f, child.key);
    expect(attempt.task_id).toBe(child.id);
  });

  test("succeeded integration satisfies a needs edge only for the target branch", async () => {
    const f = await fixture();
    const dependency = await addTask(f);
    const dependent = await addTask(f, { title: "Dependent", dependsOn: [dependency.key] });
    await implementedAndReviewed(f, dependency.key);
    const integrated = await startImpl(f, dependency.key, {
      kind: "integration",
      branch: "release",
    });
    await f.store.finishAttempt(f.projectId, integrated.key, { status: "succeeded" });
    await rejects(
      () => startImpl(f, dependent.key, { kind: "implementation", branch: "main" }),
      "dependency_not_done",
    );
    await startImpl(f, dependent.key, { kind: "implementation", branch: "release" });
  });

  test("without a target branch, a succeeded integration on any branch satisfies needs", async () => {
    const f = await fixture();
    const dependency = await addTask(f);
    const dependent = await addTask(f, { title: "Dependent", dependsOn: [dependency.key] });
    await implementedAndReviewed(f, dependency.key);
    const integrated = await startImpl(f, dependency.key, {
      kind: "integration",
      branch: "release",
    });
    await f.store.finishAttempt(f.projectId, integrated.key, { status: "succeeded" });
    await startImpl(f, dependent.key);
  });
  test("an attempt is refused while a depends_on task is not done and names it", async () => {
    const f = await fixture();
    const base = await addTask(f);
    const blocked = await addTask(f, { title: "Blocked", dependsOn: [base.key] });
    for (const kind of ["implementation", "research", "review"]) {
      await rejects(
        () => startImpl(f, blocked.key, { kind }),
        "dependency_not_done",
        new RegExp(`${blocked.key} waits on ${base.key} \\(todo\\)`),
      );
    }
    await closeDone(f, base.key);
    const attempt = await startImpl(f, blocked.key);
    expect(attempt.task_id).toBe(blocked.id);
  });

  test("a cancelled dependency also refuses the start", async () => {
    const f = await fixture();
    const cancelled = await addTask(f, { title: "Cancelled" });
    const blocked = await addTask(f, { title: "Blocked", dependsOn: [cancelled.key] });
    await f.store.setStatus(f.projectId, cancelled.key, "cancelled");
    await rejects(() => startImpl(f, blocked.key), "dependency_not_done", /\(cancelled\)/);
  });

  test("tasks without depends_on are never refused, and only their own dependencies count", async () => {
    const f = await fixture();
    const parent = await addTask(f, { title: "Parent" });
    const child = await addTask(f, { title: "Child", dependsOn: [parent.key] });
    expect((await f.store.getTask(f.projectId, parent.key)).depends_on).toEqual([]);
    await startImpl(f, parent.key);
    await startImpl(f, parent.key, { kind: "review" });
    await startImpl(f, parent.key, { kind: "research" });
    expect((await f.store.getTask(f.projectId, child.key)).depends_on).toEqual([parent.key]);
  });
});

describe("overriding the review and dependency guards", () => {
  test("--override --reason bypasses both and records each bypass", async () => {
    const f = await fixture();
    const base = await addTask(f);
    const blocked = await addTask(f, { title: "Blocked", dependsOn: [base.key] });
    const attempt = await startImpl(f, blocked.key, {
      kind: "integration",
      branch: "main",
      override: true,
      reason: "integration after the review reports in",
    });
    expect(attempt.kind).toBe("integration");
    const notes = (await f.store.listEvents(f.projectId, blocked.key))
      .filter((event) => event.kind === "override")
      .map((event) => event.note);
    expect(notes).toEqual([
      "review_required: integration after the review reports in",
      "dependency_not_done: integration after the review reports in",
    ]);
  });

  test("--override without a reason reports what it would bypass and records nothing", async () => {
    const f = await fixture();
    const base = await addTask(f);
    const blocked = await addTask(f, { title: "Blocked", dependsOn: [base.key] });
    await rejects(
      () =>
        startImpl(f, blocked.key, {
          kind: "integration",
          branch: "main",
          override: true,
          reason: null,
        }),
      "override_reason_required",
      /review_required, dependency_not_done/,
    );
    expect(await f.store.listAttempts(f.projectId, blocked.key)).toEqual([]);
    expect(
      (await f.store.listEvents(f.projectId, blocked.key)).filter(
        (event) => event.kind === "override",
      ),
    ).toEqual([]);
  });
});
