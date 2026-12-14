import type { HelpEntry } from "./model.ts";

export const POLICY_HELP: readonly HelpEntry[] = [
  {
    path: "policy",
    summary: "the machine's routing policy and its model catalog",
    usage: "nf policy <subcommand> [options]",
  },
  {
    path: "policy show",
    summary: "validate and print the machine policy",
    usage: "nf policy show [--profile <profile>]",
    flags: [["--profile <profile>", "print only this profile"]],
    notes: [
      "Validates $NF_HOME/policy.yaml (copying the template there when missing), prints NF_HOME, the policy file and its profiles.",
      "limits {max_writers, max_reviews, per_route {provider:model: n}} cap the live attempts nf attempt start may add.",
    ],
  },
  {
    path: "policy check",
    summary: "cache a T3 model catalog and report missing models",
    usage: "nf policy check [--file <path>] [--env <id>]",
    flags: [
      ["--file <path>", "read the catalog from this file instead of stdin"],
      ["--env <id>", "the routing environment (default local)"],
    ],
    notes: [
      "Merges a T3 orchestrator_capabilities JSON result (stdin or --file) into that environment's cached catalog, and reports policy models that are missing or only cached elsewhere.",
    ],
  },
  {
    path: "policy status",
    summary: "one line on the local catalog's freshness",
    usage: "nf policy status",
    notes: ["Exits 3 when the local catalog is stale or was never checked."],
  },
  {
    path: "policy propose",
    summary: "diff the policy against a model catalog",
    usage: "nf policy propose [--file <path>] [--env <id>] [--reorder] [--init]",
    flags: [
      ["--file <path>", "read the catalog from this file instead of stdin"],
      ["--env <id>", "the routing environment (default local)"],
      ["--reorder", "also reorder candidates the catalog ranks differently"],
      ["--init", "write a missing policy instead of only proposing changes"],
    ],
    notes: [
      "Diffs the policy against a T3 orchestrator_capabilities result, caching the catalog too; writes the proposal to $NF_HOME/policy.proposal.json.",
    ],
  },
  {
    path: "policy apply",
    summary: "write a reviewed proposal to the policy",
    usage: "nf policy apply [--file <proposal.json>]",
    flags: [["--file <path>", "the proposal to apply (default: $NF_HOME/policy.proposal.json)"]],
    notes: [
      "Keeps a timestamped backup, comments and unknown keys, leaves pinned candidates untouched, and refuses a stale proposal.",
    ],
  },
  {
    path: "policy resolve",
    summary: "pick the first eligible model for a profile",
    usage: "nf policy resolve <profile> [--env <id>] [--exclude provider:model] [--approved]",
    flags: [
      ["--env <id>", "the routing environment (default local)"],
      ["--exclude <provider:model>", "skip a candidate; repeatable"],
      ["--approved", "required for a profile that needs the user's approval"],
    ],
    notes: ["Prints the first eligible candidate plus its delegate_task target."],
  },
  {
    path: "review",
    summary: "the policy's review gate",
    usage: "nf review <subcommand> [options]",
  },
  {
    path: "review decide",
    summary: "decide whether a task's change needs an independent review",
    usage: "nf review decide NF-001 [--base <sha>] [--head <sha>]",
    flags: [
      ["--base <sha>", "the commit the diff starts from"],
      ["--head <sha>", "the commit the diff ends at"],
    ],
    notes: [
      "Applies the policy's review_gate to the task, its acceptance evidence and its diff. Base: the latest succeeded implementation or repair attempt's base, inherited from the attempt it continues since the last succeeded integration and walked back over the earlier attempts whose work it contains. Head: that attempt's last recorded commit, its branch tip or its worktree's HEAD, else the branch or worktree of the attempt it continues when the base does not contain it; a recorded commit behind the branch tip or another commit it recorded fails asking for --head.",
      "Prints {review, rule, reason, diff_lines, base, head, module_collisions, touched_note_paths} and records a review_decision task event.",
      "always_when.lockfile_changed fires for a lockfile that existed at the base, created_too for one the change creates, always_when.manifest_changed: any for every package.json change, non_registry only beyond registry-only dependency edits (a package.json git cannot read counts as changed), and always_when.module_collision for a specifier two files answer.",
    ],
  },
];
