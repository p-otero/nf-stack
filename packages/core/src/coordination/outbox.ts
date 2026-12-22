import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import type * as SqlClient from "effect/sql/SqlClient";
import { listUndeliveredMessages } from "../persistence/questions.persistence.ts";
import type { StoreError } from "../persistence/store-rows.ts";
import { TaskStore } from "../persistence/task-store.persistence.ts";
import type { CoordinatorNotifier } from "./coordinator-notifier.ts";
import { drainCoordinatorMessages, messageDueAt } from "./message-drain.ts";
import { drainCoordinatorNotices, noticeDueAt } from "./notice-drain.ts";
import type { NoticeDrainOptions } from "./notice-drain.ts";

/** How often the outbox looks for something to send; a retry due sooner wakes it earlier. */
export const OUTBOX_INTERVAL_MS = 30_000;

export interface CoordinatorOutbox {
  /** Sends everything undelivered now, on a person's request, without waiting out the backoff. */
  readonly retryNow: Effect.Effect<void>;
  /** Starts the timer, stopped by the server's scope. */
  readonly start: Effect.Effect<void, never, Scope.Scope>;
}

export interface CoordinatorOutboxOptions {
  /** Runs a delivery workflow with the store and the t3 sender provided. */
  readonly provide: <A, E>(
    effect: Effect.Effect<A, E, CoordinatorNotifier | TaskStore | SqlClient.SqlClient>,
  ) => Effect.Effect<A, E | StoreError>;
  /** Timer period, so a test does not wait for the production one. */
  readonly intervalMs?: number | undefined;
}

/** Milliseconds until the next row is due, 0 when one already is, null with nothing pending. */
export const outboxWait = Effect.fn("CoordinatorOutbox.wait")(function* () {
  const store = yield* TaskStore;
  const nowMs = yield* Clock.currentTimeMillis;
  const now = new Date(nowMs).toISOString();
  const notices = [
    ...(yield* store.listDrainableNotices()),
    ...(yield* store.listStaleNotices(now)),
  ];
  const messages = yield* listUndeliveredMessages(now, store.machine);
  const due = [
    ...notices.map((notice) => noticeDueAt(notice)),
    ...messages.map((message) => messageDueAt(message)),
  ].filter((at) => at !== null);
  return due.length === 0 ? null : Math.max(Math.min(...due) - nowMs, 0);
});

const drainBoth = Effect.fnUntraced(function* (options: NoticeDrainOptions) {
  const notices = yield* Effect.exit(drainCoordinatorNotices(options));
  yield* drainCoordinatorMessages(options);
  return yield* notices;
});

/**
 * The board's messages to coordinators, retried on their own timer: it does not depend on the
 * telemetry schedule, sends nothing while nothing is pending, and drains one pass at a time.
 */
export const coordinatorOutbox = Effect.fn("CoordinatorOutbox.make")(function* (
  options: CoordinatorOutboxOptions,
) {
  const intervalMs = options.intervalMs ?? OUTBOX_INTERVAL_MS;
  const onePass = yield* Semaphore.make(1);
  const drain = (limits: NoticeDrainOptions = {}) =>
    onePass.withPermit(options.provide(drainBoth(limits)));

  const step = Effect.gen(function* () {
    const wait = yield* options.provide(outboxWait());
    if (wait === null) return intervalMs;
    if (wait > 0) return Math.min(wait, intervalMs);
    yield* drain();
    const next = yield* options.provide(outboxWait());
    return next === null || next === 0 ? intervalMs : Math.min(next, intervalMs);
  }).pipe(Effect.catchCause(() => Effect.succeed(intervalMs)));

  return {
    retryNow: drain({ backoffMs: () => 0, maxTries: Number.POSITIVE_INFINITY }).pipe(
      Effect.ignoreCause,
    ),
    start: Effect.asVoid(
      Effect.forkScoped(Effect.forever(Effect.flatMap(step, (ms) => Effect.sleep(ms)))),
    ),
  } satisfies CoordinatorOutbox;
});
