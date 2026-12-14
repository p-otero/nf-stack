import { ATTEMPT_HELP } from "./help/attempt.ts";
import { ATTEMPT_REPORT_HELP } from "./help/attempt-report.ts";
import { renderAll, renderIndex, renderPage } from "./help/model.ts";
import type { HelpEntry } from "./help/model.ts";
import { OPS_HELP } from "./help/ops.ts";
import { POLICY_HELP } from "./help/policy.ts";
import { PROJECT_HELP } from "./help/project.ts";
import { ROUTE_HELP } from "./help/route.ts";
import { SYSTEM_HELP } from "./help/system.ts";
import { TASK_HELP } from "./help/task.ts";
import { TASK_REVIEW_HELP } from "./help/task-review.ts";

export const HELP_ENTRIES: readonly HelpEntry[] = [
  ...PROJECT_HELP,
  ...TASK_HELP,
  ...TASK_REVIEW_HELP,
  ...ATTEMPT_HELP,
  ...ATTEMPT_REPORT_HELP,
  ...OPS_HELP,
  ...POLICY_HELP,
  ...ROUTE_HELP,
  ...SYSTEM_HELP,
];

const byPath = new Map(HELP_ENTRIES.map((entry) => [entry.path, entry]));

/**
 * Command paths `nf help` documents. The skills test checks every `nf <command> [subcommand]`
 * mention against this list, and this list against HELP, so a skill cannot cite a command the CLI
 * does not ship.
 */
export const HELP_COMMANDS: readonly string[] = HELP_ENTRIES.map((entry) => entry.path);

const topLevel = HELP_ENTRIES.filter((entry) => !entry.path.includes(" "));

export const helpIndex = (): string => renderIndex(topLevel);

/** The whole manual, printed by `nf help --all`. */
export const HELP: string = [helpIndex(), "", renderAll(HELP_ENTRIES)].join("\n");

const childrenOf = (entry: HelpEntry): readonly HelpEntry[] =>
  HELP_ENTRIES.filter(
    (candidate) => candidate.path.split(" ").slice(0, -1).join(" ") === entry.path,
  );

export const helpAll = (): string => HELP;

/** The page for the longest documented prefix of `words`, e.g. `["task", "set", "NF-001"]`. */
export const helpText = (words: readonly string[]): string | undefined => {
  const entry = byPath.get(words.slice(0, 2).join(" ")) ?? byPath.get(words[0] ?? "");
  return entry === undefined ? undefined : renderPage({ entry, children: childrenOf(entry) });
};
