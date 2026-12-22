import * as Effect from "effect/Effect";
import { ATTEMPT_KIND, ATTEMPT_STATUS, ATTEMPT_VERDICTS } from "@nf/contracts";
import type { FinalAttemptStatus } from "@nf/contracts";
import { oneOf, optText } from "../domain/validate.ts";
import { fail, type AttemptRow } from "./store-rows.ts";

export interface ReviewVerdictInput {
  /** A succeeded review's conclusion; it needs one, and nothing else takes one. */
  verdict?: string | undefined;
  /** The commit the review read; absent, the last commit recorded on the review answers for it. */
  reviewed_head?: string | undefined;
}

const COMMIT_SHA = /^[0-9a-f]{7,64}$/i;

/** What a finish records of a review's verdict, or the refusal that says how to give it. */
export const reviewConclusion = Effect.fnUntraced(function* (
  row: AttemptRow,
  status: FinalAttemptStatus,
  input: ReviewVerdictInput,
) {
  const head = optText(input.reviewed_head);
  const concludes = row.kind === ATTEMPT_KIND.REVIEW && status === ATTEMPT_STATUS.SUCCEEDED;
  if (!concludes) {
    if (input.verdict === undefined && input.reviewed_head === undefined) return {};
    return yield* fail(
      "invalid_value",
      `${row.key}: only a review that ends succeeded records a verdict and its reviewed commit`,
    );
  }
  if (input.verdict === undefined)
    return yield* fail(
      "verdict_required",
      `${row.key} is a review; say what it concluded with --verdict ${ATTEMPT_VERDICTS.join("|")} and --reviewed-head <sha>, the commit it reviewed`,
    );
  if (input.reviewed_head !== undefined && (head === null || !COMMIT_SHA.test(head)))
    return yield* fail(
      "invalid_value",
      `the reviewed head must be a commit SHA of at least 7 characters, not '${input.reviewed_head}'`,
    );
  const verdict = yield* oneOf("verdict", input.verdict, ATTEMPT_VERDICTS);
  return { verdict, reviewed_head: head?.toLowerCase() ?? null };
});
