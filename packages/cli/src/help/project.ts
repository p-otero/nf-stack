import type { HelpEntry } from "./model.ts";

export const PROJECT_HELP: readonly HelpEntry[] = [
  {
    path: "init",
    summary: "register the current Git repo as a project",
    usage: "nf init [options]",
    flags: [
      ["--name <name>", "project name (default: the directory name)"],
      ["--prefix <prefix>", "prefix of its task keys, derived from the name and unique per store"],
      ["--coordinator-environment-id <id>", "environment of the project's coordinator thread"],
      ["--coordinator-thread-id <id>", "coordinator thread of the project"],
      ["--coordinator-thread-link <link>", "link to that thread"],
    ],
    notes: [
      "Running it again on a registered checkout keeps its name; --prefix re-keys its tasks and attempts, the --coordinator-* options update the project, and a changed origin remote is recorded too.",
    ],
  },
  {
    path: "project",
    summary: "change the project's key prefix",
    usage: "nf project <subcommand> [options]",
  },
  {
    path: "project set",
    summary: "re-key the project's tasks and attempts under a new prefix",
    usage: "nf project set --prefix <prefix>",
    flags: [["--prefix <prefix>", "new prefix; numbers do not change, a duplicate is refused"]],
  },
  {
    path: "coordinator",
    summary: "record a coordinator thread of this project",
    usage: "nf coordinator <subcommand> [options]",
  },
  {
    path: "coordinator register",
    summary: "record one more coordinator thread of this project",
    usage: "nf coordinator register [--thread <id>]",
    flags: [
      ["--thread <id>", "coordinator thread; required when the project records none"],
      ["--project", "the current project (already the default)"],
    ],
    notes: [
      "Idempotent. The thread's own turns count as coordination in stats; task and attempt changes never need a registered coordinator.",
    ],
  },
  {
    path: "question",
    summary: "ask the user through the board's inbox, and close what was asked",
    usage: "nf question <subcommand> [options]",
  },
  {
    path: "question ask",
    summary: "put a question in the board's inbox; its answer wakes only this thread",
    usage:
      "nf question ask --title <text> [--context <text|->] [--option <label[ :: detail]>]... [--recommend <n|label> --why <text>] [--blocks <KEY,...>]",
    flags: [
      ["--title <text>", "the question, as the user reads it"],
      ["--context <text|->", "what the user needs to decide; - reads it from stdin"],
      [
        "--option <label[ :: detail]>",
        "one choice, repeatable; ' :: ' starts what choosing it means",
      ],
      ["--recommend <n|label>", "the recommended option, by number (from 1) or label"],
      ["--why <text>", "why that option is recommended"],
      ["--blocks <KEY,...>", "tasks that wait for the answer; repeatable or comma-separated"],
      ["--thread <id>", "the asking T3 thread (default: $T3CODE_THREAD_ID)"],
      ["--environment-id <id>", "T3 environment of that thread, for its link"],
    ],
    notes: [
      "Every question keeps the thread and the machine it was asked on. The user answers on the `nf serve` board, and one Send gives each asking thread a single message with its answers. That message waits until it is delivered or its thread is gone; it does not expire.",
    ],
  },
  {
    path: "question list",
    summary: "the project's questions, waiting ones by default",
    usage: "nf question list [--state <state>|--all] [--thread <id>] [--search <words>]",
    flags: [
      ["--state <state>", "waiting (default), answered, answered_in_chat or withdrawn"],
      ["--all", "every state; not with --state"],
      ["--thread <id>", "only the questions this thread asked"],
      ["--search <words>", "words in the title, context or answer"],
      ["--all-projects", "every project in the store"],
    ],
  },
  {
    path: "question withdraw",
    summary: "take a waiting question back; nothing is sent",
    usage: "nf question withdraw <question> --reason <text> [--force <reason>]",
    flags: [
      ["--reason <text>", "why it is no longer needed; the board shows it"],
      ["--force <reason>", "close a question another thread asked, and why"],
    ],
    notes: [
      "Inside a T3 thread ($T3CODE_THREAD_ID set), only the thread that asked closes its question without --force.",
    ],
  },
  {
    path: "question answered",
    summary: "record that the user answered a waiting question in the conversation",
    usage:
      "nf question answered <question> [--text <text>] [--option <n|label>] [--force <reason>]",
    flags: [
      ["--text <text>", "the answer, or a note to the option"],
      ["--option <n|label>", "the option the user chose"],
      ["--force <reason>", "close a question another thread asked, and why"],
    ],
    notes: [
      "The first close wins: a question already answered on the board is refused with who closed it, and the board's answer still reaches the thread.",
      "Inside a T3 thread ($T3CODE_THREAD_ID set), only the thread that asked closes its question without --force.",
    ],
  },
  {
    path: "status",
    summary: "counts, live attempts, ready tasks and the files this nf reads",
    usage: "nf status",
    notes: [
      "Counts, live attempts with their liveness (stale_dispatch: no thread after recovery.dispatch_timeout_minutes), ready tasks, proposals, and the NF_HOME and policy file this nf reads.",
    ],
  },
];
