import * as Effect from "effect/Effect";
import { ATTEMPT_KIND, WRITING_KINDS } from "@nf/contracts";
import type { Attempt, Project, TaskEvent } from "@nf/contracts";
import { branchCameFromReport } from "../domain/attempt-update-note.ts";
import { sameCommit } from "../domain/task-change.ts";
import { isLiveAttemptStatus } from "../domain/transitions.ts";
import { gitTextOrNull } from "../git/git-read.ts";
import { readStatus } from "../git/git-status.ts";
import { realPath } from "../git/git-workspace.ts";
import { gitInfo, normalizePath, pathKey } from "../system/git.ts";
import { contains, resolveCommit } from "./change-range.ts";

export interface WorkRecord {
  readonly patch: {
    readonly worktree?: string;
    readonly branch?: string;
    readonly addCommits?: readonly string[];
  };
  /** What could not be recorded, and why. */
  readonly notes: readonly string[];
}

const workRecordOf = (patch: WorkRecord["patch"], ...notes: string[]): WorkRecord => ({
  patch,
  notes,
});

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

/**
 * Where a writing attempt's work is, read from the checkout its report runs in. It completes what
 * the attempt records and never contradicts it: in another checkout or branch than the recorded one
 * the commits stay out, since they may be someone else's.
 */
export const workRecord = Effect.fn("Attempts.workRecord")(function* (input: {
  readonly project: Project;
  readonly attempt: Attempt;
  readonly events: readonly TaskEvent[];
  readonly cwd: string;
}) {
  const { project, attempt, events, cwd } = input;
  const { key } = attempt;
  if (!WRITING_KINDS.includes(attempt.kind)) return workRecordOf({});
  const checkout = isCheckoutOf(project, cwd)
    ? yield* gitTextOrNull(cwd, ["rev-parse", "--show-toplevel"])
    : null;
  if (checkout === null)
    return workRecordOf(
      {},
      `${cwd} is not a checkout of ${project.name}; the worktree, branch and commits of ${key} were not recorded`,
    );
  if (attempt.worktree !== null && !samePath(attempt.worktree, checkout))
    return workRecordOf(
      {},
      `${key} records worktree ${attempt.worktree}, not ${checkout}; its branch and commits were not recorded`,
    );
  const worktree = attempt.worktree === null ? { worktree: normalizePath(checkout) } : {};
  const status = yield* readStatus(checkout).pipe(
    Effect.catchTags({ NfError: () => Effect.succeed(null) }),
  );
  if (status === null || status.head === null)
    return workRecordOf(
      worktree,
      `git cannot read HEAD in ${checkout}; the branch and commits of ${key} were not recorded`,
    );
  const { head, branch: current, uncommitted } = status;
  const dirty =
    uncommitted === 0
      ? []
      : [
          `${checkout} has ${String(uncommitted)} uncommitted change${uncommitted === 1 ? "" : "s"}, which no recorded commit holds`,
        ];

  // An integration's branch is its target and holds a lock, so a report never touches it.
  const ownsBranch = attempt.kind !== ATTEMPT_KIND.INTEGRATION;
  let branch: { branch?: string } = {};
  if (ownsBranch && current !== null && current !== attempt.branch) {
    const replaceable =
      isLiveAttemptStatus(attempt.status) && branchCameFromReport(events, attempt.id);
    if (attempt.branch === null || replaceable) {
      branch = { branch: current };
    } else {
      const tip = yield* resolveCommit(checkout, attempt.branch);
      if (tip !== null && tip !== head)
        return workRecordOf(
          worktree,
          ...dirty,
          `${key} records branch ${attempt.branch}, but ${checkout} is on ${current}; its commits were not recorded`,
        );
    }
  }
  const commits = yield* commitsToAdd(checkout, attempt, head);
  return workRecordOf(
    { ...worktree, ...branch, addCommits: commits.add },
    ...dirty,
    ...(commits.note === null ? [] : [commits.note]),
  );
});
