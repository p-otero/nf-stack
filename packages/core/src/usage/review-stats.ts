import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  NO_REVIEW_DECISION,
  NfError,
  REVIEW_GROUP,
  REVIEW_RULE,
  ReviewDecision,
} from "@nf/contracts";
import type {
  ReviewBranchOutcome,
  ReviewDecision as ReviewDecisionValue,
  ReviewStats,
  ReviewStatsRow,
} from "@nf/contracts";
import { TaskStore } from "../persistence/task-store.persistence.ts";
import {
  selectReviewDecisions,
  selectTaskRepairs,
} from "../persistence/usage-queries.persistence.ts";
import type { StrategyScope } from "../persistence/usage-queries.persistence.ts";

const decodeDecision = Schema.decodeUnknownOption(Schema.fromJsonString(ReviewDecision));

export interface ReviewStatsOptions {
  projectId?: string | null | undefined;
  allProjects?: boolean | undefined;
}

const RULE_ORDER: readonly string[] = Object.values(REVIEW_RULE);

/** Rules keep the gate's order; unknown ones follow alphabetically, `no_decision` last. */
function ruleRank(rule: string): number {
  if (rule === NO_REVIEW_DECISION) return RULE_ORDER.length + 1;
  const index = RULE_ORDER.indexOf(rule);
  return index === -1 ? RULE_ORDER.length : index;
}

interface BranchTally {
  tasks: number;
  repairs: number;
  n: number;
  first_pass: number;
}

interface RuleTally {
  decisions: number;
  reviewed: BranchTally;
  skipped: BranchTally;
}

const emptyBranch = (): BranchTally => ({ tasks: 0, repairs: 0, n: 0, first_pass: 0 });

const emptyRule = (): RuleTally => ({
  decisions: 0,
  reviewed: emptyBranch(),
  skipped: emptyBranch(),
});

function branchOutcome(branch: BranchTally): ReviewBranchOutcome {
  return {
    repairs: branch.repairs,
    n: branch.n,
    first_pass: branch.first_pass,
    first_pass_rate: branch.n === 0 ? null : branch.first_pass / branch.n,
  };
}

const decisionOf = (note: string | null): ReviewDecisionValue | null => {
  if (note === null) return null;
  const decoded = decodeDecision(note);
  return Option.isSome(decoded) ? decoded.value : null;
};

/**
 * Compare the review gate's rules: the tasks each one decided, how often it ran or skipped the
 * review, and what the tasks' repair attempts and accepted first-pass verdicts say about it. Only
 * a task's latest `review_decision` event counts, so re-deciding a task moves it between rules;
 * tasks never decided form the `no_decision` row and stay out of both branches.
 */
export const reviewStats = Effect.fn("UsageStats.reviewStats")(function* (
  opts: ReviewStatsOptions,
) {
  const store = yield* TaskStore;
  const allProjects = opts.allProjects === true;
  let scope: StrategyScope;
  let project: { id: string; name: string } | null = null;
  if (allProjects) {
    scope = { kind: "all" };
  } else {
    if (!opts.projectId) {
      return yield* new NfError({
        code: "no_project",
        message: "stats need a project or --all-projects",
      });
    }
    const p = yield* store.getProject(opts.projectId);
    scope = { kind: "project", projectId: p.id };
    project = { id: p.id, name: p.name };
  }
  const repairs = new Map(
    (yield* selectTaskRepairs(scope)).map((row) => [row.task_id, row.repairs]),
  );
  const groups = new Map<string, RuleTally>();
  for (const row of yield* selectReviewDecisions(scope)) {
    const decision = decisionOf(row.note);
    const rule = decision?.rule ?? NO_REVIEW_DECISION;
    const tally = groups.get(rule) ?? emptyRule();
    groups.set(rule, tally);
    tally.decisions += 1;
    if (decision === null) continue;
    const branch = decision.review ? tally.reviewed : tally.skipped;
    branch.tasks += 1;
    branch.repairs += repairs.get(row.task_id) ?? 0;
    if (row.accepted_first_pass === null) continue;
    branch.n += 1;
    branch.first_pass += row.accepted_first_pass;
  }
  const rows: ReviewStatsRow[] = [...groups.entries()]
    .map(([rule, tally]) => ({
      rule,
      decisions: tally.decisions,
      reviewed: tally.reviewed.tasks,
      skipped: tally.skipped.tasks,
      reviewed_outcome: branchOutcome(tally.reviewed),
      skipped_outcome: branchOutcome(tally.skipped),
    }))
    .toSorted((a, b) => ruleRank(a.rule) - ruleRank(b.rule) || a.rule.localeCompare(b.rule));
  const stats: ReviewStats = { by: REVIEW_GROUP, all_projects: allProjects, project, rows };
  return stats;
});
