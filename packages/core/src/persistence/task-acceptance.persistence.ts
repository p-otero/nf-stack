import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import {
  ACCEPTANCE_RESULT,
  ATTEMPT_KIND,
  ATTEMPT_STATUS,
  LIVE_ATTEMPT_STATUSES,
  WRITING_KINDS,
} from "@nf/contracts";
import type { AcceptanceResult } from "@nf/contracts";
import { needsCheck } from "../domain/acceptance.ts";
import { decodeAcceptance, decodeCheckedWork, one } from "./store-rows.ts";

/** Acceptance rows as `decodeAcceptance` reads them, with their task, for the tasks `where` names. */
export const acceptanceRows = (sql: SqlClient.SqlClient, where: Statement.Fragment) =>
  sql`SELECT i.task_id, i.position, i.text, i.result, i.evidence, i.commit_sha, i.checked_at,
      c.key AS attempt, s.key AS stale_since
    FROM task_acceptance i JOIN tasks t ON t.id = i.task_id
    LEFT JOIN attempts c ON c.id = i.attempt_id
    LEFT JOIN attempts s ON s.id = i.stale_attempt_id
    WHERE ${where} ORDER BY i.task_id, i.position`;

export const taskAcceptance = Effect.fnUntraced(function* (
  sql: SqlClient.SqlClient,
  taskId: string,
) {
  return (yield* acceptanceRows(sql, sql`i.task_id = ${taskId}`)).map((row) =>
    decodeAcceptance(row),
  );
});

/** The items that keep a task out of review: never checked, or checked before the current work. */
export const pendingAcceptance = Effect.fnUntraced(function* (
  sql: SqlClient.SqlClient,
  taskId: string,
) {
  return (yield* taskAcceptance(sql, taskId)).filter(needsCheck);
});

/** Record a result against the work it was checked on, the attempt `nf task deliver` would take. */
export const recordResult = Effect.fnUntraced(function* (
  sql: SqlClient.SqlClient,
  taskId: string,
  position: number,
  checked: {
    readonly result: AcceptanceResult;
    readonly evidence: string | null;
    readonly at: string;
  },
) {
  const row = yield* one(sql`SELECT a.id,
      (SELECT sha FROM attempt_commits WHERE attempt_id = a.id ORDER BY position DESC LIMIT 1) AS head
    FROM attempts a WHERE a.task_id = ${taskId} AND a.kind <> ${ATTEMPT_KIND.REVIEW}
    ORDER BY a.kind IN ${sql.in(WRITING_KINDS)} DESC,
      CASE WHEN a.status IN ${sql.in(LIVE_ATTEMPT_STATUSES)} THEN 0
        WHEN a.status = ${ATTEMPT_STATUS.SUCCEEDED} THEN 1 ELSE 2 END,
      a.seq DESC LIMIT 1`);
  const work = row === undefined ? null : decodeCheckedWork(row);
  yield* sql`UPDATE task_acceptance SET ${sql.update({
    result: checked.result,
    evidence: checked.evidence,
    attempt_id: work?.id ?? null,
    commit_sha: work?.head ?? null,
    checked_at: checked.at,
    stale_attempt_id: null,
  })} WHERE task_id = ${taskId} AND position = ${position}`;
});

/** The work changes from here on, so what was checked before it needs confirming again. */
export const markResultsStale = (sql: SqlClient.SqlClient, taskId: string, attemptId: string) =>
  sql`UPDATE task_acceptance SET stale_attempt_id = ${attemptId}
    WHERE task_id = ${taskId} AND result <> ${ACCEPTANCE_RESULT.UNVERIFIED}
      AND stale_attempt_id IS NULL`;

/** Drop the repair note a reject left, once it is answered; a decision set since then stays. */
export const clearRejectionNote = (sql: SqlClient.SqlClient, taskId: string) =>
  sql`UPDATE tasks SET decision_needed = NULL WHERE id = ${taskId} AND decision_needed = (
    SELECT note FROM task_events WHERE task_id = ${taskId} AND kind = 'review_rejected'
    ORDER BY id DESC LIMIT 1)`;
