import { ATTEMPT_KIND, ATTEMPT_STATUS } from "@nf/contracts";
import type { Attempt, AttemptKind } from "@nf/contracts";

const NON_WRITING_ATTEMPT_KINDS: ReadonlySet<AttemptKind> = new Set([
  ATTEMPT_KIND.REVIEW,
  ATTEMPT_KIND.INTEGRATION,
]);

/** Implementations and their repairs deliver the task's change; reviews and integrations never do. */
export const deliversTaskChange = (attempt: Pick<Attempt, "kind" | "repair_of">): boolean =>
  attempt.kind === ATTEMPT_KIND.IMPLEMENTATION ||
  (attempt.repair_of !== null && !NON_WRITING_ATTEMPT_KINDS.has(attempt.kind));

/** The attempt whose work a review or an integration takes: the newest succeeded implementation or
 * repair, else the newest, so its missing records are asked for instead of an older attempt's. */
export const reviewSubject = <A extends Pick<Attempt, "kind" | "repair_of" | "status">>(
  attempts: readonly A[],
): A | null => {
  const writers = attempts.filter(deliversTaskChange);
  return (
    writers.findLast((attempt) => attempt.status === ATTEMPT_STATUS.SUCCEEDED) ??
    writers.at(-1) ??
    null
  );
};

/** The same commit, which either side may have recorded abbreviated. */
export const sameCommit = (a: string, b: string): boolean => a.startsWith(b) || b.startsWith(a);
