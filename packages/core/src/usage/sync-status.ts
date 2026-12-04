import * as Effect from "effect/Effect";
import type { SyncResult, SyncView } from "@nf/contracts";
import { readSyncState } from "../persistence/usage.persistence.ts";

/** What one pass of the telemetry sync did, as the schedule, the server and the board report it. */
export type SyncOutcome =
  | { readonly kind: "ok"; readonly at: string; readonly result: SyncResult }
  | { readonly kind: "failed"; readonly at: string; readonly message: string }
  | { readonly kind: "skipped"; readonly at: string; readonly reason: string };

/** The live half of the board's sync view: this server's schedule, not the store. */
export interface SyncReport {
  readonly running: boolean;
  readonly error: string | null;
  readonly skipped: string | null;
}

export const syncReportOf = (running: boolean, outcome: SyncOutcome | null): SyncReport => ({
  running,
  error: outcome !== null && outcome.kind === "failed" ? outcome.message : null,
  skipped: outcome !== null && outcome.kind === "skipped" ? outcome.reason : null,
});

/**
 * The Telemetry tab's sync state: when the last pass wrote the store, and what the current
 * server's last pass did. A stored row keeps the time across restarts; failures and skips are
 * this process's, so a missing source from an earlier run is not shown as a failure.
 */
export const syncView = Effect.fn("UsageSync.view")(function* (report: SyncReport) {
  const rows = yield* readSyncState();
  const lastRunAt = rows.reduce<string | null>(
    (latest, row) => (latest === null || row.last_run_at > latest ? row.last_run_at : latest),
    null,
  );
  const view: SyncView = { lastRunAt, ...report };
  return view;
});
