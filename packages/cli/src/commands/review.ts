import * as Effect from "effect/Effect";
import {
  ACTOR_ROLE,
  DEFAULT_PROJECT_CONFIG,
  decideReview,
  loadPolicy,
  loadProjectConfig,
  mergedMain,
  reviewSubject,
  uncommittedWork,
} from "@nf/core";
import type { ActorRole } from "@nf/core";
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

/** The decision `nf review decide` and `nf task deliver` record for a task as it stands. */
export const decideTask = Effect.fn("cli.review.decideTask")(function* (
  key: string,
  options: {
    readonly base?: string | undefined;
    readonly head?: string | undefined;
    readonly actor: ActorRole;
  },
) {
  const cli = yield* Cli;
  const project = yield* cli.project;
  const store = yield* cli.store;
  const task = yield* store.getTask(project.id, key);
  const attempts = yield* store.listAttempts(project.id, key);
  const gate = yield* reviewGateOf(cli.home);
  const decision = yield* cli.withStore(
    decideReview({ task, attempts, root: project.root_path, gate, ...options }),
  );
  const { base = null, head = null } = decision;
  if (options.base === undefined && base !== null && head !== null) {
    const config = yield* loadProjectConfig(cli.home, project.prefix).pipe(
      Effect.orElseSucceed(() => DEFAULT_PROJECT_CONFIG),
    );
    const range = { base, head };
    const main = yield* mergedMain(project.root_path, range, attempts, config.defaultBranch);
    const given = options.head === undefined ? "" : ` --head ${options.head}`;
    if (main !== null)
      cli.io.err(
        `note: the branch contains main up to ${main}; to measure only its own change run 'nf review decide ${task.key} --base ${main}${given}'\n`,
      );
  }
  return { task, attempts, decision };
});

const decide = Effect.fn("cli.review.decide")(function* (argv: string[]) {
  const cli = yield* Cli;
  const a = yield* parse(argv, COMMAND_SPECS["review decide"]);
  yield* cli.project;
  const head = a.str("head");
  const { task, attempts, decision } = yield* decideTask(yield* a.pos(0, "task"), {
    base: a.str("base"),
    head,
    actor: yield* a.actor(ACTOR_ROLE.COORDINATOR),
  });
  const subject = reviewSubject(attempts);
  const uncommitted =
    head === undefined && subject !== null ? yield* uncommittedWork(subject, attempts) : null;
  if (uncommitted !== null) cli.io.err(`note: ${uncommitted}\n`);
  yield* cli.emit(decision, () => reviewDecisionText(task.key, decision));
});

export const REVIEW_COMMANDS = { decide };

export const review = groupCommand("review", REVIEW_COMMANDS);
