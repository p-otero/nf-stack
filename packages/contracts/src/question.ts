import * as Schema from "effect/Schema";
import { NoticeDelivery, NoticeErrorKind } from "./notice.ts";
import { ActorRole } from "./task.ts";

/** Where a coordinator's question stands: open until the user answers it or the asker closes it. */
export const QUESTION_STATE = {
  WAITING: "waiting",
  ANSWERED: "answered",
  ANSWERED_IN_CHAT: "answered_in_chat",
  WITHDRAWN: "withdrawn",
} as const;
export type QuestionState = (typeof QUESTION_STATE)[keyof typeof QUESTION_STATE];
export const QUESTION_STATES: readonly QuestionState[] = Object.values(QUESTION_STATE);
export const QuestionState = Schema.Literals(Object.values(QUESTION_STATE));

/**
 * Delivery state of a coordinator message, the outbox row that carries the board's answers to the
 * thread that asked. Unlike a task notice it never expires: it waits until it lands or its thread
 * is gone.
 */
export const COORDINATOR_MESSAGE_STATE = {
  PENDING: "pending",
  SENDING: "sending",
  SENT: "sent",
  FAILED: "failed",
} as const;
export type CoordinatorMessageState =
  (typeof COORDINATOR_MESSAGE_STATE)[keyof typeof COORDINATOR_MESSAGE_STATE];
export const COORDINATOR_MESSAGE_STATES: readonly CoordinatorMessageState[] =
  Object.values(COORDINATOR_MESSAGE_STATE);
export const CoordinatorMessageState = Schema.Literals(Object.values(COORDINATOR_MESSAGE_STATE));

const NullableString = Schema.NullOr(Schema.String);

export const QuestionOption = Schema.Struct({
  /** Stable within the question: `o1`, `o2`… in the order they were asked. */
  id: Schema.String,
  label: Schema.String,
  detail: NullableString,
});
export type QuestionOption = typeof QuestionOption.Type;

/** One question as the store records it, with the keys of the tasks it blocks. */
export const Question = Schema.Struct({
  id: Schema.String,
  /** `<PREFIX>-Q<n>`, derived from the project's prefix. */
  key: Schema.String,
  project_id: Schema.String,
  seq: Schema.Finite,
  /** The NF machine the question was asked on. */
  machine_id: Schema.String,
  /** The T3 environment of the asking thread, when known. */
  environment_id: NullableString,
  /** The T3 thread that asked; its answer goes there and nowhere else. */
  thread_id: Schema.String,
  /** The thread's title in T3 when the question was asked. */
  thread_title: NullableString,
  title: Schema.String,
  context: NullableString,
  options: Schema.Array(QuestionOption),
  recommended: NullableString,
  recommendation_reason: NullableString,
  blocks: Schema.Array(Schema.String),
  state: QuestionState,
  answer_option: NullableString,
  answer_text: NullableString,
  closed_by: Schema.NullOr(ActorRole),
  close_reason: NullableString,
  /** The message that carried a board answer to the thread. */
  message_id: NullableString,
  asked_at: Schema.String,
  closed_at: NullableString,
  updated_at: Schema.String,
});
export type Question = typeof Question.Type;

/** One message to one thread: the board answers it carries and what became of its delivery. */
export const CoordinatorMessage = Schema.Struct({
  id: Schema.String,
  project_id: Schema.String,
  /** The NF machine that wrote the message. */
  machine_id: Schema.String,
  thread_id: Schema.String,
  text: Schema.String,
  state: CoordinatorMessageState,
  error_kind: Schema.NullOr(NoticeErrorKind),
  reason: NullableString,
  delivery: Schema.NullOr(NoticeDelivery),
  t3_message_id: NullableString,
  t3_run_id: NullableString,
  tries: Schema.Finite,
  created_at: Schema.String,
  updated_at: Schema.String,
});
export type CoordinatorMessage = typeof CoordinatorMessage.Type;

/** A question as the board shows it. */
export const QuestionView = Schema.Struct({
  id: Schema.String,
  key: Schema.String,
  project: Schema.String,
  thread: Schema.String,
  title: Schema.String,
  context: Schema.optionalKey(Schema.String),
  options: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      label: Schema.String,
      detail: Schema.optionalKey(Schema.String),
    }),
  ),
  recommended: Schema.optionalKey(Schema.String),
  recommendationReason: Schema.optionalKey(Schema.String),
  blocks: Schema.Array(
    Schema.Struct({ id: Schema.String, title: Schema.optionalKey(Schema.String) }),
  ),
  state: QuestionState,
  answer: Schema.optionalKey(
    Schema.Struct({
      option: Schema.optionalKey(Schema.String),
      text: Schema.optionalKey(Schema.String),
    }),
  ),
  closeReason: Schema.optionalKey(Schema.String),
  /** The message that carried the answer. */
  message: Schema.optionalKey(Schema.String),
  askedAt: Schema.String,
  closedAt: Schema.optionalKey(Schema.String),
});
export type QuestionView = typeof QuestionView.Type;

/** A message's delivery as the board shows it, in the wording of a task notice. */
export const MessageView = Schema.Struct({
  id: Schema.String,
  thread: Schema.String,
  state: CoordinatorMessageState,
  delivery: Schema.NullOr(NoticeDelivery),
  reason: NullableString,
  createdAt: Schema.String,
});
export type MessageView = typeof MessageView.Type;

/** A thread that asked: its name in T3 and the link that opens it. */
export const CoordinatorView = Schema.Struct({
  thread: Schema.String,
  project: Schema.String,
  title: Schema.String,
  href: Schema.optionalKey(Schema.String),
});
export type CoordinatorView = typeof CoordinatorView.Type;

/** What the Inbox tab needs, inside the board's payload. */
export const InboxView = Schema.Struct({
  /** Waiting questions, then the ones closed recently, oldest first within each thread. */
  questions: Schema.Array(QuestionView),
  /** Recent messages and every one not delivered yet. */
  messages: Schema.Array(MessageView),
  coordinators: Schema.Array(CoordinatorView),
  /** What waits per project prefix, for every project, even with one selected. */
  waiting: Schema.Record(Schema.String, Schema.Finite),
});
export type InboxView = typeof InboxView.Type;
