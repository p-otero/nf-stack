import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  STRATEGIES,
  TASK_STATUS,
  TELEMETRY_COORDINATION_ID,
  TELEMETRY_ENTITY_KIND,
  TELEMETRY_GROUP_BY,
  USAGE_BUCKET,
  TelemetryView,
} from "@nf/contracts";
import type {
  TelemetryEntityKind,
  TelemetryFirstPass,
  TelemetryGroupBy,
  TelemetryMetrics,
  TelemetryRow,
  TelemetryView as TelemetryViewType,
} from "@nf/contracts";
import type { PriceFile } from "../domain/prices.ts";
import { colorIndexes } from "../domain/telemetry.ts";
import type {
  ScopeAttemptRow,
  StatsEventRow,
  TelemetryTaskRow,
} from "../persistence/usage-queries.persistence.ts";
import { telemetryInputs } from "./telemetry-inputs.ts";
import type { TelemetryInputs } from "./telemetry-inputs.ts";
import { cacheContexts, cacheModels, dailyCosts } from "./telemetry-cache.ts";
import { NO_COORDINATOR, NO_MODEL, NO_PROFILE, NO_STRATEGY } from "./telemetry-labels.ts";
import {
  cacheSavings,
  costQuantity,
  medianQuantity,
  perAccepted,
  share,
  tokenFigures,
  tokenQuantity,
} from "./telemetry-metrics.ts";
import { costSummary, priceSources } from "./usage-stats.ts";

const decodeTelemetryView = Schema.decodeEffect(TelemetryView);

const coordinatorEntity = (model: string | null): Entity => ({
  id: model ?? NO_COORDINATOR,
  label: model ?? NO_COORDINATOR,
});

/**
 * The metrics of one entity: its tasks count every open one, its cost only the accepted path
 * (`acceptedExtra` adds work that belongs to no task, such as the coordinator's own turns) and its
 * tokens every event the entity reported, because a token spent on an open task was still spent.
 */
function metrics(input: {
  readonly tasks: readonly TelemetryTaskRow[];
  readonly events: readonly StatsEventRow[];
  readonly spawns: number;
  readonly acceptedExtra?: readonly StatsEventRow[];
}): TelemetryMetrics {
  const done = new Set(
    input.tasks.filter((task) => task.status === TASK_STATUS.DONE).map((task) => task.key),
  );
  const accepted = [
    ...input.events.filter((event) => event.task_key !== null && done.has(event.task_key)),
    ...(input.acceptedExtra ?? []),
  ];
  const base = accepted.filter((event) => event.attempt_repair_of === null);
  const repair = accepted.filter((event) => event.attempt_repair_of !== null);
  const perTask = new Map<string, number>();
  for (const event of accepted) {
    if (event.cost_usd === null || event.task_key === null) continue;
    perTask.set(event.task_key, (perTask.get(event.task_key) ?? 0) + event.cost_usd);
  }
  const repaired = new Set<string>();
  for (const event of input.events) {
    const attempt = event.attempt_id ?? event.parent_attempt_id;
    if (event.attempt_repair_of !== null && attempt !== null) repaired.add(attempt);
  }
  const verdicts = input.tasks.filter((task) => task.accepted_first_pass !== null);
  const firstPass: TelemetryFirstPass = {
    accepted: verdicts.filter((task) => task.accepted_first_pass === 1).length,
    total: verdicts.length,
  };
  const costToAcceptance = {
    ...costQuantity(costSummary(accepted)),
    base: costQuantity(costSummary(base)),
    repair: costQuantity(costSummary(repair)),
    median: medianQuantity([...perTask.values()]),
  };
  return {
    tasks: input.tasks.length,
    n: firstPass.total,
    firstPass,
    costToAcceptance,
    costPerAcceptedTask: perAccepted(costToAcceptance, done.size),
    ...tokenFigures(input.events),
    repairs: repaired.size,
    spawns: input.spawns,
  };
}

interface Entity {
  readonly id: string;
  readonly label: string;
}

interface Bucket extends Entity {
  readonly kind: TelemetryEntityKind;
  readonly taskKeys: Set<string>;
  readonly events: StatsEventRow[];
}

export interface TelemetryOptions {
  /** The project to group, or `null` for every project in the store. */
  readonly projectId: string | null;
  readonly groupBy: TelemetryGroupBy;
  /** The snapshot's "now": it dates the range when the store has no usage yet. */
  readonly at: string;
  /** The machine's price chain; without it cache savings stay unknown, never guessed. */
  readonly prices?: PriceFile | undefined;
}

/**
 * One project's or every project's telemetry, from the same events and cost rules as `nf stats`;
 * across projects every coordination thread is included, as in `nf stats --all-projects`.
 */
export const telemetryView = Effect.fn("Telemetry.telemetryView")(function* (
  opts: TelemetryOptions,
) {
  const inputs = yield* telemetryInputs(opts.projectId, [opts.groupBy]);
  return yield* telemetryOf(inputs, opts);
});

/** The telemetry of one scope's rows, grouped by `opts.groupBy`. */
export const telemetryOf = Effect.fn("Telemetry.of")(function* (
  inputs: TelemetryInputs,
  opts: Omit<TelemetryOptions, "projectId">,
) {
  return yield* telemetryGroupings(inputs, opts)(opts.groupBy);
});

/** The telemetry of one scope's rows by any grouping, computing what the groupings share once. */
export const telemetryGroupings = (
  inputs: TelemetryInputs,
  opts: Omit<TelemetryOptions, "projectId" | "groupBy">,
) => {
  const shared = sharedView(inputs, opts);
  return (groupBy: TelemetryGroupBy) => decodeTelemetryView(groupedView(inputs, shared, groupBy));
};

/** The earliest and latest of these times, without spreading them into one call's arguments. */
function bounds(times: readonly number[]): { readonly from: number; readonly to: number } | null {
  let from = Number.POSITIVE_INFINITY;
  let to = Number.NEGATIVE_INFINITY;
  for (const time of times) {
    if (time < from) from = time;
    if (time > to) to = time;
  }
  return times.length === 0 ? null : { from, to };
}

interface SharedView {
  readonly taskByKey: ReadonlyMap<string, TelemetryTaskRow>;
  readonly keyByTaskId: ReadonlyMap<string, string>;
  readonly attemptsByTask: ReadonlyMap<string, ScopeAttemptRow[]>;
  readonly coordination: readonly StatsEventRow[];
  readonly coordinationIds: ReadonlySet<StatsEventRow>;
  readonly totals: TelemetryViewType["totals"];
  readonly view: Omit<TelemetryViewType, "groupBy" | "rows">;
}

/** Everything of the view but its rows: no grouping changes the totals, the cache or the days. */
function sharedView(
  inputs: TelemetryInputs,
  opts: Omit<TelemetryOptions, "projectId" | "groupBy">,
): SharedView {
  const { coordinatorThreads, tasks, attempts, events, spawnsByAttempt, coordinatorSpawns } =
    inputs;
  const taskByKey = new Map(tasks.map((task) => [task.key, task]));
  const keyByTaskId = new Map(tasks.map((task) => [task.id, task.key]));
  const attemptsByTask = new Map<string, ScopeAttemptRow[]>();
  for (const attempt of attempts) {
    const list = attemptsByTask.get(attempt.task_id) ?? [];
    list.push(attempt);
    attemptsByTask.set(attempt.task_id, list);
  }
  const coordination: StatsEventRow[] = [];
  const coordinatorSet = new Set(coordinatorThreads);
  for (const event of events) {
    // Across projects every coordination thread belongs to the view; one project's view takes only its own.
    if (
      event.bucket === USAGE_BUCKET.COORDINATION &&
      (!inputs.scoped || (event.t3_thread_id !== null && coordinatorSet.has(event.t3_thread_id)))
    ) {
      coordination.push(event);
    }
  }

  const taskEvents = events.filter(
    (event) => event.task_key !== null && taskByKey.has(event.task_key),
  );
  const taskSpawns = [...spawnsByAttempt.values()].reduce((sum, n) => sum + n, 0);
  const totals = {
    ...metrics({ tasks, events: taskEvents, spawns: taskSpawns }),
    coordination: {
      cost: costQuantity(costSummary(coordination)),
      tokens: tokenQuantity(coordination),
      spawns: coordinatorSpawns,
    },
  };

  const timed = [...taskEvents, ...coordination].flatMap((event) => {
    const at = Date.parse(event.ts);
    return Number.isNaN(at) ? [] : [at];
  });
  const fallback = Number.isNaN(Date.parse(opts.at)) ? 0 : Date.parse(opts.at);
  const range = bounds(timed) ?? { from: fallback, to: fallback };
  const unpriced = taskEvents.filter((event) => event.cost_usd === null);
  const savings = cacheSavings(taskEvents, opts.prices);

  return {
    taskByKey,
    keyByTaskId,
    attemptsByTask,
    coordination,
    coordinationIds: new Set(coordination),
    totals,
    view: {
      range: { from: new Date(range.from).toISOString(), to: new Date(range.to).toISOString() },
      totals,
      unpriced: { events: unpriced.length, tokens: tokenQuantity(unpriced).value },
      cache: {
        contexts: cacheContexts({ tasks, attempts, events: taskEvents, prices: opts.prices }),
        models: cacheModels(taskEvents, opts.prices),
        totals: {
          ...tokenFigures(taskEvents),
          savings: savings.value,
          unpriced: savings.unpricedTokens === 0 ? null : savings.unpricedTokens,
        },
      },
      daily: dailyCosts(taskEvents, coordination),
      price_sources: priceSources([...taskEvents, ...coordination]),
    },
  };
}

/** The view grouped by `groupBy`: its rows, with the parts every grouping shares. */
function groupedView(
  inputs: TelemetryInputs,
  shared: SharedView,
  groupBy: TelemetryGroupBy,
): TelemetryViewType {
  const { tasks, attempts, events, spawnsByAttempt, spawnsByStrategy, spawnsByModel } = inputs;
  const { taskByKey, keyByTaskId, attemptsByTask, coordination, totals } = shared;
  const attemptsOf = (taskKeys: ReadonlySet<string>): ScopeAttemptRow[] => {
    const out: ScopeAttemptRow[] = [];
    for (const key of taskKeys) {
      const task = taskByKey.get(key);
      if (task === undefined) continue;
      out.push(...(attemptsByTask.get(task.id) ?? []));
    }
    return out;
  };

  /** The entity a task (and, for models, one of its events) contributes to. */
  const entityOf = (task: TelemetryTaskRow, event: StatsEventRow | null): Entity => {
    if (groupBy === "strategy")
      return { id: task.strategy ?? NO_STRATEGY, label: task.strategy ?? "(no strategy)" };
    if (groupBy === "profile")
      return { id: task.profile ?? NO_PROFILE, label: task.profile ?? NO_PROFILE };
    if (groupBy === "task") return { id: task.key, label: `${task.key} · ${task.title}` };
    const model = event?.model ?? NO_MODEL;
    return { id: model, label: model };
  };
  const kind: TelemetryEntityKind =
    groupBy === TELEMETRY_GROUP_BY.MODEL
      ? TELEMETRY_ENTITY_KIND.MODEL
      : groupBy === TELEMETRY_GROUP_BY.PROFILE
        ? TELEMETRY_ENTITY_KIND.PROFILE
        : groupBy === TELEMETRY_GROUP_BY.TASK
          ? TELEMETRY_ENTITY_KIND.TASK
          : groupBy === TELEMETRY_GROUP_BY.COORDINATOR
            ? TELEMETRY_ENTITY_KIND.COORDINATOR
            : TELEMETRY_ENTITY_KIND.STRATEGY;
  const spawnsIn = (id: string, taskKeys: ReadonlySet<string>): number => {
    if (groupBy === TELEMETRY_GROUP_BY.STRATEGY) {
      return spawnsByStrategy.get(id === NO_STRATEGY ? null : id) ?? 0;
    }
    if (groupBy === TELEMETRY_GROUP_BY.MODEL) return spawnsByModel.get(id) ?? 0;
    let total = 0;
    for (const attempt of attemptsOf(taskKeys)) total += spawnsByAttempt.get(attempt.id) ?? 0;
    return total;
  };

  const buckets = new Map<string, Bucket>();
  const bucketOf = (entity: Entity): Bucket => {
    const existing = buckets.get(entity.id);
    if (existing !== undefined) return existing;
    const created: Bucket = { ...entity, kind, taskKeys: new Set(), events: [] };
    buckets.set(entity.id, created);
    return created;
  };
  if (groupBy !== TELEMETRY_GROUP_BY.MODEL && groupBy !== TELEMETRY_GROUP_BY.COORDINATOR) {
    for (const task of tasks) bucketOf(entityOf(task, null)).taskKeys.add(task.key);
  }
  if (groupBy === TELEMETRY_GROUP_BY.COORDINATOR) {
    for (const attempt of attempts) {
      const key = keyByTaskId.get(attempt.task_id);
      if (key !== undefined)
        bucketOf(coordinatorEntity(attempt.coordinator_model)).taskKeys.add(key);
    }
  }
  for (const event of events) {
    if (shared.coordinationIds.has(event)) continue;
    const task = event.task_key === null ? undefined : taskByKey.get(event.task_key);
    if (task === undefined) continue;
    const bucket =
      groupBy === TELEMETRY_GROUP_BY.COORDINATOR
        ? bucketOf(coordinatorEntity(event.attempt_coordinator_model))
        : bucketOf(entityOf(task, event));
    bucket.taskKeys.add(task.key);
    bucket.events.push(event);
  }

  const colors = colorIndexes([...buckets.keys()]);
  const rowOf = (bucket: Bucket, color: number | null): TelemetryRow => {
    const bucketTasks = [...bucket.taskKeys].flatMap((key) => {
      const task = taskByKey.get(key);
      return task === undefined ? [] : [task];
    });
    const spawns = spawnsIn(bucket.id, bucket.taskKeys);
    return {
      entity: { id: bucket.id, label: bucket.label, kind: bucket.kind, color },
      ...metrics({ tasks: bucketTasks, events: bucket.events, spawns }),
      share: { cost: null, tokens: null },
    };
  };
  const rows: TelemetryRow[] = [...buckets.values()].map((bucket) =>
    rowOf(bucket, colors.get(bucket.id) ?? null),
  );
  if (coordination.length > 0 || inputs.coordinatorSpawns > 0) {
    rows.push({
      entity: {
        id: TELEMETRY_COORDINATION_ID,
        label: TELEMETRY_COORDINATION_ID,
        kind: TELEMETRY_ENTITY_KIND.COORDINATION,
        color: null,
      },
      ...metrics({
        tasks: [],
        events: coordination,
        spawns: inputs.coordinatorSpawns,
        acceptedExtra: coordination,
      }),
      share: { cost: null, tokens: null },
    });
  }
  rows.sort(compareRows);

  const { range, ...rest } = shared.view;
  return {
    range,
    groupBy,
    rows: rows.map((row) => withShare(row, totals)),
    ...rest,
  };
}

/**
 * Named strategies in their canonical order (the tasks without one after them), the coordinator
 * last; the other groupings by cost, dearest first, because that is the order a reader wants.
 */
function compareRows(a: TelemetryRow, b: TelemetryRow): number {
  const rank = strategyRank(a) - strategyRank(b);
  if (rank !== 0) return rank;
  const costA = a.costToAcceptance.value;
  const costB = b.costToAcceptance.value;
  if (costA !== costB) {
    if (costA === null) return 1;
    if (costB === null) return -1;
    return costB - costA;
  }
  return a.entity.label < b.entity.label ? -1 : a.entity.label > b.entity.label ? 1 : 0;
}

function withShare(row: TelemetryRow, totals: TelemetryMetrics): TelemetryRow {
  if (row.entity.kind === TELEMETRY_ENTITY_KIND.COORDINATION) return row;
  return {
    ...row,
    share: {
      cost: share(row.costToAcceptance, totals.costToAcceptance),
      tokens: share(row.tokens, totals.tokens),
    },
  };
}

function strategyRank(row: TelemetryRow): number {
  if (row.entity.kind === TELEMETRY_ENTITY_KIND.COORDINATION) return STRATEGIES.length + 1;
  if (row.entity.kind !== TELEMETRY_ENTITY_KIND.STRATEGY) return 0;
  const index = STRATEGIES.findIndex((strategy) => strategy === row.entity.id);
  return index === -1 ? STRATEGIES.length : index;
}
