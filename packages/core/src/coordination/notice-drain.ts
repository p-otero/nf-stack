import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { COORDINATOR_NOTICE_STATE, NOTICE_ERROR_KIND } from "@nf/contracts";
import type { CoordinatorNotice } from "@nf/contracts";
import { TaskStore } from "../persistence/task-store.persistence.ts";
import { CoordinatorNotifier } from "./coordinator-notifier.ts";

/** A notice older than this is never sent automatically; a person may still retry it. */
export const NOTICE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** How long a claimed row may stay `sending` before the drain treats its sender as gone. */
export const STALE_SENDING_MS = 60_000;
/** Automatic tries per notice; a person-requested retry is not one of them. */
export const NOTICE_MAX_TRIES = 5;

const BACKOFF_STEP_MS = 60_000;
const MAX_BACKOFF_MS = 8 * 60_000;

/** A failed notice waits 1, 2, 4 and then 8 minutes before the drain tries it again. */
export const noticeBackoffMs = (tries: number): number =>
  Math.min(BACKOFF_STEP_MS * 2 ** Math.max(tries - 1, 0), MAX_BACKOFF_MS);

export interface NoticeDrainOptions {
  readonly maxAgeMs?: number | undefined;
  readonly staleSendingMs?: number | undefined;
  readonly maxTries?: number | undefined;
  readonly backoffMs?: ((tries: number) => number) | undefined;
}

/** A person has to look at these; sending again would only repeat the same refusal. */
const needsPerson = (notice: CoordinatorNotice): boolean =>
  notice.error_kind === NOTICE_ERROR_KIND.THREAD_NOT_FOUND ||
  notice.error_kind === NOTICE_ERROR_KIND.REJECTED;

/**
 * When the drain next has work on an undelivered notice, in epoch milliseconds: its next try, or
 * its expiry once no automatic try is left.
 */
export const noticeDueAt = (notice: CoordinatorNotice): number => {
  const updatedAt = Date.parse(notice.updated_at);
  const expiresAt = Date.parse(notice.created_at) + NOTICE_MAX_AGE_MS;
  if (notice.state === COORDINATOR_NOTICE_STATE.SENDING) return updatedAt + STALE_SENDING_MS;
  if (notice.tries >= NOTICE_MAX_TRIES || needsPerson(notice)) return expiresAt;
  return notice.state === COORDINATOR_NOTICE_STATE.PENDING
    ? updatedAt
    : Math.min(updatedAt + noticeBackoffMs(notice.tries), expiresAt);
};

/**
 * Deliver every notice the retry limits allow: pending and failed rows with backoff, plus rows a
 * crashed sender left `sending` long enough ago, which are landed-checked before any resend.
 */
export const drainCoordinatorNotices = Effect.fn("CoordinatorNotices.drain")(function* (
  options: NoticeDrainOptions = {},
) {
  const store = yield* TaskStore;
  const notifier = yield* CoordinatorNotifier;
  const nowMs = yield* Clock.currentTimeMillis;
  const maxAgeMs = options.maxAgeMs ?? NOTICE_MAX_AGE_MS;
  const maxTries = options.maxTries ?? NOTICE_MAX_TRIES;
  const backoffMs = options.backoffMs ?? noticeBackoffMs;
  const staleBefore = new Date(nowMs - (options.staleSendingMs ?? STALE_SENDING_MS)).toISOString();
  const expired = (notice: CoordinatorNotice) => Date.parse(notice.created_at) <= nowMs - maxAgeMs;
  const waiting = (notice: CoordinatorNotice) =>
    notice.state === COORDINATOR_NOTICE_STATE.FAILED &&
    Date.parse(notice.updated_at) + backoffMs(notice.tries) > nowMs;
  const allowed = (notice: CoordinatorNotice) => notice.tries < maxTries && !needsPerson(notice);

  const deliver = Effect.fnUntraced(function* (notice: CoordinatorNotice) {
    if (expired(notice)) {
      yield* store.markNoticeExpired(notice.id);
      return;
    }
    if (notice.state === COORDINATOR_NOTICE_STATE.SENDING) {
      const reclaimed = yield* store.reclaimStaleNotice(notice.id, staleBefore);
      if (reclaimed === null || !allowed(reclaimed)) return;
      yield* notifier.deliver(reclaimed);
      return;
    }
    if (!allowed(notice) || waiting(notice)) return;
    yield* notifier.deliver(notice);
  });

  const notices = yield* Effect.all([
    store.listDrainableNotices(),
    store.listStaleNotices(staleBefore),
  ]);
  yield* Effect.forEach(notices.flat(), (notice) => deliver(notice).pipe(Effect.ignoreCause), {
    discard: true,
  });
});
