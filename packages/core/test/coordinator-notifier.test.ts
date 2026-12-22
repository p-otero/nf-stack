import { afterEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import {
  ACTOR_ROLE,
  COORDINATOR_NOTICE_STATE,
  CoordinatorNotifier,
  NOTICE_DELIVERY,
  NOTICE_ERROR_KIND,
  neverReachedT3,
  notifierLayer,
  registerCoordinatorThread,
} from "../src/index.ts";
import type { CoordinatorNotice } from "../src/index.ts";
import { fakeT3 } from "./fake-t3.ts";
import type { FakeT3 } from "./fake-t3.ts";
import { addTask, cleanupAll, fixture, tempDir } from "./helpers.ts";
import type { Fixture } from "./helpers.ts";
import { t3State, userMessage } from "./t3-state.ts";

afterEach(cleanupAll);

const THREAD = "thread-meta-1";

interface NotifierOptions {
  readonly t3: FakeT3;
  readonly t3State: string;
  readonly timeoutMs?: number;
  readonly env?: Record<string, string | undefined>;
}

interface Board extends Fixture {
  deliver(notice: CoordinatorNotice): Promise<CoordinatorNotice | null>;
  /** The store's newest notice, as the drain would read it. */
  latest(): Promise<CoordinatorNotice>;
}

/** A sender for this store, bounded as the given options say. */
function deliverFor(f: Fixture, options: NotifierOptions) {
  const layer = notifierLayer({
    env: options.env ?? options.t3.env,
    t3State: options.t3State,
    timeoutMs: options.timeoutMs,
  });
  return (notice: CoordinatorNotice) =>
    f.run(
      Effect.scoped(
        Effect.gen(function* () {
          const context = yield* Layer.build(layer);
          return yield* Context.get(context, CoordinatorNotifier).deliver(notice);
        }),
      ),
    );
}

async function board(options: NotifierOptions): Promise<Board> {
  const f = await fixture();
  await f.run(registerCoordinatorThread(f.projectId, THREAD));
  const deliver = deliverFor(f, options);
  const latest = async () => {
    const notices = await f.store.listLatestNotices(f.projectId);
    const notice = notices[0];
    if (notice === undefined) throw new Error("expected one notice");
    return notice;
  };
  return { ...f, deliver, latest };
}

async function enqueue(
  f: Fixture,
  options: { threadId?: string | null; text?: string } = {},
): Promise<CoordinatorNotice> {
  const task = await addTask(f);
  await f.store.event(task.id, "review_rejected", ACTOR_ROLE.USER, { note: "again" });
  const events = await f.store.listEvents(f.projectId, task.key);
  const eventId = events.at(-1)?.id;
  if (eventId === undefined) throw new Error("the rejected task has no event");
  return f.store.enqueueNotice(f.projectId, task.key, {
    taskEventId: eventId,
    threadId: options.threadId === undefined ? THREAD : options.threadId,
    text: options.text ?? `${task.key} rejected on the board: again`,
  });
}

function sent(json: Record<string, unknown>): FakeT3 {
  const t3 = fakeT3();
  t3.configure({ json });
  return t3;
}

describe("coordinator notifier", () => {
  test("runs t3 thread send with the notice's thread, and its text on stdin", async () => {
    const t3 = sent({
      threadId: THREAD,
      messageId: "message-1",
      runId: "run-1",
      status: "running",
      delivery: NOTICE_DELIVERY.STARTED,
    });
    const state = t3State();
    const f = await board({
      t3,
      t3State: state.file,
      env: { ...t3.env, T3CODE_CLI_PATH: join(tempDir(), "absent-t3") },
    });
    const notice = await enqueue(f);

    const delivered = await f.deliver(notice);

    expect(t3.calls()).toEqual([
      { argv: ["thread", "send", "--json", THREAD, "-"], stdin: notice.text },
    ]);
    expect(delivered).toMatchObject({
      state: COORDINATOR_NOTICE_STATE.SENT,
      delivery: NOTICE_DELIVERY.STARTED,
      t3_message_id: "message-1",
      t3_run_id: "run-1",
      error_kind: null,
      reason: null,
      tries: 1,
    });
  });

  test("a queued result is stored as queued", async () => {
    const t3 = sent({
      threadId: THREAD,
      messageId: "message-2",
      runId: "run-2",
      status: "queued",
      delivery: NOTICE_DELIVERY.QUEUED,
    });
    const f = await board({ t3, t3State: t3State().file });

    const delivered = await f.deliver(await enqueue(f));

    expect(delivered).toMatchObject({
      state: COORDINATOR_NOTICE_STATE.SENT,
      delivery: NOTICE_DELIVERY.QUEUED,
      t3_message_id: "message-2",
      t3_run_id: "run-2",
    });
  });

  test('a comment with &|"%^ reaches t3 on stdin byte-for-byte', async () => {
    const t3 = sent({
      threadId: THREAD,
      messageId: "message-3",
      runId: "run-3",
      delivery: "started",
    });
    const f = await board({ t3, t3State: t3State().file });
    const text = `T-1 rejected on the board: a &|"%^ b \\ %PATH% 'quoted' <tag>`;

    const delivered = await f.deliver(await enqueue(f, { text }));

    expect(t3.calls()).toEqual([{ argv: ["thread", "send", "--json", THREAD, "-"], stdin: text }]);
    expect(delivered?.text).toBe(text);
  });

  test("a missing t3 command fails with t3_missing and runs nothing", async () => {
    const t3 = fakeT3();
    const f = await board({
      t3,
      t3State: t3State().file,
      env: { ...t3.env, NF_T3_CLI: join(tempDir(), "absent-t3.cmd") },
    });

    const delivered = await f.deliver(await enqueue(f));

    expect(delivered).toMatchObject({
      state: COORDINATOR_NOTICE_STATE.FAILED,
      error_kind: NOTICE_ERROR_KIND.T3_MISSING,
      t3_message_id: null,
      t3_run_id: null,
      tries: 0,
    });
    expect(delivered?.reason).toContain("absent-t3.cmd");
    expect(t3.calls()).toEqual([]);
  });

  test("each failure t3 reports maps to its error kind", async () => {
    const failures = [
      {
        stderr:
          "No running T3 Code server uses C:\\Users\\someone\\.t3. Start T3 Code, then retry.",
        kind: NOTICE_ERROR_KIND.SERVER_NOT_RUNNING,
      },
      {
        stderr: "Could not reach the T3 Code server at http://127.0.0.1:3773. connect ECONNREFUSED",
        kind: NOTICE_ERROR_KIND.UNREACHABLE,
      },
      { stderr: `Thread ${THREAD} was not found.`, kind: NOTICE_ERROR_KIND.THREAD_NOT_FOUND },
      { stderr: `Thread ${THREAD} is deleted.`, kind: NOTICE_ERROR_KIND.THREAD_NOT_FOUND },
      { stderr: "The message is empty.", kind: NOTICE_ERROR_KIND.REJECTED },
      { stderr: `Thread ${THREAD} is archived.`, kind: NOTICE_ERROR_KIND.REJECTED },
      {
        stderr: `Thread ${THREAD} is waiting on 2 questions. Answer them in T3 Code.`,
        kind: NOTICE_ERROR_KIND.REJECTED,
      },
      {
        stderr: "The server refused the arguments: message is too long",
        kind: NOTICE_ERROR_KIND.REJECTED,
      },
      {
        stderr: "This T3 Code server has no t3_thread_send tool. Update T3 Code, then retry.",
        kind: NOTICE_ERROR_KIND.REJECTED,
      },
      {
        stderr: "T3 Code has moved or been removed. Open the app once to update this command.",
        kind: NOTICE_ERROR_KIND.T3_MISSING,
      },
      { stderr: "connect ECONNREFUSED: Connection refused", kind: NOTICE_ERROR_KIND.UNREACHABLE },
      { stderr: "invalid response from server", kind: NOTICE_ERROR_KIND.UNREACHABLE },
    ];
    const t3 = fakeT3();
    const f = await board({ t3, t3State: t3State().file });

    for (const failure of failures) {
      t3.configure({ stderr: failure.stderr, exitCode: 1 });
      const delivered = await f.deliver(await enqueue(f));
      expect(delivered).toMatchObject({
        state: COORDINATOR_NOTICE_STATE.FAILED,
        error_kind: failure.kind,
        reason: failure.stderr,
        tries: neverReachedT3(failure.kind) ? 0 : 1,
      });
    }
    expect(t3.calls()).toHaveLength(failures.length);
  });

  test("a success that prints no JSON result is a rejection", async () => {
    const t3 = fakeT3();
    t3.configure({ stdout: "Queued." });
    const f = await board({ t3, t3State: t3State().file });

    const delivered = await f.deliver(await enqueue(f));

    expect(delivered).toMatchObject({
      state: COORDINATOR_NOTICE_STATE.FAILED,
      error_kind: NOTICE_ERROR_KIND.REJECTED,
      reason: "Queued.",
    });
  });

  test("a timeout that landed is marked sent without calling t3 again", async () => {
    const t3 = sent({
      threadId: THREAD,
      messageId: "message-4",
      runId: "run-4",
      delivery: "started",
    });
    const state = t3State();
    const f = await board({ t3, t3State: state.file, timeoutMs: 500 });
    const notice = await enqueue(f);
    t3.configure({ delayMs: 800 });

    const timedOut = await f.deliver(notice);

    expect(timedOut).toMatchObject({
      state: COORDINATOR_NOTICE_STATE.FAILED,
      error_kind: NOTICE_ERROR_KIND.UNREACHABLE,
      reason: "t3 did not answer within 500 ms",
    });
    const calls = t3.calls().length;
    expect(calls).toBeLessThanOrEqual(1);

    userMessage(state.db, {
      id: "message-landed",
      thread: THREAD,
      run: "run-landed",
      text: notice.text,
      createdAt: notice.created_at,
    });
    t3.configure({ json: { threadId: THREAD, messageId: "message-5", runId: "run-5" } });
    const landed = await deliverFor(f, { t3, t3State: state.file })(await f.latest());

    expect(landed).toMatchObject({
      state: COORDINATOR_NOTICE_STATE.SENT,
      delivery: NOTICE_DELIVERY.STARTED,
      t3_message_id: "message-landed",
      t3_run_id: "run-landed",
      reason: null,
      tries: 2,
    });
    expect(t3.calls()).toHaveLength(calls);
  });

  test("Notify again after a timeout that did arrive does not send the notice twice", async () => {
    const t3 = sent({ threadId: THREAD, messageId: "message-6", runId: "run-6" });
    const state = t3State();
    const f = await board({ t3, t3State: state.file, timeoutMs: 300 });
    const notice = await enqueue(f);
    t3.configure({ delayMs: 800 });

    expect(await f.deliver(notice)).toMatchObject({
      state: COORDINATOR_NOTICE_STATE.FAILED,
      error_kind: NOTICE_ERROR_KIND.UNREACHABLE,
      tries: 1,
    });
    const calls = t3.calls().length;
    userMessage(state.db, {
      id: "message-landed",
      thread: THREAD,
      run: "run-landed",
      text: notice.text,
      createdAt: notice.created_at,
    });
    t3.configure({ json: { threadId: THREAD, messageId: "message-twice", runId: "run-twice" } });

    const requeued = await f.store.requeueNotice(notice.id);
    expect(requeued).toMatchObject({ state: COORDINATOR_NOTICE_STATE.PENDING, error_kind: null });
    const retried = await deliverFor(f, { t3, t3State: state.file })(requeued);

    expect(t3.calls()).toHaveLength(calls);
    expect(retried).toMatchObject({
      state: COORDINATOR_NOTICE_STATE.SENT,
      t3_message_id: "message-landed",
      t3_run_id: "run-landed",
    });
  });

  test("an error t3 does not explain is treated as unreachable, so it is retried", async () => {
    const t3 = fakeT3();
    t3.configure({ stderr: "SQLITE_BUSY: database is locked", exitCode: 1 });
    const f = await board({ t3, t3State: t3State().file });

    expect(await f.deliver(await enqueue(f))).toMatchObject({
      state: COORDINATOR_NOTICE_STATE.FAILED,
      error_kind: NOTICE_ERROR_KIND.UNREACHABLE,
      reason: "SQLITE_BUSY: database is locked",
    });
  });

  test("a row left sending that already landed is marked sent", async () => {
    const t3 = sent({ threadId: THREAD, messageId: "message-crash", runId: "run-crash" });
    const state = t3State();
    const f = await board({ t3, t3State: state.file });
    const notice = await enqueue(f);
    expect(await f.store.claimNotice(notice.id)).toBe(true);
    const crashed = await f.latest();
    expect(crashed.state).toBe(COORDINATOR_NOTICE_STATE.SENDING);

    userMessage(state.db, {
      id: "message-crashed",
      thread: THREAD,
      run: "run-crashed",
      text: notice.text,
      createdAt: notice.created_at,
    });
    const delivered = await f.deliver(crashed);

    expect(delivered).toMatchObject({
      state: COORDINATOR_NOTICE_STATE.SENT,
      delivery: NOTICE_DELIVERY.STARTED,
      t3_message_id: "message-crashed",
      t3_run_id: "run-crashed",
    });
    expect(t3.calls()).toEqual([]);
  });

  test("a timed-out send whose message did not land is sent again", async () => {
    const t3 = sent({ threadId: THREAD, messageId: "message-6", runId: "run-6" });
    const state = t3State();
    const f = await board({ t3, t3State: state.file, timeoutMs: 500 });
    const notice = await enqueue(f);
    t3.configure({ delayMs: 800 });
    await f.deliver(notice);
    const calls = t3.calls().length;

    userMessage(state.db, {
      id: "message-other",
      thread: THREAD,
      run: "run-other",
      text: `${notice.text} (another decision)`,
      createdAt: notice.created_at,
    });
    t3.configure({ json: { threadId: THREAD, messageId: "message-6", runId: "run-6" } });
    const again = await deliverFor(f, { t3, t3State: state.file })(await f.latest());

    expect(again).toMatchObject({
      state: COORDINATOR_NOTICE_STATE.SENT,
      t3_message_id: "message-6",
      t3_run_id: "run-6",
    });
    expect(t3.calls()).toHaveLength(calls + 1);
  });

  test("a thread that is not a registered coordinator is never sent to", async () => {
    const t3 = sent({ threadId: THREAD, messageId: "message-7", runId: "run-7" });
    const f = await board({ t3, t3State: t3State().file });

    const stranger = await f.deliver(await enqueue(f, { threadId: "thread-stranger" }));
    const malformed = await f.deliver(await enqueue(f, { threadId: "thread 1 & calc" }));

    expect(stranger).toMatchObject({
      state: COORDINATOR_NOTICE_STATE.FAILED,
      error_kind: NOTICE_ERROR_KIND.THREAD_NOT_FOUND,
    });
    expect(stranger?.reason).toContain("thread-stranger");
    expect(malformed).toMatchObject({
      state: COORDINATOR_NOTICE_STATE.FAILED,
      error_kind: NOTICE_ERROR_KIND.THREAD_NOT_FOUND,
    });
    expect(t3.calls()).toEqual([]);
  });

  test("a notice without a coordinator or held by another sender is not sent", async () => {
    const t3 = sent({ threadId: THREAD, messageId: "message-8", runId: "run-8" });
    const f = await board({ t3, t3State: t3State().file });

    expect(await f.deliver(await enqueue(f, { threadId: null }))).toBeNull();
    const claimed = await enqueue(f);
    expect(await f.store.claimNotice(claimed.id)).toBe(true);
    expect(await f.deliver(claimed)).toBeNull();
    expect(t3.calls()).toEqual([]);
  });

  test("a timeout, then a stopped server, then the first try landing: nothing is sent twice", async () => {
    const t3 = sent({ threadId: THREAD, messageId: "message-7", runId: "run-7" });
    const state = t3State();
    const f = await board({ t3, t3State: state.file, timeoutMs: 300 });
    const notice = await enqueue(f);
    t3.configure({ delayMs: 800 });
    expect((await f.deliver(notice))?.error_kind).toBe(NOTICE_ERROR_KIND.UNREACHABLE);

    const deliver = deliverFor(f, { t3, t3State: state.file });
    t3.configure({
      stderr: "No running T3 Code server uses C:\\t3. Start T3 Code, then retry.",
      exitCode: 1,
    });
    expect(await deliver(await f.latest())).toMatchObject({
      state: COORDINATOR_NOTICE_STATE.FAILED,
      error_kind: NOTICE_ERROR_KIND.SERVER_NOT_RUNNING,
      tries: 1,
    });
    const calls = t3.calls().length;
    userMessage(state.db, {
      id: "message-first-try",
      thread: THREAD,
      run: "run-first-try",
      text: notice.text,
      createdAt: notice.created_at,
    });
    t3.configure({ json: { threadId: THREAD, messageId: "message-twice", runId: "run-twice" } });

    const third = await deliver(await f.latest());

    expect(t3.calls()).toHaveLength(calls);
    expect(third).toMatchObject({
      state: COORDINATOR_NOTICE_STATE.SENT,
      t3_message_id: "message-first-try",
      tries: 2,
    });
  });
});
