import { CHECK_RESULT } from "@nf/contracts";
import type { AcceptanceItem, AttemptCheck } from "@nf/contracts";

type ItemRef = Pick<AcceptanceItem, "position" | "text">;

/**
 * How a check names the acceptance item it proposes evidence for. It quotes the item, so a proposal
 * stops counting once the item is rewritten or moves to another position.
 */
const proposalDetail = (item: ItemRef): string =>
  `proposed for acceptance #${String(item.position)}: ${item.text}`.trim();

export const proposalCheck = (item: ItemRef, evidence: string) => ({
  command: evidence,
  result: CHECK_RESULT.PASS,
  detail: proposalDetail(item),
});

/** The newest evidence an attempt proposed for the item, or null. */
export const proposedEvidence = (checks: readonly AttemptCheck[], item: ItemRef): string | null => {
  const detail = proposalDetail(item);
  return (
    checks.findLast((check) => check.result === CHECK_RESULT.PASS && check.detail === detail)
      ?.command ?? null
  );
};
