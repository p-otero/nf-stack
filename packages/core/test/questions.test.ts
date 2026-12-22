import { afterEach, describe, expect, test } from "bun:test";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import {
  COORDINATOR_MESSAGE_STATE,
  CoordinatorNotifier,
  NOTICE_DELIVERY,
  NOTICE_ERROR_KIND,
  QUESTION_STATE,
  answerOnBoard,
  askQuestion,
  drainCoordinatorMessages,
  findMessage,
  inboxView,
  listQuestions,
  notifierLayer,
  recordChatAnswer,
  withdrawQuestion,
} from "../src/index.ts";
import type { AskQuestionInput, CoordinatorMessage } from "../src/index.ts";
import { fakeT3 } from "./fake-t3.ts";
import type { FakeT3 } from "./fake-t3.ts";
import { addTask, cleanupAll, fixture, rejection } from "./helpers.ts";
import type { Fixture } from "./helpers.ts";
import { t3State } from "./t3-state.ts";

afterEach(cleanupAll);

const CHECKOUT = "thread-checkout-relaunch";
const SEARCH = "thread-catalog-search";

const ask = (f: Fixture, over: Partial<AskQuestionInput> = {}) =>
  f.run(
    askQuestion({
      projectId: f.projectId,
      threadId: CHECKOUT,
      title: "Can people buy without an account?",
      options: [
        { label: "Yes, ask only for an email", detail: "Fewest steps." },
        { label: "No, sign in first" },
      ],
      recommended: "1",
      why: "The order page already offers to create an account.",
      ...over,
    }),
  );

function sentT3(): FakeT3 {
  const t3 = fakeT3();
  t3.configure({
    json: { threadId: "any", messageId: "message-1", runId: null, delivery: "queued" },
  });
  return t3;
}

/** One delivery through a notifier over this store and the fake `t3`. */
const deliverWith = (f: Fixture, t3: FakeT3, state: string) =>
  function deliver(message: CoordinatorMessage) {
    return f.run(
      Effect.scoped(
        Effect.gen(function* () {
          const context = yield* Layer.build(notifierLayer({ env: t3.env, t3State: state }));
          return yield* Context.get(context, CoordinatorNotifier).deliverMessage(message);
        }),
      ),
    );
  };

const drainWith = (f: Fixture, t3: FakeT3, state: string) =>
  f.run(
    drainCoordinatorMessages({ backoffMs: () => 0 }).pipe(
      // Each test builds the sender over its own fixture's store.
      // oxlint-disable-next-line effecttsgo/strict-effect-provide
      Effect.provide(notifierLayer({ env: t3.env, t3State: state })),
    ),
  );

describe("asking", () => {
  test("stores the asking thread, this machine, the T3 environment and the blocked tasks", async () => {
    const f = await fixture();
    const blocked = await addTask(f, { title: "Checkout page" });
    const question = await ask(f, { environmentId: "env-local", blocks: [blocked.key] });

    expect(question).toMatchObject({
      key: "T-Q1",
      thread_id: CHECKOUT,
      machine_id: f.store.machine,
      environment_id: "env-local",
      state: QUESTION_STATE.WAITING,
      recommended: "o1",
      recommendation_reason: "The order page already offers to create an account.",
      blocks: [blocked.key],
      options: [
        { id: "o1", label: "Yes, ask only for an email", detail: "Fewest steps." },
        { id: "o2", label: "No, sign in first", detail: null },
      ],
    });
    expect((await ask(f)).key).toBe("T-Q2");
  });

  test("refuses a recommendation that is not an option and a block that is not a task", async () => {
    const f = await fixture();
    expect((await rejection(ask(f, { recommended: "3" }))).message).toContain("not one of");
    expect((await rejection(ask(f, { blocks: ["T-99"] }))).message).toContain("T-099 not found");
    expect((await rejection(ask(f, { threadId: "not a thread" }))).message).toContain(
      "not a T3 thread id",
    );
  });

  test("keeps the thread's title from T3 for the coordinator's name", async () => {
    const f = await fixture();
    const state = t3State();
    state.db
      .prepare(
        "INSERT INTO orchestration_v2_projection_threads (thread_id, title, created_at) VALUES (?, ?, ?)",
      )
      .run(CHECKOUT, "Checkout relaunch", "2026-12-12T09:00:00.000Z");
    const question = await ask(f, { t3State: state.file });
    expect(question.thread_title).toBe("Checkout relaunch");
  });
});

describe("closing a question", () => {
  test("the asker withdraws it, or records an answer given in chat", async () => {
    const f = await fixture();
    const first = await ask(f);
    const second = await ask(f, {
      title: "Which countries do we ship to?",
      options: [],
      recommended: null,
      why: null,
    });
    const third = await ask(f, { title: "Keep the old search?" });

    const withdrawn = await f.run(withdrawQuestion(f.projectId, first.key, "decided by AUR-21"));
    expect(withdrawn).toMatchObject({
      state: QUESTION_STATE.WITHDRAWN,
      closed_by: "coordinator",
      close_reason: "decided by AUR-21",
    });
    const inChat = await f.run(recordChatAnswer(f.projectId, "q2", { text: "Spain and Portugal" }));
    expect(inChat).toMatchObject({
      key: second.key,
      state: QUESTION_STATE.ANSWERED_IN_CHAT,
      answer_text: "Spain and Portugal",
    });
    const byOption = await f.run(recordChatAnswer(f.projectId, third.key, { option: "2" }));
    expect(byOption.answer_option).toBe("o2");

    const waiting = await f.run(listQuestions({ projectId: f.projectId, states: ["waiting"] }));
    expect(waiting).toEqual([]);
  });

  test("the first close wins and the second is refused with who closed it", async () => {
    const f = await fixture();
    const question = await ask(f);
    await f.run(answerOnBoard([{ question: question.id, option: "o1" }]));

    const late = await rejection(
      f.run(recordChatAnswer(f.projectId, question.key, { text: "yes" })),
    );
    expect(late.message).toContain(`${question.key} was already answered on the board by the user`);
    const result = await f.run(
      answerOnBoard([{ question: (await ask(f)).id, text: "no" }]).pipe(
        Effect.andThen(() => withdrawQuestion(f.projectId, question.key, "too late")),
        Effect.flip,
      ),
    );
    expect(result.message).toContain("already answered on the board");
  });
});

describe("answering on the board", () => {
  test("several answers for one thread travel as one message, in the order they were asked", async () => {
    const f = await fixture();
    const first = await ask(f);
    const second = await ask(f, {
      title: "Which countries do we ship to?",
      options: [],
      recommended: null,
      why: null,
    });

    const result = await f.run(
      answerOnBoard([
        { question: second.id, text: "Spain and Portugal" },
        { question: first.id, option: "o1", text: "Check it again at 50,000 orders" },
      ]),
    );

    expect(result.outcomes.map((outcome) => outcome.outcome)).toEqual(["answered", "answered"]);
    expect(result.messages).toHaveLength(1);
    expect(result.messages[0]).toMatchObject({
      thread_id: CHECKOUT,
      state: COORDINATOR_MESSAGE_STATE.PENDING,
      machine_id: f.store.machine,
      text: [
        "2 answers from the board.",
        "1. Can people buy without an account? (T-Q1) → Yes, ask only for an email",
        "   Note: Check it again at 50,000 orders",
        "2. Which countries do we ship to? (T-Q2) → Spain and Portugal",
      ].join("\n"),
    });
    const closed = await f.run(listQuestions({ projectId: f.projectId }));
    const sent = result.messages[0]?.id ?? null;
    expect(closed.map((question) => question.message_id)).toEqual([sent, sent]);
  });

  test("with two coordinators in one project, each answer reaches only the thread that asked", async () => {
    const f = await fixture();
    const t3 = sentT3();
    const state = t3State();
    const checkout = await ask(f);
    const search = await ask(f, {
      threadId: SEARCH,
      title: "Which search engine do we use?",
      options: [{ label: "The database we already have" }, { label: "A hosted service" }],
    });

    const { messages } = await f.run(
      answerOnBoard([
        { question: checkout.id, option: "o2" },
        { question: search.id, option: "o1" },
      ]),
    );
    const deliver = deliverWith(f, t3, state.file);
    for (const message of messages) await deliver(message);

    const calls = t3.calls();
    expect(calls.map((call) => call.argv)).toEqual([
      ["thread", "send", "--json", CHECKOUT, "-"],
      ["thread", "send", "--json", SEARCH, "-"],
    ]);
    expect(calls[0]?.stdin).toContain("Can people buy without an account?");
    expect(calls[0]?.stdin).not.toContain("search engine");
    expect(calls[1]?.stdin).toContain("Which search engine do we use? (T-Q2) → The database");
    expect(calls[1]?.stdin).not.toContain("account");
    for (const message of messages) {
      expect(await f.run(findMessage(message.id))).toMatchObject({
        state: COORDINATOR_MESSAGE_STATE.SENT,
        delivery: NOTICE_DELIVERY.QUEUED,
      });
    }
  });

  test("a question closed a moment ago is refused on its own and the rest is sent", async () => {
    const f = await fixture();
    const gone = await ask(f);
    const open = await ask(f, { title: "Keep the old search?" });
    await f.run(withdrawQuestion(f.projectId, gone.key, "no longer needed"));

    const result = await f.run(
      answerOnBoard([
        { question: gone.id, option: "o1" },
        { question: open.id, option: "o2" },
      ]),
    );

    expect(result.outcomes).toEqual([
      {
        question: gone.id,
        key: null,
        outcome: "refused",
        reason: expect.stringContaining("was already withdrawn"),
      },
      { question: open.id, key: open.key, outcome: "answered" },
    ]);
    expect(result.messages).toHaveLength(1);
    expect(result.messages[0]?.text).toStartWith("1 answer from the board.");
  });

  test("an answer needs an option of the question or text", async () => {
    const f = await fixture();
    const question = await ask(f);
    const { outcomes, messages } = await f.run(
      answerOnBoard([{ question: question.id }, { question: question.id, option: "o9" }]),
    );
    expect(outcomes.map((outcome) => outcome.outcome)).toEqual(["refused", "refused"]);
    expect(messages).toEqual([]);
  });
});

describe("delivering answers", () => {
  test("a message never expires: days later and after many failed tries it is still sent", async () => {
    const f = await fixture();
    const t3 = fakeT3();
    t3.configure({ stderr: "no running T3 Code server", exitCode: 1 });
    const state = t3State();
    const question = await ask(f);
    const { messages } = await f.run(answerOnBoard([{ question: question.id, option: "o1" }]));
    const id = messages[0]?.id ?? "";

    for (let i = 0; i < 7; i++) await drainWith(f, t3, state.file);
    await f.sql(
      "UPDATE coordinator_messages SET created_at = '2026-01-01T00:00:00.000Z' WHERE id = ?",
      id,
    );
    expect(await f.run(findMessage(id))).toMatchObject({
      state: COORDINATOR_MESSAGE_STATE.FAILED,
      error_kind: NOTICE_ERROR_KIND.SERVER_NOT_RUNNING,
      tries: 7,
    });

    t3.configure({ json: { threadId: CHECKOUT, messageId: "message-9", delivery: "started" } });
    await drainWith(f, t3, state.file);

    expect(await f.run(findMessage(id))).toMatchObject({
      state: COORDINATOR_MESSAGE_STATE.SENT,
      t3_message_id: "message-9",
      tries: 8,
    });
  });

  test("a thread that is gone stops the drain until a person sends it again", async () => {
    const f = await fixture();
    const t3 = fakeT3();
    t3.configure({ stderr: `Thread '${CHECKOUT}' was not found.`, exitCode: 1 });
    const state = t3State();
    const question = await ask(f);
    const { messages } = await f.run(answerOnBoard([{ question: question.id, text: "yes" }]));

    await drainWith(f, t3, state.file);
    await drainWith(f, t3, state.file);

    expect(t3.calls()).toHaveLength(1);
    expect(await f.run(findMessage(messages[0]?.id ?? ""))).toMatchObject({
      state: COORDINATOR_MESSAGE_STATE.FAILED,
      error_kind: NOTICE_ERROR_KIND.THREAD_NOT_FOUND,
    });
  });
});

describe("the inbox view", () => {
  test("names each asking thread, counts what waits per project and keeps recent answers", async () => {
    const f = await fixture();
    const state = t3State();
    state.db
      .prepare(
        "INSERT INTO orchestration_v2_projection_threads (thread_id, title, created_at) VALUES (?, ?, ?)",
      )
      .run(SEARCH, "Catalog search", "2026-12-12T09:00:00.000Z");
    const blocked = await addTask(f, { title: "Search page" });
    const answered = await ask(f);
    await ask(f, { threadId: SEARCH, title: "Which engine?", blocks: [blocked.key] });
    await f.run(answerOnBoard([{ question: answered.id, option: "o1" }]));
    const projects = await f.store.listProjects();

    const view = await f.run(
      inboxView({
        projectId: f.projectId,
        projects,
        at: new Date().toISOString(),
        timeZone: "UTC",
        t3State: state.file,
        taskTitles: new Map([[blocked.key, "Search page"]]),
      }),
    );

    expect(view.waiting).toEqual({ T: 1 });
    expect(view.questions.map((question) => [question.key, question.state])).toEqual([
      ["T-Q2", "waiting"],
      ["T-Q1", "answered"],
    ]);
    expect(view.questions[0]?.blocks).toEqual([{ id: blocked.key, title: "Search page" }]);
    expect(view.coordinators.map((coordinator) => coordinator.title)).toEqual([
      "Catalog search",
      expect.stringMatching(/^Coordinator, asked \d+ \w+$/),
    ]);
    expect(view.messages).toHaveLength(1);
  });
});
