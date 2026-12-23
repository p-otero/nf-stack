// `@nf/core`, with every operation `nf.work` ports compared as it runs.
import * as Cause from "../../../packages/core/node_modules/effect/dist/Cause.js";
import * as Clock from "../../../packages/core/node_modules/effect/dist/Clock.js";
import * as Context from "../../../packages/core/node_modules/effect/dist/Context.js";
import * as Effect from "../../../packages/core/node_modules/effect/dist/Effect.js";
import * as Exit from "../../../packages/core/node_modules/effect/dist/Exit.js";
import * as Layer from "../../../packages/core/node_modules/effect/dist/Layer.js";
import * as SqlClient from "../../../packages/core/node_modules/effect/dist/sql/SqlClient.js";
import * as core from "../../../packages/core/src/index.ts";
import { changeStretches, taskChangeBase } from "../../../packages/core/src/attempts/change-range.ts";
import { compareCall, skip } from "./mirror.mjs";

export * from "../../../packages/core/src/index.ts";

const { CoordinatorNotifier, TaskStore } = core;

const snake = (name) => name.replaceAll(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
const wire = (input) =>
  input === null || input === undefined ? input : Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined).map(([key, value]) => [snake(key), value]));
const json = (value) => JSON.stringify(value ?? null);

const errorOf = (cause) => {
  const error = Cause.squash(cause);
  if (error instanceof core.NfError) return { code: error.code, answer: error.message };
  return { code: "broken", answer: String(error?.message ?? error) };
};

/** Whether an operation runs as part of one that is already being compared. */
const Inside = Context.Reference("nf/mirror/Inside", { defaultValue: () => false });
let last = Promise.resolve();
/** Waits for the comparisons before this one; answers how to let the next one in. */
const turn = () => {
  const before = last;
  let release;
  last = new Promise((done) => (release = done));
  return before.then(() => release);
};
/** The clock of the caller, stopped. */
const stopped = (clock, now) => Object.assign(Object.create(clock), { currentTimeMillisUnsafe: () => now, currentTimeMillis: Effect.succeed(now) });

/** Compares `effect` with the probe's answer to `request`; `services` holds the store it writes, if any. */
const mirror = (request, effect, { services, sender, at, anyOrder, render = json } = {}) =>
  Effect.gen(function* () {
    if (yield* Inside) return yield* effect;
    const outer = yield* Effect.context();
    const now = at ?? (yield* Clock.currentTimeMillis);
    const still = stopped(yield* Clock.Clock, now);
    const inside = effect.pipe(Effect.provideService(Inside, true), Effect.provideService(Clock.Clock, still));
    const store = services === undefined ? undefined : (yield* services.sql.unsafe("PRAGMA database_list")).find((db) => db.name === "main").file;
    let exit;
    const comparison = {
      request: { ...request, machine: services?.store.machine ?? "", t3_state: sender?.t3State ?? request.t3_state ?? "", timeout_ms: sender?.timeoutMs },
      store,
      t3: sender === undefined ? undefined : (sender.env ?? process.env),
      now,
      render,
      anyOrder,
      operation: async () => {
        exit = await Effect.runPromiseExitWith(outer)(inside);
        return Exit.isSuccess(exit) ? { value: exit.value } : { error: errorOf(exit.cause) };
      },
    };
    yield* Effect.promise(async () => {
      const release = await turn();
      await compareCall(comparison).finally(release);
    });
    return yield* exit;
  });

const withStore = (make) =>
  Effect.gen(function* () {
    const store = yield* TaskStore;
    const sql = yield* SqlClient.SqlClient;
    return yield* make({ store, sql });
  });
const inStore = (request, effect, render, at) => withStore((services) => mirror(request, effect, { services, render, at }));

const senders = new WeakMap();
const sending = (request, effect) =>
  Effect.gen(function* () {
    const sender = senders.get(yield* CoordinatorNotifier);
    if (sender !== undefined) return yield* withStore((services) => mirror(request, effect, { services, sender }));
    skip(request.op, "a sender of the test's own");
    return yield* effect;
  });

const attemptOps = (store, sql) => {
  const services = { store, sql };
  const op = (name, method, render) => (project, target, input) =>
    mirror({ op: name, project, target, input: wire(input) }, method(project, target, input), { services, render });
  return {
    ...store,
    startAttempt: op("start_attempt", store.startAttempt),
    updateAttempt: op("update_attempt", store.updateAttempt),
    finishAttempt: op("finish_attempt", store.finishAttempt, (done) => json({ attempt: done.attempt, review_block: done.reviewBlock })),
  };
};
export const storeLayer = (...args) =>
  Layer.effect(TaskStore, withStore(({ store, sql }) => Effect.succeed(TaskStore.of(attemptOps(store, sql))))).pipe(Layer.provideMerge(core.storeLayer(...args)));

export const reportAttempt = (project, target, input) =>
  inStore({ op: "report_attempt", project, target, t3_state: input.t3State, input: wire(input) }, core.reportAttempt(project, target, input), (done) =>
    json({ report: done.report, notes: done.notes }),
  );
export const deliverTask = (project, target, input) =>
  inStore(
    { op: "deliver_task", project, target, t3_state: input.t3State, input: { ...wire(input), pass: input.pass === core.PASS_ALL ? null : input.pass } },
    core.deliverTask(project, target, input),
    (done) => json({ task: done.task, attempt: done.attempt, passed: done.passed }),
  );
export const repairStart = (input) =>
  inStore({ op: "repair_start", project: input.task.project_id, target: input.repairOf, input: wire(input) }, core.repairStart(input), (done) => json(wire(done)));
/** The TypeScript puts `attempt_key` last in the attachments it reads back and second in a new one. */
const attachments = (request, effect) => withStore((services) => mirror(request, effect, { services, anyOrder: true }));
export const attachArtifact = (project, target, input) => attachments({ op: "attach_artifact", project, target, input: wire(input) }, core.attachArtifact(project, target, input));
export const detachArtifact = (project, target, input) => attachments({ op: "detach_artifact", project, target, input: wire(input) }, core.detachArtifact(project, target, input));

const asked = new Set();
/** Every range the attempts of a task can have, once for each state of them a caller asks about. */
const ranges = (root, attempts) =>
  Effect.gen(function* () {
    const state = JSON.stringify([root, attempts]);
    if ((yield* Inside) || asked.has(state)) return;
    asked.add(state);
    for (const attempt of attempts) {
      const input = { root, attempt, attempts };
      yield* mirror({ op: "change_base", target: attempt.key, input }, taskChangeBase(root, attempt, attempts));
      yield* mirror({ op: "change_stretches", target: attempt.key, input }, Effect.succeed(changeStretches(attempt, attempts).map((stretch) => stretch.key)));
    }
  });
export const decideReview = (input) =>
  Effect.andThen(
    ranges(input.root, input.attempts),
    inStore({ op: "decide_review", project: input.task.project_id, target: input.task.key, input: wire(input) }, core.decideReview(input)),
  );
const uiInput = (input) => ({ ...input, review: wire(input.review) ?? null });
export const uiChangeOf = (input) => Effect.andThen(ranges(input.root, input.attempts), mirror({ op: "ui_change_of", input: uiInput(input) }, core.uiChangeOf(input)));
export const taskUiChange = (input) => mirror({ op: "task_ui_change", input: uiInput(input) }, core.taskUiChange(input));
export const mergedMain = (root, range, attempts, configured) =>
  mirror({ op: "merged_main", input: { root, ...range, attempts, configured } }, core.mergedMain(root, range, attempts, configured));
export const uncommittedWork = (attempt, attempts) => mirror({ op: "uncommitted_work", target: attempt.key, input: { attempt, attempts } }, core.uncommittedWork(attempt, attempts));

const minutes = ({ stallMinutes, dispatchTimeoutMinutes, apply, bestEffort }) => wire({ stallMinutes, dispatchTimeoutMinutes, apply, bestEffort });
export const attemptLiveness = (project, options) => {
  const now = options.now ?? new Date();
  return inStore(
    { op: "attempt_liveness", project, t3_state: options.t3State, input: minutes(options) },
    core.attemptLiveness(project, { ...options, now }),
    json,
    now.getTime(),
  );
};
export const delegatedThreadBinding = (project, attempt, t3State) =>
  inStore({ op: "delegated_thread_binding", project, target: attempt.key, t3_state: t3State, input: { attempt } }, core.delegatedThreadBinding(project, attempt, t3State));

/** The TypeScript puts `blocks` last in a question; the shape of the contract has it among the rest. */
const questions = (request, effect) => withStore((services) => mirror(request, effect, { services, anyOrder: true }));
export const askQuestion = (input) =>
  questions({ op: "ask_question", project: input.projectId, t3_state: input.t3State ?? "", input: { ...wire(input), titled: typeof input.t3State === "string" } }, core.askQuestion(input));
export const withdrawQuestion = (project, target, reason, actor, closer) =>
  questions({ op: "withdraw_question", project, target, input: { ...wire(closer), ...wire({ actor }), reason } }, core.withdrawQuestion(project, target, reason, actor, closer));
export const recordChatAnswer = (project, target, answer, actor, closer) =>
  questions({ op: "record_chat_answer", project, target, input: { ...wire(closer), ...wire({ actor }), ...answer } }, core.recordChatAnswer(project, target, answer, actor, closer));
export const answerOnBoard = (answers) => inStore({ op: "answer_on_board", input: { answers } }, core.answerOnBoard(answers));

const limitsOf = ({ maxAgeMs, staleSendingMs, maxTries, backoffMs } = {}) => {
  if (backoffMs !== undefined && backoffMs({ error_kind: null, tries: 1 }) !== 0) return undefined;
  return wire({ maxAgeMs, staleSendingMs, maxTries: maxTries === Number.POSITIVE_INFINITY ? 0 : maxTries, backsOff: backoffMs === undefined });
};
const draining = (op, drain) => (options) => {
  const input = limitsOf(options);
  if (input !== undefined) return sending({ op, input }, drain(options));
  skip(op, "a wait of the test's own");
  return drain(options);
};
export const drainCoordinatorNotices = draining("drain_notices", core.drainCoordinatorNotices);
export const drainCoordinatorMessages = draining("drain_messages", core.drainCoordinatorMessages);
export const outboxWait = () => inStore({ op: "outbox_wait" }, core.outboxWait());
export const coordinatorOutbox = (options) =>
  Effect.map(core.coordinatorOutbox(options), (outbox) => ({
    ...outbox,
    retryNow: Effect.ignoreCause(options.provide(sending({ op: "outbox_retry" }, outbox.retryNow))),
  }));
export const notifierLayer = (options) =>
  Layer.effect(
    CoordinatorNotifier,
    withStore((services) =>
      Effect.map(CoordinatorNotifier, (inner) => {
        const op = (name, method) => (row) => mirror({ op: name, target: row.id, input: row }, method(row), { services, sender: options });
        const outer = CoordinatorNotifier.of({ deliver: op("deliver_notice", inner.deliver), deliverMessage: op("deliver_message", inner.deliverMessage) });
        senders.set(outer, options);
        return outer;
      }),
    ),
  ).pipe(Layer.provide(core.notifierLayer(options)));
