import * as Effect from "effect/Effect";
import { TELEMETRY_GROUP_BY } from "@nf/contracts";
import type { TelemetryGroupBy } from "@nf/contracts";
import { selectCoordinatorThreads } from "../persistence/coordinators.persistence.ts";
import { TaskStore } from "../persistence/task-store.persistence.ts";
import {
  selectCoordinatorSpawnCount,
  selectSpawnCountsByAttempt,
  selectSpawnCountsByModel,
  selectSpawnCountsByStrategy,
} from "../persistence/subagent.persistence.ts";
import type { SpawnScope } from "../persistence/subagent.persistence.ts";
import {
  selectScopeAttempts,
  selectStatsEvents,
  selectTelemetryTasks,
} from "../persistence/usage-queries.persistence.ts";
import type {
  ScopeAttemptRow,
  StatsEventRow,
  StrategyScope,
  TelemetryTaskRow,
} from "../persistence/usage-queries.persistence.ts";

/** What every grouping of one scope's telemetry is computed from, read once. */
export interface TelemetryInputs {
  readonly scoped: boolean;
  readonly coordinatorThreads: readonly string[];
  readonly tasks: readonly TelemetryTaskRow[];
  readonly attempts: readonly ScopeAttemptRow[];
  readonly events: readonly StatsEventRow[];
  readonly spawnsByAttempt: ReadonlyMap<string, number>;
  readonly spawnsByStrategy: ReadonlyMap<string | null, number>;
  readonly spawnsByModel: ReadonlyMap<string, number>;
  readonly coordinatorSpawns: number;
}

/** The rows of one project, or of every project, for the groupings that will be computed. */
export const telemetryInputs = Effect.fn("Telemetry.inputs")(function* (
  projectId: string | null,
  groupBys: readonly TelemetryGroupBy[],
) {
  const store = yield* TaskStore;
  const project = projectId === null ? null : yield* store.getProject(projectId);
  const scope: StrategyScope =
    project === null ? { kind: "all" } : { kind: "project", projectId: project.id };
  const coordinatorThreads = project === null ? [] : yield* selectCoordinatorThreads(project.id);
  const spawnScope: SpawnScope =
    project === null
      ? { kind: "all" }
      : { kind: "project", projectId: project.id, coordinatorThreads };
  const inputs: TelemetryInputs = {
    scoped: project !== null,
    coordinatorThreads,
    tasks: yield* selectTelemetryTasks(scope),
    attempts: yield* selectScopeAttempts(scope),
    events: yield* selectStatsEvents(
      project === null
        ? { kind: "all" }
        : { kind: "project", projectId: project.id, coordinatorThreads },
    ),
    spawnsByAttempt: yield* selectSpawnCountsByAttempt(spawnScope),
    spawnsByStrategy: groupBys.includes(TELEMETRY_GROUP_BY.STRATEGY)
      ? yield* selectSpawnCountsByStrategy(scope)
      : new Map<string | null, number>(),
    spawnsByModel: groupBys.includes(TELEMETRY_GROUP_BY.MODEL)
      ? yield* selectSpawnCountsByModel(spawnScope)
      : new Map<string, number>(),
    coordinatorSpawns: yield* selectCoordinatorSpawnCount(coordinatorThreads),
  };
  return inputs;
});
