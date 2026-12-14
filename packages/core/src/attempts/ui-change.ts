import * as Effect from "effect/Effect";
import { TASK_STATUS, UI_CHANGE_SIZE, WRITING_KINDS } from "@nf/contracts";
import type { Attempt, TaskEvent } from "@nf/contracts";
import { isLiveAttemptStatus } from "../domain/transitions.ts";
import { UI_CHANGE_EVENT, classifyUiChange, unmeasuredUiChange } from "../domain/ui-change.ts";
import type { UiChange, UiReviewPolicy } from "../domain/ui-change.ts";
import { changedFiles } from "../system/git.ts";
import { changeStretches, recordedHeadOf, taskChangeBase } from "./change-range.ts";
import { basePastMergedMain } from "./merged-main.ts";

/** The attempt whose result is accepted: the newest one that wrote code. */
export const acceptedAttempt = (attempts: readonly Attempt[]): Attempt | undefined =>
  attempts.findLast((attempt) => WRITING_KINDS.includes(attempt.kind)) ?? attempts.at(-1);

/** The last done close that checked the task's UI change. One that closed the task before it was
 * marked `ui` recorded no verdict, so it approved no screen. */
const lastApproval = (events: readonly TaskEvent[]): TaskEvent | undefined =>
  events.findLast(
    (event) => event.kind === UI_CHANGE_EVENT && event.to_status === TASK_STATUS.DONE,
  );

const startedSince = (attempts: readonly Attempt[], approval: TaskEvent): readonly Attempt[] =>
  attempts.filter((attempt) => attempt.started_at >= approval.created_at);

/** One stretch of the task's change, from the shared range's base to its own head. A stretch that
 * cannot be measured is a change a person approves, and says why. */
const measureStretch = Effect.fnUntraced(function* (
  root: string,
  subject: Attempt,
  attempts: readonly Attempt[],
  review: UiReviewPolicy,
  defaultBranch: string | null | undefined,
) {
  const start = yield* taskChangeBase(root, subject, attempts);
  if (start.kind === "unresolved") return unmeasuredUiChange(start.detail);
  if (start.kind === "none")
    return unmeasuredUiChange(`${subject.key}: no base commit to measure its change from`);
  const head = yield* recordedHeadOf(root, subject);
  if (head.kind === "none")
    return unmeasuredUiChange(`${subject.key}: no commit or branch to measure its change to`);
  if (head.kind !== "resolved") return unmeasuredUiChange(head.detail);
  const base = yield* basePastMergedMain(root, {
    subject,
    attempts,
    base: start.sha,
    head: head.sha,
    defaultBranch,
  });
  const files = yield* changedFiles(root, base, head.sha);
  return files === null
    ? unmeasuredUiChange(`${subject.key}: git cannot diff ${base}..${head.sha}`)
    : classifyUiChange(files, review);
});

/** The newest large stretch, else the small one with the most lines, then files. */
const mostDemanding = (changes: readonly UiChange[]): UiChange | null =>
  changes.find((change) => change.size === UI_CHANGE_SIZE.LARGE) ??
  changes.toSorted((a, b) => b.lines - a.lines || b.files - a.files)[0] ??
  null;

/**
 * The accepted attempt's change over `ui.review.paths`, and that of every earlier integration since
 * the last approval, judged together. Null without a review policy or an attempt: NF then has
 * nothing to size, and a person approves the task.
 */
export const uiChangeOf = Effect.fn("UiChange.of")(function* (input: {
  readonly root: string;
  readonly attempts: readonly Attempt[];
  readonly review: UiReviewPolicy | null;
  readonly events: readonly TaskEvent[];
  /** The project's configured default branch, if any. */
  readonly defaultBranch?: string | null | undefined;
}) {
  const { root, review } = input;
  const attempt = acceptedAttempt(input.attempts);
  if (review === null || attempt === undefined) return null;
  const approval = lastApproval(input.events);
  const attempts = approval === undefined ? input.attempts : startedSince(input.attempts, approval);
  const changes = yield* Effect.forEach(changeStretches(attempt, attempts), (subject) =>
    measureStretch(root, subject, attempts, review, input.defaultBranch),
  );
  return mostDemanding(changes);
});

/** A running attempt that recorded no commit or branch yet has no change to size. */
const nothingRecordedYet = (attempt: Attempt | undefined): boolean =>
  attempt !== undefined &&
  isLiveAttemptStatus(attempt.status) &&
  attempt.commits.length === 0 &&
  attempt.branch === null;

/** What `nf task show` and the board say about a `ui` task: its last approval while no writing
 * attempt started since, else the size of its change. */
export const taskUiChange = Effect.fn("UiChange.task")(function* (input: {
  readonly root: string;
  readonly attempts: readonly Attempt[];
  readonly review: UiReviewPolicy | null;
  readonly events: readonly TaskEvent[];
  /** The project's configured default branch, if any. */
  readonly defaultBranch?: string | null | undefined;
}) {
  const approval = lastApproval(input.events);
  if (approval !== undefined) {
    const since = startedSince(input.attempts, approval);
    if (!since.some((attempt) => WRITING_KINDS.includes(attempt.kind))) return approval.note;
  }
  if (nothingRecordedYet(acceptedAttempt(input.attempts))) return null;
  const change = yield* uiChangeOf(input);
  return change?.text ?? null;
});
