import { readFileSync } from "node:fs";
import * as Effect from "effect/Effect";
import { DEFAULT_PROJECT_CONFIG, loadProjectConfig, reportAttempt, t3StatePath } from "@nf/core";
import type { EvidenceProposal } from "@nf/core";
import { UsageError, parse } from "../args.ts";
import { Cli } from "../context.ts";

const PROPOSAL = /^\s*#?(\d+)\s*=\s*(\S[\s\S]*?)\s*$/;

/** `--check "1=cmd: bun test"`: one proposal per acceptance item. */
const proposalsOf = Effect.fn("cli.attempt.proposals")(function* (values: readonly string[]) {
  const proposals: EvidenceProposal[] = [];
  for (const value of values) {
    const [, item, evidence] = PROPOSAL.exec(value) ?? [];
    if (item === undefined || evidence === undefined)
      return yield* new UsageError({
        message: `--check needs <item>=<evidence>, such as "1=cmd: bun test", not '${value}'`,
      });
    const position = Number(item);
    if (proposals.some((proposal) => proposal.item === position))
      return yield* new UsageError({
        message: `--check names item ${item} twice; put all its evidence in one`,
      });
    proposals.push({ item: position, evidence });
  }
  return proposals;
});

/**
 * Worker-facing: append-only evidence for exactly one attempt, with where its work is and the evidence
 * it proposes. It never changes the task, its acceptance or how the attempt ended.
 */
export const report = Effect.fn("cli.attempt.report")(function* (argv: string[]) {
  const cli = yield* Cli;
  const a = yield* parse(argv, {
    kind: { type: "string" },
    file: { type: "string" },
    check: { type: "string", multiple: true },
  });
  const key = yield* a.pos(0, "attempt");
  const kind = yield* a.need("kind");
  const proposals = yield* proposalsOf(a.strs("check"));
  const file = a.str("file");
  let body: string;
  if (file !== undefined) {
    body = yield* Effect.try({
      try: () => readFileSync(file, "utf8"),
      catch: () => new UsageError({ message: `cannot read --file ${file}` }),
    });
  } else {
    const stdin = yield* Effect.promise(() => cli.io.readStdin());
    if (stdin === null) {
      return yield* new UsageError({ message: "no report body: pipe it on stdin or pass --file" });
    }
    body = stdin;
  }
  const project = yield* cli.project;
  const config = yield* loadProjectConfig(cli.home, project.prefix).pipe(
    Effect.orElseSucceed(() => DEFAULT_PROJECT_CONFIG),
  );
  const { report: r, notes } = yield* cli.withStore(
    reportAttempt(project.id, key, {
      kind,
      body,
      cwd: cli.cwd,
      t3State: t3StatePath(cli.env),
      defaultBranch: config.defaultBranch,
      proposals,
      actor: yield* a.actor("worker"),
    }),
  );
  for (const note of notes) cli.io.err(`note: ${note}\n`);
  return yield* cli.emit(r, () => `reported ${r.kind} for ${r.attempt_key}`);
});
