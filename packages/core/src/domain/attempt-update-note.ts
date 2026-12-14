import type { TaskEvent } from "@nf/contracts";

/** `T-001-A1: branch, commit`, or `T-001-A1 report: ...` when `nf attempt report` recorded it. */
export const attemptUpdateNote = (
  attemptKey: string,
  changed: readonly string[],
  fromReport: boolean,
): string => `${attemptKey}${fromReport ? " report" : ""}: ${changed.join(", ")}`;

/** Whether the attempt's current branch came from a report, so a later one may follow a rename. */
export const branchCameFromReport = (events: readonly TaskEvent[], attemptId: string): boolean => {
  const last = events.findLast(
    (event) =>
      event.kind === "attempt_updated" &&
      event.attempt_id === attemptId &&
      (event.note ?? "").split(/: |, /).includes("branch"),
  );
  return /^\S+ report: /.test(last?.note ?? "");
};
