import * as Schema from "effect/Schema";

/**
 * Delivery state of a coordinator notice: the outbox row a board decision writes so that the
 * project's coordinator thread can be woken after the decision has committed.
 */
export const COORDINATOR_NOTICE_STATE = {
  PENDING: "pending",
  SENDING: "sending",
  SENT: "sent",
  FAILED: "failed",
  NO_COORDINATOR: "no_coordinator",
  EXPIRED: "expired",
} as const;
export type CoordinatorNoticeState =
  (typeof COORDINATOR_NOTICE_STATE)[keyof typeof COORDINATOR_NOTICE_STATE];
export const COORDINATOR_NOTICE_STATES: readonly CoordinatorNoticeState[] =
  Object.values(COORDINATOR_NOTICE_STATE);
export const CoordinatorNoticeState = Schema.Literals(Object.values(COORDINATOR_NOTICE_STATE));

/** Why the last delivery failed; `thread_not_found` and `rejected` are not retried automatically. */
export const NOTICE_ERROR_KIND = {
  T3_MISSING: "t3_missing",
  SERVER_NOT_RUNNING: "server_not_running",
  UNREACHABLE: "unreachable",
  THREAD_NOT_FOUND: "thread_not_found",
  REJECTED: "rejected",
} as const;
export type NoticeErrorKind = (typeof NOTICE_ERROR_KIND)[keyof typeof NOTICE_ERROR_KIND];
export const NOTICE_ERROR_KINDS: readonly NoticeErrorKind[] = Object.values(NOTICE_ERROR_KIND);
export const NoticeErrorKind = Schema.Literals(Object.values(NOTICE_ERROR_KIND));

/** How T3 took the message: a new turn, or the next turn of a busy thread. */
export const NOTICE_DELIVERY = { STARTED: "started", QUEUED: "queued" } as const;
export type NoticeDelivery = (typeof NOTICE_DELIVERY)[keyof typeof NOTICE_DELIVERY];
export const NOTICE_DELIVERIES: readonly NoticeDelivery[] = Object.values(NOTICE_DELIVERY);
export const NoticeDelivery = Schema.Literals(Object.values(NOTICE_DELIVERY));

const NullableString = Schema.NullOr(Schema.String);

/** One notice: a decision event's message and what became of its delivery. */
export const CoordinatorNotice = Schema.Struct({
  id: Schema.String,
  project_id: Schema.String,
  task_id: Schema.String,
  task_key: Schema.String,
  /** The decision event this notice belongs to; one notice per event. */
  task_event_id: Schema.String,
  /** The recipient taken from the store when the notice was created; null without one. */
  thread_id: NullableString,
  text: Schema.String,
  state: CoordinatorNoticeState,
  error_kind: Schema.NullOr(NoticeErrorKind),
  reason: NullableString,
  delivery: Schema.NullOr(NoticeDelivery),
  t3_message_id: NullableString,
  t3_run_id: NullableString,
  tries: Schema.Finite,
  created_at: Schema.String,
  updated_at: Schema.String,
});
export type CoordinatorNotice = typeof CoordinatorNotice.Type;
