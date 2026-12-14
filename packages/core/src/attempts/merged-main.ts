import * as Effect from "effect/Effect";
import { ATTEMPT_KIND, ATTEMPT_STATUS } from "@nf/contracts";
import type { Attempt } from "@nf/contracts";
import { mainMayHoldWork, parseHunks } from "../domain/landed-work.ts";
import { deliversTaskChange, sameCommit } from "../domain/task-change.ts";
import { defaultBranch } from "../git/git-history.ts";
import { gitTextOrNull, nulFields, readGit } from "../git/git-read.ts";
import { contains, currentStretch, resolveCommit } from "./change-range.ts";

const READ_CONCURRENCY = 4;

const textLines = (text: string): readonly string[] =>
  text.split("\n").filter((line) => line.length > 0);

/** The newest commit two histories share; null when there is none or more than one. */
const mergeBase = Effect.fnUntraced(function* (root: string, a: string, b: string) {
  const [only, ...others] = textLines(
    (yield* gitTextOrNull(root, ["merge-base", "--all", a, b])) ?? "",
  );
  return only === undefined || others.length > 0 ? null : only;
});

/** Commits reachable from `include` and not from `exclude`, newest first, with their parents. */
const commitsBetween = Effect.fnUntraced(function* (
  root: string,
  exclude: string,
  include: string,
  flags: readonly string[] = [],
) {
  const listed = yield* gitTextOrNull(root, [
    "rev-list",
    "--topo-order",
    "--parents",
    ...flags,
    include,
    `^${exclude}`,
  ]);
  if (listed === null) return null;
  return new Map(
    textLines(listed).map((line) => {
      const [sha = "", ...parents] = line.split(" ");
      return [sha, parents] as const;
    }),
  );
});

/** Main as it was before a merge commit landed `head` on it; null when `head` is itself one of
 * main's own commits, so nothing tells the task's commits there from anyone else's. */
const beforeLanding = Effect.fnUntraced(function* (root: string, tip: string, head: string) {
  const line = yield* commitsBetween(root, head, tip, ["--first-parent"]);
  const landed = yield* commitsBetween(root, head, tip, ["--ancestry-path"]);
  if (line === null || landed === null) return null;
  const landing = [...line].findLast(([sha]) => landed.has(sha));
  const previous = landing?.[1][0];
  return previous === undefined || (yield* contains(root, head, previous)) ? null : previous;
});

/** The newest commit of main that `head` contains, whichever of the local branch and its `origin/`
 * copy holds it. Null when there is no main, `head` is one of its commits or the two disagree. */
const newestMainIn = Effect.fnUntraced(function* (
  root: string,
  head: string,
  configured: string | null,
) {
  const found = yield* defaultBranch(root, configured);
  if (found === null) return null;
  const name = found.name.replace(/^origin\//, "");
  let newest: string | null = null;
  for (const ref of [`refs/heads/${name}`, `refs/remotes/origin/${name}`]) {
    const tip = yield* resolveCommit(root, ref);
    if (tip === null) continue;
    const main = (yield* contains(root, head, tip)) ? yield* beforeLanding(root, tip, head) : tip;
    if (main === null) return null;
    const shared = yield* mergeBase(root, main, head);
    if (shared === null) return null;
    if (newest === null || (yield* contains(root, newest, shared))) newest = shared;
    else if (!(yield* contains(root, shared, newest))) return null;
  }
  return newest;
});

const rawChanges = Effect.fnUntraced(function* (root: string, from: string, to: string) {
  const text = yield* gitTextOrNull(root, ["diff-tree", "-r", "-z", "--no-renames", from, to]);
  if (text === null) return null;
  const fields = nulFields(text);
  const changes = new Map<string, { readonly modes: string }>();
  for (let at = 0; at + 1 < fields.length; at += 2) {
    const [oldMode = "", newMode = ""] = (fields[at] ?? "").split(" ");
    changes.set(fields[at + 1] ?? "", { modes: `${oldMode} ${newMode}` });
  }
  return changes;
});

const PATCH_FLAGS = [
  "-p",
  "-U0",
  "--inter-hunk-context=0",
  "--no-renames",
  "--no-ext-diff",
  "--no-textconv",
] as const;

const literal = (path: string): string => `:(top,literal)${path}`;

/** The hunks a patch command prints; null when git prints a change without lines, such as a binary
 * file's, or too much to read. */
const hunksOf = Effect.fnUntraced(function* (root: string, args: readonly string[]) {
  const patch = yield* readGit(root, args).pipe(
    Effect.catchTags({ NfError: () => Effect.succeed(null) }),
  );
  if (patch === null || patch.cut) return null;
  const hunks = parseHunks(patch.stdout);
  return hunks.length === 0 && patch.stdout.trim().length > 0 ? null : hunks;
});

const fileHunks = (root: string, from: string, to: string, path: string) =>
  hunksOf(root, ["diff-tree", "-r", ...PATCH_FLAGS, from, to, "--", literal(path)]);

interface MainMerge {
  /** The commit of main the branch already contained. */
  readonly from: string;
  /** The branch right before the merge. */
  readonly branch: string;
  /** The commit of main the merge brought in. */
  readonly main: string;
  readonly merge: string;
}

const BRANCH_LOG = ["log", "--format=", "--no-merges", "--full-history"] as const;

/** Every path a commit of the branch changed, also one a later commit put back. */
const touchedPaths = Effect.fnUntraced(function* (root: string, { branch, main }: MainMerge) {
  const names = yield* gitTextOrNull(root, [
    ...BRANCH_LOG,
    "--name-only",
    "--no-renames",
    "-z",
    branch,
    `^${main}`,
  ]);
  return names === null ? null : nulFields(names).map((name) => name.replace(/^\n/, ""));
});

/** Whether the merge still shows over its main everything the branch had changed until then. */
const keepsOwnWork = Effect.fnUntraced(function* (root: string, step: MainMerge) {
  const own = yield* rawChanges(root, step.from, step.branch);
  const merged = yield* rawChanges(root, step.main, step.merge);
  const gained = yield* rawChanges(root, step.from, step.main);
  const touched = yield* touchedPaths(root, step);
  if (own === null || merged === null || gained === null || touched === null) return false;
  for (const [path, change] of own) if (merged.get(path)?.modes !== change.modes) return false;
  // In a file main left alone, whatever differs is the merge's own edit.
  const shared = [...new Set([...own.keys(), ...touched])].filter((path) => gained.has(path));
  const kept = yield* Effect.forEach(
    shared,
    Effect.fnUntraced(function* (path) {
      const sides = yield* Effect.all([
        fileHunks(root, step.from, step.branch, path),
        hunksOf(root, [
          ...BRANCH_LOG,
          ...PATCH_FLAGS,
          step.branch,
          `^${step.main}`,
          "--",
          literal(path),
        ]),
        fileHunks(root, step.from, step.main, path),
        fileHunks(root, step.main, step.merge, path),
      ]);
      const [ownHunks, history, main, mergedHunks] = sides;
      if (ownHunks === null || history === null || main === null || mergedHunks === null)
        return false;
      const before = (yield* gitTextOrNull(root, ["show", `${step.from}:${path}`])) ?? "";
      return !mainMayHoldWork({ before, own: ownHunks, history, main, merged: mergedHunks });
    }),
    { concurrency: READ_CONCURRENCY },
  );
  return kept.every(Boolean);
});

interface MergedMain {
  readonly main: string;
  /** The commits main gained since the base. */
  readonly gained: readonly string[];
  /** Whether the branch holds the commit and main does not. */
  readonly isOwn: (sha: string) => boolean;
}

/**
 * The newest main a branch merged, when its history shows that none of the branch's own work is
 * already there: the branch left main at `base`, every newer main came in as the second parent of a
 * merge on the branch's own line, and each of those merges kept what the branch had changed. A
 * rebase and a fast-forward of main look the same from here, so neither qualifies.
 */
const mergedMainOf = Effect.fn("MergedMain.of")(function* (
  root: string,
  base: string,
  head: string,
  configured: string | null,
) {
  const main = yield* newestMainIn(root, head, configured);
  if (main === null || main === base || !(yield* contains(root, base, main))) return null;
  const own = yield* commitsBetween(root, main, head);
  const gained = yield* commitsBetween(root, base, main);
  if (own === null || gained === null) return null;

  const merges: { readonly sha: string; readonly parents: readonly string[] }[] = [];
  let cursor = head;
  for (let parents = own.get(cursor); parents !== undefined; parents = own.get(cursor)) {
    const [first] = parents;
    if (first === undefined) return null;
    if (parents.length > 1) merges.push({ sha: cursor, parents });
    cursor = first;
  }
  if (cursor !== base) return null;

  let from = base;
  for (const { sha, parents } of merges.toReversed()) {
    const reached = yield* mergeBase(root, main, sha);
    if (reached === null) return null;
    if (reached === from) continue;
    const [branch = "", second] = parents;
    if (parents.length !== 2 || second !== reached) return null;
    if (!(yield* keepsOwnWork(root, { from, branch, main: reached, merge: sha }))) return null;
    from = reached;
  }
  if (from !== main) return null;
  const result: MergedMain = {
    main,
    gained: [...gained.keys()],
    isOwn: (sha) => own.has(sha),
  };
  return result;
});

/** Whether an earlier attempt's work may have reached main by another way than the branch. One that
 * ended without success and recorded nothing delivered nothing. */
const mayHaveLanded = Effect.fnUntraced(function* (
  root: string,
  earlier: Attempt,
  base: string,
  merged: MergedMain,
) {
  const recorded = earlier.commits.at(-1) ?? earlier.branch;
  if (recorded === null)
    return earlier.status === ATTEMPT_STATUS.SUCCEEDED || earlier.worktree !== null;
  const sha = yield* resolveCommit(root, recorded);
  if (sha === null) return true;
  return !merged.isOwn(sha) && !(yield* contains(root, sha, base));
});

export interface MeasuredRange {
  readonly subject: Attempt;
  readonly attempts: readonly Attempt[];
  /** The base `taskChangeBase` answered. */
  readonly base: string;
  readonly head: string;
  /** The project's configured default branch, if any. */
  readonly defaultBranch?: string | null | undefined;
}

/**
 * The base to diff the head against: the newest main the branch merged, so what main gained in
 * between is not charged to the task, or the given base whenever main may hold part of the task's
 * own work.
 */
export const basePastMergedMain = Effect.fn("MergedMain.base")(function* (
  root: string,
  range: MeasuredRange,
) {
  const { subject, attempts } = range;
  const base = yield* resolveCommit(root, range.base);
  const head = yield* resolveCommit(root, range.head);
  if (base === null || head === null) return range.base;
  const merged = yield* mergedMainOf(root, base, head, range.defaultBranch ?? null);
  if (merged === null) return range.base;
  const earlier = currentStretch(subject, attempts).filter(
    (attempt) =>
      deliversTaskChange(attempt) ||
      (attempt.kind === ATTEMPT_KIND.INTEGRATION &&
        attempt.status !== ATTEMPT_STATUS.SUCCEEDED &&
        attempt.commits.length > 0),
  );
  const recorded = [subject, ...earlier].flatMap((attempt) => attempt.commits);
  if (recorded.some((commit) => merged.gained.some((sha) => sameCommit(sha, commit))))
    return range.base;
  for (const attempt of earlier)
    if (yield* mayHaveLanded(root, attempt, base, merged)) return range.base;
  return merged.main;
});
