import * as Effect from "effect/Effect";
import { ACTOR_ROLE, decideReview, loadPolicy, reviewSubject, uncommittedWork } from "@nf/core";
import type { ActorRole } from "@nf/core";
import { UsageError, parse } from "../args.ts";
import { Cli } from "../context.ts";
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
  return { task, attempts, decision };
});

const decide = Effect.fn("cli.review.decide")(function* (argv: string[]) {
  const cli = yield* Cli;
  const a = yield* parse(argv, { base: { type: "string" }, head: { type: "string" } });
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

export const review = Effect.fn("cli.review")(function* (argv: string[]) {
  const [sub, ...rest] = argv;
  switch (sub) {
    case "decide":
      return yield* decide(rest);
    default:
      return yield* new UsageError({
        message: `unknown review command '${sub ?? ""}' (decide)`,
      });
  }
});
