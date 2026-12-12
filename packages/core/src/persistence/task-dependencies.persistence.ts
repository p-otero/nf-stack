import * as Effect from "effect/Effect";
import { ACTOR_ROLE, DEPENDENCY_KIND } from "@nf/contracts";
import type { ActorRole, DependencyKind, TaskDependency } from "@nf/contracts";
import {
  decodeDependency,
  decodeDependencyKind,
  decodeKey,
  fail,
  one,
  type StoreContext,
} from "./store-rows.ts";
import type { TaskStoreFamily } from "./tasks.persistence.ts";

export const loadTaskDependencies = Effect.fnUntraced(function* (
  sql: StoreContext["sql"],
  taskId: string,
) {
  const rows = yield* sql`SELECT t.key, d.kind FROM task_deps d
    JOIN tasks t ON t.id = d.depends_on_task_id WHERE d.task_id = ${taskId} ORDER BY t.seq`;
  return rows.map((row): TaskDependency => ({
    key: decodeKey(row).key,
    kind: decodeDependencyKind(row.kind),
  }));
});

const reaches = Effect.fnUntraced(function* (
  sql: StoreContext["sql"],
  from: string,
  target: string,
) {
  const seen = new Set<string>();
  const queue = [from];
  while (queue.length > 0) {
    const cur = queue.pop();
    if (cur === undefined) return false;
    if (cur === target) return true;
    if (seen.has(cur)) continue;
    seen.add(cur);
    const next = yield* sql`SELECT depends_on_task_id AS d FROM task_deps WHERE task_id = ${cur}`;
    for (const row of next) queue.push(decodeDependency(row).d);
  }
  return false;
});

export const findDependencyKind = Effect.fnUntraced(function* (
  sql: StoreContext["sql"],
  taskId: string,
  dependsOnId: string,
) {
  const row = yield* one(sql<{ kind: string }>`SELECT kind FROM task_deps
    WHERE task_id = ${taskId} AND depends_on_task_id = ${dependsOnId}`);
  return row === undefined ? undefined : decodeDependencyKind(row.kind);
});

export const insertDependency = Effect.fn("TaskStore.insertDependency")(function* (
  sql: StoreContext["sql"],
  taskId: string,
  dependsOnId: string,
  taskKey: string = taskId,
  depKey: string = dependsOnId,
  kind: DependencyKind = DEPENDENCY_KIND.NEEDS,
) {
  if (taskId === dependsOnId) return yield* fail("cycle", `${taskKey} cannot depend on itself`);
  const exists = yield* one(sql`SELECT 1 AS ok FROM task_deps
    WHERE task_id = ${taskId} AND depends_on_task_id = ${dependsOnId}`);
  if (exists) return yield* Effect.void;
  if (yield* reaches(sql, dependsOnId, taskId)) {
    return yield* fail("cycle", `dependency ${taskKey} -> ${depKey} would create a cycle`);
  }
  yield* sql`INSERT INTO task_deps ${sql.insert({
    task_id: taskId,
    depends_on_task_id: dependsOnId,
    kind,
  })}`;
  return yield* Effect.void;
});

/**
 * The `task depend` write: a new edge records its kind (needs unless one is given), and an
 * existing edge keeps its kind unless the caller names one to change.
 */
export const taskDependencyStore = (
  ctx: StoreContext,
  tasks: Pick<TaskStoreFamily, "findTaskRow" | "getTask" | "event" | "touch">,
) => {
  const { sql } = ctx;
  const { findTaskRow, getTask, event, touch } = tasks;

  const addDependency = Effect.fn("TaskStore.addDependency")(function* (
    projectId: string,
    ref: string,
    dependsOnRef: string,
    actor: ActorRole = ACTOR_ROLE.COORDINATOR,
    kind?: DependencyKind,
  ) {
    const task = yield* findTaskRow(projectId, ref);
    const dep = yield* findTaskRow(projectId, dependsOnRef);
    const current = yield* findDependencyKind(sql, task.id, dep.id);
    if (current !== undefined && (kind === undefined || current === kind)) {
      return yield* getTask(projectId, task.key);
    }
    const target = kind ?? DEPENDENCY_KIND.NEEDS;
    if (current === undefined) {
      yield* insertDependency(sql, task.id, dep.id, task.key, dep.key, target);
      yield* event(task.id, "dependency", actor, { note: `depends on ${dep.key}` });
    } else {
      yield* sql`UPDATE task_deps SET kind = ${target}
        WHERE task_id = ${task.id} AND depends_on_task_id = ${dep.id}`;
      yield* event(task.id, "dependency", actor, {
        note: `${dep.key} ${current} -> ${target}`,
      });
    }
    yield* touch(task.id);
    return yield* getTask(projectId, task.key);
  }, sql.withTransaction);

  return { addDependency };
};

export type TaskDependencyStoreFamily = ReturnType<typeof taskDependencyStore>;
