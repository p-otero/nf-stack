import type { TaskEvent } from "@nf/contracts";

/** `T-001-A1: branch, commit`, or `T-001-A1 report: ...` when `nf attempt report` recorded it. */
export const attemptUpdateNote = (
  attemptKey: string,
  changed: readonly string[],
  fromReport: boolean,
): string => `${attemptKey}${fromReport ? " report" : ""}: ${changed.join(", ")}`;

/** Whether a report recorded the attempt's current value, so a later report may replace it. */
export const cameFromReport = (
  events: readonly TaskEvent[],
  attemptId: string,
  field: "branch" | "worktree",
): boolean => {
  const last = events.findLast(
    (event) =>
      event.kind === "attempt_updated" &&
      event.attempt_id === attemptId &&
      (event.note ?? "").split(/: |, /).includes(field),
  );
  return /^\S+ report: /.test(last?.note ?? "");
};
