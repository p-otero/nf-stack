import { afterEach, describe, expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import {
  COORDINATOR_MESSAGE_STATE,
  answerOnBoard,
  askQuestion,
  coordinatorOutbox,
  findMessage,
  notifierLayer,
  outboxWait,
} from "../src/index.ts";
import type { CoordinatorNotifier, TaskStore } from "../src/index.ts";
import { fakeT3 } from "./fake-t3.ts";
import type { FakeT3 } from "./fake-t3.ts";
import { cleanupAll, fixture } from "./helpers.ts";
import type { Fixture } from "./helpers.ts";
import { t3State } from "./t3-state.ts";

afterEach(cleanupAll);

const THREAD = "thread-checkout";
const NOT_RUNNING = "No running T3 Code server uses C:\\t3. Start T3 Code, then retry.";

const UNREACHABLE = "Could not reach the T3 Code server at http://t3.";

const down = (t3: FakeT3, stderr = NOT_RUNNING) => t3.configure({ stderr, exitCode: 1 });
const up = (t3: FakeT3) =>
  t3.configure({
    json: { threadId: THREAD, messageId: "message-1", runId: "run-1", delivery: "started" },
  });

async function answered(f: Fixture): Promise<string> {
  const question = await f.run(
    askQuestion({ projectId: f.projectId, threadId: THREAD, title: "Ship on Sundays?" }),
  );
  const { messages } = await f.run(answerOnBoard([{ question: question.id, text: "Yes" }]));
  const id = messages[0]?.id;
  if (id === undefined) throw new Error("the answer queued no message");
  return id;
}

interface Running {
  readonly retryNow: Effect.Effect<void>;
  /** Moves the test clock, for a test that runs under one. */
  readonly elapse: (ms: number) => Promise<void>;
}

/** Runs `body` while the outbox's timer runs, with every service scoped to the fixture's store. */
const whileRunning = (
  f: Fixture,
  t3: FakeT3,
  body: (outbox: Running) => Promise<void>,
  { fakeTime = false }: { readonly fakeTime?: boolean } = {},
) => {
  const state = t3State().file;
  const running = Effect.scoped(
    Effect.gen(function* () {
      const services = yield* Effect.context<TaskStore | SqlClient.SqlClient>();
      const outbox = yield* coordinatorOutbox({
        intervalMs: fakeTime ? undefined : 20,
        provide: <A, E>(
          effect: Effect.Effect<A, E, CoordinatorNotifier | TaskStore | SqlClient.SqlClient>,
        ) =>
          effect.pipe(
            // Each test builds the sender over its own fixture's store.
            // oxlint-disable-next-line effecttsgo/strict-effect-provide
            Effect.provide(notifierLayer({ env: t3.env, t3State: state })),
            Effect.provide(services),
          ),
      });
      yield* outbox.start;
      const elapse = (ms: number) => Effect.runPromiseWith(services)(TestClock.adjust(ms));
      yield* Effect.promise(() => body({ ...outbox, elapse }));
    }),
  );
  if (!fakeTime) return f.run(running);
  return f.run(
    Effect.andThen(TestClock.setTime(Date.now()), running).pipe(
      // The fixture's store runs on the real clock; only the timer runs on this one.
      // oxlint-disable-next-line effecttsgo/strict-effect-provide
      Effect.provide(TestClock.layer()),
    ),
  );
};

const pause = (ms: number) => new Promise<void>((resume) => setTimeout(resume, ms));

async function until(check: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + 20_000;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("timed out");
    await pause(25);
  }
}

const stateOf = async (f: Fixture, id: string) => (await f.run(findMessage(id)))?.state;

const backdate = (f: Fixture, ms: number) =>
  f.sql("UPDATE coordinator_messages SET updated_at = ?", new Date(Date.now() - ms).toISOString());

describe("coordinator outbox", () => {
  test("the wait is null when idle, 0 when due and the rest of the backoff after a failure", async () => {
    const f = await fixture();
    expect(await f.run(outboxWait())).toBeNull();
    await answered(f);
    expect(await f.run(outboxWait())).toBe(0);

    const failedAs = (kind: string, tries: number) =>
      f.sql(
        "UPDATE coordinator_messages SET state = 'failed', error_kind = ?, tries = ?",
        kind,
        tries,
      );
    await failedAs("unreachable", 1);
    await backdate(f, 45_000);
    const first = await f.run(outboxWait());
    expect(first).toBeGreaterThan(5_000);
    expect(first).toBeLessThanOrEqual(15_000);

    await failedAs("unreachable", 9);
    const last = await f.run(outboxWait());
    expect(last).toBeGreaterThan(7 * 60_000 - 1);
    expect(last).toBeLessThanOrEqual(8 * 60_000 - 45_000);

    for (const kind of ["server_not_running", "t3_missing"]) {
      await failedAs(kind, 9);
      expect(await f.run(outboxWait())).toBe(0);
    }
    await backdate(f, 0);
    const closed = await f.run(outboxWait());
    expect(closed).toBeGreaterThan(20_000);
    expect(closed).toBeLessThanOrEqual(30_000);

    await failedAs("thread_not_found", 1);
    expect(await f.run(outboxWait())).toBeNull();
  }, 30_000);

  test("the timer waits out the backoff and delivers once T3 is back", async () => {
    const f = await fixture();
    const t3 = fakeT3();
    down(t3, UNREACHABLE);
    await whileRunning(f, t3, async () => {
      await pause(100);
      expect(t3.calls()).toEqual([]);
      const id = await answered(f);
      await until(async () => (await stateOf(f, id)) === COORDINATOR_MESSAGE_STATE.FAILED);
      up(t3);
      await pause(200);
      expect(t3.calls()).toHaveLength(1);
      await backdate(f, 60_000);
      await until(async () => (await stateOf(f, id)) === COORDINATOR_MESSAGE_STATE.SENT);
      expect(t3.calls()).toHaveLength(2);
    });
  }, 60_000);

  test("after ten minutes with T3 closed, an answer arrives within a minute of it opening", async () => {
    const f = await fixture();
    const t3 = fakeT3();
    down(t3);
    const id = await answered(f);
    const look = 30_000;
    await whileRunning(
      f,
      t3,
      async ({ elapse }) => {
        for (let closed = 0; closed < 10 * 60_000; closed += look) {
          await elapse(look);
          await pause(250);
        }
        await until(async () => (await stateOf(f, id)) === COORDINATOR_MESSAGE_STATE.FAILED);
        up(t3);
        for (let open = 0; open < 60_000; open += look) {
          await elapse(look);
          await pause(250);
        }
        await until(async () => (await stateOf(f, id)) === COORDINATOR_MESSAGE_STATE.SENT);
      },
      { fakeTime: true },
    );
  }, 60_000);

  test("a person's retry does not wait for the backoff", async () => {
    const f = await fixture();
    const t3 = fakeT3();
    down(t3);
    await whileRunning(f, t3, async (outbox) => {
      const id = await answered(f);
      await until(async () => (await stateOf(f, id)) === COORDINATOR_MESSAGE_STATE.FAILED);
      up(t3);
      await Effect.runPromise(outbox.retryNow);
      expect(await stateOf(f, id)).toBe(COORDINATOR_MESSAGE_STATE.SENT);
    });
  }, 60_000);
});
