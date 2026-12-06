import * as Effect from "effect/Effect";
import { ACTOR_ROLE, NfError } from "@nf/contracts";
import type { ActorRole, Attempt, ReviewDecision, ReviewGate, Task } from "@nf/contracts";
import {
  REVIEW_DECISION_EVENT,
  countsTowardDiff,
  evaluateReviewGate,
  touchedNotePaths,
} from "../domain/review-gate.ts";
import { generatedPaths } from "../git/git-attributes.ts";
import { gitTextOrNull } from "../git/git-read.ts";
import { TaskStore } from "../persistence/task-store.persistence.ts";
import { changedFiles } from "../system/git.ts";

export interface ReviewDecisionInput {
  readonly task: Task;
  readonly attempts: readonly Attempt[];
  /** The project checkout whose diff the gate counts. */
  readonly root: string;
  /** Null without a `review_gate`: the decision is always a review. */
  readonly gate: ReviewGate | null;
  /** Defaults to the newest attempt that recorded a base commit. */
  readonly base?: string | undefined;
  /** Defaults to the project checkout's HEAD. */
  readonly head?: string | undefined;
  readonly actor?: ActorRole | undefined;
}

const latestBase = (attempts: readonly Attempt[]): string | null =>
  attempts.findLast((attempt) => attempt.base_commit !== null)?.base_commit ?? null;

const headOf = Effect.fnUntraced(function* (root: string, given: string | undefined) {
  if (given !== undefined) return given;
  const head = yield* gitTextOrNull(root, ["rev-parse", "HEAD"]);
  if (head === null || head.length === 0) {
    return yield* new NfError({
      code: "invalid_value",
      message: `cannot resolve HEAD in ${root}; pass --head`,
    });
  }
  return head;
});

const gateDiff = Effect.fnUntraced(function* (input: ReviewDecisionInput, gate: ReviewGate) {
  const base = input.base ?? latestBase(input.attempts);
  if (base === null) {
    return yield* new NfError({
      code: "invalid_value",
      message: `${input.task.key} has no attempt with a base commit; pass --base`,
    });
  }
  const head = yield* headOf(input.root, input.head);
  const files = yield* changedFiles(input.root, base, head);
  if (files === null) {
    return yield* new NfError({
      code: "git_failed",
      message: `git cannot diff ${base}..${head} in ${input.root}; check --base and --head`,
    });
  }
  const paths = files.map((file) => file.path);
  const generated = yield* generatedPaths(input.root, paths);
  const diffLines = files
    .filter((file) => countsTowardDiff(file.path, gate, generated))
    .reduce((total, file) => total + file.lines, 0);
  return { paths, diff_lines: diffLines };
});

/** Apply the policy's review gate to a task and record the outcome as a task event. */
export const decideReview = Effect.fn("Review.decide")(function* (input: ReviewDecisionInput) {
  const store = yield* TaskStore;
  const gate = input.gate;
  const changed = gate === null ? { paths: [], diff_lines: 0 } : yield* gateDiff(input, gate);
  const verdict = evaluateReviewGate(gate, {
    key: input.task.key,
    kind: input.task.kind,
    strategy: input.task.strategy,
    acceptance: input.task.acceptance,
    changed_paths: changed.paths,
    diff_lines: changed.diff_lines,
  });
  const decision: ReviewDecision = {
    ...verdict,
    diff_lines: changed.diff_lines,
    touched_note_paths: gate === null ? [] : touchedNotePaths(changed.paths, gate),
  };
  yield* store.event(input.task.id, REVIEW_DECISION_EVENT, input.actor ?? ACTOR_ROLE.COORDINATOR, {
    note: JSON.stringify(decision),
  });
  return decision;
});
