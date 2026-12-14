import * as Effect from "effect/Effect";
import {
  ACTOR_ROLE,
  ATTEMPT_KIND,
  ATTEMPT_STATUS,
  CONTEXT_MODE,
  MECHANISM,
  NfError,
  WRITING_KINDS,
  isNfError,
} from "@nf/contracts";
import type { ActorRole, Attempt, Task } from "@nf/contracts";
import { formatAttemptKey } from "../domain/keys.ts";
import { isLiveAttemptStatus } from "../domain/transitions.ts";
import { TaskStore } from "../persistence/task-store.persistence.ts";
import { contains, resolveCommit, startingBase } from "./change-range.ts";

const unknownBase = (detail: string, which = "") =>
  new NfError({
    code: "base_required",
    message: `cannot tell where the repair starts: ${detail}; pass --base-commit <sha>${which.length === 0 ? "" : ` ${which}`}`,
  });

/**
 * The commit the repaired attempt ended at, so the repair's range holds its own work and the review
 * range walks back over the rest. Without such a record it is that attempt's own base, which covers
 * both. The walk needs that base: from its commits alone the range would stop short of its work. An
 * integration's branch is its target, which grows with every other task.
 */
const repairBase = Effect.fnUntraced(function* (
  root: string,
  source: Attempt,
  attempts: readonly Attempt[],
) {
  const { key } = source;
  const start = startingBase(source, attempts);
  if (start === null)
    return yield* unknownBase(
      `${key} has no base commit, so a review could not reach its work from where it ended`,
      "with the commit that work started from",
    );
  const base = yield* resolveCommit(root, start);
  if (base === null)
    return yield* unknownBase(`git cannot resolve ${key}'s base ${start} in ${root}`);
  const branch = source.kind === ATTEMPT_KIND.INTEGRATION ? null : source.branch;
  const tip = branch === null ? null : yield* resolveCommit(root, branch);
  const last = source.commits.at(-1);
  if (last !== undefined) {
    const sha = yield* resolveCommit(root, last);
    if (sha === null)
      return yield* unknownBase(`git cannot resolve commit ${last} recorded by ${key} in ${root}`);
    if (tip !== null && !(yield* contains(root, sha, tip)))
      return yield* unknownBase(
        `${key} ended at ${last}, which its branch ${String(branch)} no longer contains (it is at ${tip})`,
      );
    return sha;
  }
  if (tip !== null) return tip;
  const head = source.worktree === null ? null : yield* resolveCommit(source.worktree, "HEAD");
  return head ?? base;
});

export interface RepairStartInput {
  readonly task: Task;
  /** The attempt key `--repair-of` names. */
  readonly repairOf: string;
  readonly root: string;
  /** An explicit base, which skips looking for one. */
  readonly baseCommit?: string | undefined;
  readonly actor?: ActorRole | undefined;
}

/**
 * What `nf attempt start --repair-of <attempt>` inherits to continue that attempt's thread. The start
 * still runs every reuse check; this only refuses a repair it has nothing to continue from.
 */
export const repairStart = Effect.fn("Attempts.repairStart")(function* (input: RepairStartInput) {
  const store = yield* TaskStore;
  const { task } = input;
  const source = yield* store.getAttempt(task.project_id, input.repairOf).pipe(
    Effect.catchIf(
      (error) => isNfError(error) && error.code === "not_found",
      () =>
        Effect.fail(
          new NfError({
            code: "not_found",
            message: `repair-of ${input.repairOf} not found (expected an attempt key such as ${formatAttemptKey(task.key, 1)})`,
          }),
        ),
    ),
  );
  if (source.task_id !== task.id)
    return yield* new NfError({
      code: "invalid_value",
      message: `repair-of ${input.repairOf} belongs to another task`,
    });
  const refuse = Effect.fnUntraced(function* (reason: string) {
    yield* store.event(task.id, "reuse_refused", input.actor ?? ACTOR_ROLE.COORDINATOR, {
      note: reason,
    });
    return yield* new NfError({ code: "reuse_refused", message: reason });
  });
  if (isLiveAttemptStatus(source.status))
    return yield* refuse(
      `${source.key} is still ${source.status}; finish it first with 'nf attempt finish ${source.key} --status <status>'`,
    );
  if (source.kind === ATTEMPT_KIND.INTEGRATION && source.status === ATTEMPT_STATUS.SUCCEEDED)
    return yield* refuse(
      `${source.key} already integrated its work, so its repair is a new change to review: pass --kind ${ATTEMPT_KIND.IMPLEMENTATION}, --mechanism and --base-commit`,
    );
  const newThread = `to repair it in a new thread pass --kind ${source.kind}, --mechanism ${MECHANISM.DELEGATE_TASK} and --base-commit`;
  if (source.thread_id === null)
    return yield* refuse(
      `${source.key} records no thread to continue: record it with 'nf attempt update ${source.key} --thread-id <thread>', or ${newThread}`,
    );
  const attempts = yield* store.listAttempts(task.project_id, task.key);
  const threadIsLive = attempts.some(
    (attempt) => attempt.thread_id === source.thread_id && isLiveAttemptStatus(attempt.status),
  );
  const writes = WRITING_KINDS.includes(source.kind);
  return {
    source: source.key,
    kind: source.kind,
    mechanism: MECHANISM.THREAD_SEND_REUSE,
    contextMode: CONTEXT_MODE.REUSE,
    sourceThread: source.thread_id,
    profile: source.profile ?? undefined,
    environmentId: source.environment_id ?? undefined,
    /** Only an integration starts with a branch: the target it holds. */
    branch: source.kind === ATTEMPT_KIND.INTEGRATION ? (source.branch ?? undefined) : undefined,
    baseCommit:
      input.baseCommit ??
      (writes
        ? yield* repairBase(input.root, source, attempts)
        : (source.base_commit ?? undefined)),
    /** What a refused reuse adds, unless the thread is busy and a new one would not help. */
    refusalHint: threadIsLive ? null : newThread,
  };
});
