import * as Effect from "effect/Effect";
import { ACTOR_ROLE, NfError } from "@nf/contracts";
import type { AttachmentTheme } from "@nf/contracts";
import type { UiChange } from "../domain/ui-change.ts";
import { optText, text } from "../domain/validate.ts";
import { TaskStore } from "../persistence/task-store.persistence.ts";

/** What a board showed of a task when the person decided on it. */
export interface TaskRevision {
  /** The latest attempt's key, null for a task without attempts. */
  readonly attempt: string | null;
  /** The newest commit of the latest attempt that recorded one. */
  readonly commit: string | null;
  readonly updatedAt: string;
}

export const TASK_CHANGED = "task_changed";

export interface BoardDecisionOptions {
  /** Refuses the decision when the task no longer is at this revision. */
  readonly shown?: TaskRevision | undefined;
}

export interface BoardAcceptOptions extends BoardDecisionOptions {
  readonly reason?: string | null | undefined;
  readonly approvedByUser?: boolean | undefined;
  readonly themes?: readonly AttachmentTheme[] | undefined;
  readonly uiChange?: UiChange | null | undefined;
}

const approvedText = (key: string, comment: string | null): string =>
  comment === null ? `${key} approved on the board.` : `${key} approved on the board: ${comment}`;

const rejectedText = (key: string, comment: string): string =>
  `${key} rejected on the board: ${comment}`;

const requireShown = Effect.fnUntraced(function* (
  projectId: string,
  ref: string,
  shown: TaskRevision | undefined,
) {
  if (shown === undefined) return undefined;
  const store = yield* TaskStore;
  const task = yield* store.getTask(projectId, ref);
  const attempts = yield* store.listAttempts(projectId, ref);
  const commit = attempts.findLast((attempt) => attempt.commits.length > 0)?.commits.at(-1);
  if (
    shown.attempt !== (attempts.at(-1)?.key ?? null) ||
    shown.commit !== (commit ?? null) ||
    shown.updatedAt !== task.updated_at
  ) {
    return yield* new NfError({
      code: TASK_CHANGED,
      message: `${task.key} changed after the board showed it; nothing was recorded, look at it again`,
    });
  }
  return undefined;
});

/**
 * Approve a task from the board: the acceptance and the notice that wakes the project's
 * coordinator commit in one transaction. `nf task accept` keeps the path that sends nothing.
 */
export const acceptTaskOnBoard = Effect.fn("Board.acceptTaskOnBoard")(function* (
  projectId: string,
  ref: string,
  opts: BoardAcceptOptions = {},
) {
  const store = yield* TaskStore;
  return yield* store.transaction(
    Effect.gen(function* () {
      yield* requireShown(projectId, ref, opts.shown);
      const comment = optText(opts.reason);
      const decision = yield* store.acceptTask(projectId, ref, {
        actor: ACTOR_ROLE.USER,
        reason: comment,
        approvedByUser: opts.approvedByUser,
        themes: opts.themes,
        uiChange: opts.uiChange,
      });
      const notice = yield* store.enqueueNotice(projectId, ref, {
        taskEventId: decision.eventId,
        threadId: yield* store.noticeRecipient(projectId, decision.task.id),
        text: approvedText(decision.task.key, comment),
      });
      return { task: decision.task, notice };
    }),
  );
});

/** Reject a review from the board, with its comment, and queue the coordinator's notice. */
export const rejectReviewOnBoard = Effect.fn("Board.rejectReviewOnBoard")(function* (
  projectId: string,
  ref: string,
  comment: string,
  opts: BoardDecisionOptions = {},
) {
  const store = yield* TaskStore;
  return yield* store.transaction(
    Effect.gen(function* () {
      yield* requireShown(projectId, ref, opts.shown);
      const note = yield* text("rejection comment", comment);
      const decision = yield* store.rejectReview(projectId, ref, note, {
        actor: ACTOR_ROLE.USER,
      });
      const notice = yield* store.enqueueNotice(projectId, ref, {
        taskEventId: decision.eventId,
        threadId: yield* store.noticeRecipient(projectId, decision.task.id),
        text: rejectedText(decision.task.key, note),
      });
      return { task: decision.task, notice };
    }),
  );
});
