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

export interface UnknownSubcommand {
  readonly command: string;
  readonly name: string;
  readonly valid: readonly string[];
}

export type HelpResolution =
  { readonly page: string } | { readonly unknownSubcommand: UnknownSubcommand };

const lastName = (entry: HelpEntry): string => entry.path.split(" ").at(-1) ?? entry.path;

/** What `nf help` or `--help` asks for: a page, an unknown subcommand, or no such command. */
export const resolveHelp = (words: readonly string[]): HelpResolution | undefined => {
  const command = byPath.get(words[0] ?? "");
  if (command === undefined) return undefined;
  const next = words[1];
  if (next !== undefined && !next.startsWith("-")) {
    const subcommand = byPath.get(`${command.path} ${next}`);
    if (subcommand !== undefined) {
      return { page: renderPage({ entry: subcommand, children: childrenOf(subcommand) }) };
    }
    const children = childrenOf(command);
    if (children.length > 0) {
      return {
        unknownSubcommand: {
          command: command.path,
          name: next,
          valid: children.map(lastName),
        },
      };
    }
  }
  return { page: renderPage({ entry: command, children: childrenOf(command) }) };
};
