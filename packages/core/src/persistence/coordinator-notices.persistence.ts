import * as Effect from "effect/Effect";
import {
  COORDINATOR_NOTICE_STATE,
  NOTICE_DELIVERIES,
  NOTICE_ERROR_KIND,
  NOTICE_ERROR_KINDS,
} from "@nf/contracts";
import type { CoordinatorNotice } from "@nf/contracts";
import { ulid } from "../domain/ids.ts";
import { textId } from "../domain/usage.ts";
import { oneOf, optText, text } from "../domain/validate.ts";
import { selectCoordinatorThreadsIn } from "./coordinators.persistence.ts";
import {
  decodeCoordinatorNotice,
  decodeTaskEventTask,
  fail,
  one,
  type StoreContext,
} from "./store-rows.ts";
import type { TaskStoreFamily } from "./tasks.persistence.ts";

export interface EnqueueNoticeInput {
  /** The decision event the notice delivers; its `task_event_id` is unique. */
  readonly taskEventId: string;
  /** The recipient chosen from the store; null stores the notice as `no_coordinator`. */
  readonly threadId?: string | null | undefined;
  readonly text: string;
}

export type NoticeResult =
  | {
      readonly outcome: "sent";
      readonly delivery: string;
      readonly messageId: string;
      readonly runId: string | null;
    }
  | { readonly outcome: "failed"; readonly errorKind: string; readonly reason: string | null };

/** T3 Code was closed or is not installed: the try sent nothing, so nothing can have landed. */
export const neverReachedT3 = (errorKind: string | null): boolean =>
  errorKind === NOTICE_ERROR_KIND.SERVER_NOT_RUNNING || errorKind === NOTICE_ERROR_KIND.T3_MISSING;

export const coordinatorNoticeStore = (
  ctx: StoreContext,
  tasks: Pick<TaskStoreFamily, "findTaskRow">,
) => {
  const { sql, now } = ctx;
  const { findTaskRow } = tasks;

  const noticeRow = (id: string) =>
    one(sql`SELECT n.id, n.project_id, n.task_id, t.key AS task_key,
        n.task_event_id, n.thread_id, n.text, n.state, n.error_kind, n.reason, n.delivery,
        n.t3_message_id, n.t3_run_id, n.tries, n.created_at, n.updated_at
      FROM coordinator_notices n JOIN tasks t ON t.id = n.task_id WHERE n.id = ${id}`);

  const findNotice = Effect.fn("TaskStore.findNotice")(function* (id: string) {
    const row = yield* noticeRow(id);
    return row === undefined ? null : decodeCoordinatorNotice(row);
  });

  const loadNotice = Effect.fnUntraced(function* (id: string) {
    const notice = yield* findNotice(id);
    if (notice === null) return yield* fail("not_found", `notice ${id} not found`);
    return notice;
  });

  /**
   * The recipient of a decision's notice: the latest attempt's coordinator while the project still
   * knows it, else the newest registered thread, else the legacy project column.
   */
  const noticeRecipient = Effect.fn("TaskStore.noticeRecipient")(function* (
    projectId: string,
    taskId: string,
  ) {
    const latest = yield* one(sql`SELECT coordinator_thread_id AS thread_id FROM attempts
      WHERE task_id = ${taskId} ORDER BY seq DESC LIMIT 1`);
    const attemptThread = latest === undefined ? null : textId(latest.thread_id);
    if (attemptThread !== null) {
      const threads = yield* selectCoordinatorThreadsIn(sql, projectId);
      if (threads.includes(attemptThread)) return attemptThread;
    }
    const newest = yield* one(sql`SELECT thread_id FROM coordinator_threads
      WHERE project_id = ${projectId} ORDER BY created_at DESC, thread_id DESC LIMIT 1`);
    if (newest !== undefined) return textId(newest.thread_id);
    const legacy = yield* one(sql`SELECT coordinator_thread_id AS thread_id FROM projects
      WHERE id = ${projectId}`);
    return legacy === undefined ? null : textId(legacy.thread_id);
  });

  const enqueueNotice = Effect.fn("TaskStore.enqueueNotice")(function* (
    projectId: string,
    ref: string,
    input: EnqueueNoticeInput,
  ) {
    const task = yield* findTaskRow(projectId, ref);
    const noticeText = yield* text("notice text", input.text);
    const thread =
      input.threadId === null || input.threadId === undefined
        ? null
        : yield* text("coordinator thread", input.threadId);
    const event = yield* one(sql`SELECT task_id FROM task_events WHERE id = ${input.taskEventId}`);
    if (event === undefined) {
      return yield* fail("not_found", `task event ${input.taskEventId} not found`);
    }
    if (decodeTaskEventTask(event).task_id !== task.id) {
      return yield* fail(
        "invalid_value",
        `task event ${input.taskEventId} belongs to another task`,
      );
    }
    const existing = yield* one(
      sql`SELECT id FROM coordinator_notices WHERE task_event_id = ${input.taskEventId}`,
    );
    if (existing !== undefined) {
      return yield* fail("conflict", `${task.key}: the decision event already has a notice`);
    }
    const id = ulid();
    const at = yield* now;
    yield* sql`INSERT INTO coordinator_notices ${sql.insert({
      id,
      project_id: projectId,
      task_id: task.id,
      task_event_id: input.taskEventId,
      thread_id: thread,
      text: noticeText,
      state:
        thread === null
          ? COORDINATOR_NOTICE_STATE.NO_COORDINATOR
          : COORDINATOR_NOTICE_STATE.PENDING,
      error_kind: null,
      reason: null,
      delivery: null,
      t3_message_id: null,
      t3_run_id: null,
      tries: 0,
      created_at: at,
      updated_at: at,
    })}`;
    return yield* loadNotice(id);
  }, sql.withTransaction);

  /** Take one row for sending; false means another sender got it or it is no longer drainable. */
  const claimNotice = Effect.fn("TaskStore.claimNotice")(function* (id: string) {
    const at = yield* now;
    const claimed = yield* sql`UPDATE coordinator_notices
      SET state = ${COORDINATOR_NOTICE_STATE.SENDING}, updated_at = ${at}
      WHERE id = ${id} AND state IN ('pending','failed')
      RETURNING id`;
    return claimed.length > 0;
  });

  const markNoticeResult = Effect.fn("TaskStore.markNoticeResult")(function* (
    id: string,
    result: NoticeResult,
  ) {
    const at = yield* now;
    if (result.outcome === "sent") {
      const delivery = yield* oneOf("notice delivery", result.delivery, NOTICE_DELIVERIES);
      const messageId = yield* text("t3 message id", result.messageId);
      yield* sql`UPDATE coordinator_notices SET state = ${COORDINATOR_NOTICE_STATE.SENT},
          delivery = ${delivery}, t3_message_id = ${messageId},
          t3_run_id = ${optText(result.runId)}, error_kind = NULL, reason = NULL,
          tries = tries + 1, updated_at = ${at}
        WHERE id = ${id}`;
    } else {
      const errorKind = yield* oneOf("notice error kind", result.errorKind, NOTICE_ERROR_KINDS);
      yield* sql`UPDATE coordinator_notices SET state = ${COORDINATOR_NOTICE_STATE.FAILED},
          error_kind = ${errorKind}, reason = ${optText(result.reason)},
          delivery = NULL, t3_message_id = NULL, t3_run_id = NULL,
          tries = tries + ${neverReachedT3(errorKind) ? 0 : 1}, updated_at = ${at}
        WHERE id = ${id}`;
    }
    return yield* loadNotice(id);
  });

  const markNoticeExpired = Effect.fn("TaskStore.markNoticeExpired")(function* (id: string) {
    const at = yield* now;
    yield* sql`UPDATE coordinator_notices SET state = ${COORDINATOR_NOTICE_STATE.EXPIRED},
        updated_at = ${at}
      WHERE id = ${id} AND state IN ('pending','failed','sending')`;
    return yield* loadNotice(id);
  });

  /**
   * Put a failed or expired notice back in the queue for one person-requested send. Its
   * `tries` stay as they are: this is not an automatic try.
   */
  const requeueNotice = Effect.fn("TaskStore.requeueNotice")(function* (id: string) {
    const notice = yield* loadNotice(id);
    if (
      notice.state !== COORDINATOR_NOTICE_STATE.FAILED &&
      notice.state !== COORDINATOR_NOTICE_STATE.EXPIRED
    ) {
      return yield* fail(
        "conflict",
        `notice ${id} is ${notice.state}; only a failed or expired notice is sent again`,
      );
    }
    const at = yield* now;
    yield* sql`UPDATE coordinator_notices SET state = ${COORDINATOR_NOTICE_STATE.PENDING},
        error_kind = NULL, reason = NULL, updated_at = ${at}
      WHERE id = ${id}`;
    return yield* loadNotice(id);
  });

  /**
   * Reclaim a row a crashed sender left `sending`: failed as `unreachable`, so the notifier's
   * landed check runs before it sends again. Null means it was not stale, or another drain won.
   */
  const reclaimStaleNotice = Effect.fn("TaskStore.reclaimStaleNotice")(function* (
    id: string,
    staleBefore: string,
  ) {
    const at = yield* now;
    const reclaimed = yield* sql`UPDATE coordinator_notices
      SET state = ${COORDINATOR_NOTICE_STATE.FAILED},
        error_kind = ${NOTICE_ERROR_KIND.UNREACHABLE},
        reason = 'the sender stopped before recording a result', updated_at = ${at}
      WHERE id = ${id} AND state = ${COORDINATOR_NOTICE_STATE.SENDING}
        AND updated_at <= ${staleBefore}
      RETURNING id`;
    return reclaimed.length > 0 ? yield* loadNotice(id) : null;
  });

  /** The newest notice of every task of the project, ordered as the tasks are. */
  const listLatestNotices = Effect.fn("TaskStore.listLatestNotices")(function* (projectId: string) {
    const rows =
      yield* sql`SELECT n.id, n.project_id, n.task_id, t.key AS task_key, n.task_event_id,
          n.thread_id, n.text, n.state, n.error_kind, n.reason, n.delivery, n.t3_message_id,
          n.t3_run_id, n.tries, n.created_at, n.updated_at
        FROM (SELECT *, ROW_NUMBER() OVER (
            PARTITION BY task_id ORDER BY created_at DESC, id DESC) AS notice_rank
          FROM coordinator_notices WHERE project_id = ${projectId}) AS n
        JOIN tasks t ON t.id = n.task_id
        WHERE n.notice_rank = 1
        ORDER BY t.seq`;
    return rows.map((row): CoordinatorNotice => decodeCoordinatorNotice(row));
  });

  /** Every notice a sender may take, oldest first; the drain applies the retry limits. */
  const listDrainableNotices = Effect.fn("TaskStore.listDrainableNotices")(function* () {
    const rows =
      yield* sql`SELECT n.id, n.project_id, n.task_id, t.key AS task_key, n.task_event_id,
          n.thread_id, n.text, n.state, n.error_kind, n.reason, n.delivery, n.t3_message_id,
          n.t3_run_id, n.tries, n.created_at, n.updated_at
        FROM coordinator_notices n JOIN tasks t ON t.id = n.task_id
        WHERE n.state IN ('pending','failed')
        ORDER BY n.created_at, n.id`;
    return rows.map((row): CoordinatorNotice => decodeCoordinatorNotice(row));
  });

  /** The rows a sender claimed and never finished before `before`, oldest first. */
  const listStaleNotices = Effect.fn("TaskStore.listStaleNotices")(function* (before: string) {
    const rows = yield* sql`SELECT n.id, n.project_id, n.task_id, t.key AS task_key,
        n.task_event_id, n.thread_id, n.text, n.state, n.error_kind, n.reason, n.delivery,
        n.t3_message_id, n.t3_run_id, n.tries, n.created_at, n.updated_at
      FROM coordinator_notices n JOIN tasks t ON t.id = n.task_id
      WHERE n.state = ${COORDINATOR_NOTICE_STATE.SENDING} AND n.updated_at <= ${before}
      ORDER BY n.updated_at, n.id`;
    return rows.map((row): CoordinatorNotice => decodeCoordinatorNotice(row));
  });

  return {
    enqueueNotice,
    noticeRecipient,
    claimNotice,
    markNoticeResult,
    markNoticeExpired,
    requeueNotice,
    reclaimStaleNotice,
    findNotice,
    listLatestNotices,
    listDrainableNotices,
    listStaleNotices,
  };
};

export type CoordinatorNoticeStoreFamily = ReturnType<typeof coordinatorNoticeStore>;
