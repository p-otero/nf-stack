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
      ["--override", "with --reason, close despite open children and record the bypass"],
      ["--reason <text>", "recorded with the acceptance"],
      ["--evidence <text>", "recorded on the task"],
    ],
    notes: [
      "A task with dependents — a parent — closes from todo or working once all of them are done; a cancelled child counts as closed once one child is done.",
      "Review checks parent children only; a refusal names the loop when tasks wait on each other; --override --reason accepts anyway and records an override event.",
      "A UI task needs one screenshot per project theme on its accepted attempt; a large UI change also needs the user's approval, a small one does not — see ui.review; a design task is accepted only with a person's approval.",
    ],
  },
  {
    path: "task reject",
    summary: "send a review back to working with a repair note",
    usage: "nf task reject NF-001 --comment <text>",
    flags: [["--comment <text>", "the repair note the task returns to working with"]],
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
    notes: ["nf review decide counts 'cmd:' evidence."],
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
];
