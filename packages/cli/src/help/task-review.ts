import { PASS_ALL } from "@nf/core";
import type { HelpEntry } from "./model.ts";
import { ACCEPTANCE_RESULT_VALUES, DEPENDENCY_KIND_VALUES } from "./values.ts";

export const TASK_REVIEW_HELP: readonly HelpEntry[] = [
  {
    path: "task approve",
    summary: "approve a proposed task and move it to todo",
    usage: "nf task approve NF-001 [--reason <text>] [--evidence <text>]",
    flags: [
      ["--reason <text>", "recorded with the approval"],
      ["--evidence <text>", "recorded on the task"],
    ],
    notes: ["The actor defaults to the user."],
  },
  {
    path: "task accept",
    summary: "close a task once its acceptance passed",
    usage: "nf task accept NF-001 [--approved-by-user] [--override --reason <text>]",
    flags: [
      ["--approved-by-user", "the user approved the UI change or design this task delivers"],
      [
        "--override",
        "with --reason, close despite open children or a review that asked for changes, and record the bypass",
      ],
      ["--reason <text>", "recorded with the acceptance"],
      ["--evidence <text>", "recorded on the task"],
    ],
    notes: [
      "A task with dependents — a parent — closes from todo or working once all of them are done; a cancelled child counts as closed once one child is done.",
      "A review that ended with --verdict changes refuses the close until a later implementation or integration succeeds, a later review accepts that commit or the current head, or --override --reason records the bypass.",
      "Review checks parent children only; a refusal names the loop when tasks wait on each other; --override --reason accepts anyway and records an override event.",
      "A UI task needs one screenshot per project theme on its accepted attempt; a large UI change also needs the user's approval, a small one does not — see ui.review; a design task is accepted only with a person's approval.",
    ],
  },
  {
    path: "task reject",
    summary: "send a review back to working with a repair note",
    usage: "nf task reject NF-001 --comment <text>",
    flags: [["--comment <text>", "the repair note the task returns to working with"]],
    notes: [
      "Only a task in review can be rejected. The note is cleared when the repair reaches review.",
    ],
  },
  {
    path: "task intervene",
    summary: "count a user correction on a task",
    usage: "nf task intervene NF-001 --note <text>",
    flags: [["--note <text>", "what the user corrected or decided"]],
  },
  {
    path: "task check",
    summary: "record the result of one acceptance item",
    usage: "nf task check NF-001 --item <n> --result pass|fail|unverified [--evidence <text>]",
    flags: [
      ["--item <n>", "the acceptance item's number, from nf task show"],
      ["--result <result>", ACCEPTANCE_RESULT_VALUES],
      ["--evidence <text>", "start it with 'cmd: <command>' when a command verifies the item"],
    ],
    notes: [
      "The result records the attempt it was checked on, its last commit and the time. An implementation or repair that starts later makes it stale until the item is checked again.",
      "nf review decide counts 'cmd:' evidence.",
    ],
  },
  {
    path: "task depend",
    summary: "add a dependency or change the kind of an existing one",
    usage: "nf task depend NF-001 --on NF-002 [--kind needs|parent] [--parent]",
    flags: [
      ["--on <key>", "the task this one depends on"],
      ["--kind <kind>", DEPENDENCY_KIND_VALUES],
      ["--parent", "same as --kind parent"],
    ],
    notes: [
      "Recorded as a task event. Without --kind or --parent a new edge is needs and an existing one keeps its kind.",
      "An edge that leaves tasks waiting on each other is refused naming them (a parent waits on its children).",
    ],
  },
  {
    path: "task deliver",
    summary: "hand a task's work over to review in one transaction",
    usage: "nf task deliver NF-001 [--pr <number|url>] [--pass <1,2|all>] [--attempt NF-001-A1]",
    flags: [
      ["--pr <number|url>", "the pull request to record; a number needs a GitHub origin remote"],
      [
        "--pass <1,2|all>",
        `acceptance items to confirm with the evidence its reports proposed; ${PASS_ALL} is every unverified or stale one`,
      ],
      [
        "--attempt <attempt>",
        "the attempt to deliver (default: the live implementation attempt, else the latest succeeded one)",
      ],
    ],
    notes: [
      "Finishes the live implementation attempt succeeded (or takes the latest succeeded one), records its pull request, marks the --pass items with the evidence its reports proposed and moves the task to review, then decides like 'nf review decide' and prints the next command.",
      "An item without proposed evidence refuses the call and changes nothing; unverified and stale items are listed and keep the task in working; when the decision cannot be computed the delivery stands and the 'nf review decide' to run is printed.",
    ],
  },
];
