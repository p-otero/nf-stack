import type { HelpEntry } from "./model.ts";
import { STATS_GROUP_VALUES, SYNC_SOURCE_VALUES } from "./values.ts";

export const OPS_HELP: readonly HelpEntry[] = [
  {
    path: "brief",
    summary: "worker brief checks",
    usage: "nf brief <subcommand> [options]",
  },
  {
    path: "brief lint",
    summary: "list prohibitions the worker brief added",
    usage: "nf brief lint --source <definer brief file> <worker brief file> [--attempt NF-001-A1]",
    flags: [
      ["--source <path>", "the definer's brief"],
      ["--attempt <attempt>", "record the lint on this attempt's task"],
    ],
    notes: [
      "Lists the prohibition lines (never, do not, must not, forbidden...) the worker brief added and the definer's brief does not quote; exits 4 when it finds any, and --attempt records a brief_lint event on that attempt's task.",
    ],
  },
  {
    path: "import",
    summary: "import a .nf/tasks.json store",
    usage: "nf import [path]",
    notes: [
      "Imports .nf/tasks.json (schema v1 or v2), idempotently; the path defaults to .nf/tasks.json in the project root.",
    ],
  },
  {
    path: "sync",
    summary: "ingest per-turn token usage from T3 Code and Pi",
    usage: "nf sync [--source t3|pi|all] [--dry-run] [--coordinator-thread <id>]",
    flags: [
      ["--source <source>", SYNC_SOURCE_VALUES],
      ["--dry-run", "read and report, write nothing"],
      ["--coordinator-thread <id>", "count that thread's turns as coordination; repeatable"],
    ],
    notes: ["Read-only on T3 and Pi."],
  },
  {
    path: "stats",
    summary: "token usage, cost and time per task, model or profile",
    usage: "nf stats [--by <group>] [--profile-breakdown] [--all-projects]",
    flags: [
      ["--by <group>", STATS_GROUP_VALUES],
      ["--profile-breakdown", "with --by coordinator, one sub-row per profile"],
      ["--all-projects", "every project in the store"],
    ],
    notes: [
      "Token usage, API-equivalent cost, wall time (with the part blocked on an unavailable route) and per-attempt cost to acceptance.",
      "--by strategy: tasks, cost to acceptance and first-pass rate; --by context: the same per context transfer; --by coordinator: the same per coordinating model, with its own turns and --profile-breakdown sub-rows; --by review: one row per review_gate rule with its decisions, reviews, skips, repairs and first-pass rate.",
    ],
  },
  {
    path: "stats task",
    summary: "usage and cost of one task to acceptance",
    usage: "nf stats task NF-001",
    spec: "stats",
    notes: [
      "Token usage, API-equivalent cost, wall time and per-attempt cost to acceptance for one task. --by, --profile-breakdown and --all-projects belong to nf stats and are refused here.",
    ],
  },
];
