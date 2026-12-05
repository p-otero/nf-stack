import * as Effect from "effect/Effect";
import { ACTOR_ROLE } from "@nf/contracts";
import type { AttachmentTheme } from "@nf/contracts";
import type { UiChange } from "../domain/ui-change.ts";
import { optText, text } from "../domain/validate.ts";
import { TaskStore } from "../persistence/task-store.persistence.ts";

export interface BoardAcceptOptions {
  readonly reason?: string | null | undefined;
  readonly approvedByUser?: boolean | undefined;
  readonly themes?: readonly AttachmentTheme[] | undefined;
  readonly uiChange?: UiChange | null | undefined;
}

const approvedText = (key: string, comment: string | null): string =>
  comment === null ? `${key} approved on the board.` : `${key} approved on the board: ${comment}`;

const rejectedText = (key: string, comment: string): string =>
  `${key} rejected on the board: ${comment}`;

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
) {
  const store = yield* TaskStore;
  return yield* store.transaction(
    Effect.gen(function* () {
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
