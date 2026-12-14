import * as Effect from "effect/Effect";
import { ATTEMPT_KIND, ATTEMPT_STATUS, CONTEXT_MODE } from "@nf/contracts";
import type { Attempt } from "@nf/contracts";
import { deliversTaskChange } from "../domain/task-change.ts";
import { gitTextOrNull } from "../git/git-read.ts";

/** The commit a ref names; null when git cannot resolve it. */
export const resolveCommit = Effect.fnUntraced(function* (root: string, ref: string) {
  const sha = yield* gitTextOrNull(root, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
  return sha === null || sha.length === 0 ? null : sha;
});

/** True when `ancestor` is `descendant` or lies in its history; false when git cannot tell. */
export const contains = Effect.fnUntraced(function* (
  root: string,
  ancestor: string,
  descendant: string,
) {
  if (ancestor === descendant) return true;
  const mergeBase = yield* gitTextOrNull(root, ["merge-base", ancestor, descendant]);
  return mergeBase === ancestor;
});

const earlierAttempts = (attempt: Attempt, attempts: readonly Attempt[]): readonly Attempt[] => {
  const index = attempts.findIndex((other) => other.key === attempt.key);
  return index <= 0 ? [] : attempts.slice(0, index);
};

/** The attempt this one continued: its repair target, else the attempt of the thread it reused. */
const continuedAttempt = (attempt: Attempt, attempts: readonly Attempt[]): Attempt | null => {
  const earlier = earlierAttempts(attempt, attempts);
  if (attempt.repair_of !== null)
    return earlier.findLast((other) => other.key === attempt.repair_of) ?? null;
  if (attempt.context_mode !== CONTEXT_MODE.REUSE || attempt.source_thread_id === null) return null;
  const thread = attempt.source_thread_id;
  return earlier.findLast((other) => other.thread_id === thread) ?? null;
};

/** The attempt and every attempt it continued, newest first. */
export const attemptChain = (
  attempt: Attempt,
  attempts: readonly Attempt[],
): readonly Attempt[] => {
  const chain = [attempt];
  let cursor = attempt;
  for (;;) {
    const continued = continuedAttempt(cursor, attempts);
    if (continued === null) return chain;
    chain.push(continued);
    cursor = continued;
  }
};

const succeededIntegration = (attempt: Attempt): boolean =>
  attempt.kind === ATTEMPT_KIND.INTEGRATION && attempt.status === ATTEMPT_STATUS.SUCCEEDED;

/** The earlier attempts since the last succeeded integration, which comes first when there is one:
 * the work before it is already integrated. */
export const currentStretch = (
  attempt: Attempt,
  attempts: readonly Attempt[],
): readonly Attempt[] => {
  const earlier = earlierAttempts(attempt, attempts);
  return earlier.slice(Math.max(earlier.findLastIndex(succeededIntegration), 0));
};

/** The attempt's own base, else the one it inherits from the attempts it continued in its stretch.
 * A repair of the integration itself starts where that integration ended. */
export const startingBase = (attempt: Attempt, attempts: readonly Attempt[]): string | null => {
  if (attempt.base_commit !== null) return attempt.base_commit;
  const stretch = currentStretch(attempt, attempts);
  for (const continued of attemptChain(attempt, attempts).slice(1)) {
    if (!stretch.includes(continued)) return null;
    if (succeededIntegration(continued)) return continued.commits.at(-1) ?? null;
    if (continued.base_commit !== null) return continued.base_commit;
  }
  return null;
};

/** The base the subject's change starts from, resolved, or why it cannot be known. */
export type ChangeBase =
  | { readonly kind: "base"; readonly sha: string }
  | { readonly kind: "none" }
  /** An earlier attempt's recorded base does not resolve, so the walk cannot tell what it covers. */
  | { readonly kind: "unresolved"; readonly detail: string };

const startBase = (sha: string): ChangeBase => ({ kind: "base", sha });
const noBase = (): ChangeBase => ({ kind: "none" });
const unresolvedBase = (detail: string): ChangeBase => ({ kind: "unresolved", detail });

const unresolvedRecordedBase = (attempt: Attempt, base: string, root: string): ChangeBase =>
  unresolvedBase(`${attempt.key} recorded base ${base}, which git cannot resolve in ${root}`);

/** The commit the subject starts its change from: its own or inherited base, then the base of an
 * earlier attempt whose work the current base contains, every recorded commit resolved first. An
 * explicit base skips this. */
export const taskChangeBase = Effect.fn("ChangeRange.base")(function* (
  root: string,
  attempt: Attempt,
  attempts: readonly Attempt[],
) {
  const start = startingBase(attempt, attempts);
  if (start === null) return noBase();
  const resolvedBase = yield* resolveCommit(root, start);
  // The caller's diff still names the recorded ref, as before this walk existed.
  if (resolvedBase === null) return startBase(start);
  return yield* walkBack(root, attempt, attempts, resolvedBase);
});

/** The earliest base the subject's change covers; an attempt whose work the base does not contain,
 * that wrote nothing, or that a succeeded integration already integrated leaves it alone. */
const walkBack = Effect.fnUntraced(function* (
  root: string,
  subject: Attempt,
  attempts: readonly Attempt[],
  start: string,
) {
  const chainKeys = new Set(attemptChain(subject, attempts).map((attempt) => attempt.key));
  let base = start;
  for (const earlier of currentStretch(subject, attempts).toReversed()) {
    if (!deliversTaskChange(earlier)) continue;
    const recordedCommit = earlier.commits.at(-1) ?? null;
    const recordedHead = recordedCommit ?? earlier.branch;
    const head = recordedHead === null ? null : yield* resolveCommit(root, recordedHead);
    const recordedBase = earlier.base_commit;
    const inChain = chainKeys.has(earlier.key);
    if (head === null) {
      // A continued attempt without a record still started earlier than the base the subject took
      // from it; seeing too much of the task's change is safer than too little.
      if (!inChain || recordedBase === null) continue;
      const earlierBase = yield* resolveCommit(root, recordedBase);
      if (earlierBase === null) return unresolvedRecordedBase(earlier, recordedBase, root);
      if (yield* contains(root, earlierBase, base)) base = earlierBase;
      continue;
    }
    const contained = yield* workContained(root, head, base, recordedCommit !== null);
    const baseRef = startingBase(earlier, attempts);
    if (baseRef === null) {
      // Its commits sit inside the base the subject starts from, so the walk cannot tell how much
      // of the task's change they cover: asking for --base is safer than passing them as small.
      if (recordedCommit === null || !contained) continue;
      return unresolvedBase(`${earlier.key} recorded ${recordedCommit} but no base`);
    }
    const earlierBase = yield* resolveCommit(root, baseRef);
    if (earlierBase === null) {
      if (contained || inChain) return unresolvedRecordedBase(earlier, baseRef, root);
      continue;
    }
    // A head that is its own base wrote nothing; walking to it would pull in what the branch or
    // the base gained in between, such as another task's commits on a newer main.
    if (head === earlierBase) continue;
    if (earlierBase === base) continue;
    if (!(yield* contains(root, earlierBase, base))) continue;
    if (!contained) continue;
    base = earlierBase;
  }
  return startBase(base);
});

/** Whether an earlier attempt's work sits inside the current base. A recorded commit is where the
 * attempt ended; a recorded branch only says where it is now, so a branch that grew past the base
 * still counts, and so does a base that lies inside the tip. */
const workContained = Effect.fnUntraced(function* (
  root: string,
  head: string,
  base: string,
  endsAtCommit: boolean,
) {
  if (yield* contains(root, head, base)) return true;
  return !endsAtCommit && (yield* contains(root, base, head));
});

/** An integration that may have changed its target. One that failed after recording a commit may have
 * landed it; one that failed and recorded none only names the shared branch, which says nothing. */
const landedIntegration = (attempt: Attempt): boolean =>
  succeededIntegration(attempt) ||
  (attempt.kind === ATTEMPT_KIND.INTEGRATION && attempt.commits.length > 0);

/**
 * The attempts whose change a UI approval covers, newest first: the attempt itself, then every
 * earlier integration that may have landed. A succeeded integration stops the review range because
 * its work was reviewed; it does not approve a screen, and its own range holds whatever it took in.
 */
export const changeStretches = (
  attempt: Attempt,
  attempts: readonly Attempt[],
): readonly Attempt[] => [
  attempt,
  ...earlierAttempts(attempt, attempts).filter(landedIntegration).toReversed(),
];

/** What an attempt recorded as its head, and what lies ahead of it. */
export type RecordedHead =
  | { readonly kind: "resolved"; readonly sha: string }
  /** A commit or branch tip it recorded lies ahead of the commit itself; the caller must ask. */
  | { readonly kind: "stale"; readonly detail: string }
  | { readonly kind: "unresolved"; readonly detail: string }
  | { readonly kind: "none" };

const resolved = (sha: string): RecordedHead => ({ kind: "resolved", sha });
const stale = (detail: string): RecordedHead => ({ kind: "stale", detail });
const unresolved = (detail: string): RecordedHead => ({ kind: "unresolved", detail });
const noHead = (): RecordedHead => ({ kind: "none" });

/**
 * The attempt's last recorded commit, else its branch tip, and whether the branch tip or another
 * commit it recorded is strictly ahead of that commit. No answer when it recorded neither.
 */
export const recordedHeadOf = Effect.fn("ChangeRange.head")(function* (
  root: string,
  attempt: Attempt,
) {
  const last = attempt.commits.at(-1);
  if (last !== undefined) {
    const sha = yield* resolveCommit(root, last);
    if (sha === null)
      return unresolved(`cannot resolve commit ${last} recorded by ${attempt.key} in ${root}`);
    const ahead = yield* commitAheadOf(root, attempt, last, sha);
    return ahead === null ? resolved(sha) : stale(ahead);
  }
  if (attempt.branch === null) return noHead();
  const tip = yield* resolveCommit(root, attempt.branch);
  if (tip === null)
    return unresolved(
      `cannot resolve branch ${attempt.branch} recorded by ${attempt.key} in ${root}`,
    );
  return resolved(tip);
});

/** A commit strictly ahead of `sha` that the attempt also names, or null. A branch that is gone or
 * does not contain the commit (rebased, or deleted after a squash merge) is no answer. An
 * integration records the shared target branch, which grows with every other task, so only its own
 * commits say where it ended. */
const commitAheadOf = Effect.fnUntraced(function* (
  root: string,
  attempt: Attempt,
  last: string,
  sha: string,
) {
  if (attempt.branch !== null && attempt.kind !== ATTEMPT_KIND.INTEGRATION) {
    const tip = yield* resolveCommit(root, attempt.branch);
    if (tip !== null && tip !== sha && (yield* contains(root, sha, tip)))
      return `${attempt.key} recorded ${last} but its branch ${attempt.branch} is at ${tip}`;
  }
  for (const commit of attempt.commits) {
    const other = yield* resolveCommit(root, commit);
    if (other !== null && other !== sha && (yield* contains(root, sha, other)))
      return `${attempt.key} recorded ${last} but also ${commit}, which is ahead of it`;
  }
  return null;
});
