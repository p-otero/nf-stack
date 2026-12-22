import { afterEach, describe, expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import {
  ACTOR_ROLE,
  COORDINATOR_NOTICE_STATE,
  NOTICE_DELIVERY,
  NOTICE_ERROR_KIND,
  drainCoordinatorNotices,
  notifierLayer,
  registerCoordinatorThread,
} from "../src/index.ts";
import type { CoordinatorNotice, NoticeDrainOptions } from "../src/index.ts";
import { fakeT3 } from "./fake-t3.ts";
import type { FakeT3 } from "./fake-t3.ts";
import { t3State, userMessage } from "./t3-state.ts";
import type { T3State } from "./t3-state.ts";
import { addTask, cleanupAll, fixture } from "./helpers.ts";
import type { Fixture } from "./helpers.ts";

afterEach(cleanupAll);

const THREAD = "thread-meta-1";

interface Board extends Fixture {
  readonly t3: FakeT3;
  readonly state: T3State;
  drain(options?: NoticeDrainOptions): Promise<void>;
  latest(): Promise<CoordinatorNotice>;
}

async function board(): Promise<Board> {
  const f = await fixture();
  await f.run(registerCoordinatorThread(f.projectId, THREAD));
  const t3 = fakeT3();
  const state = t3State();
  const drain = (options: NoticeDrainOptions = {}) =>
    f.run(
      drainCoordinatorNotices(options).pipe(
        // Each test builds the sender over its own fixture's store.
        // oxlint-disable-next-line effecttsgo/strict-effect-provide
        Effect.provide(notifierLayer({ env: t3.env, t3State: state.file })),
      ),
    );
  const latest = async () => {
    const notices = await f.store.listLatestNotices(f.projectId);
    const notice = notices[0];
    if (notice === undefined) throw new Error("expected one notice");
    return notice;
  };
  return { ...f, t3, state, drain, latest };
}

function sent(t3: FakeT3): void {
  t3.configure({
    json: {
      threadId: THREAD,
      messageId: "message-1",
      runId: "run-1",
      status: "running",
      delivery: NOTICE_DELIVERY.STARTED,
    },
  });
}

async function enqueue(f: Fixture): Promise<CoordinatorNotice> {
  const task = await addTask(f);
  await f.store.event(task.id, "review_rejected", ACTOR_ROLE.USER, { note: "again" });
  const events = await f.store.listEvents(f.projectId, task.key);
  const eventId = events.at(-1)?.id;
  if (eventId === undefined) throw new Error("the rejected task has no event");
  return f.store.enqueueNotice(f.projectId, task.key, {
    taskEventId: eventId,
    threadId: THREAD,
    text: `${task.key} rejected on the board: again`,
  });
}

const ago = (ms: number): string => new Date(Date.now() - ms).toISOString();

const backdate = (f: Fixture, id: string, ms: number) =>
  f.sql("UPDATE coordinator_notices SET updated_at = ? WHERE id = ?", ago(ms), id);

const HOUR = 60 * 60 * 1000;

describe("coordinator notice drain", () => {
  test("sends a pending notice and records what t3 answered", async () => {
    const f = await board();
    sent(f.t3);
    const notice = await enqueue(f);

    await f.drain();

    expect(f.t3.calls()).toEqual([
      { argv: ["thread", "send", "--json", THREAD, "-"], stdin: notice.text },
    ]);
    expect(await f.latest()).toMatchObject({
      state: COORDINATOR_NOTICE_STATE.SENT,
      delivery: NOTICE_DELIVERY.STARTED,
      t3_message_id: "message-1",
      tries: 1,
    });
  });

  test("a failed notice waits out its backoff before the next try", async () => {
    const f = await board();
    f.t3.configure({ stderr: "Could not reach the T3 Code server at http://t3.", exitCode: 1 });
    const notice = await enqueue(f);

    await f.drain();
    expect(await f.latest()).toMatchObject({
      state: COORDINATOR_NOTICE_STATE.FAILED,
      error_kind: NOTICE_ERROR_KIND.UNREACHABLE,
      tries: 1,
    });

    sent(f.t3);
    await f.drain();
    expect((await f.latest()).state).toBe(COORDINATOR_NOTICE_STATE.FAILED);
    expect(f.t3.calls()).toHaveLength(1);

    await backdate(f, notice.id, 2 * 60_000);
    await f.drain();
    expect(await f.latest()).toMatchObject({
      state: COORDINATOR_NOTICE_STATE.SENT,
      tries: 2,
    });
    expect(f.t3.calls()).toHaveLength(2);
  });

  test("a try that found T3 closed waits 30 seconds and never uses up the limit", async () => {
    const f = await board();
    f.t3.configure({ stderr: "No running T3 Code server uses C:\\t3.", exitCode: 1 });
    const notice = await enqueue(f);
    for (let i = 1; i <= 7; i++) {
      await f.drain();
      expect(f.t3.calls()).toHaveLength(i);
      expect(await f.latest()).toMatchObject({
        state: COORDINATOR_NOTICE_STATE.FAILED,
        error_kind: NOTICE_ERROR_KIND.SERVER_NOT_RUNNING,
        tries: 0,
      });
      await f.drain();
      expect(f.t3.calls()).toHaveLength(i);
      await backdate(f, notice.id, 30_000);
    }

    sent(f.t3);
    await f.drain();
    expect(await f.latest()).toMatchObject({ state: COORDINATOR_NOTICE_STATE.SENT, tries: 1 });
  }, 30_000);

  test("a notice an older nf gave up on because T3 was closed is tried again", async () => {
    const f = await board();
    sent(f.t3);
    await enqueue(f);
    await f.sql(
      "UPDATE coordinator_notices SET state = 'failed', error_kind = 'server_not_running', tries = 5, updated_at = ?",
      ago(60_000),
    );

    await f.drain();

    expect((await f.latest()).state).toBe(COORDINATOR_NOTICE_STATE.SENT);
  });

  test("a crashed send that lands after a try found T3 closed is not sent twice", async () => {
    const f = await board();
    f.t3.configure({ stderr: "No running T3 Code server uses C:\\t3.", exitCode: 1 });
    const notice = await enqueue(f);
    expect(await f.store.claimNotice(notice.id)).toBe(true);
    await backdate(f, notice.id, 5 * 60_000);
    await f.drain();
    expect(await f.latest()).toMatchObject({
      error_kind: NOTICE_ERROR_KIND.SERVER_NOT_RUNNING,
      tries: 0,
    });
    userMessage(f.state.db, {
      id: "message-landed",
      thread: THREAD,
      run: "run-landed",
      text: notice.text,
      createdAt: notice.created_at,
    });
    await backdate(f, notice.id, 60_000);

    await f.drain();

    expect(f.t3.calls()).toHaveLength(1);
    expect(await f.latest()).toMatchObject({
      state: COORDINATOR_NOTICE_STATE.SENT,
      t3_message_id: "message-landed",
    });
  });

  test("after five automatic tries the drain sends nothing more", async () => {
    const f = await board();
    sent(f.t3);
    const notice = await enqueue(f);
    await f.sql(
      "UPDATE coordinator_notices SET state = 'failed', error_kind = 'unreachable', tries = 5, updated_at = ? WHERE id = ?",
      ago(10 * 60_000),
      notice.id,
    );

    await f.drain();

    expect(f.t3.calls()).toEqual([]);
    expect(await f.latest()).toMatchObject({ state: COORDINATOR_NOTICE_STATE.FAILED, tries: 5 });
  });

  test("thread_not_found and rejected wait for a person", async () => {
    const f = await board();
    sent(f.t3);
    const missing = await enqueue(f);
    const refused = await enqueue(f);
    for (const [id, kind] of [
      [missing.id, NOTICE_ERROR_KIND.THREAD_NOT_FOUND],
      [refused.id, NOTICE_ERROR_KIND.REJECTED],
    ] as const) {
      await f.sql(
        "UPDATE coordinator_notices SET state = 'failed', error_kind = ?, tries = 1, updated_at = ? WHERE id = ?",
        kind,
        ago(10 * 60_000),
        id,
      );
    }

    await f.drain();

    expect(f.t3.calls()).toEqual([]);
    for (const notice of await f.store.listLatestNotices(f.projectId)) {
      expect(notice.state).toBe(COORDINATOR_NOTICE_STATE.FAILED);
    }
  });

  test("a notice older than a day becomes expired and is never sent", async () => {
    const f = await board();
    sent(f.t3);
    const notice = await enqueue(f);
    await f.sql(
      "UPDATE coordinator_notices SET created_at = ?, updated_at = ? WHERE id = ?",
      ago(25 * HOUR),
      ago(25 * HOUR),
      notice.id,
    );

    await f.drain();

    expect(f.t3.calls()).toEqual([]);
    expect(await f.latest()).toMatchObject({ state: COORDINATOR_NOTICE_STATE.EXPIRED, tries: 0 });
  });

  test("a stale sending row that landed is marked sent without a second send", async () => {
    const f = await board();
    sent(f.t3);
    const notice = await enqueue(f);
    expect(await f.store.claimNotice(notice.id)).toBe(true);
    await backdate(f, notice.id, 5 * 60_000);
    userMessage(f.state.db, {
      id: "message-landed",
      thread: THREAD,
      run: "run-landed",
      text: notice.text,
      createdAt: notice.created_at,
    });

    await f.drain();

    expect(f.t3.calls()).toEqual([]);
    expect(await f.latest()).toMatchObject({
      state: COORDINATOR_NOTICE_STATE.SENT,
      t3_message_id: "message-landed",
      t3_run_id: "run-landed",
    });
  });

  test("a stale sending row that did not land is sent again", async () => {
    const f = await board();
    sent(f.t3);
    const notice = await enqueue(f);
    expect(await f.store.claimNotice(notice.id)).toBe(true);
    await backdate(f, notice.id, 5 * 60_000);

    await f.drain();

    expect(f.t3.calls()).toHaveLength(1);
    expect(await f.latest()).toMatchObject({
      state: COORDINATOR_NOTICE_STATE.SENT,
      t3_message_id: "message-1",
    });
  });

  test("a row a live sender holds stays sending", async () => {
    const f = await board();
    sent(f.t3);
    const notice = await enqueue(f);
    expect(await f.store.claimNotice(notice.id)).toBe(true);

    await f.drain();

    expect(f.t3.calls()).toEqual([]);
    expect((await f.latest()).state).toBe(COORDINATOR_NOTICE_STATE.SENDING);
  });

  test("a sending row older than a day expires instead of being resent", async () => {
    const f = await board();
    sent(f.t3);
    const notice = await enqueue(f);
    expect(await f.store.claimNotice(notice.id)).toBe(true);
    await f.sql(
      "UPDATE coordinator_notices SET created_at = ?, updated_at = ? WHERE id = ?",
      ago(25 * HOUR),
      ago(25 * HOUR),
      notice.id,
    );

    await f.drain();

    expect(f.t3.calls()).toEqual([]);
    expect((await f.latest()).state).toBe(COORDINATOR_NOTICE_STATE.EXPIRED);
  });
});
