import type { HelpEntry } from "./model.ts";
import {
  ANALYSIS_MODE_VALUES,
  NEW_TASK_STATUS_VALUES,
  STRATEGY_VALUES,
  TASK_KIND_VALUES,
  TASK_STATUS_VALUES,
} from "./values.ts";

const DECISION_NEEDED =
  "what the task still needs before work resumes: nf task reject writes the user's repair comment here, and nf task next skips a todo task that has one";

export const TASK_HELP: readonly HelpEntry[] = [
  {
    path: "task",
    summary: "tasks, their acceptance and their dependencies",
    usage: "nf task <subcommand> [options]",
  },
  {
    path: "task add",
    summary: "create a task with a title, a goal and acceptance items",
    usage: "nf task add --title <title> --goal <goal> --acceptance <text> [options]",
    flags: [
      ["--title <title>", "one line naming the task"],
      ["--goal <goal>", "the observable outcome"],
      ["--acceptance <text>", "an observable check; repeat for each item"],
      ["--depends-on <key>", "a needs edge: the task waits for that one; repeatable"],
      ["--parent <key>", "link a subtask to its app; never blocks"],
      ["--status <status>", `${NEW_TASK_STATUS_VALUES} (default: todo)`],
      ["--profile <profile>", "routing profile the attempts inherit"],
      ["--analysis-mode <mode>", ANALYSIS_MODE_VALUES],
      ["--strategy <strategy>", STRATEGY_VALUES],
      ["--kind <kind>", `${TASK_KIND_VALUES}; a design task is accepted by a person`],
      ["--ui, --no-ui", "whether the task changes the interface"],
      ["--authorization <text>", "allowed work and exclusions"],
      ["--decision-needed <text>", DECISION_NEEDED],
    ],
  },
  {
    path: "task list",
    summary: "list tasks of this project or of every project",
    usage: "nf task list [--status <status>] [--all-projects] [--full]",
    flags: [
      ["--status <status>", TASK_STATUS_VALUES],
      ["--all-projects", "every project in the store, with its name"],
      ["--full", "--json prints the whole task record instead of the summary"],
    ],
    notes: [
      "--json prints one summary per task: key, title, status, kind, profile, strategy, ui, parents, needs, the acceptance item count and how many pass and are not stale, blocker, decision_needed (null when empty) and updated_at.",
    ],
  },
  {
    path: "task show",
    summary: "one task with its attempts, and its events with --events",
    usage: "nf task show NF-001 [--events]",
    flags: [["--events", "include the task's event history"]],
    notes: [
      "A result checked before the current implementation or repair started shows as stale, with the attempt it was checked on.",
      "--json adds the attempt records, and the event history with --events.",
    ],
  },
  {
    path: "task next",
    summary: "print the next ready task",
    usage: "nf task next",
  },
  {
    path: "task set",
    summary: "change a task's status, brief or fields",
    usage: "nf task set NF-001 [options]",
    flags: [
      ["--status <status>", TASK_STATUS_VALUES],
      ["--reason <text>", "recorded with the change"],
      ["--override", "with --reason, record a bypass of a refusal"],
      ["--reopen", "move a done or cancelled task back to todo"],
      ["--blocker <json>", "describe the blocker; an empty value clears it"],
      ["--decision-needed <text>", DECISION_NEEDED],
      ["--evidence <text>", "exact checks and their results"],
      ["--superseded-by <key>", "the task that replaces this one; an empty value clears it"],
      ["--title <title>", "a new title"],
      ["--goal <goal>", "a new goal"],
      ["--acceptance <text>", "replace the acceptance list; repeat for each item"],
      ["--add-acceptance <text>", "append an acceptance item; repeatable"],
      ["--remove-acceptance <n>", "drop acceptance item n; repeatable"],
      ["--profile <profile>", "routing profile"],
      ["--analysis-mode <mode>", ANALYSIS_MODE_VALUES],
      ["--strategy <strategy>", STRATEGY_VALUES],
      ["--kind <kind>", TASK_KIND_VALUES],
      ["--ui, --no-ui", "whether the task changes the interface"],
      ["--authorization <text>", "allowed work and exclusions"],
    ],
    notes: [
      "A new or rewritten acceptance item returns to unverified; an unchanged one keeps its result.",
      "Changing the title, goal or acceptance of a done or cancelled task needs --reopen in the same call, which moves it back to todo; other fields do not.",
      "Review needs every acceptance item checked (pass or fail) on the current work, else it names the unverified or stale ones; --override --reason records the bypass.",
      "--status done runs the accept checks (children, reviews, design, UI evidence): a design task, and a ui change the user must approve, close with 'nf task accept --approved-by-user'; --override --reason bypasses open children or a review that asked for changes and records it.",
      "--kind or --ui/--no-ui in the same call does not skip those checks, and neither does dropping an acceptance item that does not pass, so change it in a separate call.",
    ],
  },
];
