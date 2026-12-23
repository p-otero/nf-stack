// Questions, answers, notices and messages the TypeScript tests do not cover.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import * as Effect from "../../../packages/core/node_modules/effect/dist/Effect.js";
import { fakeT3 } from "../../../packages/core/test/fake-t3.ts";
import { addTask, cleanupAll, fixture, tempDir } from "../../../packages/core/test/helpers.ts";
import { t3State, userMessage } from "../../../packages/core/test/t3-state.ts";
import * as core from "./mirrored-core.mjs";

afterEach(cleanupAll);

const THREAD = "thread-checkout";
const OTHER = "thread-search";
/** The outcome, whichever it is: both sides must agree on it. */
const attempted = (f, effect) => f.run(effect).catch(() => undefined);

const asked = (f, input = {}) => attempted(f, core.askQuestion({ projectId: f.projectId, threadId: THREAD, title: "Which market?", ...input }));
const OPTIONS = [{ label: "Spain", detail: "first" }, { label: " Portugal " }, { label: "Sí, both", detail: "  " }];

describe("asking", () => {
  test("every way to name the recommended option", async () => {
    const f = await fixture();
    for (const recommended of ["0", "1", "3", "4", "01", "0003", "99999999999999999999999", "o2", "O2", " 2 ", "spain", "PORTUGAL", "SÍ, BOTH", "-1", "1.0", "２", "", "  ", "Italy", null])
      await asked(f, { options: OPTIONS, recommended, why: "it sells more" });
    await asked(f, { recommended: "1" });
    await asked(f, { why: "because" });
    await asked(f, { options: OPTIONS, why: "  " });
  });

  test("options, texts and threads that are refused or trimmed", async () => {
    const f = await fixture();
    for (const labels of [["Yes", "yes"], ["Yes", " YES "], ["É", "é"], ["ß", "SS"], ["İ", "i̇"], ["", "a"], ["  "], ["a\nb", "a"], ["o1", "o2"]])
      await asked(f, { options: labels.map((label) => ({ label })) });
    for (const title of ["", "   ", "  Trim me  ", "Two\nlines", "Ünïcode 😀 — ok"]) await asked(f, { title, context: `  ${title}  ` });
    for (const threadId of ["", "  ", "no spaces allowed", "thread:mcp:abc-1", "01JABC", "  thread-x  ", "thread/../x", "ñ", "a".repeat(300)]) await asked(f, { threadId });
    await asked(f, { environmentId: " env-1 " });
    await asked(f, { environmentId: "" });
  });

  test("the tasks it blocks and the title of the asker", async () => {
    const f = await fixture();
    const [one, two] = [await addTask(f), await addTask(f)];
    for (const blocks of [[one.key], [two.key, one.key], [one.key, one.key], ["t-1"], ["2"], ["T-999"], ["nonsense"], [""], [one.id]]) await asked(f, { blocks });
    const state = t3State();
    state.db.prepare("INSERT INTO orchestration_v2_projection_threads (thread_id, title) VALUES (?, ?), (?, ?)").run(THREAD, "Checkout 😀", OTHER, "");
    await asked(f, { t3State: state.file });
    await asked(f, { t3State: state.file, threadId: OTHER });
    await asked(f, { t3State: state.file, threadId: "thread-unknown" });
    await asked(f, { t3State: join(tempDir(), "absent.sqlite") });
    const broken = join(tempDir(), "broken.sqlite");
    writeFileSync(broken, "not a database, just some text that is long enough to be read as a header of one".repeat(20));
    await asked(f, { t3State: broken });
  });
});

describe("closing", () => {
  test("by every reference, thread and reason", async () => {
    const f = await fixture();
    for (let i = 0; i < 14; i += 1) await asked(f, { options: OPTIONS });
    const withdraw = (ref, reason, actor, closer) => attempted(f, core.withdrawQuestion(f.projectId, ref, reason, actor, closer));
    await withdraw("T-Q1", " not needed ");
    await withdraw("T-Q1", "again");
    await withdraw("t-q2", "lower case", "user");
    await withdraw("Q3", "without prefix");
    await withdraw("4", "a number");
    await withdraw("T-Q99", "missing");
    await withdraw("", "blank");
    await withdraw("T-Q5", "  ");
    await withdraw("T-Q5", "mine", undefined, { thread: THREAD, force: "no need" });
    await withdraw("T-Q6", "theirs", undefined, { thread: OTHER });
    await withdraw("T-Q6", "theirs", undefined, { thread: OTHER, force: "  " });
    await withdraw("T-Q6", "theirs", "worker", { thread: ` ${OTHER} `, force: " the other coordinator left " });
    await withdraw("T-Q7", "blank thread", undefined, { thread: "  " });
    const chat = (ref, answer, actor, closer) => attempted(f, core.recordChatAnswer(f.projectId, ref, answer, actor, closer));
    for (const option of ["0", "4", "Italy", "--recommend", ""]) await chat("T-Q8", { option });
    await chat("T-Q8", { option: "portugal", text: " both\nlines " });
    await chat("T-Q8", { text: "again" });
    await chat("T-Q9", { text: "  ", option: null });
    await chat("T-Q9", { option: "3" }, undefined, { thread: OTHER, force: "answered here" });
    await chat("T-Q10", { option: "1" }, undefined, { thread: OTHER });
    await chat("T-Q11", { option: "o1" }, "user", { thread: THREAD });
    await asked(f);
    await chat("T-Q15", { option: "1" });
    await chat("T-Q15", { text: "free text" });
  });

  test("the board's answers, together", async () => {
    const f = await fixture();
    const questions = [];
    for (const threadId of [THREAD, OTHER, THREAD, THREAD, OTHER, "thread-third", THREAD, THREAD]) questions.push(await asked(f, { threadId, options: OPTIONS, title: `For ${threadId} 😀` }));
    const [q1, q2, q3, q4, q5, q6, q7, q8] = questions.map((question) => question.id);
    await f.sql("UPDATE questions SET machine_id = 'another-machine' WHERE id = ?", q6);
    const send = (...answers) => attempted(f, core.answerOnBoard(answers));
    await send();
    await send({ question: "nothing", text: "x" });
    await send({ question: "" });
    await send(
      { question: q4, text: "line one\r\nline two\n\n  indented" },
      { question: q2, option: "o1" },
      { question: q1, option: "o2", text: " a note\nof two lines " },
      { question: q6, option: "o1" },
      { question: q3, option: "o9" },
      { question: q3, text: "  ", option: null },
      { question: q5, text: "😀 ñ → \"quoted\" \\ back" },
      { question: q1, option: "o1" },
    );
    await send({ question: "T-Q3", option: " o3 " });
    await send({ question: q7, option: "Spain" }, { question: q7, option: "O1" });
    await attempted(f, core.withdrawQuestion(f.projectId, "T-Q7", "gone"));
    await send({ question: q7, option: "o1" }, { question: q8, option: "o1", text: "" });
  });

  test("a message with more than nine answers", async () => {
    const f = await fixture();
    const questions = [];
    for (let i = 0; i < 12; i += 1) questions.push(await asked(f, { title: `Question ${i}` }));
    await attempted(f, core.answerOnBoard(questions.toReversed().map(({ id }, i) => ({ question: id, text: `answer\n${i}` }))));
  });
});

const lab = async (over = {}) => {
  const f = await fixture();
  const t3 = fakeT3();
  const state = over.state ?? t3State().file;
  await f.run(core.registerCoordinatorThread(f.projectId, THREAD));
  const layer = core.notifierLayer({ env: over.env?.(t3) ?? t3.env, t3State: state, timeoutMs: over.timeoutMs });
  const sending = (effect) => attempted(f, Effect.provide(effect, layer));
  const notice = async (text = "rejected") => {
    const task = await addTask(f);
    await f.store.event(task.id, "review_rejected", "user", { note: "again" });
    const taskEventId = (await f.store.listEvents(f.projectId, task.key)).at(-1).id;
    return f.store.enqueueNotice(f.projectId, task.key, { taskEventId, threadId: THREAD, text });
  };
  const message = async (text = "Yes", threadId = THREAD) => {
    const question = await asked(f, { threadId });
    return (await attempted(f, core.answerOnBoard([{ question: question.id, text }]))).messages[0];
  };
  const deliver = (row) => sending(Effect.flatMap(core.CoordinatorNotifier, (notifier) => (row.task_id === undefined ? notifier.deliverMessage(row) : notifier.deliver(row))));
  return { f, t3, state, sending, notice, message, deliver };
};
const TAKEN = { json: { threadId: THREAD, messageId: "message-1", runId: "run-1", delivery: "queued" } };

describe("sending", () => {
  const failures = [
    { stderr: "No running T3 Code server uses C:\\x.\nmore", exitCode: 1 },
    { stderr: "a warning first\nNo running T3 Code server uses C:\\x.", exitCode: 1 },
    { stderr: "T3 Code has moved or been removed. Open it.", exitCode: 1 },
    { stderr: "Could not reach the T3 Code server at http://t3.", exitCode: 1 },
    { stderr: "thread X-1 WAS NOT FOUND.", exitCode: 1 },
    { stderr: "Thread X-1 is deleted, sorry", exitCode: 1 },
    { stderr: "Thread X-1 is deletedly", exitCode: 1 },
    { stderr: "The message is empty.", exitCode: 2 },
    { stderr: "'x y' is not a thread id.", exitCode: 2 },
    { stderr: "Thread X-1 is archived; unarchive it", exitCode: 1 },
    { stderr: "Thread X-1 is waiting on an answer", exitCode: 1 },
    { stderr: "The server refused the arguments: bad", exitCode: 1 },
    { stderr: "The server refused the request: 403", exitCode: 1 },
    { stderr: "This T3 Code server has no t3_thread_send tool.", exitCode: 1 },
    { stderr: "\r\n  \r\n  Something else  \r\nsecond\r\n", exitCode: 7 },
    { stderr: "ñandú 😀", exitCode: 1 },
    { stderr: "", exitCode: 255 },
    { stderr: "  \n ", exitCode: 3 },
    { stdout: JSON.stringify(TAKEN.json), stderr: "", exitCode: 1 },
    { stderr: "x".repeat(100_000), exitCode: 1 },
    { stderr: `first\n${"x".repeat(100_000)}\nThread X-1 is archived`, exitCode: 1 },
  ];
  const answers = [
    "",
    "  \n",
    "not json",
    "first\nsecond",
    "{}",
    "[]",
    "null",
    '{"threadId":"t","messageId":"m"}',
    ' \r\n{"threadId":"t","messageId":"m","runId":null}\r\n',
    '{"threadId":"t","messageId":"m","runId":7}',
    '{"threadId":"t","messageId":"m","delivery":"started"}',
    '{"threadId":"t","messageId":"m","delivery":"later"}',
    '{"threadId":"t","messageId":"m","delivery":null}',
    '{"threadId":7,"messageId":"m"}',
    '{"threadId":"t"}',
    '{"threadId":"t","messageId":"m","extra":{"a":[1]}}',
    'warning\n{"threadId":"t","messageId":"m"}',
    '\uFEFF{"threadId":"t","messageId":"m"}',
    `{"threadId":"t","messageId":"${"m".repeat(30_000)}"}`,
    "y".repeat(100_000),
    `{"threadId":"t","messageId":"${"m".repeat(100_000)}"}`,
  ];
  for (const [name, results] of [["every failure text", failures], ["every answer", answers.map((stdout) => ({ stdout }))]])
    test(name, async () => {
      const { t3, notice, deliver } = await lab();
      for (const result of results) {
        t3.configure(result);
        await deliver(await notice());
      }
    });

  test("texts of every kind", async () => {
    const { t3, notice, message, deliver } = await lab();
    t3.configure(TAKEN);
    for (const text of ["ends in a line\n", "\r\nwindows\r\n", "%PATH% !x! ^ & | > < \"q\" 'q' `t` $HOME", "😀 ñ 漢字", "long ".repeat(30_000)]) {
      await deliver(await notice(text));
      await deliver(await message(text));
    }
  });

  test("launchers in odd places", async () => {
    for (const folder of ["with space", "with (parens) & more", "ñandú 漢字", "percent %TEMP%"]) {
      const { t3, notice, deliver } = await lab({
        env: (fake) => {
          const dir = join(tempDir(), folder);
          mkdirSync(dir);
          const launcher = join(dir, "t3.cmd");
          writeFileSync(launcher, `@echo off\r\ncall "${fake.command}" %*\r\n`);
          return { ...fake.env, NF_T3_CLI: launcher };
        },
      });
      t3.configure(TAKEN);
      await deliver(await notice());
    }
    for (const env of [{ NF_T3_CLI: "", T3CODE_CLI_PATH: "C:\\absent\\t3.exe" }, { NF_T3_CLI: "relative\\t3.cmd" }, { NF_T3_CLI: tempDir() }]) {
      const { notice, deliver } = await lab({ env: (fake) => ({ ...fake.env, ...env }) });
      await deliver(await notice());
    }
    const { t3, notice, deliver } = await lab({ env: (fake) => ({ ...fake.env, NF_T3_CLI: "", T3CODE_CLI_PATH: fake.command }) });
    t3.configure(TAKEN);
    await deliver(await notice());
  });

  test("a t3 that hangs, whatever the size of the text", async () => {
    const { t3, notice, message, deliver } = await lab({ timeoutMs: 700 });
    t3.configure({ ...TAKEN, delayMs: 1500 });
    await deliver(await notice());
    await deliver(await message("x".repeat(200_000)));
  });

  test("a message T3 already has is not sent again", async () => {
    const state = t3State();
    const { t3, f, notice, message, deliver } = await lab({ state: state.file });
    t3.configure(TAKEN);
    const at = (row, ms) => new Date(Date.parse(row.created_at) + ms).toISOString();
    let id = 0;
    const seen = (row, over) => userMessage(state.db, { id: `message:${(id += 1)}`, thread: THREAD, run: null, text: row.text, createdAt: at(row, 5), ...over });
    const row = await notice("landed");
    seen(row, { run: "run-9" });
    await deliver(row);
    const early = await notice("before it was written");
    seen(early, { createdAt: at(early, -60_000) });
    await deliver(early);
    const elsewhere = await notice("in another thread");
    seen(elsewhere, { thread: OTHER });
    await deliver(elsewhere);
    const almost = await notice("almost the same");
    seen(almost, { text: "almost the same " });
    await deliver(almost);
    const answer = await message("landed too");
    seen(answer);
    await deliver(answer);
    await f.sql("UPDATE coordinator_messages SET machine_id = 'another'");
    await deliver(await f.run(core.findMessage(answer.id)));
  });

  test("a T3 database that cannot be read keeps the notice for later", async () => {
    const broken = join(tempDir(), "broken.sqlite");
    writeFileSync(broken, "not a database, just some text that is long enough to be read as a header of one".repeat(20));
    const { t3, notice, message, sending, deliver } = await lab({ state: broken });
    t3.configure(TAKEN);
    await deliver(await notice());
    await deliver(await message());
    await sending(core.drainCoordinatorNotices({ backoffMs: () => 0 }));
    await sending(core.drainCoordinatorMessages({ backoffMs: () => 0 }));
  });

  test("a thread nobody registered, or none at all", async () => {
    const { f, t3, notice, message, deliver } = await lab();
    t3.configure(TAKEN);
    const row = await notice();
    for (const thread of ["thread-unregistered", "not a thread", null]) {
      await f.sql("UPDATE coordinator_notices SET thread_id = ?, state = 'pending' WHERE id = ?", thread, row.id);
      await deliver({ ...row, thread_id: thread });
    }
    const answer = await message();
    await f.sql("UPDATE coordinator_messages SET thread_id = 'not a thread'");
    await deliver({ ...answer, thread_id: "not a thread" });
    await deliver(answer);
  });
});

describe("draining", () => {
  const KINDS = [null, "server_not_running", "t3_missing", "unreachable", "thread_not_found", "rejected"];
  const ago = (ms) => new Date(Date.now() - ms).toISOString();
  const rows = async ({ f, notice, message }) => {
    const [notices, messages] = [[], []];
    for (const kind of KINDS)
      for (const [state, tries, age] of [["failed", 1, 20_000], ["failed", 1, 90_000], ["failed", 4, 400_000], ["failed", 5, 400_000], ["sending", 1, 30_000], ["sending", 1, 61_000]]) {
        if (kind === null && state === "failed") continue;
        notices.push([(await notice(`${kind} ${state} ${tries} ${age}`)).id, kind, state, tries, age]);
      }
    for (const [i, [, ...rest]] of notices.entries()) if (i % 3 === 0) messages.push([(await message(rest.join(" "))).id, ...rest]);
    for (const [table, list] of [["coordinator_notices", notices], ["coordinator_messages", messages]])
      for (const [id, kind, state, tries, age] of list) await f.sql(`UPDATE ${table} SET error_kind = ?, state = ?, tries = ?, updated_at = ? WHERE id = ?`, kind, state, tries, ago(age), id);
    await f.sql("UPDATE coordinator_notices SET created_at = ? WHERE rowid % 4 = 0", ago(25 * 3_600_000));
  };
  for (const [name, limits] of [
    ["the usual limits", {}],
    ["no wait", { backoffMs: () => 0 }],
    ["a person's retry", { backoffMs: () => 0, maxTries: Number.POSITIVE_INFINITY }],
    ["limits of its own", { maxAgeMs: 60_000, staleSendingMs: 10_000, maxTries: 2 }],
  ])
    test(`what is due with ${name}`, async () => {
      const own = await lab({ env: (fake) => ({ ...fake.env, NF_T3_CLI: "C:\\absent\\t3.cmd" }) });
      await rows(own);
      await attempted(own.f, core.outboxWait());
      await own.sending(core.drainCoordinatorNotices(limits));
      await own.sending(core.drainCoordinatorMessages(limits));
      await attempted(own.f, core.outboxWait());
    });

  test("the wait of each row alone", async () => {
    const own = await lab();
    await rows(own);
    const states = await own.f.sql("SELECT id, state FROM coordinator_notices");
    const later = await own.f.sql("SELECT id, state FROM coordinator_messages");
    await own.f.sql("UPDATE coordinator_notices SET state = 'expired'");
    await own.f.sql("UPDATE coordinator_messages SET state = 'sent'");
    await attempted(own.f, core.outboxWait());
    for (const [table, list, done] of [["coordinator_notices", states, "expired"], ["coordinator_messages", later, "sent"]])
      for (const { id, state } of list) {
        await own.f.sql(`UPDATE ${table} SET state = ? WHERE id = ?`, state, id);
        await attempted(own.f, core.outboxWait());
        await own.f.sql(`UPDATE ${table} SET state = ? WHERE id = ?`, done, id);
      }
    expect(states.length > 0 && later.length > 0).toBe(true);
  });

  test("one row alone, never tried, tried, being sent and with a later clock", async () => {
    for (const kind of ["notice", "message"]) {
      const own = await lab();
      const { id } = await own[kind]("alone");
      const table = `coordinator_${kind}s`;
      for (const state of ["pending", "failed", "sending"])
        for (const age of [0, 20_000, -45_000]) {
          await own.f.sql(`UPDATE ${table} SET state = ?, tries = 1, error_kind = ?, updated_at = ? WHERE id = ?`, state, state === "failed" ? "unreachable" : null, ago(age), id);
          await attempted(own.f, core.outboxWait());
        }
    }
  });
});
