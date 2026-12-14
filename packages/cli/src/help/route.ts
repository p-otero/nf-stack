import type { HelpEntry } from "./model.ts";
import { ROUTE_BLOCK_REASON_VALUES, ROUTE_PROBE_RESULT_VALUES } from "./values.ts";

export const ROUTE_HELP: readonly HelpEntry[] = [
  {
    path: "route",
    summary: "blocked provider routes, their probes and their reset",
    usage: "nf route <subcommand> [options]",
  },
  {
    path: "route block",
    summary: "stop routing to a provider route",
    usage: "nf route block --provider <provider> --model <model> --reason <reason> [options]",
    flags: [
      ["--provider <provider>", "route provider"],
      ["--model <model>", "route model"],
      ["--reason <reason>", ROUTE_BLOCK_REASON_VALUES],
      ["--reset-at <iso>", "when the route may be used again"],
      ["--evidence <text>", "what showed the block"],
    ],
    notes: [
      "Stops routing until the reset (or until unblocked). A manual block wins over an automatic one, and a quota block becomes probeable after recovery.quota_probe_minutes (default 45).",
    ],
  },
  {
    path: "route probe-result",
    summary: "record a probe of a quota-blocked route",
    usage: `nf route probe-result --provider <provider> --model <model> ${ROUTE_PROBE_RESULT_VALUES} [--note <text>]`,
    flags: [
      ["--provider <provider>", "route provider"],
      ["--model <model>", "route model"],
      ["--note <text>", "what the probe showed"],
    ],
    notes: [
      "Recorded without starting an attempt: ok unblocks the route, fail opens the next window.",
    ],
  },
  {
    path: "route unblock",
    summary: "clear a route block",
    usage: "nf route unblock (--provider <provider> --model <model> | --all)",
    flags: [
      ["--provider <provider>", "route provider"],
      ["--model <model>", "route model"],
      ["--all", "clear every block"],
    ],
    notes: ["Pass --provider with --model, or --all, never both."],
  },
  {
    path: "route list",
    summary: "the active route blocks",
    usage: "nf route list",
    notes: [
      "Each block shows its source, whether its probe is due and the attempt of an automatic one.",
    ],
  },
];
