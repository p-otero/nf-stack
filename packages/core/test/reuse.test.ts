import { afterEach, describe, expect, test } from "bun:test";
import { NfError } from "../src/index.ts";
import type { Fixture } from "./helpers.ts";
import { addTask, cleanupAll, fixture, rejection, startImpl } from "./helpers.ts";

afterEach(cleanupAll);

/** A finished implementation attempt that left a thread for the next attempt to continue. */
async function finishedThread(
  f: Fixture,
  taskKey: string,
  thread: string,
  over: { provider?: string; model?: string } = {},
): Promise<void> {
  const attempt = await startImpl(f, taskKey, over);
  await f.store.updateAttempt(f.projectId, attempt.key, { status: "active", thread_id: thread });
  await f.store.finishAttempt(f.projectId, attempt.key, {
    status: "succeeded",
    outcome: "paused",
  });
}

async function expectRefused(
  f: Fixture,
  taskKey: string,
  started: Promise<unknown>,
  reason: string,
  attemptsAfter: number,
): Promise<NfError> {
  const error = await rejection(started);
  expect(error).toBeInstanceOf(NfError);
  const refusal = error as NfError;
  expect(refusal.code).toBe("reuse_refused");
  expect(refusal.message).toContain(reason);
  expect(await f.store.listAttempts(f.projectId, taskKey)).toHaveLength(attemptsAfter);
  const events = await f.store.listEvents(f.projectId, taskKey);
  expect(events.at(-1)?.kind).toBe("reuse_refused");
  expect(events.at(-1)?.note).toContain(reason);
  return refusal;
}

describe("reusing a thread for the same task", () => {
  test("A2 continues A1's thread after the mockup approval, and both stay traceable", async () => {
    const f = await fixture();
    const task = await addTask(f, { title: "Mockup follow-up" });
    const a1 = await startImpl(f, task.key, { provider: "pi", model: "gpt-x" });
    await f.store.updateAttempt(f.projectId, a1.key, {
      status: "active",
      thread_id: "thread-mockup",
      thread_link: "t3://thread-mockup",
    });
    await f.store.finishAttempt(f.projectId, a1.key, {
      status: "failed",
      outcome: "mockup awaiting approval",
      failure_class: "decision_needed",
    });
    await f.store.setStatus(f.projectId, task.key, "blocked", { reason: "mockup approval" });
    await f.store.setStatus(f.projectId, task.key, "todo", { reason: "mockup approved" });

    const a2 = await startImpl(f, task.key, {
      provider: "pi",
      model: "gpt-x",
      contextMode: "reuse",
      mechanism: "thread_send_reuse",
      sourceThread: "thread-mockup",
      reason: "continue after mockup approval",
    });

    expect(a2).toMatchObject({
      key: "T-001-A2",
      context_mode: "reuse",
      thread_id: "thread-mockup",
      thread_link: "t3://thread-mockup",
      source_thread_id: "thread-mockup",
    });
    const attempts = await f.store.listAttempts(f.projectId, task.key);
    expect(attempts.map((attempt) => [attempt.key, attempt.thread_id])).toEqual([
      ["T-001-A1", "thread-mockup"],
      ["T-001-A2", "thread-mockup"],
    ]);
    const events = await f.store.listEvents(f.projectId, task.key);
    expect(events.filter((event) => event.kind === "reuse_refused")).toEqual([]);
    expect(events.find((event) => event.note === "T-001-A2 reuse T-001-A1")).toMatchObject({
      kind: "attempt_started",
    });
  });

  test("a review never reuses a thread, even when the previous attempt finished", async () => {
    const f = await fixture();
    const task = await addTask(f);
    await finishedThread(f, task.key, "thread-finished");

    await expectRefused(
      f,
      task.key,
      startImpl(f, task.key, {
        kind: "review",
        contextMode: "reuse",
        mechanism: "thread_send_reuse",
        sourceThread: "thread-finished",
      }),
      "an independent review always runs in a new thread",
      1,
    );
  });

  test("a policy may forbid another kind, and the refusal names it", async () => {
    const f = await fixture();
    const task = await addTask(f);
    await finishedThread(f, task.key, "thread-finished");

    await expectRefused(
      f,
      task.key,
      startImpl(f, task.key, {
        contextMode: "reuse",
        mechanism: "thread_send_reuse",
        sourceThread: "thread-finished",
        neverReuseFor: ["implementation"],
      }),
      "policy never_reuse_for lists implementation",
      1,
    );
  });

  test("an attempt that is still live keeps its thread", async () => {
    const f = await fixture();
    const task = await addTask(f);
    const a1 = await startImpl(f, task.key, { kind: "research" });
    await f.store.updateAttempt(f.projectId, a1.key, {
      status: "active",
      thread_id: "thread-live",
    });

    await expectRefused(
      f,
      task.key,
      startImpl(f, task.key, {
        kind: "research",
        contextMode: "reuse",
        mechanism: "thread_send_reuse",
        sourceThread: "thread-live",
      }),
      "T-001-A1 is still active",
      1,
    );
  });

  test("a thread of another task is not continued", async () => {
    const f = await fixture();
    const first = await addTask(f, { title: "First" });
    const second = await addTask(f, { title: "Second" });
    await finishedThread(f, first.key, "thread-first");

    await expectRefused(
      f,
      second.key,
      startImpl(f, second.key, {
        contextMode: "reuse",
        mechanism: "thread_send_reuse",
        sourceThread: "thread-first",
      }),
      `thread thread-first belongs to ${first.key}`,
      0,
    );
    expect(await f.store.listAttempts(f.projectId, first.key)).toHaveLength(1);
  });

  test("a thread recorded on no attempt is not continued", async () => {
    const f = await fixture();
    const task = await addTask(f);

    await expectRefused(
      f,
      task.key,
      startImpl(f, task.key, {
        contextMode: "reuse",
        mechanism: "thread_send_reuse",
        sourceThread: "thread-nowhere",
      }),
      "thread thread-nowhere is recorded on no attempt",
      0,
    );
  });

  test("reuse needs the source thread and the same provider and model", async () => {
    const f = await fixture();
    const task = await addTask(f);
    await finishedThread(f, task.key, "thread-finished", { provider: "pi", model: "gpt-x" });

    await expectRefused(
      f,
      task.key,
      startImpl(f, task.key, {
        provider: "pi",
        model: "gpt-x",
        contextMode: "reuse",
        mechanism: "thread_send_reuse",
      }),
      "reuse needs --source-thread",
      1,
    );
    await expectRefused(
      f,
      task.key,
      startImpl(f, task.key, {
        provider: "claudeAgent",
        model: "gpt-x",
        contextMode: "reuse",
        mechanism: "thread_send_reuse",
        sourceThread: "thread-finished",
      }),
      "reuse keeps the same provider and model",
      1,
    );
  });
});
