import { runsOf } from "@/components/ui/commit-graph-cell";
import { graphColumns } from "@/components/ui/commit-graph-cell";
import { createBranchModel, headTagOf } from "@/lib/commit-branches";
import { createCommitGraph, mergeIds, updateCommitGraph, visibleRows } from "@/lib/commit-graph";
import { createLaneLayout } from "@/lib/commit-lanes";
import { commitSubject, createCommitFinder, parseCommitMessage } from "@/lib/commit-message";
import { opt, lit, read, suite, wire } from "./blood-test.mjs";
import { chain, forBlood, history, seeded } from "./histories.mjs";

const { test, write } = suite("graph");
const NOW = Date.parse("2026-05-05T10:00:00Z");

const helpers = [
  `priv fn graph_of(text: str) -> CommitGraph { CommitGraph.new(read<Vec<HistoryCommit>>(text)) }`,
  `priv fn shape(graph: CommitGraph) -> str { items([json(graph.depth), json(graph.owner), json(graph.end), json(graph.children), json(graph.merges())]) }`,
  `priv fn set_of(ids: Vec<str>) -> Set<str> {
    let out: Set<str> = Set.new()
    for id in ids { out.insert(id.clone()) }
    out
}`,
  `priv fn lanes_text(graph: CommitGraph, visible: VisibleRows, layout: LaneLayout, tags: Map<str, i64>) -> str {
    let l = layout.clone()
    LaneLayout.reach(mut l, graph, visible, 1, tags)
    LaneLayout.reach(mut l, graph, visible, visible.rows.len(), tags)
    let rows: Vec<str> = []
    for row in l.rows { rows.push(row_text(row)) }
    items([json(visible.rows), json(visible.position), json(std.text.join(rows, "; "))])
}`,
  `priv fn row_text(r: LaneRow) -> str {
    let runs: Vec<str> = []
    for run in lane_runs(r) { runs.push("\${run.lane}\${json(run.from)[1..2]}\${json(run.to)[1..2]}\${run.tag}") }
    "\${r.lane} \${r.width} \${r.hidden} \${r.node_hidden} \${r.tag} \${json(r.into)}\${json(r.out)}\${json(r.through)}\${json(r.tags_top)}\${json(r.tags_bottom)} \${std.text.join(runs, " ")} \${graph_columns(r)}"
}`,
  `priv fn trail(text: str, expanded: Vec<str>, most: u64, keep: bool) -> str {
    let graph = graph_of(text)
    let visible = visible_rows(graph, set_of(expanded))
    lanes_text(graph, visible, LaneLayout.new(most, keep), Map.new())
}`,
  `priv fn grown(text: str, pages: Vec<u64>) -> str {
    let commits = read<Vec<HistoryCommit>>(text)
    let graph = CommitGraph.new([])
    for size in pages { CommitGraph.update(mut graph, [commits[i].clone() for i in 0..size]) }
    shape(graph)
}`,
  `priv fn branches(text: str, list: str, base: Option<str>, expanded: Vec<str>, only: i64) -> str {
    let graph = graph_of(text)
    let model = BranchModel.of(graph, read<Vec<CommitBranch>>(list), base, ${NOW})
    let visible = visible_rows(graph, set_of(expanded), model.owner, only)
    items([json(model), lanes_text(graph, visible, model.lanes(), model.head_tags())])
}`,
];

const shape = (graph) => {
  const plain = (array) => Array.from(array.subarray(0, graph.size));
  return wire([plain(graph.depth), plain(graph.owner), plain(graph.end), plain(graph.children), mergeIds(graph)]);
};
const laneRow = ({ lane, width, into, out, through, hidden, nodeHidden, tagsTop, tagsBottom, tag }) => {
  const tags = (list) => Array.from({ length: width }, (_, at) => list[at] ?? 0);
  return `${lane} ${width} ${hidden} ${nodeHidden} ${tag} ${[into, out, through, tags(tagsTop), tags(tagsBottom)].map(wire).join("")}`;
};
const runText = ({ lane, from, to, tag }) => `${lane}${from[0]}${to[0]}${tag}`;
const lanes = (graph, visible, options) => {
  const layout = createLaneLayout(graph, visible, options);
  const rows = Array.from({ length: layout.count }, (_, at) => layout.at(at));
  return [Array.from(visible.rows), Array.from(visible.position), rows.map((row) => `${laneRow(row)} ${runsOf(row).map(runText).join(" ")} ${graphColumns(row)}`).join("; ")];
};
const inputs = [];
const text = (commits) => {
  const json = JSON.stringify(commits.map(forBlood));
  if (!inputs.includes(json)) inputs.push(json);
  return `history(${inputs.indexOf(json)})`;
};
const ids = (list) => (list.length === 0 ? "[]" : JSON.stringify(list));

const merge = (id, ...parents) => ({ id, parents, message: `Merge ${id}`, date: "2026-05-04T09:00:00Z" });
const samples = [
  [],
  chain(1),
  chain(6),
  [merge("m", "a", "b"), merge("b", "c"), merge("a", "c"), merge("c")],
  [merge("m", "a", "x", "y", "z"), merge("x", "a"), merge("y", "a"), merge("z", "a"), merge("a")],
  [merge("m", "a", "x"), merge("x", "y", "w"), merge("w", "y"), merge("y", "a"), merge("a", "gone")],
  [merge("a", "c"), merge("b", "c"), merge("c", "d"), merge("e", "d"), merge("d")],
  [merge("o", ...Array.from({ length: 16 }, (_, i) => `p${i}`)), ...Array.from({ length: 16 }, (_, i) => merge(`p${i}`, "r")), merge("r")],
  ...Array.from({ length: 10 }, (_, seed) => history(seed + 1, 26, { missing: seed % 2 === 0 })),
  ...Array.from({ length: 4 }, (_, seed) => history(seed + 50, 60, { lines: 18, most: 9, linear: 1, missing: true })),
];

test("a graph nests what each merge brought in", samples.map((commits) => [`shape(graph_of(${text(commits)}))`, shape(createCommitGraph(commits))]));

test(
  "older pages give the same graph as the whole history",
  samples.slice(8).map((commits) => {
    const pages = [1, 7, 7, 20, commits.length].map((size) => Math.min(size, commits.length));
    let graph;
    for (const size of pages) graph = updateCommitGraph(graph, commits.slice(0, size));
    return [`grown(${text(commits)}, [${pages}])`, shape(graph)];
  }),
);

{
  const rows = [];
  samples.forEach((commits, at) => {
    const next = seeded(at + 400);
    const graph = createCommitGraph(commits);
    const all = mergeIds(graph);
    for (const open of [[], all, all.filter(() => next(2) === 0)]) {
      if (open.length === 0 && open !== undefined && rows.at(-1)?.at === at) continue;
      const keep = next(2) === 0;
      const most = at < 8 ? 12 : [12, 3, 1, 8][next(4)];
      const row = [`trail(${text(commits)}, ${ids(open)}, ${most}, ${keep})`, wire(lanes(graph, visibleRows(graph, new Set(open)), { maxLanes: most, keepLanes: keep }))];
      row.at = at;
      rows.push(row);
    }
  });
  test("the lanes of every row that shows", rows);
}

const branchFor = ({ name, head, ahead, behind, updatedAt, author }) => ({ name, head, ahead: ahead ?? null, behind: behind ?? null, updated_at: updatedAt ?? null, author: author ?? null });
{
  const names = ["main", "feature/entregas", "fix/ñandú-😀", "docs", "release-2", "work/a", "work/b", "z"];
  const rows = [];
  samples.slice(3).forEach((commits, at) => {
    const next = seeded(at + 900);
    const dated = commits.map((commit, i) => ({ ...commit, author: i % 3 === 0 ? undefined : `Person ${i % 4}` }));
    const graph = createCommitGraph(dated);
    const list = names.slice(0, 2 + next(7)).map((name, i) => ({
      name,
      head: i === 0 ? commits[0].id : next(9) === 0 ? "unknown" : commits[next(commits.length)].id,
      ...(next(4) === 0 ? { ahead: next(9), behind: next(9) } : {}),
      ...(next(3) === 0 ? { updatedAt: new Date(NOW - next(90) * 86_400_000).toISOString() } : {}),
      ...(next(3) === 0 ? { author: "Ada" } : {}),
    }));
    const base = next(5) === 0 ? undefined : "main";
    const model = createBranchModel(graph, list, { base, now: NOW });
    const only = next(2) === 0 || model.active.length === 0 ? -1 : next(model.active.length);
    const open = mergeIds(graph).filter(() => next(2) === 0);
    const skip = only < 0 ? undefined : (row) => model.owner[row] >= 0 && model.owner[row] !== only;
    const visible = visibleRows(graph, new Set(open), skip);
    const info = ({ name, head, ahead, behind, updatedAt, author, tag, mergeBase, state }) => ({ name, head, ahead, behind, updated_at: updatedAt, author, tag, merge_base: mergeBase, state });
    const drawn = lanes(graph, visible, { maxLanes: 8, keepLanes: true, headTag: headTagOf(model), reserve: model.base ? [{ id: model.base.head, tag: 0 }] : undefined });
    rows.push([
      `branches(${text(dated)}, ${lit(JSON.stringify(list.map(branchFor)))}, ${opt(base)}, ${ids(open)}, ${only})`,
      wire([{ all: model.all.map(info), active: model.active.map((x) => model.all.indexOf(x)), owner: Array.from(model.owner) }, drawn]),
    ]);
  });
  test("branches against their base, and their lanes", rows);
}

const messages = [
  "",
  "Add deliveries",
  "Merge branch 'feature/entregas' into main",
  "Merge remote-tracking branch 'origin/main' into work/x",
  "Merge branches 'a' into b",
  "Merge a into b",
  "Merge a into b ",
  "Merge branch 'a' of https://example.test/x.git into 'b'",
  "Merge branch 'ñ' into main",
  "Merge pull request #41 from ada/fix-login",
  "Merge pull request #41 from ada/fix login",
  "Merge a into b\n",
  "Fix `src/a.ts` and `branch:fix/x` with `run()`",
  "`branch:` empty and `` nothing",
  "`a.verylongext` `a.b` `c:\\x` `.env` `v1.2` `end.`",
  "open ` tick only",
  "a `two\nlines` b `c`",
  "Año `lib/cañón.ts` 😀 `😀`",
  "```code``` `x`",
];
const piece = ({ type, text, path, name }) => ({ [type[0].toUpperCase() + type.slice(1)]: { 0: text ?? path ?? name } });
test("a subject in pieces", messages.map((message) => [`json(message_pieces(${lit(message)}))`, wire(parseCommitMessage(message).map(piece))]));
test("a subject as plain text", messages.map((message) => [`commit_subject(${lit(message)})`, commitSubject({ message })]));

{
  const commits = messages.map((message, i) => ({ id: `${i}abcdef${i}`.padEnd(12, "0"), parents: [], message, date: "2026-05-04T09:00:00Z" }));
  const graph = createCommitGraph(commits);
  const find = createCommitFinder(graph);
  const refs = ["5abcdef50000", " add DELIVERIES ", "AÑO lib/cañón.ts 😀 😀", "fix src/a.ts and fix/x with run()", "11ab", "1ab", "10abc", "nothing", "", "12abcdef12000"];
  test("a commit by id, subject or start of its hash", refs.map((ref) => [
    `json(find_commit(graph, ${lit(ref)}))`,
    wire(find(ref) === undefined ? null : graph.rowOf.get(find(ref).id)),
  ]), [`let graph = graph_of(${text(commits)})`]);
}

write([...helpers, `priv fn history(at: u64) -> str {
    match at {
${inputs.map((json, at) => `        ${at} => ${lit(json)},`).join("\n")}
        _ => "[]",
    }
}`]);
