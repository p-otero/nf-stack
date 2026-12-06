import * as Effect from "effect/Effect";
import type { TaskDependency } from "@nf/contracts";
import { decodeDependencyKind, decodeKey, type StoreContext } from "./store-rows.ts";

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
