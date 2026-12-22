import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { readSource } from "./read-source.ts";

/** What T3 shows for a thread: its title and when it was opened. */
export interface T3ThreadTitle {
  readonly title: string | null;
  readonly created_at: string | null;
}

const ThreadRow = Schema.Struct({
  thread_id: Schema.String,
  title: Schema.Unknown,
  created_at: Schema.Unknown,
});
const decodeThreadRow = Schema.decodeUnknownOption(ThreadRow);

const nonEmpty = (value: unknown): string | null =>
  typeof value === "string" && value.trim().length > 0 ? value.trim() : null;

/**
 * The titles T3 Code's `statev2.sqlite` holds for these threads, read-only. A thread T3 does not
 * know is left out; a database without the projection answers an empty map.
 */
export const readThreadTitles = (file: string, threadIds: readonly string[]) =>
  readSource(
    file,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const titles = new Map<string, T3ThreadTitle>();
      const ids = [...new Set(threadIds)];
      if (ids.length === 0) return titles;
      const table = yield* sql`SELECT 1 AS ok FROM sqlite_master
        WHERE type = 'table' AND name = 'orchestration_v2_projection_threads'`;
      if (table.length === 0) return titles;
      for (const raw of yield* sql`SELECT thread_id, title, created_at
          FROM orchestration_v2_projection_threads WHERE thread_id IN ${sql.in(ids)}`) {
        const row = decodeThreadRow(raw);
        if (Option.isNone(row)) continue;
        titles.set(row.value.thread_id, {
          title: nonEmpty(row.value.title),
          created_at: nonEmpty(row.value.created_at),
        });
      }
      return titles;
    }),
  );
