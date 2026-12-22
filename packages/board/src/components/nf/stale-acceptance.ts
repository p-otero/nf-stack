import type { TaskView } from "@/lib/agent-task-types";

type Criterion = TaskView["acceptance"][number];

const textOf = (criterion: Criterion, field: "attempt" | "staleSince"): string | null => {
  const value: unknown = Object.entries(criterion).find(([name]) => name === field)?.[1];
  return typeof value === "string" ? value : null;
};

const RESULTS = { pass: "passed", fail: "failed", unverified: "not verified" } as const;

const withStaleResult = (criterion: Criterion): Criterion => {
  const since = textOf(criterion, "staleSince");
  if (since === null) return criterion;
  const attempt = textOf(criterion, "attempt");
  const checked = `${RESULTS[criterion.result]}${attempt === null ? "" : ` on ${attempt}`}`;
  const origin = `Stale: ${checked}, before ${since} started.`;
  return {
    ...criterion,
    result: "unverified",
    evidence: criterion.evidence === undefined ? origin : `${origin} ${criterion.evidence}`,
  };
};

/** The registry's components know three results, so a stale one reads as not verified and says why. */
export const withStaleAcceptance = (task: TaskView): TaskView => ({
  ...task,
  acceptance: task.acceptance.map(withStaleResult),
});
