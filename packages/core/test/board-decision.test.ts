import { afterEach, describe, expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import {
  COORDINATOR_NOTICE_STATE,
  NfError,
  TaskStore,
  acceptTaskOnBoard,
  registerCoordinatorThread,
  rejectReviewOnBoard,
} from "../src/index.ts";
import type { Task } from "../src/index.ts";
import type { Fixture } from "./helpers.ts";
import { addTask, cleanupAll, fixture, passAll, rejection, startImpl } from "./helpers.ts";

afterEach(cleanupAll);

const register = (f: Fixture, thread: string) =>
  f.run(registerCoordinatorThread(f.projectId, thread));

const registeredAt = (f: Fixture, thread: string, at: string) =>
  f.sql(
    "UPDATE coordinator_threads SET created_at = ? WHERE project_id = ? AND thread_id = ?",
    at,
    f.projectId,
    thread,
  );

/** A task whose implementation attempt succeeded: review, with every acceptance item passing. */
async function reviewedTask(f: Fixture, coordinatorThread: string | null = null): Promise<Task> {
  const task = await addTask(f);
  const attempt = await startImpl(f, task.key);
  if (coordinatorThread !== null) {
    await f.sql(
      "UPDATE attempts SET coordinator_thread_id = ? WHERE id = ?",
      coordinatorThread,
      attempt.id,
    );
  }
  await passAll(f, task.key);
  await f.store.finishAttempt(f.projectId, attempt.key, { status: "succeeded" });
  return task;
}

/** The `task_events` row the latest decision wrote. */
async function lastEventId(f: Fixture, taskKey: string): Promise<string> {
  const id = (await f.store.listEvents(f.projectId, taskKey)).at(-1)?.id;
  if (id === undefined) throw new Error("the task has no events");
  return id;
}

describe("board decision notice text", () => {
  test("an approval without a comment", async () => {
    const f = await fixture();
    await register(f, "thread-meta");
    const task = await reviewedTask(f);

    const { task: done, notice } = await f.run(acceptTaskOnBoard(f.projectId, task.key));
    expect(done.status).toBe("done");
    expect(notice.text).toBe(`${task.key} approved on the board.`);
    expect(notice.state).toBe(COORDINATOR_NOTICE_STATE.PENDING);
    expect(notice.task_event_id).toBe(await lastEventId(f, task.key));
  });

  test("an approval with a comment", async () => {
    const f = await fixture();
    await register(f, "thread-meta");
    const task = await reviewedTask(f);

    const { notice } = await f.run(
      acceptTaskOnBoard(f.projectId, task.key, { reason: "the mockup settles it" }),
    );
    expect(notice.text).toBe(`${task.key} approved on the board: the mockup settles it`);
    const events = await f.store.listEvents(f.projectId, task.key);
    expect(events.at(-1)).toMatchObject({
      kind: "accept",
      actor_role: "user",
      note: "the mockup settles it",
    });
    expect(notice.task_event_id).toBe(await lastEventId(f, task.key));
  });

  test("a rejection with its comment", async () => {
    const f = await fixture();
    await register(f, "thread-meta");
    const task = await reviewedTask(f);

    const { task: rejected, notice } = await f.run(
      rejectReviewOnBoard(f.projectId, task.key, "the empty state still flickers"),
    );
    expect(rejected.status).toBe("working");
    expect(notice.text).toBe(`${task.key} rejected on the board: the empty state still flickers`);
    expect(notice.state).toBe(COORDINATOR_NOTICE_STATE.PENDING);
    const events = await f.store.listEvents(f.projectId, task.key);
    expect(events.at(-1)).toMatchObject({
      kind: "review_rejected",
      actor_role: "user",
      note: "the empty state still flickers",
    });
    expect(notice.task_event_id).toBe(await lastEventId(f, task.key));
  });
});

describe("board decision notice recipient", () => {
  test("the latest attempt's coordinator, while the project still registers it", async () => {
    const f = await fixture();
    await register(f, "thread-meta");
    await register(f, "thread-newer");
    await registeredAt(f, "thread-meta", "2026-01-01T00:00:00.000Z");
    await registeredAt(f, "thread-newer", "2026-01-02T00:00:00.000Z");
    const task = await reviewedTask(f, "thread-meta");

    const { notice } = await f.run(acceptTaskOnBoard(f.projectId, task.key));
    expect(notice.thread_id).toBe("thread-meta");
    expect(notice.state).toBe(COORDINATOR_NOTICE_STATE.PENDING);
  });

  test("the newest registered thread when the attempt's coordinator is not registered", async () => {
    const f = await fixture();
    await register(f, "thread-old");
    await register(f, "thread-new");
    await registeredAt(f, "thread-old", "2026-01-01T00:00:00.000Z");
    await registeredAt(f, "thread-new", "2026-01-02T00:00:00.000Z");
    const task = await reviewedTask(f, "thread-gone");

    const { notice } = await f.run(rejectReviewOnBoard(f.projectId, task.key, "please retry"));
    expect(notice.thread_id).toBe("thread-new");
    expect(notice.state).toBe(COORDINATOR_NOTICE_STATE.PENDING);
  });

  test("the legacy project coordinator when no thread is registered", async () => {
    const f = await fixture();
    await f.sql(
      "UPDATE projects SET coordinator_thread_id = ? WHERE id = ?",
      "thread-legacy",
      f.projectId,
    );
    const task = await reviewedTask(f);

    const { notice } = await f.run(acceptTaskOnBoard(f.projectId, task.key));
    expect(notice.thread_id).toBe("thread-legacy");
    expect(notice.state).toBe(COORDINATOR_NOTICE_STATE.PENDING);
  });

  test("no coordinator stores the notice unsent as no_coordinator", async () => {
    const f = await fixture();
    const task = await reviewedTask(f);

    const { notice } = await f.run(acceptTaskOnBoard(f.projectId, task.key));
    expect(notice.thread_id).toBeNull();
    expect(notice.state).toBe(COORDINATOR_NOTICE_STATE.NO_COORDINATOR);
    expect(await f.store.listDrainableNotices()).toEqual([]);
  });
});

describe("board decision and its notice commit together", () => {
  test("a decision whose notice cannot be written is rolled back and leaves no notice", async () => {
    const f = await fixture();
    await register(f, "thread-meta");
    const task = await reviewedTask(f);
    await f.sql(`CREATE TRIGGER refuse_notice BEFORE INSERT ON coordinator_notices
      BEGIN SELECT RAISE(ABORT, 'no notices'); END`);

    await rejection(f.run(acceptTaskOnBoard(f.projectId, task.key)));
    expect((await f.store.getTask(f.projectId, task.key)).status).toBe("review");
    expect(
      (await f.store.listEvents(f.projectId, task.key)).filter((event) => event.kind === "accept"),
    ).toEqual([]);
    expect(await f.sql("SELECT COUNT(*) AS n FROM coordinator_notices")).toEqual([{ n: 0 }]);
  });

  test("an outer rollback leaves neither the decision nor its notice", async () => {
    const f = await fixture();
    await register(f, "thread-meta");
    const task = await reviewedTask(f);

    await rejection(
      f.run(
        Effect.gen(function* () {
          const store = yield* TaskStore;
          return yield* store.transaction(
            Effect.gen(function* () {
              yield* acceptTaskOnBoard(f.projectId, task.key);
              return yield* new NfError({ code: "test", message: "rollback" });
            }),
          );
        }),
      ),
    );
    expect((await f.store.getTask(f.projectId, task.key)).status).toBe("review");
    expect(await f.sql("SELECT COUNT(*) AS n FROM coordinator_notices")).toEqual([{ n: 0 }]);
  });
});
