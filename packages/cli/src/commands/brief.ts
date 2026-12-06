import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as Effect from "effect/Effect";
import { BRIEF_LINT_EVENT, NfError, lintBrief } from "@nf/core";
import type { ActorRole } from "@nf/core";
import { ExitStatus, UsageError, parse } from "../args.ts";
import { Cli } from "../context.ts";
import { briefLintNote, briefLintText } from "../format.ts";

const readBrief = (cwd: string, path: string) =>
  Effect.try({
    try: () => readFileSync(resolve(cwd, path), "utf8"),
    catch: () => new NfError({ code: "brief_missing", message: `${path} cannot be read` }),
  });

const recordLint = Effect.fn("cli.brief.recordLint")(function* (
  cli: Cli["Service"],
  attemptKey: string,
  note: string,
  actor: ActorRole,
) {
  const project = yield* cli.project;
  const store = yield* cli.store;
  const attempt = yield* store.getAttempt(project.id, attemptKey);
  return yield* store.event(attempt.task_id, BRIEF_LINT_EVENT, actor, {
    attemptId: attempt.id,
    note,
  });
});

const lint = Effect.fn("cli.brief.lint")(function* (argv: string[]) {
  const cli = yield* Cli;
  const a = yield* parse(argv, { source: { type: "string" }, attempt: { type: "string" } }, 1);
  const sourcePath = yield* a.need("source");
  const workerPath = yield* a.pos(0, "worker brief");
  const result = lintBrief(
    yield* readBrief(cli.cwd, sourcePath),
    yield* readBrief(cli.cwd, workerPath),
  );
  const attemptKey = a.str("attempt");
  let eventId: string | null = null;
  if (attemptKey !== undefined) {
    const actor = yield* a.actor("coordinator");
    eventId = yield* recordLint(cli, attemptKey, briefLintNote(result, workerPath), actor);
  }
  const recorded = eventId === null ? "" : `\nrecorded ${BRIEF_LINT_EVENT} on ${attemptKey}`;
  yield* cli.emit(
    {
      source: sourcePath,
      worker: workerPath,
      attempt: attemptKey ?? null,
      event_id: eventId,
      checked: result.checked,
      added: result.added,
    },
    () => briefLintText(result, sourcePath, workerPath) + recorded,
  );
  if (result.added.length > 0) return yield* new ExitStatus({ code: 4 });
  return yield* Effect.void;
});

export const brief = Effect.fn("cli.brief")(function* (argv: string[]) {
  const [sub, ...rest] = argv;
  switch (sub) {
    case "lint":
      return yield* lint(rest);
    default:
      return yield* new UsageError({
        message: `unknown brief command '${sub ?? ""}' (lint)`,
      });
  }
});
