/** One block of a `-U0` patch: the lines it takes out and the lines it puts in. */
export interface PatchHunk {
  readonly removed: readonly string[];
  readonly added: readonly string[];
}

/** The hunks of a patch of one file, or of its successive patches; none for a binary file or a mode
 * change alone. */
export const parseHunks = (patch: string): readonly PatchHunk[] => {
  const hunks: PatchHunk[] = [];
  let open: { readonly removed: string[]; readonly added: string[] } | null = null;
  for (const line of patch.split("\n")) {
    if (line.startsWith("diff ")) open = null;
    else if (line.startsWith("@@")) {
      open = { removed: [], added: [] };
      hunks.push(open);
    } else if (line.startsWith("+")) open?.added.push(line.slice(1));
    else if (line.startsWith("-")) open?.removed.push(line.slice(1));
  }
  return hunks;
};

const tally = (lines: readonly string[]): ReadonlyMap<string, number> => {
  const counts = new Map<string, number>();
  for (const line of lines) counts.set(line, (counts.get(line) ?? 0) + 1);
  return counts;
};

const addedBy = (hunks: readonly PatchHunk[]) => tally(hunks.flatMap((hunk) => hunk.added));
const removedBy = (hunks: readonly PatchHunk[]) => tally(hunks.flatMap((hunk) => hunk.removed));

const WORD = /[\p{L}\p{N}]/u;

export interface MergedFile {
  /** The file where the branch left main. */
  readonly before: string;
  /** What the branch changed up to the merge. */
  readonly own: readonly PatchHunk[];
  /** What each of the branch's commits changed, which `own` hides when a later one undid it. */
  readonly history: readonly PatchHunk[];
  /** What main changed up to the merge. */
  readonly main: readonly PatchHunk[];
  /** What the merge commit shows over main. */
  readonly merged: readonly PatchHunk[];
}

/**
 * Whether main may already hold part of the branch's change to a file, which a diff against main
 * would then leave out. A line the branch changed and the merge no longer shows is harmless when the
 * resolution dropped it; it is suspicious when main made the same change.
 */
export const mainMayHoldWork = ({ before, own, history, main, merged }: MergedFile): boolean => {
  const known = new Set(before.split("\n"));
  const everAdded = addedBy(history);
  const ownAdded = addedBy(own);
  const mainAdded = addedBy(main);
  const mergedAdded = addedBy(merged);
  const missing = (line: string): boolean =>
    mainAdded.has(line) &&
    (ownAdded.get(line) ?? (everAdded.has(line) ? 1 : 0)) > (mergedAdded.get(line) ?? 0);
  const commonplace = (line: string): boolean => !WORD.test(line) || known.has(line);
  const stillShown = (line: string): boolean =>
    !commonplace(line) && mergedAdded.has(line) && !mainAdded.has(line);
  // Both sides may write the same brace or heading next to lines that are the branch's alone.
  const landedAddition =
    [...everAdded.keys(), ...ownAdded.keys()].some((line) => missing(line) && !commonplace(line)) ||
    own.some(({ added }) => added.some(missing) && !added.some(stillShown));
  if (landedAddition) return true;

  const everRemoved = removedBy(history);
  const ownRemoved = removedBy(own);
  const mergedRemoved = removedBy(merged);
  // A commit lands with its whole hunks, so one that wrote a line main lacks did not land.
  const rewrittenByBranch = (line: string): boolean => {
    const removals = history.filter(({ removed }) => removed.includes(line));
    return (
      removals.length > 0 &&
      removals.every(({ added }) => added.some((put) => WORD.test(put) && !mainAdded.has(put)))
    );
  };
  // Main may have rewritten a line the branch took out; the merge then takes out main's version.
  return main.some(({ removed, added }) => {
    const gone = removed.filter(
      (line) =>
        (ownRemoved.get(line) ?? (everRemoved.has(line) ? 1 : 0)) >
          (mergedRemoved.get(line) ?? 0) && !rewrittenByBranch(line),
    );
    return gone.length > added.filter((line) => mergedRemoved.has(line)).length;
  });
};
