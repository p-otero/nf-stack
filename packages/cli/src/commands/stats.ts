import * as Effect from "effect/Effect";
import {
  CONTEXT_GROUP,
  COORDINATOR_GROUP,
  REVIEW_GROUP,
  STATS_GROUPS,
  STRATEGY_GROUP,
  USAGE_GROUPS,
  contextStats,
  coordinatorStats,
  reviewStats,
  strategyStats,
  taskUsage,
  usageStats,
} from "@nf/core";
import { UsageError, parse } from "../args.ts";
import { Cli } from "../context.ts";
import {
  contextText,
  coordinatorText,
  listText,
  reviewText,
  strategyText,
  taskText,
} from "../stats-text.ts";

const usageError = (message: string) => new UsageError({ message });

export const stats = Effect.fn("cli.stats")(function* (argv: string[]) {
  const cli = yield* Cli;
  // Accept a bare --project as "the current project" (already the default) while
  // keeping the global --project <ref> selector working for the other commands.
  const cleaned = argv.filter((arg, i) => {
    const next = argv[i + 1];
    return !(arg === "--project" && (next === undefined || next.startsWith("--")));
  });
  const a = yield* parse(
    cleaned,
    {
      by: { type: "string" },
      "all-projects": { type: "boolean" },
      "profile-breakdown": { type: "boolean" },
    },
    2,
  );
  const allProjects = a.bool("all-projects");
  const breakdown = a.bool("profile-breakdown");
  const [kind, key] = a.positionals;
  const by = a.str("by") ?? "task";
  if (kind !== undefined) {
    if (kind !== "task") return yield* usageError(`unknown stats view '${kind}' (task)`);
    if (key === undefined) return yield* usageError("missing <task>");
    if (a.has("by")) return yield* usageError("nf stats task does not take --by");
    if (breakdown) return yield* usageError("nf stats task does not take --profile-breakdown");
    if (allProjects) return yield* usageError("nf stats task needs a single project");
    const project = yield* cli.project;
    const usage = yield* cli.withStore(taskUsage(project.id, key));
    return yield* cli.emit(usage, () => taskText(usage));
  }
  if (by === STRATEGY_GROUP) {
    if (breakdown) return yield* usageError("--profile-breakdown needs --by coordinator");
    const projectId = allProjects ? null : (yield* cli.project).id;
    const result = yield* cli.withStore(strategyStats({ projectId, allProjects }));
    return yield* cli.emit(result, () => strategyText(result));
  }
  if (by === CONTEXT_GROUP) {
    if (breakdown) return yield* usageError("--profile-breakdown needs --by coordinator");
    const projectId = allProjects ? null : (yield* cli.project).id;
    const result = yield* cli.withStore(contextStats({ projectId, allProjects }));
    return yield* cli.emit(result, () => contextText(result));
  }
  if (by === COORDINATOR_GROUP) {
    const projectId = allProjects ? null : (yield* cli.project).id;
    const result = yield* cli.withStore(
      coordinatorStats({ projectId, allProjects, profileBreakdown: breakdown }),
    );
    return yield* cli.emit(result, () => coordinatorText(result));
  }
  if (by === REVIEW_GROUP) {
    if (breakdown) return yield* usageError("--profile-breakdown needs --by coordinator");
    const projectId = allProjects ? null : (yield* cli.project).id;
    const result = yield* cli.withStore(reviewStats({ projectId, allProjects }));
    return yield* cli.emit(result, () => reviewText(result));
  }
  if (breakdown) return yield* usageError("--profile-breakdown needs --by coordinator");
  if (!(USAGE_GROUPS as readonly string[]).includes(by)) {
    return yield* usageError(`invalid --by '${by}' (${STATS_GROUPS.join("|")})`);
  }
  const projectId = allProjects ? null : (yield* cli.project).id;
  const result = yield* cli.withStore(usageStats({ by, projectId, allProjects }));
  return yield* cli.emit(result, () => listText(result));
});
