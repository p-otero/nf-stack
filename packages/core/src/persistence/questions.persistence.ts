import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import {
  COORDINATOR_MESSAGE_STATE,
  CoordinatorMessage,
  NOTICE_DELIVERIES,
  NOTICE_ERROR_KIND,
  NOTICE_ERROR_KINDS,
  QUESTION_STATE,
  QuestionOption,
  QuestionState,
  ActorRole,
} from "@nf/contracts";
import type { Question, QuestionState as QuestionStateType } from "@nf/contracts";
import { ulid } from "../domain/ids.ts";
import { oneOf, optText, text } from "../domain/validate.ts";
import type { NoticeResult } from "./coordinator-notices.persistence.ts";
import { fail, one } from "./store-rows.ts";

const NullableString = Schema.NullOr(Schema.String);

const QuestionRow = Schema.Struct({
  id: Schema.String,
  key: Schema.String,
  project_id: Schema.String,
  seq: Schema.Finite,
  machine_id: Schema.String,
  environment_id: NullableString,
  thread_id: Schema.String,
  thread_title: NullableString,
  title: Schema.String,
  context: NullableString,
  options: Schema.String,
  recommended: NullableString,
  recommendation_reason: NullableString,
  state: QuestionState,
  answer_option: NullableString,
  answer_text: NullableString,
  closed_by: Schema.NullOr(ActorRole),
  close_reason: NullableString,
  message_id: NullableString,
  asked_at: Schema.String,
  closed_at: NullableString,
  updated_at: Schema.String,
});
const decodeQuestionRow = Schema.decodeUnknownSync(QuestionRow);
const decodeOptions = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(QuestionOption)),
);
const decodeMessage = Schema.decodeUnknownSync(CoordinatorMessage);

const BlockRow = Schema.Struct({ question_id: Schema.String, key: Schema.String });
const decodeBlockRow = Schema.decodeUnknownSync(BlockRow);

const QUESTION_COLUMNS = `q.id, p.prefix || '-Q' || q.seq AS key, q.project_id, q.seq, q.machine_id,
  q.environment_id, q.thread_id, q.thread_title, q.title, q.context, q.options, q.recommended,
  q.recommendation_reason, q.state, q.answer_option, q.answer_text, q.closed_by, q.close_reason,
  q.message_id, q.asked_at, q.closed_at, q.updated_at`;

const MESSAGE_COLUMNS = `id, project_id, machine_id, thread_id, text, state, error_kind, reason,
  delivery, t3_message_id, t3_run_id, tries, created_at, updated_at`;

/** A question key, `<PREFIX>-Q<n>`, any case; the prefix is optional. */
const QUESTION_KEY = /^(?:([A-Za-z][A-Za-z0-9]*)-)?Q(\d+)$/i;

const nowIso = Effect.map(Clock.currentTimeMillis, (ms) => new Date(ms).toISOString());

const withBlocks = Effect.fnUntraced(function* (
  sql: SqlClient.SqlClient,
  rows: readonly unknown[],
) {
  const decoded = rows.map((row) => decodeQuestionRow(row));
  if (decoded.length === 0) return [];
  const blocks = new Map<string, string[]>();
  const ids = decoded.map((row) => row.id);
  for (const raw of yield* sql`SELECT b.question_id, t.key FROM question_blocks b
      JOIN tasks t ON t.id = b.task_id WHERE b.question_id IN ${sql.in(ids)} ORDER BY t.seq`) {
    const row = decodeBlockRow(raw);
    blocks.set(row.question_id, [...(blocks.get(row.question_id) ?? []), row.key]);
  }
  return decoded.map((row): Question =>
    Object.assign({}, row, {
      options: Option.getOrElse(decodeOptions(row.options), () => []),
      blocks: blocks.get(row.id) ?? [],
    }),
  );
});

const questionsWhere = Effect.fnUntraced(function* (
  sql: SqlClient.SqlClient,
  where: ReturnType<SqlClient.SqlClient["and"]>,
  order: ReturnType<SqlClient.SqlClient["literal"]>,
  limit: number | null,
) {
  const rows = yield* sql`SELECT ${sql.literal(QUESTION_COLUMNS)} FROM questions q
    JOIN projects p ON p.id = q.project_id WHERE ${where} ${order}
    ${limit === null ? sql.literal("") : sql`LIMIT ${limit}`}`;
  return yield* withBlocks(sql, rows);
});

const loadQuestion = Effect.fnUntraced(function* (sql: SqlClient.SqlClient, id: string) {
  const [question] = yield* questionsWhere(
    sql,
    sql.and([sql`q.id = ${id}`]),
    sql.literal(""),
    null,
  );
  if (question === undefined) return yield* fail("not_found", `question ${id} not found`);
  return question;
});

export interface InsertQuestionInput {
  readonly projectId: string;
  readonly machineId: string;
  readonly environmentId: string | null;
  readonly threadId: string;
  readonly threadTitle: string | null;
  readonly title: string;
  readonly context: string | null;
  readonly options: readonly QuestionOption[];
  readonly recommended: string | null;
  readonly recommendationReason: string | null;
  /** Task ids, already resolved in the project. */
  readonly blocks: readonly string[];
}

/** Record a waiting question and the tasks it blocks, numbered after the project's last one. */
export const insertQuestion = Effect.fn("QuestionStore.insertQuestion")(function* (
  input: InsertQuestionInput,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const last = yield* one(
        sql<{ m: number | null }>`SELECT MAX(seq) AS m FROM questions
          WHERE project_id = ${input.projectId}`,
      );
      const id = ulid();
      const at = yield* nowIso;
      yield* sql`INSERT INTO questions ${sql.insert({
        id,
        project_id: input.projectId,
        seq: (last?.m ?? 0) + 1,
        machine_id: input.machineId,
        environment_id: input.environmentId,
        thread_id: input.threadId,
        thread_title: input.threadTitle,
        title: input.title,
        context: input.context,
        options: JSON.stringify(input.options),
        recommended: input.recommended,
        recommendation_reason: input.recommendationReason,
        state: QUESTION_STATE.WAITING,
        answer_option: null,
        answer_text: null,
        closed_by: null,
        close_reason: null,
        message_id: null,
        asked_at: at,
        closed_at: null,
        updated_at: at,
      })}`;
      for (const taskId of new Set(input.blocks)) {
        yield* sql`INSERT INTO question_blocks ${sql.insert({ question_id: id, task_id: taskId })}`;
      }
      return yield* loadQuestion(sql, id);
    }),
  );
});

/** A question by its id or its key (`HRB-Q2`, `Q2`), in one project or, without one, any. */
export const findQuestion = Effect.fn("QuestionStore.findQuestion")(function* (
  ref: string,
  projectId: string | null,
) {
  const sql = yield* SqlClient.SqlClient;
  const match = QUESTION_KEY.exec(ref.trim());
  const scope = projectId === null ? [] : [sql`q.project_id = ${projectId}`];
  const by =
    match === null
      ? sql`q.id = ${ref.trim()}`
      : match[1] === undefined
        ? sql`q.seq = ${Number(match[2])}`
        : sql`q.seq = ${Number(match[2])} AND UPPER(p.prefix) = ${match[1].toUpperCase()}`;
  const found = yield* questionsWhere(sql, sql.and([...scope, by]), sql.literal(""), 2);
  if (found.length > 1) {
    return yield* fail("invalid_value", `question ${ref} is ambiguous; name it with its prefix`);
  }
  const [question] = found;
  if (question === undefined) return yield* fail("not_found", `question ${ref} not found`);
  return question;
});

export interface QuestionQuery {
  readonly projectId?: string | null | undefined;
  readonly states?: readonly QuestionStateType[] | undefined;
  /** Words to find in the title, the context or the answer. */
  readonly search?: string | null | undefined;
  /** Closed or asked before this instant, for paging back through history. */
  readonly before?: string | null | undefined;
  /** Closed at or after this instant. */
  readonly closedSince?: string | null | undefined;
  readonly limit?: number | undefined;
  /** Newest first, as history reads; otherwise oldest first. */
  readonly newestFirst?: boolean | undefined;
}

/** Questions by project, state and words, oldest first unless asked otherwise. */
export const listQuestions = Effect.fn("QuestionStore.listQuestions")(function* (
  query: QuestionQuery = {},
) {
  const sql = yield* SqlClient.SqlClient;
  const clauses = [sql`1 = 1`];
  if (query.projectId !== undefined && query.projectId !== null) {
    clauses.push(sql`q.project_id = ${query.projectId}`);
  }
  if (query.states !== undefined) clauses.push(sql`q.state IN ${sql.in([...query.states])}`);
  for (const word of (query.search ?? "").split(/\s+/).filter((part) => part.length > 0)) {
    const like = `%${word.toLowerCase().replaceAll(/[%_\\]/g, (c) => `\\${c}`)}%`;
    clauses.push(sql`(LOWER(q.title) LIKE ${like} ESCAPE '\\'
      OR LOWER(COALESCE(q.context, '')) LIKE ${like} ESCAPE '\\'
      OR LOWER(COALESCE(q.answer_text, '')) LIKE ${like} ESCAPE '\\')`);
  }
  if (query.before !== undefined && query.before !== null) {
    clauses.push(sql`COALESCE(q.closed_at, q.asked_at) < ${query.before}`);
  }
  if (query.closedSince !== undefined && query.closedSince !== null) {
    clauses.push(sql`q.closed_at >= ${query.closedSince}`);
  }
  const order = query.newestFirst
    ? sql.literal("ORDER BY COALESCE(q.closed_at, q.asked_at) DESC, q.id DESC")
    : sql.literal("ORDER BY q.asked_at, q.id");
  return yield* questionsWhere(sql, sql.and(clauses), order, query.limit ?? null);
});

/** Waiting questions per project id, across the whole store. */
export const countWaitingQuestions = Effect.fn("QuestionStore.countWaitingQuestions")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ project_id: string; n: number }>`SELECT project_id, COUNT(*) AS n
      FROM questions WHERE state = ${QUESTION_STATE.WAITING} GROUP BY project_id`;
  return new Map(rows.map((row) => [row.project_id, row.n]));
});

export interface CloseQuestionInput {
  readonly state: Exclude<QuestionStateType, "waiting">;
  readonly by: ActorRole;
  readonly answerOption?: string | null | undefined;
  readonly answerText?: string | null | undefined;
  readonly reason?: string | null | undefined;
  readonly messageId?: string | null | undefined;
}

const CLOSED_AS: Record<Exclude<QuestionStateType, "waiting">, string> = {
  answered: "answered on the board",
  answered_in_chat: "answered in chat",
  withdrawn: "withdrawn",
};

/**
 * Close a waiting question. Only the first close wins: a question already closed is refused
 * with who closed it and how.
 */
export const closeQuestion = Effect.fn("QuestionStore.closeQuestion")(function* (
  id: string,
  input: CloseQuestionInput,
) {
  const sql = yield* SqlClient.SqlClient;
  const at = yield* nowIso;
  const closed = yield* sql`UPDATE questions SET state = ${input.state},
      answer_option = ${optText(input.answerOption)}, answer_text = ${optText(input.answerText)},
      closed_by = ${input.by}, close_reason = ${optText(input.reason)},
      message_id = ${optText(input.messageId)}, closed_at = ${at}, updated_at = ${at}
    WHERE id = ${id} AND state = ${QUESTION_STATE.WAITING}
    RETURNING id`;
  const question = yield* loadQuestion(sql, id);
  if (closed.length === 0) {
    const how = question.state === QUESTION_STATE.WAITING ? "open" : CLOSED_AS[question.state];
    const who = question.closed_by === null ? "" : ` by the ${question.closed_by}`;
    return yield* fail(
      "conflict",
      `${question.key} was already ${how}${who} at ${question.closed_at ?? question.updated_at}`,
    );
  }
  return question;
});

/** Record which message carried these questions' answers. */
export const linkQuestionsToMessage = Effect.fn("QuestionStore.linkQuestionsToMessage")(function* (
  messageId: string,
  questionIds: readonly string[],
) {
  const sql = yield* SqlClient.SqlClient;
  if (questionIds.length === 0) return;
  yield* sql`UPDATE questions SET message_id = ${messageId}
    WHERE id IN ${sql.in([...questionIds])}`;
});

export interface InsertMessageInput {
  readonly projectId: string;
  readonly machineId: string;
  readonly threadId: string;
  readonly text: string;
}

const loadMessage = Effect.fnUntraced(function* (sql: SqlClient.SqlClient, id: string) {
  const row = yield* one(
    sql`SELECT ${sql.literal(MESSAGE_COLUMNS)} FROM coordinator_messages WHERE id = ${id}`,
  );
  if (row === undefined) return yield* fail("not_found", `message ${id} not found`);
  return decodeMessage(row);
});

/** Queue one message for one thread; the drain or the board's first try sends it. */
export const insertMessage = Effect.fn("QuestionStore.insertMessage")(function* (
  input: InsertMessageInput,
) {
  const sql = yield* SqlClient.SqlClient;
  const id = ulid();
  const at = yield* nowIso;
  yield* sql`INSERT INTO coordinator_messages ${sql.insert({
    id,
    project_id: input.projectId,
    machine_id: input.machineId,
    thread_id: yield* text("message thread", input.threadId),
    text: yield* text("message text", input.text),
    state: COORDINATOR_MESSAGE_STATE.PENDING,
    error_kind: null,
    reason: null,
    delivery: null,
    t3_message_id: null,
    t3_run_id: null,
    tries: 0,
    created_at: at,
    updated_at: at,
  })}`;
  return yield* loadMessage(sql, id);
});

export const findMessage = Effect.fn("QuestionStore.findMessage")(function* (id: string) {
  const sql = yield* SqlClient.SqlClient;
  const row = yield* one(
    sql`SELECT ${sql.literal(MESSAGE_COLUMNS)} FROM coordinator_messages WHERE id = ${id}`,
  );
  return row === undefined ? null : decodeMessage(row);
});

/** Take one message for sending; false when another sender has it or it is no longer due. */
export const claimMessage = Effect.fn("QuestionStore.claimMessage")(function* (id: string) {
  const sql = yield* SqlClient.SqlClient;
  const at = yield* nowIso;
  const claimed = yield* sql`UPDATE coordinator_messages
    SET state = ${COORDINATOR_MESSAGE_STATE.SENDING}, updated_at = ${at}
    WHERE id = ${id} AND state IN ('pending','failed') RETURNING id`;
  return claimed.length > 0;
});

export const markMessageResult = Effect.fn("QuestionStore.markMessageResult")(function* (
  id: string,
  result: NoticeResult,
) {
  const sql = yield* SqlClient.SqlClient;
  const at = yield* nowIso;
  if (result.outcome === "sent") {
    const delivery = yield* oneOf("message delivery", result.delivery, NOTICE_DELIVERIES);
    const messageId = yield* text("t3 message id", result.messageId);
    yield* sql`UPDATE coordinator_messages SET state = ${COORDINATOR_MESSAGE_STATE.SENT},
        delivery = ${delivery}, t3_message_id = ${messageId},
        t3_run_id = ${optText(result.runId)}, error_kind = NULL, reason = NULL,
        tries = tries + 1, updated_at = ${at}
      WHERE id = ${id}`;
  } else {
    const errorKind = yield* oneOf("message error kind", result.errorKind, NOTICE_ERROR_KINDS);
    yield* sql`UPDATE coordinator_messages SET state = ${COORDINATOR_MESSAGE_STATE.FAILED},
        error_kind = ${errorKind}, reason = ${optText(result.reason)},
        delivery = NULL, t3_message_id = NULL, t3_run_id = NULL,
        tries = tries + 1, updated_at = ${at}
      WHERE id = ${id}`;
  }
  return yield* loadMessage(sql, id);
});

/**
 * Put a failed message back in the queue for one person-requested send, only on the machine that
 * holds it. Its `tries` stay, so the next send first checks whether an earlier one landed.
 */
export const requeueMessage = Effect.fn("QuestionStore.requeueMessage")(function* (
  id: string,
  machineId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const message = yield* loadMessage(sql, id);
  if (message.machine_id !== machineId) {
    return yield* fail(
      "conflict",
      `message ${id} belongs to machine ${message.machine_id}; only that machine sends it`,
    );
  }
  if (message.state !== COORDINATOR_MESSAGE_STATE.FAILED) {
    return yield* fail(
      "conflict",
      `message ${id} is ${message.state}; only a failed message is sent again`,
    );
  }
  const at = yield* nowIso;
  yield* sql`UPDATE coordinator_messages SET state = ${COORDINATOR_MESSAGE_STATE.PENDING},
      error_kind = NULL, reason = NULL, updated_at = ${at}
    WHERE id = ${id}`;
  return yield* loadMessage(sql, id);
});

/** Reclaim a row a crashed sender left `sending`, as `unreachable` so the landed check runs. */
export const reclaimStaleMessage = Effect.fn("QuestionStore.reclaimStaleMessage")(function* (
  id: string,
  staleBefore: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const at = yield* nowIso;
  const reclaimed = yield* sql`UPDATE coordinator_messages
    SET state = ${COORDINATOR_MESSAGE_STATE.FAILED}, error_kind = ${NOTICE_ERROR_KIND.UNREACHABLE},
      reason = 'the sender stopped before recording a result', updated_at = ${at}
    WHERE id = ${id} AND state = ${COORDINATOR_MESSAGE_STATE.SENDING}
      AND updated_at <= ${staleBefore}
    RETURNING id`;
  return reclaimed.length > 0 ? yield* loadMessage(sql, id) : null;
});

/**
 * This machine's pending or failed messages, and its `sending` ones left before `staleBefore`.
 * Another machine's messages are that machine's to send.
 */
export const listUndeliveredMessages = Effect.fn("QuestionStore.listUndeliveredMessages")(
  function* (staleBefore: string, machineId: string) {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql`SELECT ${sql.literal(MESSAGE_COLUMNS)} FROM coordinator_messages
      WHERE machine_id = ${machineId}
        AND (state IN ('pending','failed')
          OR (state = ${COORDINATOR_MESSAGE_STATE.SENDING} AND updated_at <= ${staleBefore}))
      ORDER BY created_at, id`;
    return rows.map((row) => decodeMessage(row));
  },
);

/** A project's messages not sent yet, plus those created since `since`, oldest first. */
export const listRecentMessages = Effect.fn("QuestionStore.listRecentMessages")(function* (
  projectId: string | null,
  since: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const scope = projectId === null ? sql`1 = 1` : sql`project_id = ${projectId}`;
  const rows = yield* sql`SELECT ${sql.literal(MESSAGE_COLUMNS)} FROM coordinator_messages
    WHERE ${scope} AND (state <> ${COORDINATOR_MESSAGE_STATE.SENT} OR created_at >= ${since})
    ORDER BY created_at, id`;
  return rows.map((row) => decodeMessage(row));
});
