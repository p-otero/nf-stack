import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import {
  CatalogProvider,
  NfError,
  ROUTE_BLOCK_SOURCE,
  RouteBlock,
  RouteProbe,
} from "@nf/contracts";
import type {
  Catalog as CatalogType,
  RouteBlock as RouteBlockType,
  RouteProbe as RouteProbeType,
} from "@nf/contracts";
import { fromJson, toJson } from "../domain/validate.ts";

const decodeProviders = Schema.decodeUnknownOption(Schema.Array(CatalogProvider));

const corruptCatalog = (environmentId: string) =>
  new NfError({
    code: "corrupt_store",
    message: `catalog snapshot for '${environmentId}' is not readable; check again with 'nf policy check'`,
  });

/** The cached catalog of one environment, or null when it was never checked. */
export const loadCatalog = Effect.fn("PolicyStore.loadCatalog")(function* (environmentId: string) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    environment_id: string;
    checked_at: string;
    providers: string;
  }>`SELECT environment_id, checked_at, providers FROM catalog_snapshots
    WHERE environment_id = ${environmentId}`;
  const row = rows[0];
  if (!row) return null;
  const providers = Option.getOrUndefined(decodeProviders(fromJson(row.providers)));
  if (!providers) return yield* corruptCatalog(environmentId);
  return {
    environment_id: row.environment_id,
    checked_at: row.checked_at,
    providers,
  };
});

export const loadCatalogs = Effect.fn("PolicyStore.loadCatalogs")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    environment_id: string;
    checked_at: string;
    providers: string;
  }>`SELECT environment_id, checked_at, providers FROM catalog_snapshots ORDER BY environment_id`;
  const catalogs: CatalogType[] = [];
  for (const row of rows) {
    const providers = Option.getOrUndefined(decodeProviders(fromJson(row.providers)));
    if (!providers) return yield* corruptCatalog(row.environment_id);
    catalogs.push({
      environment_id: row.environment_id,
      checked_at: row.checked_at,
      providers,
    });
  }
  return catalogs;
});

/** Replace the environment's snapshot with the merged catalog. */
export const saveCatalog = Effect.fn("PolicyStore.saveCatalog")(function* (input: {
  machine: string;
  catalog: CatalogType;
  createdAt: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const { machine, catalog, createdAt } = input;
  const providers = toJson(catalog.providers);
  yield* sql`INSERT INTO catalog_snapshots ${sql.insert({
    environment_id: catalog.environment_id,
    machine_id: machine,
    checked_at: catalog.checked_at,
    providers: providers ?? "[]",
    created_at: createdAt,
    updated_at: createdAt,
  })} ON CONFLICT (environment_id) DO UPDATE SET
    checked_at = excluded.checked_at,
    providers = excluded.providers,
    updated_at = excluded.updated_at`;
});

/**
 * Record a blocking period. A manual block ends every open period of the route and inserts its own;
 * an automatic block never replaces a manual one and replaces the open automatic period, so the
 * ledger has one open row per route and the periods before it keep their end.
 */
export const blockRoute = Effect.fn("PolicyStore.blockRoute")(function* (input: {
  id: string;
  machine: string;
  block: RouteBlockType;
  attemptId: string | null;
  at: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const { block, at } = input;
  const open = yield* sql<{ id: string; source: "manual" | "auto" }>`SELECT id, source
    FROM route_blocks
    WHERE provider_instance_id = ${block.provider_instance_id} AND model = ${block.model}
      AND (ends_at IS NULL OR ends_at > ${at})
    ORDER BY blocked_at`;
  if (
    block.source === ROUTE_BLOCK_SOURCE.AUTO &&
    open.some((row) => row.source === ROUTE_BLOCK_SOURCE.MANUAL)
  )
    return null;
  for (const row of open)
    yield* sql`UPDATE route_blocks SET ends_at = ${at}, updated_at = ${at} WHERE id = ${row.id}`;
  yield* sql`INSERT INTO route_blocks ${sql.insert({
    id: input.id,
    machine_id: input.machine,
    provider_instance_id: block.provider_instance_id,
    model: block.model,
    reason: block.reason,
    source: block.source,
    attempt_id: input.attemptId,
    reset_at: block.reset_at,
    ends_at: block.ends_at,
    probe_after: block.probe_after,
    evidence: block.evidence,
    blocked_at: block.blocked_at,
    updated_at: at,
  })}`;
  return block;
});

/** Every blocking period NF recorded, oldest first, with the attempt that caused it. */
export const listRouteBlocks = Effect.fn("PolicyStore.listRouteBlocks")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<RouteBlockType>`SELECT b.provider_instance_id, b.model, b.reason,
      b.source, a.key AS attempt, b.reset_at, b.ends_at, b.probe_after, b.evidence, b.blocked_at
    FROM route_blocks b LEFT JOIN attempts a ON a.id = b.attempt_id
    ORDER BY b.blocked_at, b.provider_instance_id, b.model`;
  return rows.map((row) => RouteBlock.make(row));
});

/** The periods that still apply at `at`, for `nf route list`. */
export const listActiveRouteBlocks = Effect.fn("PolicyStore.listActiveRouteBlocks")(function* (
  at: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<RouteBlockType>`SELECT b.provider_instance_id, b.model, b.reason,
      b.source, a.key AS attempt, b.reset_at, b.ends_at, b.probe_after, b.evidence, b.blocked_at
    FROM route_blocks b LEFT JOIN attempts a ON a.id = b.attempt_id
    WHERE b.ends_at IS NULL OR b.ends_at > ${at}
    ORDER BY b.provider_instance_id, b.model, b.blocked_at`;
  return rows.map((row) => RouteBlock.make(row));
});

/** End the open periods of matching routes at `at`; the ledger keeps them. */
export const removeRouteBlock = Effect.fn("PolicyStore.removeRouteBlock")(function* (
  provider: string | null,
  model: string | null,
  at: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const active = yield* listActiveRouteBlocks(at);
  const removed = active.filter(
    (b) =>
      (provider === null || b.provider_instance_id === provider) &&
      (model === null || b.model === model),
  );
  if (removed.length === 0) return removed;
  const open = sql`(ends_at IS NULL OR ends_at > ${at})`;
  if (provider !== null && model !== null) {
    yield* sql`UPDATE route_blocks SET ends_at = ${at}, updated_at = ${at}
      WHERE ${open} AND provider_instance_id = ${provider} AND model = ${model}`;
  } else if (provider !== null) {
    yield* sql`UPDATE route_blocks SET ends_at = ${at}, updated_at = ${at}
      WHERE ${open} AND provider_instance_id = ${provider}`;
  } else if (model !== null) {
    yield* sql`UPDATE route_blocks SET ends_at = ${at}, updated_at = ${at}
      WHERE ${open} AND model = ${model}`;
  } else {
    yield* sql`UPDATE route_blocks SET ends_at = ${at}, updated_at = ${at} WHERE ${open}`;
  }
  return removed;
});

/** Record one probe of a route; the probe ledger is separate from the attempts. */
export const insertRouteProbe = Effect.fn("PolicyStore.insertRouteProbe")(function* (input: {
  id: string;
  machine: string;
  probe: RouteProbeType;
}) {
  const sql = yield* SqlClient.SqlClient;
  const { probe } = input;
  yield* sql`INSERT INTO route_probes ${sql.insert({
    id: input.id,
    machine_id: input.machine,
    provider_instance_id: probe.provider_instance_id,
    model: probe.model,
    result: probe.result,
    note: probe.note,
    probed_at: probe.probed_at,
    updated_at: probe.probed_at,
  })}`;
  return probe;
});

/** Every probe NF recorded, oldest first; a probe never creates an attempt. */
export const listRouteProbes = Effect.fn("PolicyStore.listRouteProbes")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<RouteProbeType>`SELECT provider_instance_id, model, result, note,
      probed_at FROM route_probes ORDER BY probed_at, provider_instance_id, model`;
  return rows.map((row) => RouteProbe.make(row));
});

/** Move the probe window of the route's open periods; null closes it. */
export const setRouteBlockProbeAfter = Effect.fn("PolicyStore.setRouteBlockProbeAfter")(function* (
  provider: string,
  model: string,
  probeAfter: string | null,
  at: string,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE route_blocks SET probe_after = ${probeAfter}, updated_at = ${at}
      WHERE provider_instance_id = ${provider} AND model = ${model}
        AND (ends_at IS NULL OR ends_at > ${at})`;
});
