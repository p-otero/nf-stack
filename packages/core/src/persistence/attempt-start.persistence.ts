import * as Effect from "effect/Effect";
import {
  ACTOR_ROLE,
  ATTEMPT_STATUS,
  CONTEXT_MODE,
  REUSE_FORBIDDEN_KINDS,
  TASK_STATUS,
  WRITING_KINDS,
  isNfError,
} from "@nf/contracts";
import type { ActorRole, Attempt, AttemptKind, ContextMode, TaskStatus } from "@nf/contracts";
import { ulid } from "../domain/ids.ts";
import { formatAttemptKey } from "../domain/keys.ts";
import { isLiveAttemptStatus } from "../domain/transitions.ts";
import { deliversTaskChange } from "../domain/task-change.ts";
import { optText } from "../domain/validate.ts";
import { loadAttempt } from "./attempt-read.persistence.ts";
import { ATTEMPT_GUARDS } from "./attempt-guards.persistence.ts";
import type { AttemptGuardRequest, AttemptRefusal } from "./attempt-guards.persistence.ts";
import { coordinatorTurnIn, selectCoordinatorThreadsIn } from "./coordinators.persistence.ts";
import { markResultsStale } from "./task-acceptance.persistence.ts";
import {
  decodeAttempt,
  decodeAttemptRef,
  decodeAttemptTaskKey,
  decodeMax,
  fail,
  maxPlusOne,
  one,
  type AttemptRow,
  type StoreContext,
  type StoreError,
  type TaskRow,
} from "./store-rows.ts";
import type { TaskStoreFamily } from "./tasks.persistence.ts";
import type { ProjectStore } from "./projects.persistence.ts";
import type { StartAttemptInput } from "./attempts.persistence.ts";

interface ReuseDecision {
  readonly threadId: string | null;
  readonly threadLink: string | null;
  readonly sourceKey: string | null;
  /** The finished attempt's route, inherited by a start that names none. */
  readonly provider: string | null;
  readonly model: string | null;
  /** The finished attempt's `options` JSON text, inherited the same way. */
  readonly options: string | null;
  readonly refusal: string | null;
}

export interface StartAttemptDecoded {
  readonly kind: AttemptKind;
  readonly mechanism: string;
  readonly strategy: string | null;
  readonly contextMode: ContextMode;
  readonly requested: string | null;
  readonly reuse: ReuseDecision;
}

interface AttemptStartHelpers {
  readonly findAttemptRow: (
    projectId: string,
    attemptKey: string,
  ) => Effect.Effect<AttemptRow, StoreError>;
  readonly getAttempt: (
    projectId: string,
    attemptKey: string,
  ) => Effect.Effect<Attempt, StoreError>;
  readonly stepTaskStatus: (
    task: TaskRow,
    expected: TaskStatus,
    to: TaskStatus,
    attempt: { readonly id: string; readonly key: string },
    actor: ActorRole,
    note?: string,
  ) => Effect.Effect<void, StoreError>;
}

const NOT_REUSED: ReuseDecision = {
  threadId: null,
  threadLink: null,
  sourceKey: null,
  provider: null,
  model: null,
  options: null,
  refusal: null,
};

const refuseReuse = (refusal: string): ReuseDecision => ({ ...NOT_REUSED, refusal });

export const assertTaskAccepts = Effect.fn("Attempt.assertTaskAccepts")(function* (
  task: TaskRow,
  kind: AttemptKind,
) {
  const writing = WRITING_KINDS.includes(kind);
  const status: TaskStatus = task.status;
  if (
    writing &&
    status !== TASK_STATUS.TODO &&
    status !== TASK_STATUS.WORKING &&
    status !== TASK_STATUS.REVIEW
  ) {
    return yield* fail(
      "illegal_state",
      `${task.key} is ${status}; a ${kind} attempt needs todo, working or review`,
    );
  }
  if (status === TASK_STATUS.CANCELLED)
    return yield* fail("illegal_state", `${task.key} is cancelled`);
  return yield* Effect.void;
});

export const attemptStartStore = (
  ctx: StoreContext,
  tasks: Pick<TaskStoreFamily, "event" | "findTaskRow">,
  projects: Pick<ProjectStore, "getProject">,
  helpers: AttemptStartHelpers,
) => {
  const { sql, machine, now } = ctx;
  const { event, findTaskRow } = tasks;
  const { getProject } = projects;
  const { findAttemptRow, getAttempt, stepTaskStatus } = helpers;

  const planReuse = Effect.fnUntraced(function* (
    task: TaskRow,
    kind: AttemptKind,
    contextMode: ContextMode,
    input: StartAttemptInput,
  ) {
    if (contextMode !== CONTEXT_MODE.REUSE) return NOT_REUSED;
    if (REUSE_FORBIDDEN_KINDS.includes(kind))
      return refuseReuse(`an independent ${kind} always runs in a new thread`);
    if (input.neverReuseFor?.includes(kind))
      return refuseReuse(`policy never_reuse_for lists ${kind}`);
    const thread = optText(input.sourceThread);
    if (thread === null)
      return refuseReuse("reuse needs --source-thread of the finished attempt it continues");
    const row = yield* one(sql`SELECT a.*, t.key AS task_key FROM attempts a
        JOIN tasks t ON t.id = a.task_id
        WHERE a.thread_id = ${thread}
        ORDER BY a.seq DESC LIMIT 1`);
    if (row === undefined) {
      return refuseReuse(
        `thread ${thread} is recorded on no attempt; reuse continues a finished attempt of ${task.key}`,
      );
    }
    const source = decodeAttempt(row);
    const sourceTaskKey = decodeAttemptTaskKey(row).task_key;
    if (source.task_id !== task.id) {
      return refuseReuse(
        `thread ${thread} belongs to ${sourceTaskKey}; reuse continues the same task`,
      );
    }
    if (isLiveAttemptStatus(source.status)) {
      return refuseReuse(
        `${source.key} is still ${source.status} on thread ${thread}; finish it first`,
      );
    }
    const provider = optText(input.provider);
    const model = optText(input.model);
    if (
      (provider !== null &&
        source.provider_instance_id !== null &&
        provider !== source.provider_instance_id) ||
      (model !== null && source.model !== null && model !== source.model)
    ) {
      return refuseReuse(
        `thread ${thread} ran ${source.provider_instance_id ?? "an unknown provider"}/${source.model ?? "an unknown model"}; reuse keeps the same provider and model`,
      );
    }
    return {
      threadId: thread,
      threadLink: source.thread_link,
      sourceKey: source.key,
      provider: source.provider_instance_id,
      model: source.model,
      options: source.options,
      refusal: null,
    };
  });

  const assertGuards = Effect.fnUntraced(function* (
    request: AttemptGuardRequest,
    override: { readonly enabled: boolean; readonly reason: string | null },
    taskId: string,
    actor: ActorRole,
  ) {
    const bypassed: AttemptRefusal[] = [];
    for (const guard of ATTEMPT_GUARDS) {
      const refusal = yield* guard(sql, request);
      if (refusal === null) continue;
      if (!override.enabled) return yield* fail(refusal.code, refusal.message);
      bypassed.push(refusal);
    }
    if (bypassed.length === 0) return bypassed;
    if (override.reason === null)
      return yield* fail(
        "override_reason_required",
        `--override needs --reason <text>; it would bypass ${bypassed.map((r) => r.limit).join(", ")}`,
      );
    for (const refusal of bypassed)
      yield* event(taskId, "override", actor, { note: `${refusal.limit}: ${override.reason}` });
    return bypassed;
  });

  const insertAttempt = Effect.fnUntraced(function* (
    projectId: string,
    taskRef: string,
    input: StartAttemptInput,
    decoded: StartAttemptDecoded,
  ) {
    const task = yield* findTaskRow(projectId, taskRef);
    const taskId = task.id;
    const taskKey = task.key;
    const { kind, mechanism, strategy, contextMode, requested, reuse } = decoded;
    const provider = optText(input.provider) ?? reuse.provider;
    const model = optText(input.model) ?? reuse.model;

    yield* assertTaskAccepts(task, kind);

    if (requested) {
      const duplicate = yield* one(
        sql`SELECT * FROM attempts WHERE task_id = ${taskId} AND client_request_id = ${requested}`,
      );
      if (duplicate) return yield* loadAttempt(sql, decodeAttempt(duplicate), taskKey);
    }

    const seq = maxPlusOne(
      (yield* sql`SELECT MAX(seq) AS m FROM attempts WHERE task_id = ${taskId}`).map((row) =>
        decodeMax(row),
      ),
    );
    const key = formatAttemptKey(taskKey, seq);
    const project = yield* getProject(projectId);
    const clientRequestId = requested ?? `${project.name}-${key}`;

    const writing = WRITING_KINDS.includes(kind);
    if (writing) {
      const live = yield* one(sql`SELECT key, status FROM attempts
            WHERE task_id = ${taskId} AND status IN ('dispatching','active','unknown')
              AND kind IN ('implementation','integration') ORDER BY seq LIMIT 1`);
      if (live !== undefined) {
        const attempt = decodeAttemptRef(live);
        return yield* fail(
          "live_writer",
          `${taskKey} already has a writing attempt ${attempt.key} (${attempt.status}); finish or reconcile it first`,
        );
      }
    }
    yield* assertGuards(
      {
        projectId,
        taskId,
        projectName: project.name,
        taskKey,
        kind,
        provider,
        model,
        branch: optText(input.branch),
        limits: input.limits ?? null,
        routeUnresolved: optText(input.routeUnresolved),
        reuseOf: reuse.sourceKey,
      },
      { enabled: input.override === true, reason: optText(input.reason) },
      taskId,
      input.actor ?? ACTOR_ROLE.COORDINATOR,
    );
    let repairId: string | null = null;
    let repairOf: string | null = null;
    if (input.repairOf) {
      const repaired = yield* findAttemptRow(projectId, input.repairOf).pipe(
        Effect.catchIf(
          (err) => isNfError(err) && err.code === "not_found",
          () =>
            fail(
              "not_found",
              `repair-of ${input.repairOf} not found (expected an attempt key such as ${formatAttemptKey(taskKey, 1)})`,
            ),
        ),
      );
      if (repaired.task_id !== taskId) {
        return yield* fail("invalid_value", `repair-of ${input.repairOf} belongs to another task`);
      }
      repairId = repaired.id;
      repairOf = repaired.key;
    }
    const options =
      input.options !== undefined && input.options !== null
        ? JSON.stringify(input.options)
        : reuse.options;
    const id = ulid();
    const at = yield* now;
    const coordinator = yield* coordinatorTurnIn(
      sql,
      yield* selectCoordinatorThreadsIn(sql, task.project_id),
      at,
    );
    yield* sql`INSERT INTO attempts ${sql.insert({
      id,
      machine_id: machine,
      task_id: taskId,
      seq,
      key,
      kind,
      status: ATTEMPT_STATUS.DISPATCHING,
      mechanism,
      environment_id: optText(input.environmentId),
      client_request_id: clientRequestId,
      provider_instance_id: provider,
      model,
      options,
      profile: optText(input.profile) ?? task.profile,
      strategy,
      coordinator_thread_id: coordinator?.thread ?? null,
      coordinator_model: optText(input.coordinatorModel) ?? coordinator?.model ?? null,
      reason: optText(input.reason),
      context_mode: contextMode,
      thread_id: reuse.threadId,
      thread_link: reuse.threadLink,
      branch: optText(input.branch),
      source_thread_id:
        contextMode === CONTEXT_MODE.REUSE ? reuse.threadId : optText(input.sourceThread),
      repair_of: repairId,
      started_at: at,
      base_commit: optText(input.baseCommit),
      updated_at: at,
    })}`;
    const actor = input.actor ?? ACTOR_ROLE.COORDINATOR;
    const note = [
      reuse.sourceKey === null ? key : `${key} reuse ${reuse.sourceKey}`,
      repairOf === null ? null : `repair of ${repairOf}`,
    ]
      .filter((part) => part !== null)
      .join(" ");
    yield* event(taskId, "attempt_started", actor, { attemptId: id, note });
    if (deliversTaskChange({ kind, repair_of: repairId })) yield* markResultsStale(sql, taskId, id);
    if (writing) {
      const from = task.status;
      if (from === TASK_STATUS.TODO || from === TASK_STATUS.REVIEW)
        yield* stepTaskStatus(task, from, TASK_STATUS.WORKING, { id, key }, actor, note);
    }
    return yield* getAttempt(projectId, key);
  }, sql.withTransaction);

  return { planReuse, insertAttempt };
};
