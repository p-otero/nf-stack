import * as Schema from "effect/Schema";
import { ContextMode } from "./attempt.ts";
import { PolicyPrices } from "./prices.ts";
import { AnalysisMode, Strategy, TaskKind } from "./task.ts";

/** The only policy file layout nf understands; a different version is a validation error. */
export const POLICY_VERSION = 1;

/** Label of this machine's catalog; other labels are linked environments. */
export const LOCAL_ENVIRONMENT = "local";

export const OPTION_SCALAR = Schema.Union([Schema.String, Schema.Boolean, Schema.Finite]);
export type OptionScalar = typeof OPTION_SCALAR.Type;

/** Provider-native option values, e.g. `{ thinking: "max" }` for Pi. */
export const PolicyOptions = Schema.Record(Schema.String, OPTION_SCALAR);
export type PolicyOptions = typeof PolicyOptions.Type;

/** One route of a profile, tried in order. `max_options` caps an effort escalation. */
export const PolicyCandidate = Schema.Struct({
  provider: Schema.String,
  model: Schema.String,
  options: Schema.optional(PolicyOptions),
  max_options: Schema.optional(PolicyOptions),
  /** `nf policy apply` keeps a pinned candidate exactly where it is. */
  pinned: Schema.optional(Schema.Boolean),
});
export type PolicyCandidate = typeof PolicyCandidate.Type;

export const PolicyContextTransfer = Schema.Struct({
  default: ContextMode,
  never_reuse_for: Schema.Array(Schema.String),
});
export type PolicyContextTransfer = typeof PolicyContextTransfer.Type;

export const PolicyRecovery = Schema.Struct({
  pi_usage_limit_with_reset: Schema.String,
  max_repair_cycles: Schema.Int,
  reasoning_escalations: Schema.Int,
  /** How long a quota failure with no readable reset blocks its route. */
  quota_block_minutes: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
  /** How long a quota block waits before NF may probe it for an early recovery. */
  quota_probe_minutes: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
  /** How long a live attempt may wait for its T3 thread before its dispatch counts as lost. */
  dispatch_timeout_minutes: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
});
export type PolicyRecovery = typeof PolicyRecovery.Type;

/** What `review_gate` does when no `always_when` or `never_when` rule matches. */
export const REVIEW_GATE_DEFAULT = {
  ALWAYS: "always",
  NEVER: "never",
  SAMPLE: "sample",
} as const;
export type ReviewGateDefault = (typeof REVIEW_GATE_DEFAULT)[keyof typeof REVIEW_GATE_DEFAULT];
export const REVIEW_GATE_DEFAULTS: readonly ReviewGateDefault[] =
  Object.values(REVIEW_GATE_DEFAULT);
export const ReviewGateDefault = Schema.Literals(Object.values(REVIEW_GATE_DEFAULT));

/** `always_when.lockfile_changed`: an existing lockfile changed, or its creation counts too. */
export const LOCKFILE_CHANGED = {
  EXISTING: true,
  CREATED_TOO: "created_too",
} as const;
export type LockfileChanged = (typeof LOCKFILE_CHANGED)[keyof typeof LOCKFILE_CHANGED];
export const LockfileChanged = Schema.Union([
  Schema.Boolean,
  Schema.Literal(LOCKFILE_CHANGED.CREATED_TOO),
]);

/** `always_when.manifest_changed`: any package.json change, or only one beyond registry installs. */
export const MANIFEST_CHANGED = {
  ANY: "any",
  NON_REGISTRY: "non_registry",
} as const;
export type ManifestChanged = (typeof MANIFEST_CHANGED)[keyof typeof MANIFEST_CHANGED];
export const ManifestChanged = Schema.Literals(Object.values(MANIFEST_CHANGED));

/** The rule a review decision names, in the order `nf review decide` applies them. */
export const REVIEW_RULE = {
  ALWAYS_KINDS: "always_when.kinds",
  ALWAYS_STRATEGY: "always_when.strategy",
  ALWAYS_PATHS: "always_when.paths",
  ALWAYS_MANIFEST_CHANGED: "always_when.manifest_changed",
  ALWAYS_LOCKFILE_CHANGED: "always_when.lockfile_changed",
  ALWAYS_MODULE_COLLISION: "always_when.module_collision",
  ALWAYS_DIFF_LINES_OVER: "always_when.diff_lines_over",
  ALWAYS_UNVERIFIED_ACCEPTANCE: "always_when.unverified_acceptance",
  NEVER_DIFF_LINES_UNDER: "never_when.diff_lines_under",
  NEVER_ALL_ACCEPTANCE_BY_COMMAND: "never_when.all_acceptance_by_command",
  DEFAULT: "default",
} as const;
export type ReviewRule = (typeof REVIEW_RULE)[keyof typeof REVIEW_RULE];

/** Conditions that always need an independent review before integration. */
export const ReviewGateAlwaysWhen = Schema.Struct({
  kinds: Schema.optional(Schema.Array(TaskKind)),
  strategy: Schema.optional(Schema.Array(Strategy)),
  /** Globs matched against every changed path. */
  paths: Schema.optional(Schema.Array(Schema.String)),
  /** `any`: every package.json change; `non_registry`: only one beyond registry-only installs. */
  manifest_changed: Schema.optional(ManifestChanged),
  /** `true`: a lockfile that existed at the base changed; `created_too`: its creation counts too. */
  lockfile_changed: Schema.optional(LockfileChanged),
  /** One module specifier resolving to more than one file at head. */
  module_collision: Schema.optional(Schema.Boolean),
  diff_lines_over: Schema.optional(Schema.Int),
  unverified_acceptance: Schema.optional(Schema.Boolean),
});
export type ReviewGateAlwaysWhen = typeof ReviewGateAlwaysWhen.Type;

/** Conditions that let a change skip review on their own. */
export const ReviewGateNeverWhen = Schema.Struct({
  diff_lines_under: Schema.optional(Schema.Int),
  all_acceptance_by_command: Schema.optional(Schema.Boolean),
});
export type ReviewGateNeverWhen = typeof ReviewGateNeverWhen.Type;

/**
 * The machine policy's review gate: which changes always get a review, which may skip one, and
 * the diff paths and line counts those rules see.
 */
export const ReviewGate = Schema.Struct({
  default: Schema.optional(ReviewGateDefault),
  /** `sample` reviews a task when the stable hash of its key is below this rate. */
  sample_rate: Schema.optional(Schema.Finite),
  /** Extra paths left out of diff counts; lockfiles, build output and generated files always are. */
  ignore_paths: Schema.optional(Schema.Array(Schema.String)),
  always_when: Schema.optional(ReviewGateAlwaysWhen),
  never_when: Schema.optional(ReviewGateNeverWhen),
  /** Paths reported on the decision when touched; they never force a review. */
  note_paths: Schema.optional(Schema.Array(Schema.String)),
});
export type ReviewGate = typeof ReviewGate.Type;

/** Files at head one module specifier resolves to; a bundler and a type check may pick differently. */
export const ModuleCollision = Schema.Struct({
  /** The specifier without its extension, repo-relative, e.g. `src/members` or `src/foo`. */
  module: Schema.String,
  paths: Schema.Array(Schema.String),
});
export type ModuleCollision = typeof ModuleCollision.Type;

/** What `nf review decide` prints and records as a `review_decision` task event. */
export const ReviewDecision = Schema.Struct({
  review: Schema.Boolean,
  rule: Schema.String,
  reason: Schema.String,
  diff_lines: Schema.Int,
  touched_note_paths: Schema.Array(Schema.String),
  /** The diff range the gate counted; absent in decisions recorded before it was reported. */
  base: Schema.optionalKey(Schema.NullOr(Schema.String)),
  head: Schema.optionalKey(Schema.NullOr(Schema.String)),
  module_collisions: Schema.optionalKey(Schema.Array(ModuleCollision)),
});
export type ReviewDecision = typeof ReviewDecision.Type;

/**
 * Rules a profile adds to its candidates: USD per million token caps, the models it may hold
 * even without a price, and whether dispatching to it needs the user's approval.
 */
export const ProfilePolicy = Schema.Struct({
  candidates: Schema.Array(PolicyCandidate),
  max_input_per_m: Schema.optional(Schema.Finite),
  max_output_per_m: Schema.optional(Schema.Finite),
  models: Schema.optional(Schema.Array(Schema.String)),
  requires_approval: Schema.optional(Schema.Boolean),
});
export type ProfilePolicy = typeof ProfilePolicy.Type;

/** A profile as `policy.yaml` may write it: the rule-free candidate list, or both together. */
export const ProfileEntry = Schema.Union([Schema.Array(PolicyCandidate), ProfilePolicy]);
export type ProfileEntry = typeof ProfileEntry.Type;

/** Caps on how many live attempts one project may run; an unset cap never refuses a start. */
export const PolicyLimits = Schema.Struct({
  max_writers: Schema.optional(Schema.Int),
  max_reviews: Schema.optional(Schema.Int),
  /** Live attempts allowed per route, keyed `provider:model`. */
  per_route: Schema.optional(Schema.Record(Schema.String, Schema.Int)),
});
export type PolicyLimits = typeof PolicyLimits.Type;

/** The refusals an attempt start may bypass with `--override`; the override event names one. */
export const ATTEMPT_LIMIT = {
  WRITERS: "max_writers",
  REVIEWS: "max_reviews",
  ROUTE: "per_route",
  BRANCH: "branch",
  INTEGRATION: "integration",
  REVIEW: "review_required",
  DEPENDENCIES: "dependency_not_done",
  ROUTE_UNRESOLVED: "route_unresolved",
} as const;
export type AttemptLimit = (typeof ATTEMPT_LIMIT)[keyof typeof ATTEMPT_LIMIT];

/** `$NF_HOME/policy.yaml` as nf reads it: every profile has its candidates and its rules. */
export const Policy = Schema.Struct({
  version: Schema.Literal(POLICY_VERSION),
  analysis_mode: AnalysisMode,
  profiles: Schema.Record(Schema.String, ProfilePolicy),
  /** Routes to skip without deleting them, as `provider:model`. */
  disabled: Schema.Array(Schema.String),
  /** Manual price overrides, used after the LiteLLM and OpenRouter rates. */
  prices: Schema.optional(PolicyPrices),
  /** Caps on live attempts per project; absent means every start is allowed. */
  limits: Schema.optional(PolicyLimits),
  context_transfer: PolicyContextTransfer,
  recovery: PolicyRecovery,
  /** Absent: every decision is a review, as before the gate existed. */
  review_gate: Schema.optional(ReviewGate),
});
export type Policy = typeof Policy.Type;

/** The file as a user writes it: a profile stays a bare candidate list unless it has rules. */
export const PolicyFile = Schema.Struct({
  version: Schema.Literal(POLICY_VERSION),
  analysis_mode: AnalysisMode,
  profiles: Schema.Record(Schema.String, ProfileEntry),
  disabled: Schema.Array(Schema.String),
  /** Manual price overrides, used after the LiteLLM and OpenRouter rates. */
  prices: Schema.optional(PolicyPrices),
  limits: Schema.optional(PolicyLimits),
  context_transfer: PolicyContextTransfer,
  recovery: PolicyRecovery,
  /** Absent: every decision is a review, as before the gate existed. */
  review_gate: Schema.optional(ReviewGate),
});
export type PolicyFile = typeof PolicyFile.Type;

/** A route is the exact provider instance plus model id, e.g. `pi:openai-codex/gpt-6-luna`. */
export function routeKey(provider: string, model: string): string {
  return `${provider}:${model}`;
}

/** Parse `provider:model`, rejecting anything without both halves. */
export function parseRouteRef(ref: string): { provider: string; model: string } | null {
  const at = ref.indexOf(":");
  if (at <= 0 || at === ref.length - 1) return null;
  return { provider: ref.slice(0, at), model: ref.slice(at + 1) };
}

/** An option of a catalog model, with every value the provider accepts for it. */
export const CatalogOption = Schema.Struct({
  id: Schema.String,
  values: Schema.Array(OPTION_SCALAR),
  default: Schema.optional(OPTION_SCALAR),
});
export type CatalogOption = typeof CatalogOption.Type;

export const CatalogModel = Schema.Struct({
  id: Schema.String,
  label: Schema.NullOr(Schema.String),
  options: Schema.Array(CatalogOption),
});
export type CatalogModel = typeof CatalogModel.Type;

export const CatalogProvider = Schema.Struct({
  provider_instance_id: Schema.String,
  display_name: Schema.NullOr(Schema.String),
  /** Whether T3 accepts this provider instance as the parent of a delegated child. */
  can_run_child_task: Schema.Boolean,
  /** Whether T3 reports the instance as disabled (constraint "Provider instance is disabled."). */
  disabled: Schema.Boolean,
  constraints: Schema.Array(Schema.String),
  models: Schema.Array(CatalogModel),
});
export type CatalogProvider = typeof CatalogProvider.Type;

/** The merged, validated capabilities of one environment, as cached in the store. */
export const Catalog = Schema.Struct({
  environment_id: Schema.String,
  checked_at: Schema.String,
  providers: Schema.Array(CatalogProvider),
});
export type Catalog = typeof Catalog.Type;

export const ROUTE_BLOCK_REASON = {
  QUOTA: "quota",
  AUTH: "auth",
  AVAILABILITY: "availability",
  OTHER: "other",
} as const;
export type RouteBlockReason = (typeof ROUTE_BLOCK_REASON)[keyof typeof ROUTE_BLOCK_REASON];
export const ROUTE_BLOCK_REASONS: readonly RouteBlockReason[] = Object.values(ROUTE_BLOCK_REASON);
export const RouteBlockReason = Schema.Literals(Object.values(ROUTE_BLOCK_REASON));

export const ROUTE_BLOCK_SOURCE = {
  MANUAL: "manual",
  AUTO: "auto",
} as const;
export type RouteBlockSource = (typeof ROUTE_BLOCK_SOURCE)[keyof typeof ROUTE_BLOCK_SOURCE];
export const ROUTE_BLOCK_SOURCES: readonly RouteBlockSource[] = Object.values(ROUTE_BLOCK_SOURCE);
export const RouteBlockSource = Schema.Literals(Object.values(ROUTE_BLOCK_SOURCE));

/** One blocking period; `ends_at` absent means it stays blocked until `nf route unblock`. */
export const RouteBlock = Schema.Struct({
  provider_instance_id: Schema.String,
  model: Schema.String,
  reason: RouteBlockReason,
  source: RouteBlockSource,
  /** The attempt that caused an automatic block; null for a manual one. */
  attempt: Schema.NullOr(Schema.String),
  reset_at: Schema.NullOr(Schema.String),
  /** When the block stops applying: the provider reset, or the unblock time. */
  ends_at: Schema.NullOr(Schema.String),
  /** When a quota block's next probe opens; a block with another reason has none. */
  probe_after: Schema.NullOr(Schema.String),
  evidence: Schema.NullOr(Schema.String),
  blocked_at: Schema.String,
});
export type RouteBlock = typeof RouteBlock.Type;

/** What a probe of a blocked route found out. */
export const ROUTE_PROBE_RESULT = {
  OK: "ok",
  FAIL: "fail",
} as const;
export type RouteProbeResult = (typeof ROUTE_PROBE_RESULT)[keyof typeof ROUTE_PROBE_RESULT];
export const ROUTE_PROBE_RESULTS: readonly RouteProbeResult[] = Object.values(ROUTE_PROBE_RESULT);
export const RouteProbeResult = Schema.Literals(Object.values(ROUTE_PROBE_RESULT));

/** One probe of a blocked route; it is a route event, never an attempt. */
export const RouteProbe = Schema.Struct({
  provider_instance_id: Schema.String,
  model: Schema.String,
  result: RouteProbeResult,
  note: Schema.NullOr(Schema.String),
  probed_at: Schema.String,
});
export type RouteProbe = typeof RouteProbe.Type;
