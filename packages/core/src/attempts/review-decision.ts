import * as Effect from "effect/Effect";
import { ACTOR_ROLE, ATTEMPT_KIND, ATTEMPT_STATUS, NfError } from "@nf/contracts";
import type {
  ActorRole,
  Attempt,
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
import { deliversTaskChange } from "../domain/task-change.ts";
import { generatedPaths } from "../git/git-attributes.ts";
import { gitTextOrNull } from "../git/git-read.ts";
import { TaskStore } from "../persistence/task-store.persistence.ts";
import { changedFiles, treePaths } from "../system/git.ts";
import {
  attemptChain,
  contains,
  recordedHeadOf,
  resolveCommit,
  taskChangeBase,
} from "./change-range.ts";
import { basePastMergedMain } from "./merged-main.ts";

export interface ReviewDecisionInput {
  readonly task: Task;
  readonly attempts: readonly Attempt[];
  /** The project checkout whose diff the gate counts. */
  readonly root: string;
  /** Null without a `review_gate`: the decision is always a review. */
  readonly gate: ReviewGate | null;
  /** Defaults to the newest succeeded implementation or repair attempt's base, inherited from the
   * attempt it continues when it recorded none, walked back over the earlier attempts whose work
   * that base contains, and moved to the newest main the branch merged since. */
  readonly base?: string | undefined;
  /** Defaults to that attempt's last recorded commit, else its branch or worktree, else the one
   * it continued on; without a record, or when a commit it recorded lies behind another, the
   * decision fails asking for --head. */
  readonly head?: string | undefined;
  /** The project's configured default branch, if any. */
  readonly defaultBranch?: string | null | undefined;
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

/** The newest succeeded implementation or repair, else the newest: the range's subject, so one
 * without a base asks for --base instead of falling back to an older attempt. */
export const reviewSubject = (attempts: readonly Attempt[]): Attempt | null => {
  const writers = attempts.filter(deliversTaskChange);
  return (
    writers.findLast((attempt) => attempt.status === ATTEMPT_STATUS.SUCCEEDED) ??
    writers.at(-1) ??
    null
  );
};

const BASE_REQUIRED = "base_required";
const HEAD_REQUIRED = "head_required";
const GIT_FAILED = "git_failed";

const RETRY_FLAGS: Readonly<Record<string, string>> = {
  [BASE_REQUIRED]: " --base <sha>",
  [HEAD_REQUIRED]: " --head <sha>",
  [GIT_FAILED]: " --base <sha> --head <sha>",
};

/** The `nf review decide` call that answers a decision which could not be computed. */
export const reviewDecideRetry = (taskKey: string, code: string): string =>
  `nf review decide ${taskKey}${RETRY_FLAGS[code] ?? ""}`;

const askForHead = (detail: string) =>
  new NfError({
    code: HEAD_REQUIRED,
    message: `${detail}; pass --head`,
  });

/** The default base, or the refusal that names what stops it. */
const defaultBase = Effect.fnUntraced(function* (input: ReviewDecisionInput, attempt: Attempt) {
  const base = yield* taskChangeBase(input.root, attempt, input.attempts);
  if (base.kind === "unresolved") {
    return yield* new NfError({ code: BASE_REQUIRED, message: `${base.detail}; pass --base` });
  }
  return base.kind === "base" ? base.sha : null;
});

const worktreeHead = Effect.fnUntraced(function* (worktree: string) {
  const head = yield* resolveCommit(worktree, "HEAD");
  if (head === null) {
    return yield* askForHead(`cannot resolve HEAD in ${worktree}`);
  }
  return head;
});

/** The branch or worktree of the attempt it continued, else null. A continued integration answers
 * nothing: its commit is work already integrated, and the target branch it records grows with every
 * other task, so neither says where the repair ended. */
const continuedHead = Effect.fnUntraced(function* (
  root: string,
  attempt: Attempt,
  attempts: readonly Attempt[],
) {
  for (const candidate of attemptChain(attempt, attempts).slice(1)) {
    if (candidate.kind === ATTEMPT_KIND.INTEGRATION) return null;
    if (candidate.branch !== null) {
      const head = yield* resolveCommit(root, candidate.branch);
      if (head === null) {
        return yield* askForHead(
          `cannot resolve branch ${candidate.branch} recorded by ${candidate.key} in ${root}`,
        );
      }
      return head;
    }
    if (candidate.worktree !== null) return yield* worktreeHead(candidate.worktree);
  }
  return null;
});

/** The commit the gate diffs: only the attempt's own records or the branch or worktree it
 * continued on, so neither another attempt's commit nor the checkout's HEAD answers for it. A
 * continued head the base already contains holds none of the attempt's work. */
const headOf = Effect.fnUntraced(function* (
  { root, head: given, attempts }: ReviewDecisionInput,
  attempt: Attempt | null,
  base: string,
) {
  if (given !== undefined) return given;
  if (attempt === null) return yield* askForHead("no implementation or repair attempt to review");
  const recorded = yield* recordedHeadOf(root, attempt);
  if (recorded.kind === "resolved") return recorded.sha;
  if (recorded.kind === "stale" || recorded.kind === "unresolved") {
    return yield* askForHead(recorded.detail);
  }
  if (attempt.worktree !== null) return yield* worktreeHead(attempt.worktree);
  const continued = yield* continuedHead(root, attempt, attempts);
  if (continued !== null && !(yield* contains(root, continued, base))) return continued;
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
  const attempt = reviewSubject(input.attempts);
  const start = input.base ?? (attempt === null ? null : yield* defaultBase(input, attempt));
  if (start === null) {
    return yield* new NfError({
      code: BASE_REQUIRED,
      message:
        attempt === null
          ? `${input.task.key} has no attempt with a base commit; pass --base`
          : `${attempt.key} has no base commit; pass --base`,
    });
  }
  const head = yield* headOf(input, attempt, start);
  const base =
    input.base !== undefined || attempt === null
      ? start
      : yield* basePastMergedMain(input.root, {
          subject: attempt,
          attempts: input.attempts,
          base: start,
          head,
          defaultBranch: input.defaultBranch,
        });
  const files = yield* changedFiles(input.root, base, head);
  if (files === null) {
    return yield* new NfError({
      code: GIT_FAILED,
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
