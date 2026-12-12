import * as Effect from "effect/Effect";
import { DEPENDENCY_KIND, DEPENDENCY_KINDS, oneOf } from "@nf/core";
import type { DependencyKind } from "@nf/core";
import { UsageError, parse } from "../args.ts";
import type { Args } from "../args.ts";
import { Cli } from "../context.ts";
import { taskLine } from "../format.ts";

const dependencyKindFlag = (a: Args) => {
  const parent = a.bool("parent");
  const given = a.str("kind");
  if (given === undefined) {
    return Effect.succeed<DependencyKind | undefined>(parent ? DEPENDENCY_KIND.PARENT : undefined);
  }
  return Effect.filterOrFail(
    oneOf("kind", given, DEPENDENCY_KINDS),
    (kind) => !parent || kind === DEPENDENCY_KIND.PARENT,
    () => new UsageError({ message: "--parent conflicts with --kind needs; pass one of them" }),
  );
};

export const depend = Effect.fn("cli.task.depend")(function* (argv: string[]) {
  const cli = yield* Cli;
  const a = yield* parse(argv, {
    on: { type: "string" },
    parent: { type: "boolean" },
    kind: { type: "string" },
  });
  const project = yield* cli.project;
  const t = yield* (yield* cli.store).addDependency(
    project.id,
    yield* a.pos(0, "task"),
    yield* a.need("on"),
    yield* a.actor("coordinator"),
    yield* dependencyKindFlag(a),
  );
  yield* cli.emit(t, () => taskLine(t));
});
