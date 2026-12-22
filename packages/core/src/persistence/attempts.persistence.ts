import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import {
  ACTOR_ROLE,
  ATTEMPT_KINDS,
  ATTEMPT_STATUS,
  CHECK_RESULTS,
  CONTEXT_MODE,
  CONTEXT_MODES,
  FINAL_ATTEMPT_STATUSES,
  LIVE_ATTEMPT_STATUSES,
  MECHANISMS,
  STRATEGIES,
  TASK_STATUS,
  WRITING_KINDS,
} from "@nf/contracts";
import type {
  ActorRole,
  Attempt,
  AttemptStatus,
  FinalAttemptStatus,
  LiveAttemptStatus,
  PolicyLimits,
  TaskStatus,
} from "@nf/contracts";
import { pendingAcceptanceText } from "../domain/acceptance.ts";
import { attemptUpdateNote } from "../domain/attempt-update-note.ts";
import { formatAttemptKey, splitAttemptKey } from "../domain/keys.ts";
import { parseThreadLink } from "../domain/thread-link.ts";
import { isLiveAttemptStatus } from "../domain/transitions.ts";
import { fromJson, oneOf, optText, text } from "../domain/validate.ts";
import {
  decodeAttempt,
  decodeAttemptTaskKey,
  decodeMax,
  fail,
  maxPlusOne,
  one,
  type StoreContext,
  type TaskRow,
} from "./store-rows.ts";
import type { TaskStoreFamily } from "./tasks.persistence.ts";
import { clearRejectionNote, pendingAcceptance } from "./task-acceptance.persistence.ts";
import type { ProjectStore } from "./projects.persistence.ts";
import { reviewConclusion, type ReviewVerdictInput } from "./review-verdict.persistence.ts";
import { loadAttempt } from "./attempt-read.persistence.ts";
import { attemptStartStore, assertTaskAccepts } from "./attempt-start.persistence.ts";

export interface StartAttemptInput {
  kind: string;
  mechanism: string;
  provider?: string | null | undefined;
  model?: string | null | undefined;
  options?: unknown;
  profile?: string | null | undefined;
  /** Defaults to the task's strategy. */
  strategy?: string | null | undefined;
  /** Overrides the model derived from the coordinator thread's closest turn. */
  coordinatorModel?: string | null | undefined;
  reason?: string | null | undefined;
  contextMode?: string | undefined;
  sourceThread?: string | null | undefined;
  /** `context_transfer.never_reuse_for` of the machine policy. */
  neverReuseFor?: readonly string[] | undefined;
  repairOf?: string | null | undefined;
  /** Target branch of an integration; the kind needs it unless overridden. */
  branch?: string | null | undefined;
  /** The machine policy's caps on live attempts; absent means a start is never capped. */
  limits?: PolicyLimits | null | undefined;
  /** Why the policy resolved no route; the caller passes one when it has no `--provider`/`--model`. */
  routeUnresolved?: string | null | undefined;
  /** Bypasses a policy limit refusal; `reason` says why, and an event records both. */
  override?: boolean | undefined;
  /** Idempotency key of the dispatch; defaults to `<project name>-<attempt key>`. */
  clientRequestId?: string | null | undefined;
  baseCommit?: string | null | undefined;
  environmentId?: string | null | undefined;
  actor?: ActorRole | undefined;
}

export interface AttemptPatch {
  status?: string | undefined;
  thread_id?: string | null | undefined;
  thread_link?: string | null | undefined;
  t3_task_id?: string | null | undefined;
  environment_id?: string | null | undefined;
  executed_model?: string | null | undefined;
  worktree?: string | null | undefined;
  branch?: string | null | undefined;
  pr_url?: string | null | undefined;
  diff_location?: string | null | undefined;
  addFallback?: readonly unknown[] | undefined;
  addCommits?: readonly string[] | undefined;
  addChecks?:
    readonly { command: string; result: string; detail?: string | null | undefined }[] | undefined;
  /** `nf attempt report` filled these in by itself; nobody named them. */
  fromReport?: boolean | undefined;
  actor?: ActorRole | undefined;
}

export interface FinishAttemptInput extends ReviewVerdictInput {
  status: string;
  outcome?: string | null | undefined;
  failure_class?: string | null | undefined;
  failure_detail?: string | null | undefined;
  retry_at?: string | null | undefined;
  last_verified?: string | null | undefined;
  remaining?: string | null | undefined;
  actor?: ActorRole | undefined;
  /** Move the task to review anyway; the unverified or stale items and `reason` are audited as an override. */
  override?: boolean | undefined;
  reason?: string | null | undefined;
}

/** A finished attempt and why its task stayed in working instead of moving to review. */
export interface FinishedAttempt {
  readonly attempt: Attempt;
  readonly reviewBlock: string | null;
}

export const attemptStore = (
  ctx: StoreContext,
  tasks: Pick<TaskStoreFamily, "findTaskRow" | "event">,
  projects: Pick<ProjectStore, "getProject">,
) => {
  const { sql, now } = ctx;
  const { findTaskRow, event } = tasks;

  const findAttempt = Effect.fnUntraced(function* (projectId: string, attemptKey: string) {
    const { taskRef, seq } = yield* splitAttemptKey(attemptKey);
    const task = yield* findTaskRow(projectId, taskRef);
    const row = yield* one(sql`SELECT * FROM attempts WHERE task_id = ${task.id} AND seq = ${seq}`);
    if (row === undefined)
      return yield* fail("not_found", `attempt ${formatAttemptKey(task.key, seq)} not found`);
    return { task, row: decodeAttempt(row) };
  });

  const findAttemptRow = Effect.fnUntraced(function* (projectId: string, attemptKey: string) {
    return (yield* findAttempt(projectId, attemptKey)).row;
  });

  const getAttempt = Effect.fn("TaskStore.getAttempt")(function* (
    projectId: string,
    attemptKey: string,
  ) {
    const { task, row } = yield* findAttempt(projectId, attemptKey);
    return yield* loadAttempt(sql, row, task.key);
  });

  const listAttempts = Effect.fn("TaskStore.listAttempts")(function* (
    projectId: string,
    taskRef: string,
  ) {
    const task = yield* findTaskRow(projectId, taskRef);
    const rows = yield* sql`SELECT * FROM attempts WHERE task_id = ${task.id} ORDER BY seq`;
    return yield* Effect.forEach(rows, (row) => loadAttempt(sql, decodeAttempt(row), task.key));
  });

  const liveAttempts = Effect.fn("TaskStore.liveAttempts")(function* (projectId: string) {
    const rows = yield* sql`SELECT a.*, t.key AS task_key FROM attempts a
      JOIN tasks t ON t.id = a.task_id
      WHERE t.project_id = ${projectId} AND a.status IN ${sql.in(LIVE_ATTEMPT_STATUSES)}
      ORDER BY a.started_at, a.key`;
    return yield* Effect.forEach(rows, (row) =>
      loadAttempt(sql, decodeAttempt(row), decodeAttemptTaskKey(row).task_key),
    );
  });

  /** A writing attempt owns the task status: it steps from the status it was dispatched into. */
  const stepTaskStatus = Effect.fnUntraced(function* (
    task: TaskRow,
    expected: TaskStatus,
    to: TaskStatus,
    attempt: { readonly id: string; readonly key: string },
    actor: ActorRole,
    note: string = attempt.key,
  ) {
    if (task.status === expected) {
      const at = yield* now;
      yield* sql`UPDATE tasks SET status = ${to}, updated_at = ${at} WHERE id = ${task.id}`;
      if (to === TASK_STATUS.REVIEW) yield* clearRejectionNote(sql, task.id);
      yield* event(task.id, "status", actor, {
        attemptId: attempt.id,
        from: expected,
        to,
        note,
      });
    }
  });

  const { planReuse, insertAttempt } = attemptStartStore(ctx, tasks, projects, {
    findAttemptRow,
    getAttempt,
    stepTaskStatus,
  });

  const startAttempt = Effect.fn("TaskStore.startAttempt")(function* (
    projectId: string,
    taskRef: string,
    input: StartAttemptInput,
  ) {
    const task = yield* findTaskRow(projectId, taskRef);
    const taskKey = task.key;
    const kind = yield* oneOf("kind", input.kind, ATTEMPT_KINDS);
    const mechanism = yield* oneOf("mechanism", input.mechanism, MECHANISMS);
    const strategy = input.strategy
      ? yield* oneOf("strategy", input.strategy, STRATEGIES)
      : task.strategy;
    const contextMode = yield* oneOf(
      "context mode",
      input.contextMode ?? CONTEXT_MODE.FRESH,
      CONTEXT_MODES,
    );
    const requested = optText(input.clientRequestId);

    if (requested) {
      const duplicate = yield* one(
        sql`SELECT * FROM attempts WHERE task_id = ${task.id} AND client_request_id = ${requested}`,
      );
      if (duplicate) return yield* loadAttempt(sql, decodeAttempt(duplicate), taskKey);
    }

    yield* assertTaskAccepts(task, kind);

    const reuse = yield* planReuse(task, kind, contextMode, input);
    if (reuse.refusal !== null) {
      yield* event(task.id, "reuse_refused", input.actor ?? ACTOR_ROLE.COORDINATOR, {
        note: reuse.refusal,
      });
      return yield* fail("reuse_refused", reuse.refusal);
    }

    return yield* insertAttempt(projectId, taskKey, input, {
      kind,
      mechanism,
      strategy,
      contextMode,
      requested,
      reuse,
    });
  });

  const updateAttempt = Effect.fn("TaskStore.updateAttempt")(function* (
    projectId: string,
    attemptKey: string,
    patch: AttemptPatch,
  ) {
    const row = yield* findAttemptRow(projectId, attemptKey);
    const { id, key, status: cur } = row;
    const sets: Record<string, string | null> = {};
    const changed: string[] = [];
    if (patch.status !== undefined) {
      if (!isLiveAttemptStatus(cur)) {
        return yield* fail(
          "illegal_transition",
          `${key} is ${cur} (final); its status cannot change, the bookkeeping fields stay editable`,
        );
      }
      const next: LiveAttemptStatus = yield* oneOf("status", patch.status, LIVE_ATTEMPT_STATUSES);
      if (next !== cur) {
        sets["status"] = next;
        changed.push(`status ${cur}->${next}`);
      }
    }
    for (const col of [
      "thread_id",
      "thread_link",
      "t3_task_id",
      "environment_id",
      "executed_model",
      "worktree",
      "branch",
      "pr_url",
      "diff_location",
    ] as const) {
      if (col in patch) {
        sets[col] = optText(patch[col]);
        changed.push(col);
      }
    }
    const link = sets["thread_link"];
    if (
      link !== undefined &&
      link !== null &&
      !("environment_id" in patch) &&
      row.environment_id === null
    ) {
      const target = parseThreadLink(link);
      if (target !== null) {
        sets["environment_id"] = target.environment;
        changed.push("environment_id");
      }
    }
    if (patch.addFallback && patch.addFallback.length > 0) {
      const stored = fromJson(row.fallbacks);
      const list = Array.isArray(stored) ? stored : [];
      sets["fallbacks"] = JSON.stringify([...list, ...patch.addFallback]);
      changed.push("fallbacks");
    }
    for (const sha of patch.addCommits ?? []) {
      const commit = yield* text("commit", sha);
      const have = yield* one(
        sql`SELECT 1 AS ok FROM attempt_commits WHERE attempt_id = ${id} AND sha = ${commit}`,
      );
      if (!have) {
        const position = maxPlusOne(
          (yield* sql`SELECT MAX(position) AS m FROM attempt_commits WHERE attempt_id = ${id}`).map(
            (positionRow) => decodeMax(positionRow),
          ),
        );
        yield* sql`INSERT INTO attempt_commits ${sql.insert({ attempt_id: id, position, sha: commit })}`;
        changed.push("commit");
      }
    }
    for (const check of patch.addChecks ?? []) {
      const position = maxPlusOne(
        (yield* sql`SELECT MAX(position) AS m FROM attempt_checks WHERE attempt_id = ${id}`).map(
          (positionRow) => decodeMax(positionRow),
        ),
      );
      yield* sql`INSERT INTO attempt_checks ${sql.insert({
        attempt_id: id,
        position,
        command: yield* text("check command", check.command),
        result: yield* oneOf("check result", check.result, CHECK_RESULTS),
        detail: optText(check.detail),
      })}`;
      changed.push("check");
    }
    if (changed.length > 0) {
      sets["updated_at"] = yield* now;
      yield* sql`UPDATE attempts SET ${sql.update(sets)} WHERE id = ${id}`;
      yield* event(row.task_id, "attempt_updated", patch.actor ?? ACTOR_ROLE.COORDINATOR, {
        attemptId: id,
        note: attemptUpdateNote(key, changed, patch.fromReport === true),
      });
    }
    return yield* getAttempt(projectId, key);
  }, sql.withTransaction);

  const finishAttempt = Effect.fn("TaskStore.finishAttempt")(function* (
    projectId: string,
    attemptKey: string,
    input: FinishAttemptInput,
  ) {
    const { task, row } = yield* findAttempt(projectId, attemptKey);
    const id = row.id;
    const key = row.key;
    const status: FinalAttemptStatus = yield* oneOf("status", input.status, FINAL_ATTEMPT_STATUSES);
    const cur: AttemptStatus = row.status;
    if (!isLiveAttemptStatus(cur))
      return yield* fail("illegal_transition", `${key} is already ${cur}`);
    const conclusion = yield* reviewConclusion(row, status, input);
    const actor = input.actor ?? ACTOR_ROLE.COORDINATOR;
    const at = yield* now;
    yield* sql`UPDATE attempts SET ${sql.update({
      status,
      ended_at: at,
      outcome: optText(input.outcome),
      ...conclusion,
      failure_class: optText(input.failure_class),
      failure_detail: optText(input.failure_detail),
      retry_at: optText(input.retry_at),
      last_verified: optText(input.last_verified),
      remaining: optText(input.remaining),
      updated_at: at,
    })} WHERE id = ${id}`;
    yield* event(row.task_id, "attempt_finished", actor, {
      attemptId: id,
      from: cur,
      to: status,
      note: key,
    });
    let reviewBlock: string | null = null;
    if (status === ATTEMPT_STATUS.SUCCEEDED && WRITING_KINDS.includes(row.kind)) {
      const other = yield* one(sql`SELECT 1 AS ok FROM attempts
        WHERE task_id = ${row.task_id} AND id <> ${id}
          AND status IN ${sql.in(LIVE_ATTEMPT_STATUSES)}
          AND kind IN ${sql.in(WRITING_KINDS)} LIMIT 1`);
      if (other === undefined && task.status === TASK_STATUS.WORKING) {
        const pending = yield* pendingAcceptance(sql, task.id);
        const reason = optText(input.reason);
        if (pending.length === 0) {
          yield* stepTaskStatus(task, TASK_STATUS.WORKING, TASK_STATUS.REVIEW, row, actor);
        } else if (input.override === true && reason !== null) {
          yield* stepTaskStatus(task, TASK_STATUS.WORKING, TASK_STATUS.REVIEW, row, actor);
          yield* event(task.id, "override", actor, {
            attemptId: id,
            from: TASK_STATUS.WORKING,
            to: TASK_STATUS.REVIEW,
            note: reason,
          });
        } else if (input.override === true) {
          return yield* fail("invalid_value", `${key}: --override needs a reason`);
        } else {
          reviewBlock = `${task.key}: stays in working; ${pendingAcceptanceText(pending)}`;
        }
      }
    }
    return { attempt: yield* getAttempt(projectId, key), reviewBlock };
  }, sql.withTransaction);

  return {
    getAttempt,
    listAttempts,
    liveAttempts,
    startAttempt,
    updateAttempt,
    finishAttempt,
    findAttemptRow,
  };
};

export type AttemptStoreFamily = ReturnType<typeof attemptStore>;

/** Fill the environment id of attempts whose recorded thread link carries one. */
export const backfillAttemptEnvironments = Effect.fn("TaskStore.backfillAttemptEnvironments")(
  function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ id: string; thread_link: string | null }>`SELECT id, thread_link
      FROM attempts WHERE environment_id IS NULL AND thread_link IS NOT NULL`;
    for (const row of rows) {
      const link = row.thread_link;
      const target = link === null ? null : parseThreadLink(link);
      if (target === null) continue;
      yield* sql`UPDATE attempts SET environment_id = ${target.environment} WHERE id = ${row.id}`;
    }
  },
);

/**
 * The newest recorded attempt end. The telemetry sync watches it: a later value means an attempt
 * finished since the last pass, and the store has new usage to read.
 */
export const latestAttemptEnd = Effect.fn("Attempts.latestAttemptEnd")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ ended_at: string | null }>`
    SELECT MAX(ended_at) AS ended_at FROM attempts`;
  return rows[0]?.ended_at ?? null;
});
