import { matchesGlob } from "node:path";

/** Ordered globs: a `!` glob removes what an earlier one included. */
export function matchesPathGlobs(path: string, patterns: readonly string[]): boolean {
  let included = false;
  for (const pattern of patterns) {
    const negated = pattern.startsWith("!");
    const glob = negated ? pattern.slice(1) : pattern;
    if (glob.length === 0) continue;
    if (matchesGlob(path, glob)) included = !negated;
  }
  return included;
}

/** Rows of a list in a reason, e.g. `a, b and 2 more`. */
export function listPaths(paths: readonly string[], limit = 3): string {
  const listed = paths.slice(0, limit).join(", ");
  return paths.length > limit ? `${listed} and ${String(paths.length - limit)} more` : listed;
}
