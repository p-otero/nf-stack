import * as Effect from "effect/Effect";
import {
  ACCEPTANCE_RESULT,
  ACTOR_ROLE,
  ATTEMPT_KIND,
  ATTEMPT_STATUS,
  NfError,
  TASK_STATUS,
  WRITING_KINDS,
} from "@nf/contracts";
import type { AcceptanceItem, ActorRole, Attempt, Task } from "@nf/contracts";
import { acceptanceRefs } from "../domain/acceptance.ts";
import { proposedEvidence } from "../domain/proposed-evidence.ts";
import { isLiveAttemptStatus } from "../domain/transitions.ts";
import { TaskStore } from "../persistence/task-store.persistence.ts";
import { delegatedThreadBinding } from "./attempt-liveness.ts";
import { pendingBinding } from "./report-attempt.ts";

/** `--pass all`: every item that does not pass yet, and any other with new proposed evidence. */
export const PASS_ALL = "all";

export interface DeliverTaskInput {
  /** The attempt to deliver; by default the live writing attempt, else the latest succeeded one. */
  readonly attempt?: string | undefined;
  readonly prUrl?: string | undefined;
  /** The items whose proposed evidence the coordinator confirms. */
  readonly pass: readonly number[] | typeof PASS_ALL;
  /** T3 Code's `statev2.sqlite`; read-only, and its absence never fails the delivery. */
  readonly t3State: string;
  readonly actor?: ActorRole | undefined;
}

export interface DeliveredTask {
  readonly task: Task;
  readonly attempt: Attempt;
  /** The items this delivery confirmed. */
  readonly passed: readonly number[];
}

const refusal = (code: string, message: string) => new NfError({ code, message });

const chooseAttempt = Effect.fnUntraced(function* (
  task: Task,
  attempts: readonly Attempt[],
  requested: Attempt | null,
) {
  if (requested !== null && requested.task_id !== task.id)
    return yield* refusal("invalid_value", `${requested.key} belongs to ${requested.task_key}`);
  const writing = attempts.filter((attempt) => WRITING_KINDS.includes(attempt.kind));
  const current =
    writing.find((attempt) => isLiveAttemptStatus(attempt.status)) ??
    writing.findLast((attempt) => attempt.status === ATTEMPT_STATUS.SUCCEEDED);
  const chosen = requested ?? current;
  if (chosen === undefined)
    return yield* refusal(
      "nothing_to_deliver",
      `${task.key} has no live or succeeded implementation attempt to deliver`,
    );
  const live = isLiveAttemptStatus(chosen.status);
  if (!live && chosen.status !== ATTEMPT_STATUS.SUCCEEDED)
    return yield* refusal(
      "illegal_state",
      `${chosen.key} is ${chosen.status}; only a live or succeeded attempt is delivered`,
    );
  if (chosen.kind === ATTEMPT_KIND.INTEGRATION)
    return yield* refusal(
      "illegal_state",
      live
        ? `${chosen.key} is an integration, which lands work already delivered; finish it with 'nf attempt finish ${chosen.key} --status succeeded'`
        : `${chosen.key} already integrated ${task.key}; close it with 'nf task accept ${task.key}'`,
    );
  if (!writing.some((attempt) => attempt.key === chosen.key))
    return yield* refusal(
      "illegal_state",
      `${chosen.key} is a ${chosen.kind} attempt; only an implementation is delivered`,
    );
  if (current !== undefined && current.key !== chosen.key)
    return yield* refusal(
      "illegal_state",
      `${chosen.key} is not the current work of ${task.key}: ${current.key} is ${current.status}`,
    );
  return chosen;
});

const itemsToPass = Effect.fnUntraced(function* (
  task: Task,
  attempt: Attempt,
  pass: DeliverTaskInput["pass"],
) {
  if (pass === PASS_ALL)
    return task.acceptance.filter(
      (item) =>
        item.result !== ACCEPTANCE_RESULT.PASS || proposedEvidence(attempt.checks, item) !== null,
    );
  return yield* Effect.forEach([...new Set(pass)], (position) =>
    Effect.gen(function* () {
      const item = task.acceptance.find((candidate) => candidate.position === position);
      if (item === undefined)
        return yield* refusal(
          "not_found",
          `${task.key} has no acceptance item #${String(position)}`,
        );
      return item;
    }),
  );
});

/** The proposed evidence behind each confirmed item, or the refusal naming the ones without any. */
const confirmedEvidence = Effect.fnUntraced(function* (
  task: Task,
  attempt: Attempt,
  items: readonly AcceptanceItem[],
) {
  const confirmed: { readonly item: AcceptanceItem; readonly evidence: string }[] = [];
  const missing: AcceptanceItem[] = [];
  for (const item of items) {
    const evidence = proposedEvidence(attempt.checks, item);
    if (evidence === null) missing.push(item);
    else confirmed.push({ item, evidence });
  }
  if (missing.length === 0) return confirmed;
  const commands = missing.map(
    (item) =>
      `'nf task check ${task.key} --item ${String(item.position)} --result pass --evidence "<evidence>"'`,
  );
  return yield* refusal(
    "evidence_missing",
    `${attempt.key} proposed no evidence for acceptance ${acceptanceRefs(missing)}; verify it and run ${commands.join(" and ")}, then deliver again with --pass ${PASS_ALL} or without that number`,
  );
});

/**
 * Hand a task's work over to review in one transaction: the attempt succeeded, its pull request, the
 * confirmed evidence and the task's move, each through the operation its own command runs. A refusal
 * leaves the store as it was. Unverified acceptance keeps the task in working, as a finish does.
 */
export const deliverTask = Effect.fn("Task.deliver")(function* (
  projectId: string,
  taskRef: string,
  input: DeliverTaskInput,
) {
  const store = yield* TaskStore;
  const actor = input.actor ?? ACTOR_ROLE.COORDINATOR;
  const currentAttempt = Effect.fnUntraced(function* (task: Task) {
    const requested =
      input.attempt === undefined ? null : yield* store.getAttempt(projectId, input.attempt);
    return yield* chooseAttempt(task, yield* store.listAttempts(projectId, task.key), requested);
  });
  const before = yield* currentAttempt(yield* store.getTask(projectId, taskRef));
  const binding = yield* delegatedThreadBinding(projectId, before, input.t3State);
  return yield* store.transaction(
    Effect.gen(function* () {
      const task = yield* store.getTask(projectId, taskRef);
      const attempt = yield* currentAttempt(task);
      const items = yield* itemsToPass(task, attempt, input.pass);
      const confirmed = yield* confirmedEvidence(task, attempt, items);
      yield* store.updateAttempt(projectId, attempt.key, {
        ...(attempt.key === before.key ? pendingBinding(attempt, binding) : {}),
        ...(input.prUrl === undefined || input.prUrl === attempt.pr_url
          ? {}
          : { pr_url: input.prUrl }),
        actor,
      });
      for (const { item, evidence } of confirmed) {
        if (item.result === ACCEPTANCE_RESULT.PASS && item.evidence === evidence) continue;
        yield* store.checkItem(
          projectId,
          task.key,
          item.position,
          ACCEPTANCE_RESULT.PASS,
          evidence,
          actor,
        );
      }
      if (isLiveAttemptStatus(attempt.status))
        yield* store.finishAttempt(projectId, attempt.key, {
          status: ATTEMPT_STATUS.SUCCEEDED,
          actor,
        });
      const finished = yield* store.getTask(projectId, task.key);
      const unverified = finished.acceptance.some(
        (item) => item.result === ACCEPTANCE_RESULT.UNVERIFIED,
      );
      const waits = finished.status === TASK_STATUS.WORKING && unverified;
      if (finished.status !== TASK_STATUS.REVIEW && !waits)
        yield* store.setStatus(projectId, task.key, TASK_STATUS.REVIEW, { actor });
      const delivered: DeliveredTask = {
        task: yield* store.getTask(projectId, task.key),
        attempt: yield* store.getAttempt(projectId, attempt.key),
        passed: confirmed.map(({ item }) => item.position),
      };
      return delivered;
    }),
  );
});
