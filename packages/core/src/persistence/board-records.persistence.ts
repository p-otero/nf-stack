import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type {
  AcceptanceItem,
  Attempt,
  AttemptAttachment,
  AttemptCheck,
  Task,
  TaskDependency,
  TaskEvent,
} from "@nf/contracts";
import { attemptOf } from "./attempt-read.persistence.ts";
import {
  decodeAcceptance,
  decodeAttachment,
  decodeAttempt,
  decodeCheck,
  decodeCommit,
  decodeDependencyKind,
  decodeEvent,
  decodeKey,
  decodeTask,
} from "./store-rows.ts";
import { readyTask, taskOf } from "./tasks.persistence.ts";

/** One project's tasks with everything the board shows of them, read in a fixed number of queries. */
export interface BoardRecords {
  /** In `listTasks` order. */
  readonly tasks: readonly Task[];
  readonly readyKeys: ReadonlySet<string>;
  /** Per task id, in attempt order. */
  readonly attempts: ReadonlyMap<string, readonly Attempt[]>;
  /** Per attempt id, in `listAttachments` order. */
  readonly attachments: ReadonlyMap<string, readonly AttemptAttachment[]>;
  /** Per `ui` task id, in `listEvents` order. */
  readonly uiEvents: ReadonlyMap<string, readonly TaskEvent[]>;
}

const grouped = <A>(rows: Iterable<readonly [string, A]>): Map<string, A[]> => {
  const groups = new Map<string, A[]>();
  for (const [key, value] of rows) {
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [value]);
    else group.push(value);
  }
  return groups;
};

const idOf = (row: Record<string, unknown>, column: string): string => String(row[column]);

/** What `listTasks`, `readyTasks`, `listAttempts`, `listAttachments` and `listEvents` answer for a project. */
export const selectBoardRecords = Effect.fn("TaskStore.boardRecords")(function* (
  projectId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const taskRows = (yield* sql`SELECT * FROM tasks WHERE project_id = ${projectId}
    ORDER BY project_id, seq`).map((row) => decodeTask(row));
  const acceptance = grouped(
    (yield* sql`SELECT a.task_id, a.position, a.text, a.result, a.evidence
      FROM task_acceptance a JOIN tasks t ON t.id = a.task_id
      WHERE t.project_id = ${projectId} ORDER BY a.task_id, a.position`).map(
      (row): readonly [string, AcceptanceItem] => [idOf(row, "task_id"), decodeAcceptance(row)],
    ),
  );
  const dependencies = grouped(
    (yield* sql`SELECT d.task_id, dt.key, d.kind FROM task_deps d
      JOIN tasks t ON t.id = d.task_id JOIN tasks dt ON dt.id = d.depends_on_task_id
      WHERE t.project_id = ${projectId} ORDER BY d.task_id, dt.seq`).map(
      (row): readonly [string, TaskDependency] => [
        idOf(row, "task_id"),
        { key: decodeKey(row).key, kind: decodeDependencyKind(row["kind"]) },
      ],
    ),
  );
  const successors = new Map(
    (yield* sql`SELECT t.id, s.key FROM tasks t JOIN tasks s ON s.id = t.superseded_by
      WHERE t.project_id = ${projectId}`).map(
      (row) => [idOf(row, "id"), decodeKey(row).key] as const,
    ),
  );
  const tasks = taskRows.map((row) =>
    taskOf(
      row,
      acceptance.get(row.id) ?? [],
      dependencies.get(row.id) ?? [],
      successors.get(row.id) ?? null,
    ),
  );
  const readyKeys = new Set(
    (yield* sql`SELECT t.key FROM tasks t WHERE ${readyTask(sql, projectId)}`).map(
      (row) => decodeKey(row).key,
    ),
  );

  const attemptRows = (yield* sql`SELECT a.* FROM attempts a JOIN tasks t ON t.id = a.task_id
    WHERE t.project_id = ${projectId} ORDER BY a.task_id, a.seq`).map((row) => decodeAttempt(row));
  const commits = grouped(
    (yield* sql`SELECT c.attempt_id, c.sha FROM attempt_commits c
      JOIN attempts a ON a.id = c.attempt_id JOIN tasks t ON t.id = a.task_id
      WHERE t.project_id = ${projectId} ORDER BY c.attempt_id, c.position`).map(
      (row) => [idOf(row, "attempt_id"), decodeCommit(row).sha] as const,
    ),
  );
  const checks = grouped(
    (yield* sql`SELECT c.attempt_id, c.position, c.command, c.result, c.detail
      FROM attempt_checks c JOIN attempts a ON a.id = c.attempt_id JOIN tasks t ON t.id = a.task_id
      WHERE t.project_id = ${projectId} ORDER BY c.attempt_id, c.position`).map(
      (row): readonly [string, AttemptCheck] => [idOf(row, "attempt_id"), decodeCheck(row)],
    ),
  );
  const keyOfAttempt = new Map(attemptRows.map((row) => [row.id, row.key] as const));
  const keyOfTask = new Map(taskRows.map((row) => [row.id, row.key] as const));
  const repairedKeys = new Map(
    (yield* sql`SELECT a.id, r.key FROM attempts a JOIN attempts r ON r.id = a.repair_of
      JOIN tasks t ON t.id = a.task_id WHERE t.project_id = ${projectId}`).map(
      (row) => [idOf(row, "id"), decodeKey(row).key] as const,
    ),
  );
  const attempts = grouped(
    attemptRows.map(
      (row) =>
        [
          row.task_id,
          attemptOf(
            row,
            keyOfTask.get(row.task_id) ?? "",
            commits.get(row.id) ?? [],
            checks.get(row.id) ?? [],
            row.repair_of === null ? null : (repairedKeys.get(row.id) ?? null),
          ),
        ] as const,
    ),
  );

  const attachments = grouped(
    (yield* sql`SELECT x.id, x.attempt_id, x.kind, x.theme, x.name, x.path, x.bytes, x.sha256,
        x.created_at
      FROM attempt_attachments x JOIN attempts a ON a.id = x.attempt_id
      JOIN tasks t ON t.id = a.task_id
      WHERE t.project_id = ${projectId} ORDER BY x.attempt_id, x.created_at, x.id`).map((row) => {
      const decoded = decodeAttachment(row);
      const attachment: AttemptAttachment = {
        ...decoded,
        attempt_key: keyOfAttempt.get(decoded.attempt_id) ?? "",
      };
      return [decoded.attempt_id, attachment] as const;
    }),
  );
  const uiEvents = grouped(
    (yield* sql`SELECT e.id, e.task_id, e.attempt_id, e.kind, e.actor_role, e.from_status,
        e.to_status, e.note, e.created_at
      FROM task_events e JOIN tasks t ON t.id = e.task_id
      WHERE t.project_id = ${projectId} AND t.ui = 1 ORDER BY e.task_id, e.id`).map(
      (row): readonly [string, TaskEvent] => [idOf(row, "task_id"), decodeEvent(row)],
    ),
  );
  const records: BoardRecords = { tasks, readyKeys, attempts, attachments, uiEvents };
  return records;
});
