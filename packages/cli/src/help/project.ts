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
    path: "status",
    summary: "counts, live attempts, ready tasks and the files this nf reads",
    usage: "nf status",
    notes: [
      "Counts, live attempts with their liveness (stale_dispatch: no thread after recovery.dispatch_timeout_minutes), ready tasks, proposals, and the NF_HOME and policy file this nf reads.",
    ],
  },
];
