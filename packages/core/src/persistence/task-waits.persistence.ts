import * as Effect from "effect/Effect";
import { ATTEMPT_KIND, ATTEMPT_STATUS, DEPENDENCY_KIND, TASK_STATUS } from "@nf/contracts";
import type { DependencyKind } from "@nf/contracts";
import type { TaskWait } from "../domain/transitions.ts";
import type { StoreContext } from "./store-rows.ts";

interface TaskNode {
  readonly id: string;
  readonly key: string;
}

interface WaitRow extends TaskNode {
  readonly kind: DependencyKind;
}

interface Step {
  readonly node: TaskNode;
  readonly path: readonly TaskWait[];
}

const CLOSED = [TASK_STATUS.DONE, TASK_STATUS.CANCELLED];

/** The open tasks that must finish before `taskId` can: those it needs, unless already integrated
 * (as an attempt start counts them), and its children. */
const waitsOf = (sql: StoreContext["sql"], taskId: string) =>
  sql<WaitRow>`SELECT t.id, t.key, d.kind, t.seq FROM task_deps d
      JOIN tasks t ON t.id = d.depends_on_task_id
      WHERE d.task_id = ${taskId} AND d.kind = ${DEPENDENCY_KIND.NEEDS}
        AND t.status NOT IN ${sql.in(CLOSED)}
        AND NOT EXISTS (SELECT 1 FROM attempts a WHERE a.task_id = t.id
          AND a.kind = ${ATTEMPT_KIND.INTEGRATION} AND a.status = ${ATTEMPT_STATUS.SUCCEEDED})
    UNION ALL
    SELECT t.id, t.key, d.kind, t.seq FROM task_deps d
      JOIN tasks t ON t.id = d.task_id
      WHERE d.depends_on_task_id = ${taskId} AND d.kind = ${DEPENDENCY_KIND.PARENT}
        AND t.status NOT IN ${sql.in(CLOSED)}
    ORDER BY seq`;

/** The shortest chain of waits from `start` to `end`, which may be the same task, and every task
 * reached on the way. */
const waitChain = Effect.fnUntraced(function* (
  sql: StoreContext["sql"],
  start: TaskNode,
  end: TaskNode,
) {
  const reached = new Map<string, TaskNode>();
  const queue: Step[] = [{ node: start, path: [] }];
  for (let step = queue.shift(); step !== undefined; step = queue.shift()) {
    for (const next of yield* waitsOf(sql, step.node.id)) {
      const path = [...step.path, { waiter: step.node.key, on: next.key, kind: next.kind }];
      if (next.id === end.id) return { chain: path, reached };
      if (reached.has(next.id)) continue;
      reached.set(next.id, next);
      queue.push({ node: next, path });
    }
  }
  return { chain: null, reached };
});

/** The loop of waits that holds `task`: one it is in, else one a task it waits on is in. */
export const findWaitLoop = Effect.fn("TaskStore.findWaitLoop")(function* (
  sql: StoreContext["sql"],
  task: TaskNode,
) {
  const own = yield* waitChain(sql, task, task);
  if (own.chain !== null) return own.chain;
  for (const node of own.reached.values()) {
    const { chain } = yield* waitChain(sql, node, node);
    if (chain !== null) return chain;
  }
  return null;
});

/** The loop the stored edge `task -> dependsOn` closes. A loop elsewhere does not count, so a store
 * that already has one still takes other links. */
export const loopClosedBy = Effect.fn("TaskStore.loopClosedBy")(function* (
  sql: StoreContext["sql"],
  task: TaskNode,
  dependsOn: TaskNode,
  kind: DependencyKind,
) {
  const [waiter, on] = kind === DEPENDENCY_KIND.PARENT ? [dependsOn, task] : [task, dependsOn];
  const waits = yield* waitsOf(sql, waiter.id);
  if (!waits.some((wait) => wait.id === on.id && wait.kind === kind)) return null;
  const { chain } = yield* waitChain(sql, on, waiter);
  return chain === null ? null : [{ waiter: waiter.key, on: on.key, kind }, ...chain];
});
