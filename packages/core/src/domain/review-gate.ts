import { createHash } from "node:crypto";
import { REVIEW_GATE_DEFAULT, REVIEW_RULE } from "@nf/contracts";
import type { AcceptanceItem, ReviewGate, ReviewRule, Strategy, TaskKind } from "@nf/contracts";
import { listPaths, matchesPathGlobs } from "./path-globs.ts";

/** The `task_events` kind that records each `nf review decide` outcome. */
export const REVIEW_DECISION_EVENT = "review_decision";

/** A dependency change; `lockfile_changed` reads these though diff counts leave them out. */
export const LOCKFILES: readonly string[] = [
  "package-lock.json",
  "bun.lock",
  "pnpm-lock.yaml",
  "yarn.lock",
];

/** Directories whose content is build output, never a hand-written change to review. */
export const BUILD_OUTPUT_DIRECTORIES: readonly string[] = [
  "dist",
  "build",
  "out",
  ".next",
  "coverage",
];

export interface ReviewGateFacts {
  readonly key: string;
  readonly kind: TaskKind;
  readonly strategy: Strategy | null;
  readonly acceptance: readonly AcceptanceItem[];
  /** Every path the diff changed, including the ones diff counts leave out. */
  readonly changed_paths: readonly string[];
  readonly diff_lines: number;
}

export interface ReviewVerdict {
  readonly review: boolean;
  readonly rule: ReviewRule;
  readonly reason: string;
}

const pathName = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

export function isLockfilePath(path: string): boolean {
  return LOCKFILES.includes(pathName(path));
}

export function isBuildOutputPath(path: string): boolean {
  return path
    .split("/")
    .some((segment) => BUILD_OUTPUT_DIRECTORIES.includes(segment.toLowerCase()));
}

/** An acceptance item is verified by command only when its evidence is one, prefixed `cmd:`. */
export function verifiedByCommand(item: AcceptanceItem): boolean {
  return (item.evidence ?? "").trim().startsWith("cmd:");
}

/** Stable per task key and platform: the first 32 bits of its SHA-256, in `[0, 1)`. */
export function gateSampleBucket(key: string): number {
  const digest = createHash("sha256").update(key.trim().toUpperCase()).digest();
  return digest.readUInt32BE(0) / 0x1_0000_0000;
}

/** Whether a changed path's lines count: lockfiles, build output, generated files and ignores do not. */
export function countsTowardDiff(
  path: string,
  gate: ReviewGate,
  generated: ReadonlySet<string>,
): boolean {
  return (
    !isLockfilePath(path) &&
    !isBuildOutputPath(path) &&
    !generated.has(path) &&
    !matchesPathGlobs(path, gate.ignore_paths ?? [])
  );
}

/** Changed paths the gate reports as touched notes; they never change the decision. */
export function touchedNotePaths(paths: readonly string[], gate: ReviewGate): string[] {
  const notePaths = gate.note_paths ?? [];
  return paths.filter((path) => matchesPathGlobs(path, notePaths));
}

const plural = (count: number, word: string): string =>
  `${String(count)} ${word}${count === 1 ? "" : "s"}`;

function defaultVerdict(gate: ReviewGate, key: string): ReviewVerdict {
  const mode = gate.default ?? REVIEW_GATE_DEFAULT.ALWAYS;
  if (mode === REVIEW_GATE_DEFAULT.NEVER) {
    return { review: false, rule: REVIEW_RULE.DEFAULT, reason: "default never" };
  }
  if (mode === REVIEW_GATE_DEFAULT.SAMPLE) {
    const rate = gate.sample_rate ?? 0;
    const bucket = gateSampleBucket(key);
    const sampled = bucket < rate;
    return {
      review: sampled,
      rule: REVIEW_RULE.DEFAULT,
      reason: sampled
        ? `sampled in (${bucket.toFixed(4)} < ${String(rate)})`
        : `sampled out (${bucket.toFixed(4)} >= ${String(rate)})`,
    };
  }
  return { review: true, rule: REVIEW_RULE.DEFAULT, reason: "default always" };
}

function alwaysVerdict(gate: ReviewGate, facts: ReviewGateFacts): ReviewVerdict | null {
  const always = gate.always_when ?? {};
  if (always.kinds?.includes(facts.kind)) {
    return { review: true, rule: REVIEW_RULE.ALWAYS_KINDS, reason: `kind ${facts.kind}` };
  }
  if (facts.strategy !== null && always.strategy?.includes(facts.strategy)) {
    return {
      review: true,
      rule: REVIEW_RULE.ALWAYS_STRATEGY,
      reason: `strategy ${facts.strategy}`,
    };
  }
  const protectedPaths = facts.changed_paths.filter((path) =>
    matchesPathGlobs(path, always.paths ?? []),
  );
  if (protectedPaths.length > 0) {
    return {
      review: true,
      rule: REVIEW_RULE.ALWAYS_PATHS,
      reason: `changed path ${listPaths(protectedPaths)}`,
    };
  }
  if (always.lockfile_changed === true) {
    const lockfiles = facts.changed_paths.filter(isLockfilePath);
    if (lockfiles.length > 0) {
      return {
        review: true,
        rule: REVIEW_RULE.ALWAYS_LOCKFILE_CHANGED,
        reason: `lockfile changed ${listPaths(lockfiles)}`,
      };
    }
  }
  if (always.diff_lines_over !== undefined && facts.diff_lines > always.diff_lines_over) {
    return {
      review: true,
      rule: REVIEW_RULE.ALWAYS_DIFF_LINES_OVER,
      reason: `${plural(facts.diff_lines, "diff line")} over ${String(always.diff_lines_over)}`,
    };
  }
  if (always.unverified_acceptance === true) {
    const unverified = facts.acceptance.filter((item) => !verifiedByCommand(item)).length;
    if (unverified > 0) {
      return {
        review: true,
        rule: REVIEW_RULE.ALWAYS_UNVERIFIED_ACCEPTANCE,
        reason: `${plural(unverified, "acceptance item")} not verified by command`,
      };
    }
  }
  return null;
}

function neverVerdict(gate: ReviewGate, facts: ReviewGateFacts): ReviewVerdict | null {
  const never = gate.never_when ?? {};
  if (never.diff_lines_under !== undefined && facts.diff_lines < never.diff_lines_under) {
    return {
      review: false,
      rule: REVIEW_RULE.NEVER_DIFF_LINES_UNDER,
      reason: `${plural(facts.diff_lines, "diff line")} under ${String(never.diff_lines_under)}`,
    };
  }
  if (
    never.all_acceptance_by_command === true &&
    facts.acceptance.length > 0 &&
    facts.acceptance.every(verifiedByCommand)
  ) {
    return {
      review: false,
      rule: REVIEW_RULE.NEVER_ALL_ACCEPTANCE_BY_COMMAND,
      reason: `${plural(facts.acceptance.length, "acceptance item")} verified by command`,
    };
  }
  return null;
}

/** Apply `always_when`, then `never_when`, then `default`; no gate always reviews. */
export function evaluateReviewGate(gate: ReviewGate | null, facts: ReviewGateFacts): ReviewVerdict {
  if (gate === null) {
    return {
      review: true,
      rule: REVIEW_RULE.DEFAULT,
      reason: "no review_gate in the policy",
    };
  }
  return alwaysVerdict(gate, facts) ?? neverVerdict(gate, facts) ?? defaultVerdict(gate, facts.key);
}
