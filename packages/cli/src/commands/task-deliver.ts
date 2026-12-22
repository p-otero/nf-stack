import * as Effect from "effect/Effect";
import {
  ACCEPTANCE_RESULT,
  ATTEMPT_KIND,
  MECHANISM,
  PASS_ALL,
  TASK_STATUS,
  checkCommand,
  deliverTask,
  errorText,
  isNfError,
  isStaleResult,
  needsCheck,
  proposedEvidence,
  reviewDecideRetry,
  staleOrigin,
  t3StatePath,
  uncommittedWork,
} from "@nf/core";
import type { AcceptanceItem, DeliverTaskInput, DeliveredTask, ReviewDecision } from "@nf/core";
import { UsageError, parse } from "../args.ts";
import { Cli } from "../context.ts";
import { reviewDecisionText, taskLine } from "../format.ts";
import { pullRequestUrl } from "../pull-request.ts";
import { decideTask } from "./review.ts";

const passValue = (
  value: string | undefined,
): Effect.Effect<DeliverTaskInput["pass"], UsageError> => {
  if (value === undefined) return Effect.succeed([]);
  const text = value.trim();
  if (text === PASS_ALL) return Effect.succeed(PASS_ALL);
  return /^\d+(\s*,\s*\d+)*$/.test(text)
    ? Effect.succeed(text.split(",").map(Number))
    : Effect.fail(
        new UsageError({
          message: `--pass needs acceptance numbers such as 1,2, or ${PASS_ALL}, not '${value}'`,
        }),
      );
};

/** The delivery stands whether or not the review decision could be computed after it. */
type Outcome =
  | { readonly decision: ReviewDecision; readonly error: null }
  | {
      readonly decision: null;
      readonly error: { readonly message: string; readonly retry: string };
    };

/** The items that keep the task in working, with the evidence this attempt proposed for each. */
const pendingItems = ({ task, attempt }: DeliveredTask) =>
  task.acceptance
    .filter(needsCheck)
    .map((item) => ({ item, proposed: proposedEvidence(attempt.checks, item) }));

const unverifiedItems = (delivered: DeliveredTask) =>
  pendingItems(delivered)
    .filter(({ item }) => !isStaleResult(item))
    .map(({ item, proposed }) => ({ position: item.position, text: item.text, proposed }));

const staleItems = (delivered: DeliveredTask) =>
  pendingItems(delivered)
    .filter(({ item }) => isStaleResult(item))
    .map(({ item, proposed }) => Object.assign({}, item, { proposed }));

const isFailing = (item: AcceptanceItem): boolean =>
  item.result === ACCEPTANCE_RESULT.FAIL && !isStaleResult(item);

const proposedText = (proposed: string | null): string =>
  proposed === null ? "" : `  (proposed: ${proposed})`;

/** What to run next, in order. */
function nextSteps(delivered: DeliveredTask, outcome: Outcome): string[] {
  const { task, attempt } = delivered;
  if (task.acceptance.some(isFailing))
    return [`nf attempt start ${task.key} --repair-of ${attempt.key}`];
  const pending = pendingItems(delivered);
  if (pending.length > 0) {
    const proposed = pending.filter((entry) => entry.proposed !== null);
    const checks = pending
      .filter((entry) => entry.proposed === null)
      .map(({ item }) => checkCommand(task.key, item.position));
    const pass =
      proposed.length === 0
        ? ""
        : ` --pass ${proposed.map(({ item }) => String(item.position)).join(",")}`;
    return [...checks, `nf task deliver ${task.key}${pass}`];
  }
  if (outcome.decision === null) return [outcome.error.retry];
  return outcome.decision.review
    ? [
        `nf attempt start ${task.key} --kind ${ATTEMPT_KIND.REVIEW} --mechanism ${MECHANISM.DELEGATE_TASK}`,
      ]
    : [`nf task accept ${task.key}  (once the change is merged)`];
}

function deliveryText(delivered: DeliveredTask, outcome: Outcome): string {
  const { task, attempt, passed } = delivered;
  const failing = task.acceptance.filter(isFailing);
  const unverified = unverifiedItems(delivered);
  const out = [
    taskLine(task),
    `${attempt.key}  ${attempt.status}${attempt.pr_url == null ? "" : `  pr ${attempt.pr_url}`}`,
  ];
  if (passed.length > 0) out.push(`passed: ${passed.map((item) => `#${String(item)}`).join(", ")}`);
  for (const item of failing) out.push(`failing: #${String(item.position)} ${item.text}`);
  for (const item of unverified)
    out.push(`unverified: #${String(item.position)} ${item.text}${proposedText(item.proposed)}`);
  for (const item of staleItems(delivered))
    out.push(
      `stale: #${String(item.position)} ${item.text}  (${item.result} ${staleOrigin(item)})${proposedText(item.proposed)}`,
    );
  if (task.status === TASK_STATUS.WORKING)
    out.push(`${task.key} stays in working until every acceptance item is checked`);
  if (outcome.decision === null)
    out.push(`delivered, but the review decision was not recorded: ${outcome.error.message}`);
  else out.push(`review decision: ${reviewDecisionText(task.key, outcome.decision)}`);
  out.push(...nextSteps(delivered, outcome).map((step) => `next: ${step}`));
  return out.join("\n");
}

export const deliver = Effect.fn("cli.task.deliver")(function* (argv: string[]) {
  const cli = yield* Cli;
  const a = yield* parse(argv, {
    pr: { type: "string" },
    pass: { type: "string" },
    attempt: { type: "string" },
  });
  const key = yield* a.pos(0, "task");
  const pass = yield* passValue(a.str("pass"));
  const actor = yield* a.actor("coordinator");
  const project = yield* cli.project;
  const pr = a.str("pr");
  const delivered = yield* cli.withStore(
    deliverTask(project.id, key, {
      attempt: a.str("attempt"),
      prUrl: pr === undefined ? undefined : yield* pullRequestUrl(pr, project),
      pass,
      t3State: t3StatePath(cli.env),
      actor,
    }),
  );
  const { task, attempt } = delivered;
  const outcome = yield* decideTask(task.key, { actor }).pipe(
    Effect.map(({ decision }): Outcome => ({ decision, error: null })),
    Effect.catch((error) =>
      Effect.succeed<Outcome>({
        decision: null,
        error: {
          message: errorText(error),
          retry: reviewDecideRetry(task.key, isNfError(error) ? error.code : ""),
        },
      }),
    ),
  );
  if (attempt.mechanism === MECHANISM.DELEGATE_TASK && attempt.thread_id === null)
    cli.io.err(
      `note: T3 names no thread for ${attempt.key}; record it with 'nf attempt update ${attempt.key} --thread-id <thread>'\n`,
    );
  const store = yield* cli.store;
  const attempts = yield* store.listAttempts(project.id, task.key);
  const uncommitted = yield* uncommittedWork(attempt, attempts);
  if (uncommitted !== null) cli.io.err(`note: ${uncommitted}\n`);
  yield* cli.emit(
    {
      task,
      attempt,
      passed: delivered.passed,
      unverified: unverifiedItems(delivered),
      stale: staleItems(delivered),
      decision: outcome.decision,
      decision_error: outcome.error?.message ?? null,
      next: nextSteps(delivered, outcome),
    },
    () => deliveryText(delivered, outcome),
  );
});
