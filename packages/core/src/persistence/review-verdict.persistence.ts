import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import {
  ATTEMPT_KIND,
  ATTEMPT_STATUS,
  ATTEMPT_VERDICT,
  ATTEMPT_VERDICTS,
  WRITING_KINDS,
} from "@nf/contracts";
import type { AttemptKind, AttemptStatus, AttemptVerdict, FinalAttemptStatus } from "@nf/contracts";
import { reviewSubject, sameCommit } from "../domain/task-change.ts";
import { oneOf, optText } from "../domain/validate.ts";
import { fail, type AttemptRow } from "./store-rows.ts";

export interface ReviewVerdictInput {
  /** A succeeded review's conclusion; it needs one, and nothing else takes one. */
  verdict?: string | undefined;
  /** The commit the review read; absent, the last commit recorded on the review answers for it. */
  reviewed_head?: string | undefined;
}

const COMMIT_SHA = /^[0-9a-f]{7,64}$/i;

/** What a finish records of a review's verdict, or the refusal that says how to give it. */
export const reviewConclusion = Effect.fnUntraced(function* (
  row: AttemptRow,
  status: FinalAttemptStatus,
  input: ReviewVerdictInput,
) {
  const head = optText(input.reviewed_head);
  const concludes = row.kind === ATTEMPT_KIND.REVIEW && status === ATTEMPT_STATUS.SUCCEEDED;
  if (!concludes) {
    if (input.verdict === undefined && input.reviewed_head === undefined) return {};
    return yield* fail(
      "invalid_value",
      `${row.key}: only a review that ends succeeded records a verdict and its reviewed commit`,
    );
  }
  if (input.verdict === undefined)
    return yield* fail(
      "verdict_required",
      `${row.key} is a review; say what it concluded with --verdict ${ATTEMPT_VERDICTS.join("|")} and --reviewed-head <sha>, the commit it reviewed`,
    );
  if (input.reviewed_head !== undefined && (head === null || !COMMIT_SHA.test(head)))
    return yield* fail(
      "invalid_value",
      `the reviewed head must be a commit SHA of at least 7 characters, not '${input.reviewed_head}'`,
    );
  const verdict = yield* oneOf("verdict", input.verdict, ATTEMPT_VERDICTS);
  return { verdict, reviewed_head: head?.toLowerCase() ?? null };
});

interface VerdictRow {
  key: string;
  seq: number;
  kind: AttemptKind;
  status: AttemptStatus;
  repair_of: string | null;
  verdict: AttemptVerdict | null;
  ended_at: string | null;
  /** The commit a review read, or the last one any other attempt recorded. */
  head: string | null;
}

/** Why a review that asked for changes keeps a task open: no later work succeeded and no later
 * review accepted that commit or the current head. Empty when nothing stands. */
export const standingChanges = Effect.fnUntraced(function* (
  sql: SqlClient.SqlClient,
  task: { readonly id: string; readonly key: string },
) {
  const attempts = yield* sql<VerdictRow>`SELECT a.key, a.seq, a.kind, a.status, a.repair_of,
      a.verdict, a.ended_at, COALESCE(a.reviewed_head, (SELECT sha FROM attempt_commits
        WHERE attempt_id = a.id ORDER BY position DESC LIMIT 1)) AS head
    FROM attempts a WHERE a.task_id = ${task.id} ORDER BY a.seq`;
  const subject = reviewSubject(attempts);
  const ended = attempts
    .filter((attempt) => attempt.status === ATTEMPT_STATUS.SUCCEEDED)
    .toSorted((a, b) => (a.ended_at ?? "").localeCompare(b.ended_at ?? ""));
  const accepts = (later: VerdictRow, changes: VerdictRow): boolean => {
    const read = later.head;
    return (
      later.verdict === ATTEMPT_VERDICT.ACCEPT &&
      read !== null &&
      [changes.head, subject?.head ?? null].some((sha) => sha !== null && sameCommit(sha, read))
    );
  };
  const standing = ended.findLast(
    (review, at) =>
      review.verdict === ATTEMPT_VERDICT.CHANGES &&
      !ended.some((work) => WRITING_KINDS.includes(work.kind) && work.seq > review.seq) &&
      !ended.slice(at + 1).some((later) => accepts(later, review)),
  );
  if (standing === undefined) return [];
  const repair =
    subject === null
      ? ""
      : `repair it with 'nf attempt start ${task.key} --repair-of ${subject.key}', `;
  return [
    `${task.key}: ${standing.key} asked for changes${standing.head === null ? "" : ` on ${standing.head}`} and nothing answers it; ${repair}review it again, or use --override --reason <text> to close it anyway`,
  ];
});
