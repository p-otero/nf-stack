import { afterEach, describe, expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import {
  ACTOR_ROLE,
  COORDINATOR_NOTICE_STATE,
  NOTICE_ERROR_KIND,
  NfError,
  TaskStore,
} from "../src/index.ts";
import type { CoordinatorNotice } from "../src/index.ts";
import type { Fixture } from "./helpers.ts";
import { addTask, cleanupAll, fixture, openStore, rejection } from "./helpers.ts";

afterEach(cleanupAll);

interface Decision {
  taskId: string;
  taskKey: string;
  eventId: string;
}

/** A task whose review was rejected, with the id of the decision event's `task_events` row. */
async function rejectedTask(f: Fixture): Promise<Decision> {
  const task = await addTask(f);
  await f.store.event(task.id, "review_rejected", ACTOR_ROLE.USER, { note: "again" });
  const events = await f.store.listEvents(f.projectId, task.key);
  const eventId = events.at(-1)?.id;
  if (eventId === undefined) throw new Error("the rejected task has no event");
  return { taskId: task.id, taskKey: task.key, eventId };
}

function enqueue(
  f: Fixture,
  decision: Decision,
  options: { threadId?: string | null; text?: string } = {},
): Promise<CoordinatorNotice> {
  return f.store.enqueueNotice(f.projectId, decision.taskKey, {
    taskEventId: decision.eventId,
    threadId: options.threadId === undefined ? "thread-1" : options.threadId,
    text: options.text ?? `${decision.taskKey} rejected on the board: again`,
  });
}

async function only(f: Fixture): Promise<CoordinatorNotice> {
  const notices = await f.store.listLatestNotices(f.projectId);
  const notice = notices[0];
  if (notice === undefined) throw new Error("expected one notice");
  return notice;
}

describe("coordinator notices", () => {
  test("a decision event is queued as a pending notice with its text and recipient", async () => {
    const f = await fixture();
    const decision = await rejectedTask(f);
    const notice = await enqueue(f, decision);
    expect(notice).toMatchObject({
      project_id: f.projectId,
      task_id: decision.taskId,
      task_key: decision.taskKey,
      task_event_id: decision.eventId,
      thread_id: "thread-1",
      text: `${decision.taskKey} rejected on the board: again`,
      state: COORDINATOR_NOTICE_STATE.PENDING,
      error_kind: null,
      reason: null,
      delivery: null,
      t3_message_id: null,
      t3_run_id: null,
      tries: 0,
    });
    expect(notice.created_at).toBe(notice.updated_at);
  });

  test("without a coordinator the notice is stored unsent", async () => {
    const f = await fixture();
    const notice = await enqueue(f, await rejectedTask(f), { threadId: null });
    expect(notice.state).toBe(COORDINATOR_NOTICE_STATE.NO_COORDINATOR);
    expect(notice.thread_id).toBeNull();
    expect(await f.store.listDrainableNotices()).toEqual([]);
  });

  test("a second notice for the same decision event is refused", async () => {
    const f = await fixture();
    const decision = await rejectedTask(f);
    const first = await enqueue(f, decision);

    const refused = await rejection(enqueue(f, decision));
    expect(refused).toBeInstanceOf(NfError);
    expect((refused as NfError).code).toBe("conflict");
    expect(refused.message).toContain(decision.taskKey);
    expect(await f.sql("SELECT COUNT(*) AS n FROM coordinator_notices")).toEqual([{ n: 1 }]);

    const duplicate = await rejection(
      f.sql(
        `INSERT INTO coordinator_notices
          (id, project_id, task_id, task_event_id, text, state, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?)`,
        "duplicate",
        first.project_id,
        first.task_id,
        first.task_event_id,
        first.text,
        first.state,
        first.created_at,
        first.updated_at,
      ),
    );
    expect(duplicate.message).toContain("UNIQUE constraint failed");
  });

  test("a notice is refused for an event that is missing or belongs to another task", async () => {
    const f = await fixture();
    const decision = await rejectedTask(f);
    const other = await addTask(f);

    const foreign = await rejection(
      f.store.enqueueNotice(f.projectId, other.key, {
        taskEventId: decision.eventId,
        text: "text",
      }),
    );
    expect((foreign as NfError).code).toBe("invalid_value");
    expect(foreign.message).toContain("another task");

    const missing = await rejection(
      f.store.enqueueNotice(f.projectId, other.key, { taskEventId: "no-such-event", text: "text" }),
    );
    expect((missing as NfError).code).toBe("not_found");
    expect(await f.store.listLatestNotices(f.projectId)).toEqual([]);
  });

  test("exactly one of two racing claims wins", async () => {
    const f = await fixture();
    const notice = await enqueue(f, await rejectedTask(f));
    const otherProcess = await openStore(f.home);
    try {
      const claims = await Promise.all([
        f.store.claimNotice(notice.id),
        otherProcess.store.claimNotice(notice.id),
      ]);
      expect(claims.filter(Boolean)).toHaveLength(1);
    } finally {
      await otherProcess.close();
    }
    expect((await only(f)).state).toBe(COORDINATOR_NOTICE_STATE.SENDING);
    expect(await f.store.claimNotice(notice.id)).toBe(false);
  });

  test("a failed notice is claimed again, a sent one never is", async () => {
    const f = await fixture();
    const notice = await enqueue(f, await rejectedTask(f));
    expect(await f.store.claimNotice(notice.id)).toBe(true);

    const failed = await f.store.markNoticeResult(notice.id, {
      outcome: "failed",
      errorKind: "unreachable",
      reason: "connect ECONNREFUSED",
    });
    expect(failed).toMatchObject({
      state: COORDINATOR_NOTICE_STATE.FAILED,
      error_kind: "unreachable",
      reason: "connect ECONNREFUSED",
      tries: 1,
      delivery: null,
      t3_message_id: null,
      t3_run_id: null,
    });
    expect(await f.store.claimNotice(notice.id)).toBe(true);

    const sent = await f.store.markNoticeResult(notice.id, {
      outcome: "sent",
      delivery: "queued",
      messageId: "message-1",
      runId: "run-1",
    });
    expect(sent).toMatchObject({
      state: COORDINATOR_NOTICE_STATE.SENT,
      delivery: "queued",
      t3_message_id: "message-1",
      t3_run_id: "run-1",
      error_kind: null,
      reason: null,
      tries: 2,
    });
    expect(await f.store.claimNotice(notice.id)).toBe(false);
  });

  test("an unknown delivery or error kind is rejected", async () => {
    const f = await fixture();
    const notice = await enqueue(f, await rejectedTask(f));
    const delivery = await rejection(
      f.store.markNoticeResult(notice.id, {
        outcome: "sent",
        delivery: "later",
        messageId: "message-1",
        runId: null,
      }),
    );
    expect((delivery as NfError).code).toBe("invalid_value");
    const kind = await rejection(
      f.store.markNoticeResult(notice.id, {
        outcome: "failed",
        errorKind: "teapot",
        reason: null,
      }),
    );
    expect((kind as NfError).code).toBe("invalid_value");
    expect(await only(f)).toMatchObject({ state: COORDINATOR_NOTICE_STATE.PENDING, tries: 0 });
  });

  test("an expired notice is never claimed again, and a sent one never expires", async () => {
    const f = await fixture();
    const notice = await enqueue(f, await rejectedTask(f));
    const expired = await f.store.markNoticeExpired(notice.id);
    expect(expired.state).toBe(COORDINATOR_NOTICE_STATE.EXPIRED);
    expect(await f.store.claimNotice(notice.id)).toBe(false);
    expect(await f.store.listDrainableNotices()).toEqual([]);

    const sent = await enqueue(f, await rejectedTask(f));
    await f.store.claimNotice(sent.id);
    await f.store.markNoticeResult(sent.id, {
      outcome: "sent",
      delivery: "started",
      messageId: "message-1",
      runId: null,
    });
    expect((await f.store.markNoticeExpired(sent.id)).state).toBe(COORDINATOR_NOTICE_STATE.SENT);
  });

  test("the newest notice of each task is listed once, in task order", async () => {
    const f = await fixture();
    const first = await rejectedTask(f);
    const older = await enqueue(f, first);
    await f.store.event(first.taskId, "accept", ACTOR_ROLE.USER, { note: "again" });
    const decidedAgain = await f.store.listEvents(f.projectId, first.taskKey);
    const second = await enqueue(f, { ...first, eventId: decidedAgain.at(-1)?.id as string });
    const otherTask = await rejectedTask(f);
    const other = await enqueue(f, otherTask);

    const notices = await f.store.listLatestNotices(f.projectId);
    expect(notices.map((notice) => notice.id)).toEqual([second.id, other.id]);
    expect(notices.map((notice) => notice.task_key)).toEqual([first.taskKey, otherTask.taskKey]);
    expect(older.id).not.toBe(second.id);
  });

  test("the drain lists pending and failed notices oldest first", async () => {
    const f = await fixture();
    const pending = await enqueue(f, await rejectedTask(f));
    const failed = await enqueue(f, await rejectedTask(f));
    await f.store.claimNotice(failed.id);
    await f.store.markNoticeResult(failed.id, {
      outcome: "failed",
      errorKind: "server_not_running",
      reason: "no server",
    });
    const sent = await enqueue(f, await rejectedTask(f));
    await f.store.claimNotice(sent.id);
    await f.store.markNoticeResult(sent.id, {
      outcome: "sent",
      delivery: "started",
      messageId: "message-1",
      runId: null,
    });
    const noCoordinator = await enqueue(f, await rejectedTask(f), { threadId: null });

    const drainable = await f.store.listDrainableNotices();
    expect(drainable.map((notice) => notice.id)).toEqual([pending.id, failed.id]);
    expect(drainable.map((notice) => notice.task_key)).toEqual([pending.task_key, failed.task_key]);
    expect(noCoordinator.state).toBe(COORDINATOR_NOTICE_STATE.NO_COORDINATOR);
  });

  test("enqueue joins the caller's transaction, and its rollback leaves no notice", async () => {
    const f = await fixture();
    const decision = await rejectedTask(f);
    const notice = await f.run(
      Effect.gen(function* () {
        const store = yield* TaskStore;
        return yield* store.transaction(
          store.enqueueNotice(f.projectId, decision.taskKey, {
            taskEventId: decision.eventId,
            threadId: "thread-1",
            text: "NF-001 approved on the board.",
          }),
        );
      }),
    );
    expect(notice.state).toBe(COORDINATOR_NOTICE_STATE.PENDING);

    await f.store.event(decision.taskId, "accept", ACTOR_ROLE.USER, { note: "" });
    const rolledBackEvent = (await f.store.listEvents(f.projectId, decision.taskKey)).at(-1)?.id;
    const failed = await rejection(
      f.run(
        Effect.gen(function* () {
          const store = yield* TaskStore;
          return yield* store.transaction(
            Effect.gen(function* () {
              yield* store.enqueueNotice(f.projectId, decision.taskKey, {
                taskEventId: rolledBackEvent as string,
                threadId: "thread-1",
                text: "rolled back",
              });
              return yield* new NfError({ code: "test", message: "rollback" });
            }),
          );
        }),
      ),
    );
    expect(failed.message).toBe("rollback");
    expect(
      await f.sql(
        "SELECT COUNT(*) AS n FROM coordinator_notices WHERE task_event_id = ?",
        rolledBackEvent,
      ),
    ).toEqual([{ n: 0 }]);
    expect(await f.store.listLatestNotices(f.projectId)).toHaveLength(1);
  });

  test("a notice is found by id, and an unknown id is null", async () => {
    const f = await fixture();
    const notice = await enqueue(f, await rejectedTask(f));

    expect(await f.store.findNotice(notice.id)).toEqual(notice);
    expect(await f.store.findNotice("no-such-notice")).toBeNull();
  });

  test("a failed or expired notice is requeued, a sent one is refused", async () => {
    const f = await fixture();
    const failed = await enqueue(f, await rejectedTask(f));
    await f.store.claimNotice(failed.id);
    await f.store.markNoticeResult(failed.id, {
      outcome: "failed",
      errorKind: NOTICE_ERROR_KIND.SERVER_NOT_RUNNING,
      reason: "no server",
    });

    const requeued = await f.store.requeueNotice(failed.id);
    expect(requeued).toMatchObject({
      state: COORDINATOR_NOTICE_STATE.PENDING,
      error_kind: null,
      reason: null,
      tries: 1,
    });

    const expired = await enqueue(f, await rejectedTask(f));
    await f.store.markNoticeExpired(expired.id);
    expect((await f.store.requeueNotice(expired.id)).state).toBe(COORDINATOR_NOTICE_STATE.PENDING);

    const sent = await enqueue(f, await rejectedTask(f));
    await f.store.claimNotice(sent.id);
    await f.store.markNoticeResult(sent.id, {
      outcome: "sent",
      delivery: "started",
      messageId: "message-1",
      runId: null,
    });
    const refused = await rejection(f.store.requeueNotice(sent.id));
    expect((refused as NfError).code).toBe("conflict");
    expect(refused.message).toContain("only a failed or expired notice");
  });

  test("a stale sending row is reclaimed as an unreachable failure", async () => {
    const f = await fixture();
    const notice = await enqueue(f, await rejectedTask(f));
    expect(await f.store.claimNotice(notice.id)).toBe(true);
    const staleBefore = new Date(Date.now() - 60_000).toISOString();

    expect(await f.store.reclaimStaleNotice(notice.id, staleBefore)).toBeNull();
    await f.sql(
      "UPDATE coordinator_notices SET updated_at = ? WHERE id = ?",
      new Date(Date.now() - 5 * 60_000).toISOString(),
      notice.id,
    );
    const reclaimed = await f.store.reclaimStaleNotice(notice.id, staleBefore);
    expect(reclaimed).toMatchObject({
      state: COORDINATOR_NOTICE_STATE.FAILED,
      error_kind: NOTICE_ERROR_KIND.UNREACHABLE,
      reason: "the sender stopped before recording a result",
      tries: 0,
    });
    expect(await f.store.reclaimStaleNotice(notice.id, staleBefore)).toBeNull();
    expect(await f.store.claimNotice(notice.id)).toBe(true);
  });

  test("the stale list holds only the sending rows past the boundary", async () => {
    const f = await fixture();
    const stale = await enqueue(f, await rejectedTask(f));
    const held = await enqueue(f, await rejectedTask(f));
    const pending = await enqueue(f, await rejectedTask(f));
    await f.store.claimNotice(stale.id);
    await f.store.claimNotice(held.id);
    await f.sql(
      "UPDATE coordinator_notices SET updated_at = ? WHERE id = ?",
      new Date(Date.now() - 5 * 60_000).toISOString(),
      stale.id,
    );

    const before = new Date(Date.now() - 60_000).toISOString();
    expect((await f.store.listStaleNotices(before)).map((notice) => notice.id)).toEqual([stale.id]);
    expect(pending.state).toBe(COORDINATOR_NOTICE_STATE.PENDING);
  });

  test("an expired sending row cannot be reclaimed or claimed", async () => {
    const f = await fixture();
    const notice = await enqueue(f, await rejectedTask(f));
    expect(await f.store.claimNotice(notice.id)).toBe(true);

    expect((await f.store.markNoticeExpired(notice.id)).state).toBe(
      COORDINATOR_NOTICE_STATE.EXPIRED,
    );
    expect(await f.store.reclaimStaleNotice(notice.id, new Date().toISOString())).toBeNull();
    expect(await f.store.claimNotice(notice.id)).toBe(false);
  });
});
