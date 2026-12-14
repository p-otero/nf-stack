import { existsSync } from "node:fs";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import type * as Scope from "effect/Scope";
import type { SqlError } from "effect/sql/SqlError";
import type * as SqlClient from "effect/sql/SqlClient";
import type { NfError, SyncResult } from "@nf/contracts";
import { errorText } from "../domain/errors.ts";
import type { PriceFile } from "../domain/prices.ts";
import { latestAttemptEnd } from "../persistence/attempts.persistence.ts";
import type { StoreError } from "../persistence/store-rows.ts";
import type { TaskStore } from "../persistence/task-store.persistence.ts";
import type { SyncOutcome } from "./sync-status.ts";
import { syncUsage } from "./usage-sync.ts";

/** What a telemetry pass can fail with; the scheduler reports it as an outcome, never a throw. */
export type SyncFailure = NfError | SqlError | StoreError;

/** How often the watcher compares the newest attempt end with the one it last synced at. */
export const ATTEMPT_WATCH_INTERVAL_MS = 10_000;

const NO_SOURCE = "no T3 or Pi usage source is readable";

export interface SyncScheduler {
  /** Runs a pass now; a request while one runs joins it instead of starting a second. */
  readonly request: Effect.Effect<SyncOutcome>;
  /** Whether a pass is running right now, for the board's progress. */
  readonly running: Effect.Effect<boolean>;
  /** The pass this server ran last: a failure or a skip stays visible until the next one. */
  readonly last: Effect.Effect<SyncOutcome | null>;
  /** Starts the interval and the finished-attempt watcher, both stopped by the server's scope. */
  readonly start: Effect.Effect<void, never, Scope.Scope>;
}

export interface SyncSchedulerOptions {
  /** One full `nf sync --source all` pass. */
  readonly sync: Effect.Effect<SyncResult, SyncFailure>;
  /** Whether that pass has anything to read; without a source it skips quietly. */
  readonly sourceAvailable: Effect.Effect<boolean>;
  /** Milliseconds between scheduled passes; null keeps the schedule off. */
  readonly intervalMs: number | null;
  /** The newest finished attempt, when a pass should follow one; null turns the watcher off. */
  readonly finishedAttempt?: Effect.Effect<string | null, SqlError | StoreError> | undefined;
  /** Work that runs on every scheduled tick before the pass, and once when the schedule starts. */
  readonly tick?: Effect.Effect<void> | undefined;
  /** Watcher period, so a test does not wait for the production one. */
  readonly watchIntervalMs?: number | undefined;
}

const nowText = Effect.map(Clock.currentTimeMillis, (ms) => new Date(ms).toISOString());

const skippedPass: Effect.Effect<SyncOutcome> = Effect.gen(function* () {
  return { kind: "skipped", at: yield* nowText, reason: NO_SOURCE };
});

/** One pass, never failing: a failed sync is an outcome the caller shows, not an exception. */
type PassResult =
  | { readonly kind: "ok"; readonly result: SyncResult }
  | { readonly kind: "failed"; readonly message: string };

const passOutcome = Effect.fn("UsageSync.pass")(function* (
  sync: Effect.Effect<SyncResult, SyncFailure>,
) {
  const outcome = yield* sync.pipe(
    Effect.map((result): PassResult => ({ kind: "ok", result })),
    Effect.catchCause((cause) =>
      Effect.succeed<PassResult>({
        kind: "failed",
        message: errorText(Cause.squash(cause)),
      }),
    ),
  );
  return { ...outcome, at: yield* nowText };
});

/**
 * Single-flight telemetry syncs: the schedule, an explicit refresh and a finished attempt all go
 * through `request`, so two passes never run at once and a joiner sees the same outcome.
 */
export const syncScheduler = Effect.fn("UsageSync.scheduler")(function* (
  options: SyncSchedulerOptions,
) {
  const inFlight = yield* Ref.make(Option.none<Deferred.Deferred<SyncOutcome>>());
  const lastOutcome = yield* Ref.make(Option.none<SyncOutcome>());
  const watchedEnd = yield* Ref.make<string | null>(null);
  const watchIntervalMs = options.watchIntervalMs ?? ATTEMPT_WATCH_INTERVAL_MS;

  const request: Effect.Effect<SyncOutcome> = Effect.gen(function* () {
    if (!(yield* options.sourceAvailable)) {
      const outcome = yield* skippedPass;
      yield* Ref.set(lastOutcome, Option.some(outcome));
      return outcome;
    }
    const started = yield* Deferred.make<SyncOutcome>();
    const waiting = yield* Ref.modify(
      inFlight,
      (
        current: Option.Option<Deferred.Deferred<SyncOutcome>>,
      ): readonly [
        Option.Option<Deferred.Deferred<SyncOutcome>>,
        Option.Option<Deferred.Deferred<SyncOutcome>>,
      ] => (Option.isSome(current) ? [current, current] : [Option.none(), Option.some(started)]),
    );
    if (Option.isSome(waiting)) return yield* Deferred.await(waiting.value);
    const pass = Effect.gen(function* () {
      const outcome = yield* passOutcome(options.sync);
      yield* Ref.set(inFlight, Option.none());
      yield* Deferred.succeed(started, outcome);
      yield* Ref.set(lastOutcome, Option.some(outcome));
      return outcome;
    }).pipe(
      Effect.onInterrupt(() =>
        Effect.gen(function* () {
          yield* Ref.set(inFlight, Option.none());
          yield* Deferred.interrupt(started);
        }),
      ),
    );
    return yield* pass;
  });

  const watchFinishedAttempt = Effect.gen(function* () {
    if (options.finishedAttempt === undefined) return;
    const end = yield* options.finishedAttempt.pipe(Effect.orElseSucceed(() => null));
    if (end === null || end === (yield* Ref.get(watchedEnd))) return;
    yield* Ref.set(watchedEnd, end);
    yield* request;
  });

  const start = Effect.gen(function* () {
    if (options.intervalMs !== null) {
      const pass =
        options.tick === undefined ? request : options.tick.pipe(Effect.andThen(request));
      yield* Effect.forkScoped(Effect.repeat(pass, Schedule.spaced(options.intervalMs)));
    } else if (options.tick !== undefined) {
      yield* Effect.forkScoped(options.tick);
    }
    if (options.finishedAttempt !== undefined) {
      yield* Ref.set(
        watchedEnd,
        yield* options.finishedAttempt.pipe(Effect.orElseSucceed(() => null)),
      );
      yield* Effect.forkScoped(
        Effect.repeat(watchFinishedAttempt, Schedule.spaced(watchIntervalMs)),
      );
    }
  });

  return {
    request,
    running: Ref.get(inFlight).pipe(Effect.map(Option.isSome)),
    last: Ref.get(lastOutcome).pipe(Effect.map(Option.getOrNull)),
    start,
  } satisfies SyncScheduler;
});

export interface UsageSyncSchedulerOptions {
  /** T3 Code's `statev2.sqlite`. */
  readonly t3State: string;
  /** Root of Pi session JSONL files. */
  readonly piSessions: string;
  /** The machine's price chain, read in every pass: a pass reprices what the store holds. */
  readonly prices: Effect.Effect<PriceFile, NfError>;
  /** Milliseconds between passes; null turns the schedule off, the refresh still works. */
  readonly intervalMs: number | null;
  /** Work on every scheduled tick, such as the coordinator notice drain. */
  readonly tick?: Effect.Effect<void, StoreError, TaskStore | SqlClient.SqlClient> | undefined;
  /** Runs a store workflow with the store's services provided, as `nf serve` does per request. */
  readonly provideStore: <A, E>(
    effect: Effect.Effect<A, E, TaskStore | SqlClient.SqlClient>,
  ) => Effect.Effect<A, E | StoreError>;
  readonly watchIntervalMs?: number | undefined;
}

/** The board server's schedule: `nf sync --source all` on a timer and after an attempt ends. */
export const usageSyncScheduler = Effect.fn("UsageSync.telemetryScheduler")(function* (
  options: UsageSyncSchedulerOptions,
) {
  return yield* syncScheduler({
    sync: options.provideStore(
      Effect.flatMap(options.prices, (prices) =>
        syncUsage({
          t3State: options.t3State,
          piSessions: options.piSessions,
          prices,
          source: "all",
        }),
      ),
    ),
    sourceAvailable: Effect.sync(
      () => existsSync(options.t3State) || existsSync(options.piSessions),
    ),
    intervalMs: options.intervalMs,
    tick:
      options.tick === undefined
        ? undefined
        : options.provideStore(options.tick).pipe(Effect.ignoreCause),
    finishedAttempt: options.provideStore(latestAttemptEnd()),
    watchIntervalMs: options.watchIntervalMs ?? ATTEMPT_WATCH_INTERVAL_MS,
  });
});
