import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

const connections = new WeakMap<object, number>();
let opened = 0;

const connectionOf = (sql: object): number => {
  const known = connections.get(sql);
  if (known !== undefined) return known;
  opened += 1;
  connections.set(sql, opened);
  return opened;
};

/**
 * A token that changes whenever the store's rows may have: SQLite's `data_version` moves when
 * another connection commits and `total_changes()` when this one writes. Both count per
 * connection, so the token names the connection too. Null on a store without them, where a
 * caller keeps nothing.
 */
export const storeGeneration = Effect.fn("TaskStore.generation")(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.onDialectOrElse({
    sqlite: () =>
      Effect.map(
        sql<{ version: number; changes: number }>`SELECT
            (SELECT data_version FROM pragma_data_version) AS version,
            total_changes() AS changes`,
        (rows): string | null => {
          const row = rows[0];
          return row === undefined ? null : `${connectionOf(sql)}:${row.version}:${row.changes}`;
        },
      ),
    orElse: () => Effect.succeed<string | null>(null),
  });
});
