import * as Effect from "effect/Effect";
import { COST_QUALITY, QUALITY } from "@nf/contracts";
import type { Attempt, Quantity, TokenFields, UsageSummary } from "@nf/contracts";
import { isAggregateSourceKey } from "../domain/usage.ts";
import { selectBoardRecords } from "../persistence/board-records.persistence.ts";
import type { BoardRecords } from "../persistence/board-records.persistence.ts";
import { storeGeneration } from "../persistence/store-generation.persistence.ts";
import { selectStatsEvents } from "../persistence/usage-queries.persistence.ts";
import type { StatsEventRow } from "../persistence/usage-queries.persistence.ts";
import type { BoardCache } from "./board-cache.ts";

const unknown = (): Quantity => ({ value: null, quality: QUALITY.UNKNOWN });

/** A token total is known only when some event reported it: no row means unknown, never zero. */
function tokenQuantity(rows: readonly StatsEventRow[], key: keyof TokenFields): Quantity {
  let value: number | null = null;
  for (const row of rows) {
    if (isAggregateSourceKey(row.source_key)) continue;
    const tokens = row[key];
    if (tokens !== null) value = (value ?? 0) + tokens;
  }
  return value === null ? unknown() : { value, quality: QUALITY.MEASURED };
}

/**
 * Pi reports what it charged (`reported`), LiteLLM prices the rest (`estimated`). T3 subagent
 * aggregates carry no price and stay out of the sum, as in `nf stats`. An unpriced event next to
 * priced ones makes the total a floor, so it is estimated rather than measured.
 */
function costQuantity(rows: readonly StatsEventRow[]): Quantity {
  const costed = rows.filter((row) => !isAggregateSourceKey(row.source_key));
  const priced = costed.filter((row) => row.cost_usd !== null);
  if (priced.length === 0) return unknown();
  const value = Number(priced.reduce((total, row) => total + (row.cost_usd ?? 0), 0).toFixed(12));
  const estimated = priced.some((row) => row.cost_quality === COST_QUALITY.ESTIMATED);
  const unpriced = priced.length < costed.length;
  return unpriced || estimated
    ? { value, quality: QUALITY.ESTIMATED, source: "litellm" }
    : { value, quality: QUALITY.MEASURED, source: "pi" };
}

function usageSummary(rows: readonly StatsEventRow[], durationMs?: number): UsageSummary {
  return {
    inputTokens: tokenQuantity(rows, "input_tokens"),
    outputTokens: tokenQuantity(rows, "output_tokens"),
    cacheReadTokens: tokenQuantity(rows, "cache_read_tokens"),
    cacheWriteTokens: tokenQuantity(rows, "cache_write_tokens"),
    reasoningTokens: tokenQuantity(rows, "reasoning_tokens"),
    costUsd: costQuantity(rows),
    ...(durationMs === undefined
      ? {}
      : { durationMs: { value: durationMs, quality: QUALITY.DERIVED } }),
  };
}

function lastActivity(rows: readonly StatsEventRow[]): string | undefined {
  let latest: number | null = null;
  for (const row of rows) {
    const ts = Date.parse(row.ts);
    if (Number.isNaN(ts)) continue;
    if (latest === null || ts > latest) latest = ts;
  }
  return latest === null ? undefined : new Date(latest).toISOString();
}

function duration(attempt: Attempt): number | undefined {
  if (!attempt.ended_at) return undefined;
  const start = Date.parse(attempt.started_at);
  const end = Date.parse(attempt.ended_at);
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return undefined;
  return end - start;
}

/** What an attempt's usage events say: their totals and the newest of them. */
export interface RecordedUsage {
  readonly usage?: UsageSummary;
  readonly lastActivityAt?: string;
}

/** One project's side of the board that only the store changes, usage already summed. */
export interface ProjectRecords extends BoardRecords {
  /** Per attempt id. */
  readonly attemptUsage: ReadonlyMap<string, RecordedUsage>;
  /** Per task id, for tasks with usage. */
  readonly taskUsage: ReadonlyMap<string, UsageSummary>;
}

const loadProjectRecords = Effect.fnUntraced(function* (projectId: string) {
  const records = yield* selectBoardRecords(projectId);
  yield* Effect.yieldNow;
  const attempts = records.tasks.map((task) => records.attempts.get(task.id) ?? []);
  const rows = yield* selectStatsEvents({
    kind: "attempts",
    attemptIds: attempts.flat().map((attempt) => attempt.id),
  });
  yield* Effect.yieldNow;
  const rowsByAttempt = new Map<string, StatsEventRow[]>();
  for (const row of rows) {
    if (row.attempt_id === null) continue;
    const list = rowsByAttempt.get(row.attempt_id) ?? [];
    list.push(row);
    rowsByAttempt.set(row.attempt_id, list);
  }
  const attemptUsage = new Map<string, RecordedUsage>();
  const taskUsage = new Map<string, UsageSummary>();
  for (const [index, task] of records.tasks.entries()) {
    const taskAttempts = attempts[index] ?? [];
    for (const attempt of taskAttempts) {
      const own = rowsByAttempt.get(attempt.id) ?? [];
      const lastActivityAt = lastActivity(own);
      attemptUsage.set(attempt.id, {
        ...(own.length === 0 ? {} : { usage: usageSummary(own, duration(attempt)) }),
        ...(lastActivityAt === undefined ? {} : { lastActivityAt }),
      });
    }
    const all = taskAttempts.flatMap((attempt) => rowsByAttempt.get(attempt.id) ?? []);
    if (all.length > 0) taskUsage.set(task.id, usageSummary(all));
  }
  const loaded: ProjectRecords = { ...records, attemptUsage, taskUsage };
  return loaded;
});

/** The project's records, reused from `cache` while the store generation holds. */
export const projectRecords = Effect.fnUntraced(function* (
  projectId: string,
  cache: BoardCache | undefined,
) {
  if (cache === undefined) return yield* loadProjectRecords(projectId);
  const generation = yield* storeGeneration();
  const known = cache.projects.get(projectId);
  if (known !== undefined && generation !== null && known.generation === generation) {
    return known.records;
  }
  const records = yield* loadProjectRecords(projectId);
  if (generation !== null) cache.projects.set(projectId, { generation, records });
  return records;
});
