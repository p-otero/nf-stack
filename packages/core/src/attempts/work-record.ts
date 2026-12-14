import * as Effect from "effect/Effect";
import { ATTEMPT_KIND, MECHANISM, WRITING_KINDS } from "@nf/contracts";
import type { Attempt, Project, TaskEvent } from "@nf/contracts";
import { cameFromReport } from "../domain/attempt-update-note.ts";
import { sameCommit } from "../domain/task-change.ts";
import { isLiveAttemptStatus } from "../domain/transitions.ts";
import { defaultBranch } from "../git/git-history.ts";
import { gitTextOrNull } from "../git/git-read.ts";
import { readStatus } from "../git/git-status.ts";
import { realPath } from "../git/git-workspace.ts";
import { gitInfo, normalizePath, pathKey } from "../system/git.ts";
import { attemptChain, contains, resolveCommit } from "./change-range.ts";

export interface WorkRecord {
  readonly patch: {
    readonly worktree?: string;
    readonly branch?: string;
    readonly addCommits?: readonly string[];
  };
  /** What could not be recorded, and why. */
  readonly notes: readonly string[];
}

const samePath = (a: string, b: string): boolean => pathKey(realPath(a)) === pathKey(realPath(b));

/** The rule that finds the project of a checkout: the registered repository, or a clone of it. */
const isCheckoutOf = (project: Project, cwd: string): boolean => {
  const git = gitInfo(cwd);
  if (git === null) return false;
  return (
    samePath(git.root, project.root_path) ||
    (git.remoteUrl !== null && git.remoteUrl === project.remote_url)
  );
};

const uncommittedNote = (checkout: string, count: number): string =>
  `${checkout} has ${String(count)} uncommitted change${count === 1 ? "" : "s"}, which no recorded commit holds`;

const statusOf = (checkout: string) =>
  readStatus(checkout).pipe(Effect.catchTags({ NfError: () => Effect.succeed(null) }));

/**
 * What the attempt's recorded worktree, else that of the attempt it continued, still holds
 * uncommitted: the review range misses it.
 */
export const uncommittedWork = Effect.fn("Attempts.uncommittedWork")(function* (
  attempt: Attempt,
  attempts: readonly Attempt[],
) {
  const worktree =
    attemptChain(attempt, attempts).find((link) => link.worktree !== null)?.worktree ?? null;
  if (worktree === null) return null;
  const status = yield* statusOf(worktree);
  return status === null || status.uncommitted === 0
    ? null
    : uncommittedNote(worktree, status.uncommitted);
});

interface CommitRecord {
  readonly add: readonly string[];
  readonly note: string | null;
}

/** The commits from the attempt's base to HEAD, oldest first, that it does not record yet. */
const commitsToAdd = Effect.fnUntraced(function* (
  checkout: string,
  attempt: Attempt,
  head: string,
) {
  const { key, base_commit: recordedBase, commits: recorded } = attempt;
  const skipped = (why: string): CommitRecord => ({
    add: [],
    note: `${why}, so its commits were not recorded; use 'nf attempt update ${key} --add-commit <sha>'`,
  });
  if (recordedBase === null) return skipped(`${key} has no base commit`);
  const base = yield* resolveCommit(checkout, recordedBase);
  if (base === null) return skipped(`git cannot resolve ${key}'s base ${recordedBase}`);
  if (!(yield* contains(checkout, base, head)))
    return skipped(`${key}'s base ${base} is not an ancestor of HEAD ${head}`);
  // First parents only: what a merge from the main branch brings in is not the attempt's work.
  const listed = yield* gitTextOrNull(checkout, [
    "rev-list",
    "--first-parent",
    "--reverse",
    `${base}..${head}`,
  ]);
  if (listed === null) return skipped(`git cannot list the commits of ${key}`);
  const range = listed.split("\n").filter((sha) => sha.length > 0);
  // A commit older than one already recorded would land behind it and read as the attempt's head.
  const newest = range.findLastIndex((sha) => recorded.some((commit) => sameCommit(sha, commit)));
  const add = range.slice(newest + 1);
  const last = add.at(-1) ?? recorded.at(-1);
  const record: CommitRecord = {
    add,
    note:
      last === undefined || sameCommit(last, head)
        ? null
        : `the last commit ${key} records is ${last}, but HEAD is ${head}`,
  };
  return record;
});

/** Whether the default branch, local or on origin, already holds the commit. */
const onTrunk = Effect.fnUntraced(function* (checkout: string, trunk: string, head: string) {
  for (const ref of [`refs/heads/${trunk}`, `refs/remotes/origin/${trunk}`]) {
    const tip = yield* resolveCommit(checkout, ref);
    if (tip !== null && (yield* contains(checkout, head, tip))) return true;
  }
  return false;
});

interface Place {
  readonly checkout: string;
  readonly head: string;
  /** Null on a detached HEAD. */
  readonly branch: string | null;
}

/**
 * Why HEAD may not continue the work the attempt already records, or null. Its newest commit becomes
 * the attempt's head, so a line without that work would hide it from the review range. A report's own
 * branch may be renamed, and the same branch or worktree may be amended or rebased.
 */
const strayLine = Effect.fnUntraced(function* (
  attempt: Attempt,
  { checkout, head, branch }: Place,
  branchIsReported: boolean,
) {
  const { key } = attempt;
  if (
    attempt.kind !== ATTEMPT_KIND.INTEGRATION &&
    attempt.branch !== null &&
    attempt.branch !== branch
  ) {
    const tip = yield* resolveCommit(checkout, attempt.branch);
    const follows = branch === null || branchIsReported;
    if (tip !== null && tip !== head && !(follows && (yield* contains(checkout, tip, head))))
      return `${key} records branch ${attempt.branch}, but ${checkout} is on ${branch ?? "a detached HEAD"}`;
  }
  const last = attempt.commits.at(-1);
  if (last === undefined) return null;
  if (attempt.worktree !== null && samePath(attempt.worktree, checkout)) return null;
  if (attempt.branch !== null && attempt.branch === branch) return null;
  const recorded = yield* resolveCommit(checkout, last);
  return recorded !== null && (yield* contains(checkout, recorded, head))
    ? null
    : `${key} records commit ${last}, which HEAD ${head} in ${checkout} does not contain`;
});

/**
 * Where a writing attempt's work is, read from the checkout its report runs in. The review range is
 * built from this record, so whatever may not be the attempt's whole work stays out with a note: an
 * attempt without a record makes the decision ask, one with a wrong record makes it measure too little.
 */
export const workRecord = Effect.fn("Attempts.workRecord")(function* (input: {
  readonly project: Project;
  readonly attempt: Attempt;
  /** Every attempt of its task, oldest first. */
  readonly attempts: readonly Attempt[];
  readonly events: readonly TaskEvent[];
  readonly cwd: string;
  /** The project's configured default branch, if any. */
  readonly defaultBranch: string | null;
}) {
  const { project, attempt, attempts, events, cwd } = input;
  const { key } = attempt;
  const empty: WorkRecord = { patch: {}, notes: [] };
  const nothing = (why: string): WorkRecord => ({
    patch: {},
    notes: [`${why}; the worktree, branch and commits of ${key} were not recorded`],
  });
  if (!WRITING_KINDS.includes(attempt.kind)) return empty;
  const live = isLiveAttemptStatus(attempt.status);
  const later = attempts
    .slice(attempts.findIndex((other) => other.key === key) + 1)
    .findLast((other) => WRITING_KINDS.includes(other.kind));
  if (!live && later !== undefined)
    return nothing(
      `${later.key} started after ${key} ended, so the work here may belong to ${later.key}`,
    );
  const checkout = isCheckoutOf(project, cwd)
    ? yield* gitTextOrNull(cwd, ["rev-parse", "--show-toplevel"])
    : null;
  if (checkout === null) return nothing(`${cwd} is not a checkout of ${project.name}`);
  const here = attempt.worktree !== null && samePath(attempt.worktree, checkout);
  const replaceable = live && cameFromReport(events, attempt.id, "worktree");
  if (attempt.worktree !== null && !here && !replaceable)
    return nothing(`${key} records worktree ${attempt.worktree}, not ${checkout}`);
  const status = yield* statusOf(checkout);
  if (status === null || status.head === null)
    return nothing(`git cannot read HEAD in ${checkout}`);
  const { head, branch, uncommitted } = status;

  const integrates = attempt.kind === ATTEMPT_KIND.INTEGRATION;
  const owned = attempt.mechanism === MECHANISM.DIRECT;
  const found = owned ? null : yield* defaultBranch(checkout, input.defaultBranch);
  const trunk = found === null ? null : found.name.replace(/^origin\//, "");
  if (!owned && branch !== null && samePath(checkout, project.root_path)) {
    if (trunk === null || branch === trunk)
      return nothing(
        `${checkout} is the project's registered checkout, on ${branch}; report from the checkout that holds the work, or use 'nf attempt update ${key} --add-commit <sha>'`,
      );
  }

  const base =
    attempt.base_commit === null ? null : yield* resolveCommit(checkout, attempt.base_commit);
  const recorded = attempt.commits.length > 0;
  if (!recorded && base !== null && (yield* contains(checkout, head, base)))
    return nothing(
      `HEAD ${head} in ${checkout} is the base of ${key} or older, with ${String(uncommitted)} uncommitted change${uncommitted === 1 ? "" : "s"}; commit the work and report again`,
    );
  // An integration's commits are on the default branch once it lands them.
  if (trunk !== null && !integrates && (yield* onTrunk(checkout, trunk, head))) {
    const last = attempt.commits.at(-1);
    return last !== undefined && sameCommit(last, head)
      ? empty
      : nothing(`HEAD ${head} in ${checkout} is already on ${trunk}, so it may be anyone's work`);
  }

  const branchIsReported = live && cameFromReport(events, attempt.id, "branch");
  const stray = yield* strayLine(attempt, { checkout, head, branch }, branchIsReported);
  if (stray !== null) return nothing(stray);
  const commits = yield* commitsToAdd(checkout, attempt, head);
  const notes = [
    ...(uncommitted === 0 ? [] : [uncommittedNote(checkout, uncommitted)]),
    ...(commits.note === null ? [] : [commits.note]),
  ];
  // Without a commit the branch tip answers for the work, and a bare worktree's HEAD may move on.
  const anchored = uncommitted === 0 && (branch ?? attempt.branch) !== null;
  if (!recorded && commits.add.length === 0 && !anchored) {
    const refused = nothing("no commit or branch is known to hold all the work");
    return { ...refused, notes: [...notes, ...refused.notes] };
  }
  // An integration's branch is its target and holds a lock, so a report never touches it.
  const follows = attempt.branch === null || branchIsReported;
  const record: WorkRecord = {
    patch: {
      ...(here ? {} : { worktree: normalizePath(checkout) }),
      ...(!integrates && branch !== null && branch !== attempt.branch && follows ? { branch } : {}),
      addCommits: commits.add,
    },
    notes,
  };
  return record;
});
