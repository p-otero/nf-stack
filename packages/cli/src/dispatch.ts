import { attempt, ATTEMPT_COMMANDS } from "./commands/attempt.ts";
import { board } from "./commands/board.ts";
import { brief, BRIEF_COMMANDS } from "./commands/brief.ts";
import { clean } from "./commands/clean.ts";
import { coordinator, COORDINATOR_COMMANDS } from "./commands/coordinator.ts";
import { backup, importCmd, skills, SKILLS_COMMANDS } from "./commands/ops.ts";
import { policy, POLICY_COMMANDS } from "./commands/policy.ts";
import { init, projectCommand, PROJECT_COMMANDS, status } from "./commands/project.ts";
import { question, QUESTION_COMMANDS } from "./commands/question.ts";
import { review, REVIEW_COMMANDS } from "./commands/review.ts";
import { route, ROUTE_COMMANDS } from "./commands/route.ts";
import { serve } from "./commands/serve.ts";
import { SERVE_COMMANDS } from "./commands/serve-background.ts";
import { setup } from "./commands/setup.ts";
import { stats } from "./commands/stats.ts";
import { sync } from "./commands/sync.ts";
import { t3, T3_COMMANDS } from "./commands/t3.ts";
import { task, TASK_COMMANDS } from "./commands/task.ts";
import type { Runner } from "./context.ts";

export interface DispatchedCommand {
  readonly run: Runner;
  readonly subcommands?: Record<string, Runner>;
}

export const COMMANDS: Record<string, DispatchedCommand> = {
  init: { run: init },
  project: { run: projectCommand, subcommands: PROJECT_COMMANDS },
  coordinator: { run: coordinator, subcommands: COORDINATOR_COMMANDS },
  question: { run: question, subcommands: QUESTION_COMMANDS },
  status: { run: status },
  task: { run: task, subcommands: TASK_COMMANDS },
  attempt: { run: attempt, subcommands: ATTEMPT_COMMANDS },
  brief: { run: brief, subcommands: BRIEF_COMMANDS },
  import: { run: importCmd },
  sync: { run: sync },
  stats: { run: stats },
  board: { run: board },
  serve: { run: serve, subcommands: SERVE_COMMANDS },
  t3: { run: t3, subcommands: T3_COMMANDS },
  policy: { run: policy, subcommands: POLICY_COMMANDS },
  review: { run: review, subcommands: REVIEW_COMMANDS },
  route: { run: route, subcommands: ROUTE_COMMANDS },
  backup: { run: backup },
  clean: { run: clean },
  skills: { run: skills, subcommands: SKILLS_COMMANDS },
  setup: { run: setup },
};

export const dispatchedPaths = (): readonly string[] =>
  Object.entries(COMMANDS).flatMap(([name, entry]) =>
    [name].concat(Object.keys(entry.subcommands ?? {}).map((sub) => `${name} ${sub}`)),
  );
