import * as Effect from "effect/Effect";
import type { Attempt } from "@nf/contracts";
import { defaultBranch } from "../git/git-history.ts";
import { gitTextOrNull } from "../git/git-read.ts";
import { contains, resolveCommit } from "./change-range.ts";

/**
 * The newest commit of main that `head` contains, when it is newer than the base a decision used.
 * Null when git cannot tell, `head` is on main, or main holds a commit the task recorded, which a
 * range from there would hide.
 */
export const mergedMain = Effect.fn("Attempts.mergedMain")(function* (
  root: string,
  range: { readonly base: string; readonly head: string },
  attempts: readonly Attempt[],
  configuredBranch: string | null,
) {
  const found = yield* defaultBranch(root, configuredBranch);
  const base = yield* resolveCommit(root, range.base);
  const head = yield* resolveCommit(root, range.head);
  if (found === null || base === null || head === null) return null;
  // The local branch is often behind the origin copy the work merged.
  const copy = yield* resolveCommit(root, `refs/remotes/origin/${found.name}`);
  const tips = copy === null ? [found.sha] : [found.sha, copy];
  const main = yield* gitTextOrNull(root, ["merge-base", "--all", head, ...tips]);
  // Several merge bases come as several lines, which name no single commit to measure from.
  if (main === null || main.includes("\n") || main === head || main === base) return null;
  if (!(yield* contains(root, base, main))) return null;
  for (const recorded of new Set(attempts.flatMap((attempt) => attempt.commits))) {
    const commit = yield* resolveCommit(root, recorded);
    if (commit === null) continue;
    for (const tip of tips) if (yield* contains(root, commit, tip)) return null;
  }
  return main;
});
