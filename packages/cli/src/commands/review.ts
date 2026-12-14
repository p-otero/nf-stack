import * as Effect from "effect/Effect";
import { ACTOR_ROLE, decideReview, loadPolicy } from "@nf/core";
import { parse } from "../args.ts";
import { COMMAND_SPECS } from "../command-specs.ts";
import { Cli, groupCommand } from "../context.ts";
import { reviewDecisionText } from "../format.ts";

/** The machine policy's gate; a machine without a policy reviews every change. */
const reviewGateOf = Effect.fn("cli.review.gate")(function* (home: string) {
  const policy = yield* loadPolicy(home).pipe(
    Effect.catchIf(
      (error) => error.code === "no_policy",
      () => Effect.succeed(null),
    ),
  );
  return policy?.review_gate ?? null;
});

const decide = Effect.fn("cli.review.decide")(function* (argv: string[]) {
  const cli = yield* Cli;
  const a = yield* parse(argv, COMMAND_SPECS["review decide"]);
  const project = yield* cli.project;
  const store = yield* cli.store;
  const key = yield* a.pos(0, "task");
  const task = yield* store.getTask(project.id, key);
  const attempts = yield* store.listAttempts(project.id, key);
  const gate = yield* reviewGateOf(cli.home);
  const decision = yield* cli.withStore(
    decideReview({
      task,
      attempts,
      root: project.root_path,
      gate,
      base: a.str("base"),
      head: a.str("head"),
      actor: yield* a.actor(ACTOR_ROLE.COORDINATOR),
    }),
  );
  yield* cli.emit(decision, () => reviewDecisionText(task.key, decision));
});

export const REVIEW_COMMANDS = { decide };

export const review = groupCommand("review", REVIEW_COMMANDS);
