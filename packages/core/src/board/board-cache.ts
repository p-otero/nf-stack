import * as Effect from "effect/Effect";
import { TELEMETRY_GROUP_BY } from "@nf/contracts";
import type { TelemetryView } from "@nf/contracts";
import type { PriceFile } from "../domain/prices.ts";
import { storeGeneration } from "../persistence/store-generation.persistence.ts";
import { telemetryInputs } from "../usage/telemetry-inputs.ts";
import { telemetryGroupings } from "../usage/telemetry.ts";
import type { ProjectRecords } from "./project-records.ts";

export interface BoardTelemetry {
  readonly strategy: TelemetryView;
  readonly model: TelemetryView;
  readonly coordinator: TelemetryView;
}

interface TelemetryEntry {
  readonly generation: string;
  readonly models: readonly (string | null)[];
  readonly rates: string;
  readonly at: string;
  readonly views: BoardTelemetry;
}

interface ProjectEntry {
  readonly generation: string;
  readonly records: ProjectRecords;
}

/** What a polling board keeps between builds while the store has not changed. */
export interface BoardCache {
  /** Per project id, or `""` for every project. */
  readonly telemetry: Map<string, TelemetryEntry>;
  /** Per project id. */
  readonly projects: Map<string, ProjectEntry>;
}

export const boardCache = (): BoardCache => ({ telemetry: new Map(), projects: new Map() });

const GROUPS = [
  TELEMETRY_GROUP_BY.STRATEGY,
  TELEMETRY_GROUP_BY.MODEL,
  TELEMETRY_GROUP_BY.COORDINATOR,
] as const;

/** Telemetry reads prices only through the rates of the models its events used. */
const ratesOf = (prices: PriceFile | undefined, models: readonly (string | null)[]): string =>
  prices === undefined
    ? ""
    : JSON.stringify(models.map((model) => (model === null ? null : prices.rates(model))));

/** A view whose range has no width may be the fallback to the build's own time. */
const datedByBuild = (views: BoardTelemetry): boolean =>
  Object.values(views).some((view) => view.range.from === view.range.to);

/**
 * The board's three telemetry groupings from one read of the store, reused while the store
 * generation, the rates its models are priced at and, for an empty range, the build time hold.
 */
export const boardTelemetry = Effect.fn("Board.telemetry")(function* (options: {
  readonly projectId: string | null;
  readonly at: string;
  readonly prices: PriceFile | undefined;
  readonly cache?: BoardCache | undefined;
}) {
  const { cache, projectId, at, prices } = options;
  const generation = cache === undefined ? null : yield* storeGeneration();
  const key = projectId ?? "";
  const known = cache?.telemetry.get(key);
  if (
    known !== undefined &&
    known.generation === generation &&
    known.rates === ratesOf(prices, known.models) &&
    (known.at === at || !datedByBuild(known.views))
  ) {
    return known.views;
  }
  // Each step below runs synchronously for a while; yielding between them lets a server answer
  // other requests, such as its health check, in the meantime.
  const inputs = yield* telemetryInputs(projectId, GROUPS);
  yield* Effect.yieldNow;
  const grouped = telemetryGroupings(inputs, { at, prices });
  yield* Effect.yieldNow;
  const strategy = yield* grouped(TELEMETRY_GROUP_BY.STRATEGY);
  yield* Effect.yieldNow;
  const model = yield* grouped(TELEMETRY_GROUP_BY.MODEL);
  yield* Effect.yieldNow;
  const coordinator = yield* grouped(TELEMETRY_GROUP_BY.COORDINATOR);
  const views: BoardTelemetry = { strategy, model, coordinator };
  if (cache !== undefined && generation !== null) {
    const models = [...new Set(inputs.events.map((event) => event.model))];
    cache.telemetry.set(key, { generation, models, rates: ratesOf(prices, models), at, views });
  }
  return views;
});
