import * as Effect from "effect/Effect";
import { ACTOR_ROLE, ATTEMPT_KIND, ATTEMPT_STATUS, CONTEXT_MODE, NfError } from "@nf/contracts";
import type {
  ActorRole,
  Attempt,
  AttemptKind,
  ModuleCollision,
  ReviewDecision,
  ReviewGate,
  Task,
} from "@nf/contracts";
import {
  MODULE_EXTENSIONS,
  REVIEW_DECISION_EVENT,
  countsTowardDiff,
  evaluateReviewGate,
  isManifestPath,
  moduleCollisions,
  moduleOf,
  touchedNotePaths,
  type ManifestChange,
} from "../domain/review-gate.ts";
import { generatedPaths } from "../git/git-attributes.ts";
import { gitTextOrNull } from "../git/git-read.ts";
import { TaskStore } from "../persistence/task-store.persistence.ts";
import { changedFiles, treePaths } from "../system/git.ts";

export interface ReviewDecisionInput {
  readonly task: Task;
  readonly attempts: readonly Attempt[];
  /** The project checkout whose diff the gate counts. */
  readonly root: string;
  /** Null without a `review_gate`: the decision is always a review. */
  readonly gate: ReviewGate | null;
  /** Defaults to the base of the newest succeeded implementation or repair attempt, inherited from
   * the attempt it continues when it recorded none. */
  readonly base?: string | undefined;
  /** Defaults to that attempt's recorded commit, else the continued attempt's, else the project
   * checkout's HEAD when the attempt ran there. */
  readonly head?: string | undefined;
  readonly actor?: ActorRole | undefined;
}

interface GateDiff {
  readonly paths: readonly string[];
  readonly created_paths: readonly string[];
  readonly module_collisions: readonly ModuleCollision[];
  readonly manifest_changes: readonly ManifestChange[];
  readonly diff_lines: number;
  readonly base: string | null;
  readonly head: string | null;
}

const NO_DIFF: GateDiff = {
  paths: [],
  created_paths: [],
  module_collisions: [],
  manifest_changes: [],
  diff_lines: 0,
  base: null,
  head: null,
};

const NON_WRITING_ATTEMPT_KINDS: ReadonlySet<AttemptKind> = new Set([
  ATTEMPT_KIND.REVIEW,
  ATTEMPT_KIND.INTEGRATION,
]);

/** Implementations and their repairs set the default range; reviews and integrations never do. */
const picksDefaultRange = (attempt: Attempt): boolean =>
  attempt.kind === ATTEMPT_KIND.IMPLEMENTATION ||
  (attempt.repair_of !== null && !NON_WRITING_ATTEMPT_KINDS.has(attempt.kind));

/** The attempt continues an earlier one instead of running in a fresh checkout of its own. */
const continuesAnother = (attempt: Attempt): boolean =>
  attempt.repair_of !== null || attempt.context_mode === CONTEXT_MODE.REUSE;

const earlierAttempts = (attempt: Attempt, attempts: readonly Attempt[]): readonly Attempt[] => {
  const index = attempts.findIndex((other) => other.key === attempt.key);
  return index <= 0 ? [] : attempts.slice(0, index);
};

/** The attempt this one continued: its repair target, else the attempt of the thread it reused. */
const continuedAttempt = (attempt: Attempt, attempts: readonly Attempt[]): Attempt | null => {
  const earlier = earlierAttempts(attempt, attempts);
  if (attempt.repair_of !== null)
    return earlier.findLast((other) => other.key === attempt.repair_of) ?? null;
  if (attempt.context_mode !== CONTEXT_MODE.REUSE || attempt.source_thread_id === null) return null;
  const thread = attempt.source_thread_id;
  return earlier.findLast((other) => other.thread_id === thread) ?? null;
};

/** The attempt and every attempt it continued, newest first. */
const attemptChain = (attempt: Attempt, attempts: readonly Attempt[]): readonly Attempt[] => {
  const chain = [attempt];
  let cursor = attempt;
  for (;;) {
    const continued = continuedAttempt(cursor, attempts);
    if (continued === null) return chain;
    chain.push(continued);
    cursor = continued;
  }
};

const baseOf = (attempt: Attempt, attempts: readonly Attempt[]): string | null =>
  attemptChain(attempt, attempts).find((candidate) => candidate.base_commit !== null)
    ?.base_commit ?? null;

/** The attempt the default range comes from: its newest succeeded implementation, else its newest. */
const defaultAttempt = (attempts: readonly Attempt[]): Attempt | null => {
  const writers = attempts.filter(
    (attempt) => picksDefaultRange(attempt) && baseOf(attempt, attempts) !== null,
  );
  return (
    writers.findLast((attempt) => attempt.status === ATTEMPT_STATUS.SUCCEEDED) ??
    writers.at(-1) ??
    null
  );
};

const resolveCommit = Effect.fnUntraced(function* (root: string, ref: string) {
  const sha = yield* gitTextOrNull(root, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
  return sha === null || sha.length === 0 ? null : sha;
});

const recordedHead = Effect.fnUntraced(function* (
  root: string,
  attempt: Attempt,
  attempts: readonly Attempt[],
) {
  for (const candidate of attemptChain(attempt, attempts)) {
    for (const commit of candidate.commits.toReversed()) {
      const resolved = yield* resolveCommit(root, commit);
      if (resolved !== null) return resolved;
    }
    if (candidate.branch !== null) {
      const resolved = yield* resolveCommit(root, candidate.branch);
      if (resolved !== null) return resolved;
    }
  }
  return null;
});

const headOf = Effect.fnUntraced(function* (
  root: string,
  given: string | undefined,
  attempt: Attempt | null,
  attempts: readonly Attempt[],
) {
  if (given !== undefined) return given;
  if (attempt !== null) {
    const recorded = yield* recordedHead(root, attempt, attempts);
    if (recorded !== null) return recorded;
    const branchRecorded = attemptChain(attempt, attempts).some(
      (candidate) => candidate.branch !== null,
    );
    if (continuesAnother(attempt) || branchRecorded) {
      return yield* new NfError({
        code: "invalid_value",
        message: `${attempt.key} has no commit or branch to review; pass --head`,
      });
    }
  }
  const head = yield* gitTextOrNull(root, ["rev-parse", "HEAD"]);
  if (head === null || head.length === 0) {
    return yield* new NfError({
      code: "invalid_value",
      message: `cannot resolve HEAD in ${root}; pass --head`,
    });
  }
  return head;
});

/** Every file a bare specifier for `module` resolves to, its own extensions and its index. */
const moduleFiles = (module: string): string[] =>
  MODULE_EXTENSIONS.flatMap((extension) => [
    `${module}${extension}`,
    `${module}/index${extension}`,
  ]);

/** Pathspec lists stay far below the command-line limit git accepts on every platform. */
const PATHS_PER_LISTING = 200;

/** The collisions the change takes part in: a changed module two or more files at head answer. */
const collisionsAt = Effect.fnUntraced(function* (
  root: string,
  head: string,
  changedPaths: readonly string[],
) {
  const modules = new Set(changedPaths.map(moduleOf).filter((module) => module !== null));
  if (modules.size === 0) return [];
  const candidates = [...new Set([...modules].flatMap(moduleFiles))];
  const present = new Set<string>();
  for (let start = 0; start < candidates.length; start += PATHS_PER_LISTING) {
    const batch = candidates.slice(start, start + PATHS_PER_LISTING);
    const paths = yield* treePaths(root, head, batch);
    if (paths === null) {
      return yield* new NfError({
        code: "git_failed",
        message: `git cannot list the files of ${head} in ${root}`,
      });
    }
    for (const path of paths) present.add(path);
  }
  const related = [...present].filter((path) => {
    const module = moduleOf(path);
    return module !== null && modules.has(module);
  });
  return moduleCollisions(related);
});

/** The changed manifests with the content they had on each side of the diff. */
const manifestChanges = Effect.fnUntraced(function* (
  root: string,
  base: string,
  head: string,
  paths: readonly string[],
) {
  return yield* Effect.forEach(
    paths.filter(isManifestPath),
    (path) =>
      Effect.all(
        [
          gitTextOrNull(root, ["show", `${base}:${path}`]),
          gitTextOrNull(root, ["show", `${head}:${path}`]),
        ],
        { concurrency: 2 },
      ).pipe(Effect.map(([baseText, headText]) => ({ path, base: baseText, head: headText }))),
    { concurrency: 4 },
  );
});

const gateDiff = Effect.fnUntraced(function* (input: ReviewDecisionInput, gate: ReviewGate) {
  const attempt = defaultAttempt(input.attempts);
  const base = input.base ?? (attempt === null ? null : baseOf(attempt, input.attempts));
  if (base === null) {
    return yield* new NfError({
      code: "invalid_value",
      message: `${input.task.key} has no attempt with a base commit; pass --base`,
    });
  }
  const head = yield* headOf(input.root, input.head, attempt, input.attempts);
  const files = yield* changedFiles(input.root, base, head);
  if (files === null) {
    return yield* new NfError({
      code: "git_failed",
      message: `git cannot diff ${base}..${head} in ${input.root}; check --base and --head`,
    });
  }
  const paths = files.map((file) => file.path);
  const generated = yield* generatedPaths(input.root, paths);
  const diffLines = files
    .filter((file) => countsTowardDiff(file.path, gate, generated))
    .reduce((total, file) => total + file.lines, 0);
  const collisions = yield* collisionsAt(input.root, head, paths);
  const manifests = yield* manifestChanges(input.root, base, head, paths);
  return {
    paths,
    created_paths: files.filter((file) => file.added).map((file) => file.path),
    module_collisions: collisions,
    manifest_changes: manifests,
    diff_lines: diffLines,
    base,
    head,
  };
});

/** Apply the policy's review gate to a task and record the outcome as a task event. */
export const decideReview = Effect.fn("Review.decide")(function* (input: ReviewDecisionInput) {
  const store = yield* TaskStore;
  const gate = input.gate;
  const diff: GateDiff = gate === null ? NO_DIFF : yield* gateDiff(input, gate);
  const verdict = evaluateReviewGate(gate, {
    key: input.task.key,
    kind: input.task.kind,
    strategy: input.task.strategy,
    acceptance: input.task.acceptance,
    changed_paths: diff.paths,
    created_paths: diff.created_paths,
    module_collisions: diff.module_collisions,
    manifest_changes: diff.manifest_changes,
    diff_lines: diff.diff_lines,
  });
  const decision: ReviewDecision = {
    ...verdict,
    diff_lines: diff.diff_lines,
    touched_note_paths: gate === null ? [] : touchedNotePaths(diff.paths, gate),
    base: diff.base,
    head: diff.head,
    module_collisions: diff.module_collisions,
  };
  yield* store.event(input.task.id, REVIEW_DECISION_EVENT, input.actor ?? ACTOR_ROLE.COORDINATOR, {
    note: JSON.stringify(decision),
  });
  return decision;
});
