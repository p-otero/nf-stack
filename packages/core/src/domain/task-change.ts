import { ATTEMPT_KIND } from "@nf/contracts";
import type { Attempt, AttemptKind } from "@nf/contracts";

const NON_WRITING_ATTEMPT_KINDS: ReadonlySet<AttemptKind> = new Set([
  ATTEMPT_KIND.REVIEW,
  ATTEMPT_KIND.INTEGRATION,
]);

/** Implementations and their repairs deliver the task's change; reviews and integrations never do. */
export const deliversTaskChange = (attempt: Pick<Attempt, "kind" | "repair_of">): boolean =>
  attempt.kind === ATTEMPT_KIND.IMPLEMENTATION ||
  (attempt.repair_of !== null && !NON_WRITING_ATTEMPT_KINDS.has(attempt.kind));

/** The same commit, which either side may have recorded abbreviated. */
export const sameCommit = (a: string, b: string): boolean => a.startsWith(b) || b.startsWith(a);
