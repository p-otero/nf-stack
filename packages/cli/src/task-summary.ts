import { ACCEPTANCE_RESULT, DEPENDENCY_KIND } from "@nf/core";
import type { Task } from "@nf/core";

/** What `nf task list --json` prints per task; `--full` prints the whole record instead. */
export interface TaskSummary {
  readonly project?: string;
  readonly key: string;
  readonly title: string;
  readonly status: Task["status"];
  readonly kind: Task["kind"];
  readonly profile: string | null;
  readonly strategy: Task["strategy"];
  readonly ui: boolean;
  readonly parents: readonly string[];
  readonly needs: readonly string[];
  readonly acceptance: { readonly total: number; readonly pass: number };
  readonly updated_at: string;
}

export function taskSummary(t: Task, project?: string): TaskSummary {
  return {
    ...(project === undefined ? {} : { project }),
    key: t.key,
    title: t.title,
    status: t.status,
    kind: t.kind,
    profile: t.profile,
    strategy: t.strategy,
    ui: t.ui,
    parents: t.dependencies.filter((d) => d.kind === DEPENDENCY_KIND.PARENT).map((d) => d.key),
    needs: t.dependencies.filter((d) => d.kind === DEPENDENCY_KIND.NEEDS).map((d) => d.key),
    acceptance: {
      total: t.acceptance.length,
      pass: t.acceptance.filter((item) => item.result === ACCEPTANCE_RESULT.PASS).length,
    },
    updated_at: t.updated_at,
  };
}
