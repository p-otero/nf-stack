import * as Effect from "effect/Effect";
import { TASK_STATUS, UI_CHANGE_SIZE, WRITING_KINDS } from "@nf/contracts";
import type { Attempt, TaskEvent } from "@nf/contracts";
import { UI_CHANGE_EVENT, classifyUiChange, unmeasuredUiChange } from "../domain/ui-change.ts";
import type { UiChange, UiReviewPolicy } from "../domain/ui-change.ts";
import { changedFiles } from "../system/git.ts";
import { changeStretches, recordedHeadOf, taskChangeBase } from "./change-range.ts";

/** The attempt whose result is accepted: the newest one that wrote code. */
export const acceptedAttempt = (attempts: readonly Attempt[]): Attempt | undefined =>
  attempts.findLast((attempt) => WRITING_KINDS.includes(attempt.kind)) ?? attempts.at(-1);

/** The last time a done close accepted the task: the work before it already passed the checks. */
const lastAcceptance = (events: readonly TaskEvent[]): string | null =>
  events.findLast((event) => event.to_status === TASK_STATUS.DONE)?.created_at ?? null;

/** The attempts a fresh acceptance measures. A reopened task is not asked again for what the last
 * close accepted, so an attempt that ended before it leaves no stretch behind. */
const measuredAttempts = (
  attempts: readonly Attempt[],
  events: readonly TaskEvent[],
): readonly Attempt[] => {
  const closedAt = lastAcceptance(events);
  return closedAt === null
    ? attempts
    : attempts.filter((attempt) => attempt.started_at >= closedAt);
};

type StretchMeasure =
  | { readonly kind: "change"; readonly change: UiChange }
  /** A ref git cannot place or resolve: a person approves it, wherever the stretch sits. */
  | { readonly kind: "large"; readonly detail: string }
  /** Nothing recorded to measure from or to, or a diff git refuses. */
  | { readonly kind: "missing"; readonly detail: string };

const measured = (change: UiChange): StretchMeasure => ({ kind: "change", change });
const needsApproval = (detail: string): StretchMeasure => ({ kind: "large", detail });
const missing = (detail: string): StretchMeasure => ({ kind: "missing", detail });

/** One stretch of the task's change, from the shared range's base to its own head. */
const measureStretch = Effect.fnUntraced(function* (input: {
  readonly root: string;
  readonly subject: Attempt;
  readonly attempts: readonly Attempt[];
  readonly review: UiReviewPolicy;
  readonly ahead: boolean;
}) {
  const base = yield* taskChangeBase(input.root, input.subject, input.attempts);
  if (base.kind === "unresolved") return needsApproval(base.detail);
  if (base.kind === "none")
    return missing(`${input.subject.key}: no base commit to measure its change from`);
  const head = yield* recordedHeadOf(input.root, input.subject, { ahead: input.ahead });
  if (head.kind === "stale" || head.kind === "unresolved") return needsApproval(head.detail);
  if (head.kind === "none")
    return missing(`${input.subject.key}: no commit or branch to measure its change to`);
  const files = yield* changedFiles(input.root, base.sha, head.sha);
  if (files === null)
    return missing(`${input.subject.key}: git cannot diff ${base.sha}..${head.sha}`);
  return measured(classifyUiChange(files, input.review));
});

/** The most demanding stretch wins: one large stretch makes the whole change large. */
const mostDemanding = (measures: readonly (UiChange | null)[]): UiChange | null => {
  let best: UiChange | null = null;
  let largest: UiChange | null = null;
  let unmeasured = false;
  for (const change of measures) {
    if (change === null) {
      unmeasured = true;
      continue;
    }
    if (change.size === UI_CHANGE_SIZE.LARGE) {
      largest ??= change;
      continue;
    }
    if (
      largest === null &&
      (best === null ||
        change.lines > best.lines ||
        (change.lines === best.lines && change.files > best.files))
    )
      best = change;
  }
  if (largest !== null) return largest;
  return unmeasured ? null : best;
};

/**
 * The accepted attempt's change over `ui.review.paths`, and that of every earlier stretch whose
 * integration did not approve it, judged together. Null without a review policy, an attempt or a
 * ref git can diff. A recorded commit behind its branch tip, an earlier attempt's base NF cannot
 * resolve, and a stretch NF cannot measure are changes a person approves, never small ones.
 */
export const uiChangeOf = Effect.fn("UiChange.of")(function* (input: {
  readonly root: string;
  readonly attempts: readonly Attempt[];
  readonly review: UiReviewPolicy | null;
  readonly events: readonly TaskEvent[];
}) {
  if (input.review === null) return null;
  const review = input.review;
  const attempt = acceptedAttempt(input.attempts);
  if (attempt === undefined) return null;
  const attempts = measuredAttempts(input.attempts, input.events);
  const stretches = changeStretches(attempt, attempts);
  const measures = yield* Effect.forEach(
    stretches,
    (subject, index) =>
      measureStretch({ root: input.root, subject, attempts, review, ahead: index === 0 }).pipe(
        Effect.map((measure) => {
          if (measure.kind === "change") return measure.change;
          return measure.kind === "large" || index > 0 ? unmeasuredUiChange(measure.detail) : null;
        }),
      ),
    { concurrency: 1 },
  );
  return mostDemanding(measures);
});

/** New writing work after the last done close: the recorded verdict describes older work. */
const hasNewWork = (attempts: readonly Attempt[], events: readonly TaskEvent[]): boolean => {
  const closedAt = lastAcceptance(events);
  return (
    closedAt !== null &&
    attempts.some(
      (attempt) => WRITING_KINDS.includes(attempt.kind) && attempt.started_at >= closedAt,
    )
  );
};

/** The recorded verdict of an acceptance, which outranks a fresh diff. */
export const recordedUiChange = (events: readonly TaskEvent[]): string | null =>
  events.findLast((event) => event.kind === UI_CHANGE_EVENT)?.note ?? null;

/** What `nf task show` and the board say about a `ui` task: its last acceptance while it still
 * describes the work, else its size. */
export const taskUiChange = Effect.fn("UiChange.task")(function* (input: {
  readonly root: string;
  readonly attempts: readonly Attempt[];
  readonly review: UiReviewPolicy | null;
  readonly events: readonly TaskEvent[];
}) {
  const recorded = recordedUiChange(input.events);
  if (recorded !== null && !hasNewWork(input.attempts, input.events)) return recorded;
  const change = yield* uiChangeOf(input);
  return change?.text ?? null;
});
