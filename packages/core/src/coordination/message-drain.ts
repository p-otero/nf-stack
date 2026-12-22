import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { COORDINATOR_MESSAGE_STATE, NOTICE_ERROR_KIND } from "@nf/contracts";
import type { CoordinatorMessage } from "@nf/contracts";
import {
  listUndeliveredMessages,
  reclaimStaleMessage,
} from "../persistence/questions.persistence.ts";
import { TaskStore } from "../persistence/task-store.persistence.ts";
import { CoordinatorNotifier } from "./coordinator-notifier.ts";
import { STALE_SENDING_MS, retryWaitMs } from "./notice-drain.ts";
import type { FailedTry } from "./notice-drain.ts";

export interface MessageDrainOptions {
  readonly staleSendingMs?: number | undefined;
  readonly backoffMs?: ((failed: FailedTry) => number) | undefined;
}

/** A person has to look at these: the thread is gone, or T3 refused the message. */
const needsPerson = (message: CoordinatorMessage): boolean =>
  message.error_kind === NOTICE_ERROR_KIND.THREAD_NOT_FOUND ||
  message.error_kind === NOTICE_ERROR_KIND.REJECTED;

/** When the drain next has work on an undelivered message; null when only a person can help. */
export const messageDueAt = (message: CoordinatorMessage): number | null => {
  const updatedAt = Date.parse(message.updated_at);
  if (message.state === COORDINATOR_MESSAGE_STATE.SENDING) return updatedAt + STALE_SENDING_MS;
  if (needsPerson(message)) return null;
  return message.state === COORDINATOR_MESSAGE_STATE.PENDING
    ? updatedAt
    : updatedAt + retryWaitMs(message);
};

/**
 * Deliver every message of answers that is due. A message never expires and has no try limit: a
 * machine that was off, or a T3 that was closed, still gets its answers once both are back, and
 * only a missing thread or a refusal stops the drain.
 */
export const drainCoordinatorMessages = Effect.fn("CoordinatorMessages.drain")(function* (
  options: MessageDrainOptions = {},
) {
  const notifier = yield* CoordinatorNotifier;
  const store = yield* TaskStore;
  const nowMs = yield* Clock.currentTimeMillis;
  const backoffMs = options.backoffMs ?? retryWaitMs;
  const staleBefore = new Date(nowMs - (options.staleSendingMs ?? STALE_SENDING_MS)).toISOString();
  const waiting = (message: CoordinatorMessage) =>
    message.state === COORDINATOR_MESSAGE_STATE.FAILED &&
    Date.parse(message.updated_at) + backoffMs(message) > nowMs;

  const deliver = Effect.fnUntraced(function* (message: CoordinatorMessage) {
    if (message.state === COORDINATOR_MESSAGE_STATE.SENDING) {
      const reclaimed = yield* reclaimStaleMessage(message.id, staleBefore);
      if (reclaimed !== null) yield* notifier.deliverMessage(reclaimed);
      return;
    }
    if (needsPerson(message) || waiting(message)) return;
    yield* notifier.deliverMessage(message);
  });

  const messages = yield* listUndeliveredMessages(staleBefore, store.machine);
  yield* Effect.forEach(messages, (message) => deliver(message).pipe(Effect.ignoreCause), {
    discard: true,
  });
});
