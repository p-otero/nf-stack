import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { parseJsonObject, textId } from "../domain/usage.ts";
import { str } from "../domain/validate.ts";
import { readSource } from "./read-source.ts";

/** A message T3 recorded for a thread, and the run it belongs to. */
export interface LandedMessage {
  readonly message_id: string;
  readonly run_id: string | null;
}

export interface LandedQuery {
  readonly threadId: string;
  /** The notice's text: T3 stores a message as it was sent, so the match is exact. */
  readonly text: string;
  /** A notice's own send cannot be older than the notice itself. */
  readonly since: string;
}

const MessageRow = Schema.Struct({
  message_id: Schema.String,
  run_id: Schema.Unknown,
  payload_json: Schema.Unknown,
});
const decodeMessageRow = Schema.decodeUnknownOption(MessageRow);

const MESSAGES_TABLE = "orchestration_v2_projection_messages";

/**
 * The user message T3 projected for `threadId` at or after `since` whose text is exactly the
 * notice's: what an uncertain `t3 thread send` wrote when the request did reach the server.
 */
export const findLandedMessage = (file: string, query: LandedQuery) =>
  readSource(
    file,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const table = yield* sql`SELECT 1 AS ok FROM sqlite_master
        WHERE type = 'table' AND name = ${MESSAGES_TABLE}`;
      if (table.length === 0) return null;
      const rows = sql`SELECT message_id, run_id, payload_json
        FROM orchestration_v2_projection_messages
        WHERE thread_id = ${query.threadId} AND role = 'user' AND created_at >= ${query.since}
        ORDER BY created_at, message_id`;
      for (const raw of yield* rows) {
        const row = decodeMessageRow(raw);
        if (Option.isNone(row)) continue;
        if (str(parseJsonObject(row.value.payload_json)?.["text"]) !== query.text) continue;
        return {
          message_id: row.value.message_id,
          run_id: textId(row.value.run_id),
        };
      }
      return null;
    }),
  );
