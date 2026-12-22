import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { GitBranchList } from "@nf/contracts";
import type { GitBranch } from "@nf/contracts";
import { meetsMinimum, parseVersion } from "../system/setup.ts";
import { commitOf, count, defaultBranch, isSha, leftRight, listCommits } from "./git-history.ts";
import type { BaseBranch } from "./git-history.ts";
import { gitText, gitTextOrNull } from "./git-read.ts";

const REPO_CONCURRENCY = 4;
const BRANCH_LIMIT = 200;

const decodeBranches = Schema.decodeEffect(GitBranchList);

const AHEAD_BEHIND_VERSION = [2, 41, 0] as const;
const BRANCH_FORMAT =
  "--format=%(refname:short)%00%(objectname)%00%(upstream)%00%(upstream:short)%00%(upstream:track,nobracket)%00%(committerdate:iso-strict)%00%(authorname)%00%(HEAD)";

/** Git 2.41 added the `%(ahead-behind:<committish>)` atom to for-each-ref. */
export const gitSupportsAheadBehind = (version: string): boolean =>
  meetsMinimum(parseVersion(version), AHEAD_BEHIND_VERSION);

let gitVersion: Effect.Effect<string | null> | null = null;

/** Concurrent callers share one probe; a failed probe is forgotten, so the next call asks again. */
export const gitHasAheadBehind = Effect.fnUntraced(function* (cwd: string) {
  const probe = gitVersion ?? (yield* Effect.cached(gitTextOrNull(cwd, ["--version"])));
  gitVersion = probe;
  const version = yield* probe;
  if (version === null && gitVersion === probe) gitVersion = null;
  return version !== null && gitSupportsAheadBehind(version);
});

interface BranchRow {
  readonly name: string;
  readonly head: string;
  readonly upstreamRef: string;
  readonly upstreamName: string;
  readonly track: string;
  readonly updatedAt: string;
  readonly author: string;
  readonly current: boolean;
  readonly distance: string | null;
}

const parseBranchRows = (text: string, withDistance: boolean): BranchRow[] => {
  const rows: BranchRow[] = [];
  for (const line of text.split("\n")) {
    if (line.length === 0) continue;
    const [
      name = "",
      head = "",
      upstreamRef = "",
      upstreamName = "",
      track = "",
      updatedAt = "",
      author = "",
      current = "",
      distance = "",
    ] = line.split("\0");
    if (!isSha(head)) continue;
    rows.push({
      name,
      head,
      upstreamRef,
      upstreamName,
      track,
      updatedAt,
      author,
      current: current === "*",
      distance: withDistance ? distance : null,
    });
  }
  return rows;
};

const branchOf = (
  row: BranchRow,
  upstreamSha: string | null,
  ahead: number | null,
  behind: number | null,
  unpushed: number | null,
  base: BaseBranch | null,
): GitBranch => ({
  name: row.name,
  head: row.head,
  current: row.current,
  upstream: upstreamSha === null ? null : row.upstreamName,
  ahead,
  behind,
  unpushed,
  base: base?.name ?? null,
  updatedAt: row.updatedAt.length > 0 ? row.updatedAt : null,
  author: row.author.length > 0 ? row.author : null,
});

const aheadBehindOf = (distance: string): readonly [number | null, number | null] => {
  const [ahead = "", behind = ""] = distance.split(" ");
  return [count(ahead.length > 0 ? ahead : null), count(behind.length > 0 ? behind : null)];
};

const unpushedOf = (track: string): number | null => {
  if (track === "") return 0;
  const ahead = /(?:^|, )ahead (\d+)/.exec(track);
  if (ahead?.[1] !== undefined) return Number.parseInt(ahead[1], 10);
  return /^behind \d+$/.test(track) ? 0 : null;
};

const listBranchesBatched = Effect.fnUntraced(function* (cwd: string, base: BaseBranch | null) {
  const format = base === null ? BRANCH_FORMAT : `${BRANCH_FORMAT}%00%(ahead-behind:${base.sha})`;
  const [text, refsText] = yield* Effect.all(
    [
      gitText(cwd, [
        "for-each-ref",
        "--sort=-committerdate",
        `--count=${BRANCH_LIMIT}`,
        format,
        "refs/heads",
      ]),
      gitText(cwd, ["for-each-ref", "--format=%(refname)%00%(objectname)"]),
    ],
    { concurrency: "unbounded" },
  );
  const refs = new Map<string, string>();
  for (const line of refsText.split("\n")) {
    const [name, sha] = line.split("\0");
    if (name !== undefined && sha !== undefined && isSha(sha)) refs.set(name, sha);
  }
  return parseBranchRows(text, base !== null).map((row) => {
    const upstreamSha =
      row.upstreamRef.length > 0 && row.track !== "gone"
        ? (refs.get(row.upstreamRef) ?? null)
        : null;
    const [ahead, behind] =
      row.distance === null ? ([null, null] as const) : aheadBehindOf(row.distance);
    const unpushed = upstreamSha === null ? null : unpushedOf(row.track);
    return branchOf(row, upstreamSha, ahead, behind, unpushed, base);
  });
});

const listBranchesPerBranch = Effect.fnUntraced(function* (cwd: string, base: BaseBranch | null) {
  const text = yield* gitText(cwd, [
    "for-each-ref",
    "--sort=-committerdate",
    `--count=${BRANCH_LIMIT}`,
    BRANCH_FORMAT,
    "refs/heads",
  ]);
  const rows = parseBranchRows(text, false);
  return yield* Effect.forEach(
    rows,
    Effect.fnUntraced(function* (row) {
      const upstreamSha =
        row.upstreamRef.length > 0 && row.track !== "gone"
          ? yield* commitOf(cwd, row.upstreamRef)
          : null;
      const [ahead, behind] =
        base === null ? [null, null] : yield* leftRight(cwd, row.head, base.sha);
      const unpushed =
        upstreamSha === null
          ? null
          : count(yield* listCommits(cwd, row.head, [upstreamSha], "count"));
      return branchOf(row, upstreamSha, ahead, behind, unpushed, base);
    }),
    { concurrency: REPO_CONCURRENCY },
  );
});

export interface ListBranchesOptions {
  /** Overrides the git version probe; false runs the per-branch reads. */
  readonly aheadBehind?: boolean;
}

/** Local branches, most recently committed first, with their distance from the default branch. */
export const listBranches = Effect.fn("GitHistory.listBranches")(function* (
  cwd: string,
  configuredBase: string | null,
  options: ListBranchesOptions = {},
) {
  const base = yield* defaultBranch(cwd, configuredBase);
  const batched = options.aheadBehind ?? (yield* gitHasAheadBehind(cwd));
  const branches = batched
    ? yield* listBranchesBatched(cwd, base)
    : yield* listBranchesPerBranch(cwd, base);
  return yield* decodeBranches(branches);
});
