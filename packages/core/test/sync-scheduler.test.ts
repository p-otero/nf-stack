import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import { latestAttemptEnd, loadPrices, syncScheduler, usageSyncScheduler } from "../src/index.ts";
import type { SyncResult } from "../src/index.ts";
import { EMPTY_TRAITS, addTask, cleanupAll, fixture, startImpl, tempDir } from "./helpers.ts";

afterEach(cleanupAll);

const emptyResult: SyncResult = {
  dry_run: false,
  price_date: null,
  price_sources: [],
  sources: [],
  seen: 0,
  inserted: 0,
  updated: 0,
  skipped: 0,
  attributed: 0,
  coordination: 0,
  unattributed: 0,
  spawns: 0,
  warnings: [],
};

/** An optimistic copy of a Pi session: one priced assistant turn, no T3 mapping. */
function piSession(root: string): void {
  mkdirSync(join(root, "demo"), { recursive: true });
  const lines = [
    { type: "session", version: 3, id: "pi-sync-1", timestamp: "2026-01-01T10:00:00Z" },
    {
      type: "message",
      id: "m1",
      parentId: null,
      timestamp: "2026-01-01T10:05:00Z",
      message: {
        role: "assistant",
        provider: "pi-provider",
        model: "demo-model",
        responseId: "resp-sync-1",
        usage: {
          input: 120,
          output: 12,
          totalTokens: 132,
          cacheRead: 0,
          cacheWrite: 0,
          reasoning: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.004 },
        },
      },
    },
  ];
  writeFileSync(
    join(root, "demo", "session-1.jsonl"),
    lines.map((line) => JSON.stringify(line)).join("\n") + "\n",
  );
}

describe("telemetry sync schedule", () => {
  test("two requests share one pass instead of syncing twice at once", async () => {
    let runs = 0;
    let active = 0;
    let peak = 0;
    const scheduler = await Effect.runPromise(
      syncScheduler({
        sync: Effect.gen(function* () {
          runs += 1;
          active += 1;
          peak = Math.max(peak, active);
          yield* Effect.sleep("30 millis");
          active -= 1;
          return emptyResult;
        }),
        sourceAvailable: Effect.succeed(true),
        intervalMs: null,
      }),
    );

    const [first, second] = await Effect.runPromise(
      Effect.all([scheduler.request, scheduler.request], { concurrency: "unbounded" }),
    );

    expect(runs).toBe(1);
    expect(peak).toBe(1);
    expect(first.kind).toBe("ok");
    expect(second).toEqual(first);
    expect(await Effect.runPromise(scheduler.running)).toBe(false);
  });

  test("the tick work runs with every scheduled pass, and once with the schedule off", async () => {
    let ticks = 0;
    let passes = 0;
    const scheduler = await Effect.runPromise(
      syncScheduler({
        sync: Effect.sync(() => {
          passes += 1;
          return emptyResult;
        }),
        sourceAvailable: Effect.succeed(true),
        intervalMs: 10,
        tick: Effect.sync(() => {
          ticks += 1;
        }),
      }),
    );

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* scheduler.start;
          yield* Effect.sleep("60 millis");
        }),
      ),
    );

    expect(ticks).toBeGreaterThan(1);
    expect(ticks).toBe(passes);

    let offTicks = 0;
    let offPasses = 0;
    const off = await Effect.runPromise(
      syncScheduler({
        sync: Effect.sync(() => {
          offPasses += 1;
          return emptyResult;
        }),
        sourceAvailable: Effect.succeed(true),
        intervalMs: null,
        tick: Effect.sync(() => {
          offTicks += 1;
        }),
      }),
    );
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* off.start;
          yield* Effect.sleep("30 millis");
        }),
      ),
    );
    expect(offTicks).toBe(1);
    expect(offPasses).toBe(0);
  });

  test("the interval repeats and a slow pass holds off the next tick", async () => {
    let runs = 0;
    let active = 0;
    let peak = 0;
    const scheduler = await Effect.runPromise(
      syncScheduler({
        sync: Effect.gen(function* () {
          runs += 1;
          active += 1;
          peak = Math.max(peak, active);
          yield* Effect.sleep("50 millis");
          active -= 1;
          return emptyResult;
        }),
        sourceAvailable: Effect.succeed(true),
        intervalMs: 5,
      }),
    );

    const runningDuringPass = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* scheduler.start;
          yield* Effect.sleep("30 millis");
          const during = yield* scheduler.running;
          yield* Effect.sleep("200 millis");
          return during;
        }),
      ),
    );

    expect(runningDuringPass).toBe(true);
    expect(runs).toBeGreaterThan(1);
    expect(peak).toBe(1);
  });

  test("a finished attempt triggers one pass, and an unchanged store none", async () => {
    const end = await Effect.runPromise(Ref.make<string | null>(null));
    let runs = 0;
    const scheduler = await Effect.runPromise(
      syncScheduler({
        sync: Effect.sync(() => {
          runs += 1;
          return emptyResult;
        }),
        sourceAvailable: Effect.succeed(true),
        intervalMs: null,
        finishedAttempt: Ref.get(end),
        watchIntervalMs: 10,
      }),
    );

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* scheduler.start;
          yield* Effect.sleep("60 millis");
          expect(runs).toBe(0);
          yield* Ref.set(end, "2026-01-02T11:00:00Z");
          yield* Effect.sleep("80 millis");
          expect(runs).toBe(1);
          yield* Effect.sleep("60 millis");
          expect(runs).toBe(1);
        }),
      ),
    );
  });

  test("the store's latest attempt end is what the watcher compares", async () => {
    const f = await fixture();
    const task = await addTask(f);
    await startImpl(f, task.key);
    expect(await f.run(latestAttemptEnd())).toBeNull();

    const finished = await f.store.finishAttempt(f.projectId, `${task.key}-A1`, {
      status: "succeeded",
    });
    expect(await f.run(latestAttemptEnd())).toBe(finished.attempt.ended_at as string);
  });

  test("a machine with no source skips quietly and syncs once one is there", async () => {
    const f = await fixture();
    const dir = tempDir("nf-sync-sources-");
    const t3State = join(dir, "statev2.sqlite");
    const piSessions = join(dir, "sessions");
    const prices = await f.run(
      loadPrices({
        home: f.home,
        litellmFile: join(dir, "missing-rates.json"),
        manual: {},
        traits: EMPTY_TRAITS,
        now: new Date("2026-01-02T00:00:00Z"),
        offline: true,
      }),
    );
    const scheduler = await Effect.runPromise(
      usageSyncScheduler({
        t3State,
        piSessions,
        prices: Effect.succeed(prices),
        intervalMs: null,
        provideStore: (effect) => Effect.promise(() => f.run(effect)),
      }),
    );

    const skipped = await f.run(scheduler.request);
    expect(skipped.kind).toBe("skipped");
    expect(await f.sql("SELECT source FROM sync_state")).toHaveLength(0);
    expect(await f.sql("SELECT id FROM usage_events")).toHaveLength(0);

    piSession(piSessions);
    const synced = await f.run(scheduler.request);
    expect(synced.kind).toBe("ok");
    if (synced.kind !== "ok") throw new Error("unreachable");
    expect(synced.result.seen).toBe(1);
    expect(synced.result.inserted).toBe(1);
    expect(await f.sql("SELECT source, last_status FROM sync_state ORDER BY source")).toEqual([
      { source: "pi", last_status: "ok" },
      // The T3 database is absent on this machine: its own row records that, the pass still ran.
      { source: "t3", last_status: "failed" },
    ]);
  });

  test("a failing pass answers with its message and keeps it as the last outcome", async () => {
    const f = await fixture();
    const dir = tempDir("nf-sync-broken-");
    const t3State = join(dir, "statev2.sqlite");
    writeFileSync(t3State, "not a database");
    const prices = await f.run(
      loadPrices({
        home: f.home,
        litellmFile: join(dir, "missing-rates.json"),
        manual: {},
        traits: EMPTY_TRAITS,
        now: new Date("2026-01-02T00:00:00Z"),
        offline: true,
      }),
    );
    const scheduler = await Effect.runPromise(
      usageSyncScheduler({
        t3State,
        piSessions: join(dir, "sessions"),
        prices: Effect.succeed(prices),
        intervalMs: null,
        provideStore: (effect) => Effect.promise(() => f.run(effect)),
      }),
    );

    const failed = await f.run(scheduler.request);
    expect(failed.kind).toBe("failed");
    if (failed.kind !== "failed") throw new Error("unreachable");
    expect(failed.message.length).toBeGreaterThan(0);
    expect(await f.run(scheduler.last)).toEqual(failed);
  });
});
