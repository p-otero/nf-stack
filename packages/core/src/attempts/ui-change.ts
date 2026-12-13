import * as Effect from "effect/Effect";
import { WRITING_KINDS } from "@nf/contracts";
import type { Attempt, TaskEvent } from "@nf/contracts";
import { UI_CHANGE_EVENT, classifyUiChange, unmeasuredUiChange } from "../domain/ui-change.ts";
import type { UiReviewPolicy } from "../domain/ui-change.ts";
import { changedFiles } from "../system/git.ts";
import { recordedHeadOf, taskChangeBase } from "./change-range.ts";

/** The attempt whose result is accepted: the newest one that wrote code. */
export const acceptedAttempt = (attempts: readonly Attempt[]): Attempt | undefined =>
  attempts.findLast((attempt) => WRITING_KINDS.includes(attempt.kind)) ?? attempts.at(-1);

/**
 * The accepted attempt's change over `ui.review.paths`: the base the shared range starts from to
 * its last recorded commit, or to its branch. Null without a review policy, an attempt or a ref git
 * can diff. A recorded commit behind its branch tip, or an earlier attempt's base NF cannot resolve,
 * is a change a person approves, never a small one.
 */
export const uiChangeOf = Effect.fn("UiChange.of")(function* (input: {
  readonly root: string;
  readonly attempts: readonly Attempt[];
  readonly review: UiReviewPolicy | null;
}) {
  if (input.review === null) return null;
  const attempt = acceptedAttempt(input.attempts);
  if (attempt === undefined) return null;
  const base = yield* taskChangeBase(input.root, attempt, input.attempts);
  if (base.kind === "unresolved") return unmeasuredUiChange(base.detail);
  if (base.kind !== "base") return null;
  const head = yield* recordedHeadOf(input.root, attempt);
  if (head.kind === "stale") return unmeasuredUiChange(head.detail);
  if (head.kind !== "resolved") return null;
  const files = yield* changedFiles(input.root, base.sha, head.sha);
  return files === null ? null : classifyUiChange(files, input.review);
});

/** The recorded verdict of an acceptance, which outranks a fresh diff. */
export const recordedUiChange = (events: readonly TaskEvent[]): string | null =>
  events.findLast((event) => event.kind === UI_CHANGE_EVENT)?.note ?? null;

/** What `nf task show` and the board say about a `ui` task: its accept decision, else its size. */
export const taskUiChange = Effect.fn("UiChange.task")(function* (input: {
  readonly root: string;
  readonly attempts: readonly Attempt[];
  readonly review: UiReviewPolicy | null;
  readonly events: readonly TaskEvent[];
}) {
  const recorded = recordedUiChange(input.events);
  if (recorded !== null) return recorded;
  const change = yield* uiChangeOf(input);
  return change?.text ?? null;
});
