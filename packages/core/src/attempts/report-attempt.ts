import * as Effect from "effect/Effect";
import { ACTOR_ROLE, ATTEMPT_STATUS, NfError } from "@nf/contracts";
import type { ActorRole, Attempt } from "@nf/contracts";
import { proposalCheck, proposedEvidence } from "../domain/proposed-evidence.ts";
import { TaskStore } from "../persistence/task-store.persistence.ts";
import { delegatedThreadBinding } from "./attempt-liveness.ts";
import type { ThreadBinding } from "./attempt-liveness.ts";
import { workRecord } from "./work-record.ts";

/** Evidence a worker proposes for one acceptance item; only the coordinator confirms it. */
export interface EvidenceProposal {
  readonly item: number;
  readonly evidence: string;
}

export interface ReportAttemptInput {
  readonly kind: string;
  readonly body: string;
  /** Where the report runs; a writing attempt's work is read from this checkout. */
  readonly cwd: string;
  /** T3 Code's `statev2.sqlite`; read-only, and its absence never fails the report. */
  readonly t3State: string;
  /** The project's configured default branch, if any. */
  readonly defaultBranch: string | null;
  readonly proposals: readonly EvidenceProposal[];
  readonly actor?: ActorRole | undefined;
}

/** The part of a binding the attempt still needs, judged on its row inside the transaction. */
export const pendingBinding = (
  attempt: Attempt,
  binding: ThreadBinding | null,
): Partial<ThreadBinding> => {
  if (binding === null || attempt.thread_id !== null) return {};
  return attempt.status === ATTEMPT_STATUS.DISPATCHING ? binding : { thread_id: binding.thread_id };
};

const proposedChecks = Effect.fnUntraced(function* (
  projectId: string,
  attempt: Attempt,
  proposals: readonly EvidenceProposal[],
) {
  const checks: ReturnType<typeof proposalCheck>[] = [];
  if (proposals.length === 0) return checks;
  const store = yield* TaskStore;
  const task = yield* store.getTask(projectId, attempt.task_key);
  for (const { item, evidence } of proposals) {
    const target = task.acceptance.find((candidate) => candidate.position === item);
    if (target === undefined) {
      return yield* new NfError({
        code: "not_found",
        message: `${task.key} has no acceptance item #${String(item)}`,
      });
    }
    if (proposedEvidence(attempt.checks, target) !== evidence)
      checks.push(proposalCheck(target, evidence));
  }
  return checks;
});

/** Store a worker's report with what its checkout knows about the work; a refusal stores nothing. */
export const reportAttempt = Effect.fn("Attempts.report")(function* (
  projectId: string,
  attemptKey: string,
  input: ReportAttemptInput,
) {
  const store = yield* TaskStore;
  const project = yield* store.getProject(projectId);
  const before = yield* store.getAttempt(projectId, attemptKey);
  const record = yield* workRecord({
    project,
    attempt: before,
    attempts: yield* store.listAttempts(projectId, before.task_key),
    events: yield* store.listEvents(projectId, before.task_key),
    cwd: input.cwd,
    defaultBranch: input.defaultBranch,
  });
  const binding = yield* delegatedThreadBinding(projectId, before, input.t3State);
  const report = yield* store.transaction(
    Effect.gen(function* () {
      const stored = yield* store.addReport(projectId, attemptKey, input.kind, input.body);
      const attempt = yield* store.getAttempt(projectId, attemptKey);
      yield* store.updateAttempt(projectId, attemptKey, {
        ...record.patch,
        ...pendingBinding(attempt, binding),
        addChecks: yield* proposedChecks(projectId, attempt, input.proposals),
        fromReport: true,
        actor: input.actor ?? ACTOR_ROLE.WORKER,
      });
      return stored;
    }),
  );
  return { report, notes: record.notes };
});
