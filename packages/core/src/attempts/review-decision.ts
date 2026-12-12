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
  /** Defaults to that attempt's last recorded commit, else its branch or worktree, else the one
   * it continued on; without a record the decision fails asking for --head. */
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

/** The newest succeeded implementation or repair, else the newest: the range's subject, so one
 * without a base asks for --base instead of falling back to an older attempt. */
const defaultAttempt = (attempts: readonly Attempt[]): Attempt | null => {
  const writers = attempts.filter(picksDefaultRange);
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

const askForHead = (detail: string) =>
  new NfError({
    code: "invalid_value",
    message: `${detail}; pass --head`,
  });

/** The attempt's newest recorded commit. When git cannot resolve it the decision fails naming it
 * rather than reviewing an older commit. */
const lastCommitHead = Effect.fnUntraced(function* (root: string, attempt: Attempt) {
  const last = attempt.commits.at(-1);
  if (last === undefined) return null;
  const resolved = yield* resolveCommit(root, last);
  if (resolved === null) {
    return yield* askForHead(`cannot resolve commit ${last} recorded by ${attempt.key} in ${root}`);
  }
  return resolved;
});

const branchHead = Effect.fnUntraced(function* (root: string, owner: Attempt, branch: string) {
  const resolved = yield* resolveCommit(root, branch);
  if (resolved === null) {
    return yield* askForHead(`cannot resolve branch ${branch} recorded by ${owner.key} in ${root}`);
  }
  return resolved;
});

const worktreeHead = Effect.fnUntraced(function* (worktree: string) {
  const head = yield* gitTextOrNull(worktree, ["rev-parse", "HEAD"]);
  if (head === null || head.length === 0) {
    return yield* askForHead(`cannot resolve HEAD in ${worktree}`);
  }
  return head;
});

/** The commit the gate diffs: only the attempt's own records or the branch or worktree it
 * continued on, so neither another attempt's commit nor the checkout's HEAD answers for it. */
const headOf = Effect.fnUntraced(function* (
  root: string,
  given: string | undefined,
  attempt: Attempt | null,
  attempts: readonly Attempt[],
) {
  if (given !== undefined) return given;
  if (attempt === null) return yield* askForHead("no implementation or repair attempt to review");
  const committed = yield* lastCommitHead(root, attempt);
  if (committed !== null) return committed;
  if (attempt.branch !== null) return yield* branchHead(root, attempt, attempt.branch);
  if (attempt.worktree !== null) return yield* worktreeHead(attempt.worktree);
  for (const candidate of attemptChain(attempt, attempts).slice(1)) {
    if (candidate.branch !== null) return yield* branchHead(root, candidate, candidate.branch);
    if (candidate.worktree !== null) return yield* worktreeHead(candidate.worktree);
  }
  return yield* askForHead(`${attempt.key} has no commit, branch or worktree to review`);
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

/** `git show` answers null both for a path the side does not carry and for one it carries but
 * cannot read (a submodule gitlink); `ls-tree` tells the two apart. */
const manifestAt = Effect.fnUntraced(function* (root: string, rev: string, path: string) {
  const text = yield* gitTextOrNull(root, ["show", `${rev}:${path}`]);
  if (text !== null) return { text, unreadable: false };
  const listed = yield* gitTextOrNull(root, ["ls-tree", rev, "--", path]);
  const present = listed !== null && listed.split("\n").some((line) => line.endsWith(`\t${path}`));
  return { text: null, unreadable: listed === null || present };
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
      Effect.all([manifestAt(root, base, path), manifestAt(root, head, path)], {
        concurrency: 2,
      }).pipe(
        Effect.map(([atBase, atHead]) => ({
          path,
          base: atBase.text,
          head: atHead.text,
          unreadable: atBase.unreadable || atHead.unreadable,
        })),
      ),
    { concurrency: 4 },
  );
});

const gateDiff = Effect.fnUntraced(function* (input: ReviewDecisionInput, gate: ReviewGate) {
  const attempt = defaultAttempt(input.attempts);
  const base = input.base ?? (attempt === null ? null : baseOf(attempt, input.attempts));
  if (base === null) {
    return yield* new NfError({
      code: "invalid_value",
      message:
        attempt === null
          ? `${input.task.key} has no attempt with a base commit; pass --base`
          : `${attempt.key} has no base commit; pass --base`,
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
