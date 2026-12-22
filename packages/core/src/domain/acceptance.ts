import { ACCEPTANCE_RESULT } from "@nf/contracts";
import type { AcceptanceItem } from "@nf/contracts";

interface AcceptanceRef {
  readonly position: number;
  readonly text: string;
}

/** `#1 (it builds), #2 (it ships)`: the items a refusal or a note names. */
export function acceptanceRefs(items: readonly AcceptanceRef[]): string {
  return items.map((item) => `#${String(item.position)} (${item.text})`).join(", ");
}

/** A result checked before the current implementation or repair started. */
export const isStaleResult = (item: AcceptanceItem): boolean => item.stale_since !== undefined;

/** Passed on the current work. */
export const isPassing = (item: AcceptanceItem): boolean =>
  item.result === ACCEPTANCE_RESULT.PASS && !isStaleResult(item);

export const needsCheck = (item: AcceptanceItem): boolean =>
  item.result === ACCEPTANCE_RESULT.UNVERIFIED || isStaleResult(item);

/** `checked on T-001-A1, before T-001-A2 started`; empty for a result that is not stale. */
export const staleOrigin = (item: AcceptanceItem): string =>
  item.stale_since === undefined
    ? ""
    : `checked${item.attempt === undefined ? "" : ` on ${item.attempt},`} before ${item.stale_since} started`;

export const checkCommand = (taskKey: string, position: number, result = "pass|fail"): string =>
  `nf task check ${taskKey} --item ${String(position)} --result ${result} --evidence "<evidence>"`;

/** `#1 fail`, `#2 stale pass`. */
export const resultRef = (item: AcceptanceItem): string =>
  `#${String(item.position)} ${isStaleResult(item) ? "stale " : ""}${item.result}`;

/** `resultRef`, and for a stale result where it was checked and how to confirm it. */
export const unmetRef = (taskKey: string, item: AcceptanceItem): string =>
  isStaleResult(item)
    ? `${resultRef(item)} (${staleOrigin(item)}; confirm it with '${checkCommand(taskKey, item.position)}')`
    : resultRef(item);

/** Why the items in `pending` keep a task out of review. */
export function pendingAcceptanceText(pending: readonly AcceptanceItem[]): string {
  const stale = pending.filter(isStaleResult);
  const unverified = pending.filter((item) => !isStaleResult(item));
  return [
    unverified.length === 0 ? null : `acceptance unverified: ${acceptanceRefs(unverified)}`,
    stale.length === 0
      ? null
      : `acceptance stale: ${stale
          .map((item) => `#${String(item.position)} (${item.text}; ${staleOrigin(item)})`)
          .join(", ")}`,
  ]
    .filter((part) => part !== null)
    .join("; ");
}
