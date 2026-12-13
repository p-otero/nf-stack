import { DEPENDENCY_KIND, TASK_STATUS } from "@nf/contracts";
import type { AttemptStatus, DependencyKind, TaskStatus } from "@nf/contracts";

const S = TASK_STATUS;

/** Legal task transitions, exactly as in skills/nf-meta/references/task-contract.md. */
const NEXT: Record<TaskStatus, readonly TaskStatus[]> = {
  proposed: [S.TODO, S.CANCELLED],
  todo: [S.WORKING, S.CANCELLED],
  working: [S.REVIEW, S.BLOCKED, S.CANCELLED],
  review: [S.DONE, S.WORKING, S.CANCELLED],
  blocked: [S.TODO, S.CANCELLED],
  done: [],
  cancelled: [],
};

/** `done` and `cancelled` reopen to `todo` only on explicit request. */
const REOPEN_TARGET: TaskStatus = S.TODO;

/**
 * A task is a parent of every task that lists it in `depends_on`. An accepted parent may close
 * straight from these statuses, without the manual working and review steps, once its children
 * are done.
 */
export const PARENT_ACCEPT_FROM: readonly TaskStatus[] = [S.TODO, S.WORKING];

export interface ChildTaskRef {
  readonly key: string;
  readonly status: TaskStatus;
  readonly kind: DependencyKind;
  /** How many `parent` edges the child carries, which tells a mis-stored needs edge apart. */
  readonly parent_edges: number;
}

/**
 * The children whose readiness gates an acceptance from `status`. From review only `parent` children
 * count, so an ordinary `needs` chain still closes before its dependent starts; the close shortcut
 * from todo or working keeps the legacy rule of every dependent when no parent edge exists.
 */
export function childrenGatingAccept(
  status: TaskStatus,
  dependents: readonly ChildTaskRef[],
): readonly ChildTaskRef[] {
  const parents = dependents.filter((child) => child.kind === DEPENDENCY_KIND.PARENT);
  if (status === S.REVIEW) return parents;
  if (!PARENT_ACCEPT_FROM.includes(status)) return [];
  return parents.length > 0 ? parents : dependents;
}

/**
 * The `children_incomplete` refusal. 0.4.0 stored both edges of `task add --parent X --depends-on Y`
 * as `parent`, so a mis-stored needs edge blocks an accept from review; a child that carries more
 * than one `parent` edge is that mistake and names the command that turns the extra edge into
 * `needs`. A real child of a single parent is left alone.
 */
export function childrenRefusal(
  row: { readonly key: string; readonly status: TaskStatus },
  children: readonly ChildTaskRef[],
): string {
  const listed = children.map((child) => `${child.key} (${child.status})`).join(", ");
  const repairs = [
    ...new Set(children.filter((child) => child.parent_edges > 1).map((child) => child.key)),
  ].map((key) => `nf task depend ${key} --on ${row.key} --kind needs`);
  const hint =
    repairs.length === 0
      ? ""
      : `; if that extra parent edge was meant as --depends-on and 0.4.0 stored it as parent, repair it with ${repairs.map((command) => `'${command}'`).join(", ")}`;
  return `${row.key}: cannot be accepted from ${row.status}; children not done: ${listed}${hint}`;
}

/**
 * Children that keep a parent open. A cancelled child counts as closed once a sibling is done,
 * so replaced work does not hold the parent; with no done child it still blocks and is named.
 */
export function unfinishedChildren(children: readonly ChildTaskRef[]): ChildTaskRef[] {
  const closedCancellation = children.some((child) => child.status === S.DONE);
  return children.filter(
    (child) => child.status !== S.DONE && !(closedCancellation && child.status === S.CANCELLED),
  );
}

export function isClosedStatus(s: TaskStatus): boolean {
  return s === S.DONE || s === S.CANCELLED;
}

export function isLegalTransition(from: TaskStatus, to: TaskStatus, reopen = false): boolean {
  if (reopen) return isClosedStatus(from) && to === REOPEN_TARGET;
  return NEXT[from].includes(to);
}

export function legalTargets(from: TaskStatus): readonly TaskStatus[] {
  return NEXT[from];
}

/** Attempt status moves: live states may move among themselves; final states are terminal. */
export function isLiveAttemptStatus(s: AttemptStatus): boolean {
  return s === "dispatching" || s === "active" || s === "unknown";
}
