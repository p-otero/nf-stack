import type { HelpEntry } from "./model.ts";
import { ATTACHMENT_KIND_VALUES, ATTACHMENT_THEME_VALUES, REPORT_KIND_VALUES } from "./values.ts";

export const ATTEMPT_REPORT_HELP: readonly HelpEntry[] = [
  {
    path: "attempt report",
    summary: "append a worker's checkpoint or result to an attempt",
    usage: `nf attempt report NF-001-A1 --kind ${REPORT_KIND_VALUES} [--file <path>] [--check "<item>=<evidence>"]`,
    flags: [
      ["--kind <kind>", REPORT_KIND_VALUES],
      ["--file <path>", "read the body from this file instead of stdin"],
      [
        "--check <item>=<evidence>",
        'propose evidence for an acceptance item, such as "1=cmd: bun test"; repeatable, and it never changes the item\'s result',
      ],
    ],
    notes: [
      "The body is read from stdin (or --file). Workers use the report for checkpoints and their final result; it never changes the task, its acceptance or how the attempt ended.",
      "From a checkout of the project it also records a writing attempt's worktree, branch (never an integration's) and commits since its base; explicit values win. From a checkout that may not hold all its work it records nothing, and stderr notes why.",
    ],
  },
  {
    path: "attempt reconcile",
    summary: "judge live attempts from T3's state",
    usage: "nf attempt reconcile [--apply] [--stall-minutes <n>]",
    flags: [
      ["--apply", "record the verdicts instead of only printing them"],
      [
        "--stall-minutes <n>",
        "how long a run may be silent before it counts as stalled (default 20)",
      ],
    ],
    notes: [
      "Verdicts: running, stalled, waiting_input, finished_ok, finished_failed, missing or stale_dispatch (live with no thread after recovery.dispatch_timeout_minutes, default 15).",
      "Read-only unless --apply. --apply records a missing thread as unknown and a finished failure as failed, and finishes a stale dispatch failed with failure_class dispatch_lost, which releases its integration lock and limit slots. It never records finished_ok and never changes the task. It also binds an attempt with no thread to the delegated thread T3 created for it, and activates a dispatch whose thread is still running.",
    ],
  },
  {
    path: "attempt show",
    summary: "one attempt with its failures, commits and pull request",
    usage: "nf attempt show NF-001-A1 [--reports] [--attachments]",
    flags: [
      ["--reports", "print the worker reports"],
      ["--attachments", "print the recorded screenshots and files"],
    ],
    notes: ["--json always includes the reports; --attachments adds the attachment records."],
  },
  {
    path: "attempt attach",
    summary: "record a screenshot, recording or file on an attempt",
    usage: "nf attempt attach NF-001-A1 --file <path> [options]",
    flags: [
      ["--file <path>", "the file to copy into $NF_HOME/artifacts"],
      ["--kind <kind>", `${ATTACHMENT_KIND_VALUES} (default: file)`],
      ["--theme <theme>", `${ATTACHMENT_THEME_VALUES}; a screenshot needs one`],
      ["--name <screen>", "the screen the file shows"],
    ],
    notes: [
      "UI evidence is one screenshot per project theme; --theme must be declared in $NF_HOME/projects/<prefix>.yaml.",
    ],
  },
  {
    path: "attempt detach",
    summary: "remove an attachment from an attempt and the board",
    usage: "nf attempt detach NF-001-A1 <attachment id|name> [--delete-file]",
    flags: [["--delete-file", "also delete the file in $NF_HOME/artifacts"]],
    notes: ["A name removes every theme of that screen; the file stays unless --delete-file."],
  },
];
