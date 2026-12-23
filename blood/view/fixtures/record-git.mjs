import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createElement } from "react";
import { CheckoutStatus, upstreamText } from "@/components/nf/git/checkout-status";
import { GitTab } from "@/components/nf/git/git-tab";
import {
  boardViewHref, parseBoardView, parseGitTabLocation, repoName, shortWorktreePath, toHistoryCommits, toRepository, toTreeFiles,
  upstreamHeadOf, withoutGitLocation, worktreeBranchLabel, worktreeCounts, worktreeOf,
} from "@/components/nf/git/git-model";
import { WorktreePane } from "@/components/nf/git/worktree-pane";
import { labelOf } from "@/components/nf/git/worktree-select";
import { CommitHistory } from "@/components/ui/commit-history";
import { CommitDetails, commitHistoryLabels, commitName } from "@/components/ui/commit-history-row";
import { unpushedCount } from "@/components/ui/commit-history-rows";
import { workingTreeText } from "@/components/ui/commit-working-tree-row";
import { fileKinds, GitTree } from "@/components/ui/git-tree";
import { RepositoryState, repositorySelectLabels } from "@/components/ui/repository-select";
import { createBranchModel } from "@/lib/commit-branches";
import { createCommitGraph, mergeIds } from "@/lib/commit-graph";
import { indexGitFiles, parentsOf } from "@/lib/git-status";
import { treeFromPaths, visibleTreeRows } from "@ui-sdk/react/tree";
import { lit, opt, read, suite, variant, wire } from "./blood-test.mjs";
import { forBlood, history } from "./histories.mjs";
import { zone } from "./zones.mjs";

const { test, write } = suite("git");
const NOW = Date.parse("2026-05-05T10:00:00Z");
Date.now = () => NOW;
const LOCATION = "nf.view.GitLocation";
const texts = (node, selector) => [...node.querySelectorAll(selector)].map((x) => x.textContent);
const place = (location = {}) => ({ repo: null, branch: null, commit: null, worktree: null, ...location });

const searches = [
  "", "?", "?view=git&repo=api&branch=main&commit=9be07d2&worktree=C%3A%2Fwork%2Fledger%2Ffeat", "?view=git&repo=&branch=&worktree=",
  "?view=telemetry", "?view=inbox", "view=git&repo=a+b%2Bc", "?repo=%E0%A4%A&branch=100%&commit=%zz&&=x&worktree", "?repo=a&repo=b&view=Git",
  "?branch=feature%2Fa%C3%B1o-%F0%9F%98%80&repo=a%3Db=c",
];
test("the tab's place in the address", searches.map((x) => [`json(GitLocation.parse(${lit(x)}))`, wire(parseGitTabLocation(x))]));
test("the view in the address", searches.map((x) => [`json(BoardView.parse(${lit(x)}))`, wire(parseBoardView(x))]));
{
  const hrefs = ["http://localhost:4646/", "http://localhost:4646/?project=N%20F&view=git&repo=api&branch=main&commit=9be07d2&x=a%2Ab~(c)'", "http://127.0.0.1:4646/board?view=inbox&project=a+b&view=tasks#here", "http://localhost:4646?project=%C3%B1"];
  const places = [place(), place({ repo: "api", commit: "9be07d2", worktree: "C:/work/ledger/a b~(ñ)*'😀" }), place({ repo: ".", branch: "fix/a&b=c#d?e+f%" })];
  test("addresses of each view", hrefs.flatMap((href) => [
    ...["tasks", "inbox", "telemetry", "git"].flatMap((view) => places.map((git) => [`board_view_href(${lit(href)}, ${variant(view)}, ${read(LOCATION, git)})`, boardViewHref(href, view, git)])),
    [`without_git_location(${lit(href)})`, withoutGitLocation(href)],
  ]));
}

const repo = (over = {}) => ({ id: "api", path: "C:/work/ledger/api", branch: "main", head: "f".repeat(40), dirty: false, uncommitted: 0, ahead: 0, behind: 0, upstream: "origin/main", remote: "git@example.test:acme/api.git", commits: 120, ...over });
const repos = [
  repo(), repo({ ahead: 2, behind: null }), repo({ ahead: 0, behind: 12, uncommitted: 3, dirty: true }), repo({ ahead: 1, behind: 2, branch: null }),
  repo({ upstream: null, ahead: null, behind: null }), repo({ upstream: null, remote: null, ahead: null, behind: null, uncommitted: 1 }), repo({ id: ".", path: "C:\\work\\ledger\\" }),
  repo({ id: ".", path: "/" }), repo({ ahead: null, behind: null }), repo({ ahead: 0, behind: null }), repo({ dirty: true }),
];
const tone = { "text-warning": "warning" };
{
  const rows = [];
  for (const entry of repos) {
    const item = toRepository(entry);
    const node = await globalThis.draw(createElement(RepositoryState, { repository: item, labels: repositorySelectLabels }), 400);
    rows.push([
      `repository_text(${read("nf.contracts.GitRepo", entry)})`,
      wire([item.value, item.name, item.path, item.branch ?? null, [...node.children].map((x) => x.textContent), upstreamText(entry)]),
    ]);
  }
  test("a repository in its picker and against its upstream", rows);
}
{
  const rows = [];
  for (const entry of repos) for (const [branch, commits] of [["main", 3], ["main", 0], [null, 0]]) {
    const node = await globalThis.draw(createElement(CheckoutStatus, { repo: entry, branch, commits }), 400);
    rows.push([`status_text(${read("nf.contracts.GitRepo", entry)}, ${opt(branch)}, ${commits})`, node.textContent]);
  }
  test("the line over the history", rows);
}

const change = (path, status = "modified", from = null) => ({ path, status, from, additions: 1, deletions: 0 });
const set = (...files) => ({ files, patch: "", truncated: false });
const worktree = (over = {}) => ({ repo: ".", path: "C:/work/ledger", branch: "main", head: "f".repeat(40), staged: set(), unstaged: set(), untracked: set(), untrackedTruncated: false, ...over });
const worktrees = [
  worktree(), worktree({ staged: set(change("a.ts"), change("b.ts")), unstaged: set(change("a.ts"), change("c.ts")), untracked: set(change("new.ts", "added")) }),
  worktree({ untracked: set(change("x.md"), change("y.md")), branch: null, head: null, path: "/w/one/two/three", untrackedTruncated: true }),
  worktree({ staged: set(change("a.ts")), path: "/w" }),
];
{
  const rows = [];
  for (const entry of worktrees) {
    const counts = worktreeCounts(entry);
    const drawn = await globalThis.draw(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(WorktreePane, { worktree: entry })), 600);
    const [placeText, countsText] = [...drawn.querySelectorAll("header span.flex-wrap")].map((x) => x.textContent);
    rows.push([`worktree_text(${read("nf.contracts.GitWorktree", entry)})`, wire([counts, counts.files > 0 ? workingTreeText(counts, commitHistoryLabels).name : "", placeText, countsText])]);
  }
  test("the changes of a checkout", rows);
}
const entry = (over = {}) => ({ path: "C:/work/ledger", branch: "main", head: "f".repeat(40), main: true, locked: false, prunable: false, ...over });
const entries = [entry(), entry({ path: "/w/ledger-feat", branch: "feat/git", main: false }), entry({ path: "/w/x/ledger-gone", branch: null, main: false, prunable: true }), entry({ path: "/", branch: null, head: null, main: false, locked: true })];
test("a worktree in its picker", entries.map((x) => [`worktree_option_text(${read("nf.contracts.GitWorktreeEntry", x)})`, wire([labelOf(x), worktreeBranchLabel(x), shortWorktreePath(x.path)])]));
test("the worktree picked", [null, "/w/ledger-feat", "/w/x/ledger-gone", "/w/elsewhere"].flatMap((path) => [entries, entries.slice(1), []].map((list) => [
  `json(picked_worktree(${read("Vec<nf.contracts.GitWorktreeEntry>", list)}, ${opt(path)}))`, wire(worktreeOf(list, path) ?? null),
])));

const commit = (over = {}) => ({ sha: "9be07d2".padEnd(40, "0"), parents: ["abcde".padEnd(40, "1")], author: "Ada", email: "ada@example.test", date: "2026-05-04T10:00:00Z", subject: "Rate-limit `src/a.ts`", body: "", refs: [], filesChanged: 3, insertions: 1200, deletions: 1, ...over });
const commits = [
  commit({ refs: ["HEAD -> main", "origin/main", "tag: v1.2.0", "tag: "], body: "Longer story.\n" }), commit({ sha: "a".repeat(40), filesChanged: null, insertions: null, deletions: null, body: "  \n" }),
  commit({ sha: "b".repeat(40), insertions: null }), commit({ sha: "c".repeat(40), insertions: 0, deletions: 7, filesChanged: 1, parents: [] }), commit({ sha: "d".repeat(40), refs: ["origin/main", "origin/x"], parents: ["1".repeat(40), "2".repeat(40)] }),
];
const API = "Vec<nf.contracts.GitCommit>";
test("the API's commits in the history", [
  [`json(history_commits(${read(API, commits)}))`, wire(toHistoryCommits(commits).map(forBlood))],
  ...[null, "origin/main", "origin/x", "origin/y"].map((name) => [`json(upstream_head(${read(API, commits)}, ${opt(name)}))`, wire(upstreamHeadOf(commits, name) ?? null)]),
]);

{
  const labels = commitHistoryLabels;
  const list = [
    ...toHistoryCommits(commits),
    { id: "e".repeat(40), parents: [], message: "Being written", date: "2026-05-05T09:59:50Z", status: "pending", tags: [{ label: "Draft" }] },
    { id: "f".repeat(40), parents: [], message: "Merge a into b", date: "2024-02-29T23:30:00Z", unpushed: true, body: "One\n\ntwo" },
  ];
  const heads = createBranchModel(createCommitGraph(list), [{ name: "main", head: list[0].id }, { name: "fix/a", head: list[0].id, ahead: 1200, behind: 0 }], { base: "main", now: NOW }).all;
  const names = [], details = [];
  for (const item of list) {
    const value = read("HistoryCommit", forBlood(item));
    names.push([`commit_name(${value}, ${NOW})`, commitName(item, { now: NOW, labels })]);
    names.push([`commit_name(${value}, ${NOW}, heads, true)`, commitName(item, { now: NOW, labels }, heads, true)]);
    for (const at of ["Europe/Madrid", "UTC"]) {
      const node = await globalThis.draw(createElement(CommitDetails, { commit: item, id: "x", context: { now: NOW, labels, timeZone: at, copied: null, copyHash() {} } }), 500);
      details.push([`details_text(CommitDetails.of(${value}, ${at === "UTC" ? "utc" : "madrid"}, madrid))`, texts(node, "p").map((x) => x.replace(/\s+/g, " ")).join(" / ")]);
    }
  }
  const info = heads.map(({ name, head, ahead, behind, updatedAt, author, tag, mergeBase, state }) => ({ name, head, ahead, behind, updated_at: updatedAt, author, tag, merge_base: mergeBase, state }));
  test("what a row is read as", names, [`let heads = ${read("Vec<BranchInfo>", info)}`]);
  test("what a row shows under it", details, [`let utc = Zone.utc()`, `let madrid = ${read("Zone", zone("Europe/Madrid"))}`]);
}
{
  const rows = [];
  for (const seed of [3, 4, 7, 11, 12]) {
    const list = history(seed, 24, { missing: true }).map((x, i) => ({ ...x, ...(i % 7 === 2 ? { unpushed: true } : {}), ...(i === 0 && seed === 4 ? { status: "pending" } : {}) }));
    const graph = createCommitGraph(list);
    for (const [open, upstreamHead] of [[[], list[5].id], [mergeIds(graph), undefined], [mergeIds(graph).filter((_, i) => i % 2 === 0), "unknown"]]) {
      const node = await globalThis.draw(createElement(CommitHistory, { "aria-label": "History", commits: list, expanded: open, upstreamHead, now: NOW, timeZone: "Europe/Madrid" }), 600);
      const drawn = [...node.querySelectorAll("[data-slot=commit-row]")].map((row) => [
        row.style.getPropertyValue("--indent"), row.style.getPropertyValue("--indent-below"), row.querySelector("[data-slot=commit-node]").dataset.node,
        row.querySelector("time")?.textContent ?? "Committing", row.querySelector("time")?.title ?? "",
      ].join(" "));
      const header = node.querySelector("[data-slot=commit-history-unpushed]")?.textContent ?? "";
      rows.push([`rows_text(${lit(JSON.stringify(list.map(forBlood)))}, ${open.length === 0 ? "[]" : JSON.stringify(open)}, ${opt(upstreamHead)}, madrid)`, `${drawn.join("; ")} | ${header} | ${unpushedCount(list, upstreamHead === list[5].id ? 5 : -1)}`]);
    }
  }
  test("the rows the history draws", rows, [`let madrid = ${read("Zone", zone("Europe/Madrid"))}`]);
}

{
  const lists = [
    [], ["a.ts"], ["src/b.ts", "README.md", "src/a.ts", "docs/guía/uno.md", "src/lib/x.ts", "a.ts", "src/lib/x.ts", "Zeta/z", "empty/", "src/new/", "docs/😀.png"],
    ["a/b/c/d/e", "a/b", "a/b/f", "a", "a/"],
  ];
  const flat = (items, level = 1, out = []) => {
    for (const item of items) {
      const at = out.push([item.value, item.label, item.children !== undefined, level]) - 1;
      if (item.children) flat(item.children, level + 1, out);
      out[at].push(out.length);
    }
    return out;
  };
  test("a tree from paths", lists.map((paths) => [`tree_text(${paths.length === 0 ? "[]" : wire(paths)})`, flat(treeFromPaths(paths)).map((x) => x.join(" ")).join("; ")]));
  const open = [["src"], ["src", "docs/guía", "src/lib"], ["docs", "docs/guía", "gone"]];
  test("the nodes that show", open.map((expanded) => {
    const all = flat(treeFromPaths(lists[2]));
    return [`shown_text(${wire(lists[2])}, ${wire(expanded)})`, visibleTreeRows(treeFromPaths(lists[2]), expanded).map(({ item, level }) => `${level} ${item.value}`).join("; ")];
  }));
  test("the folders of a path", ["a", "a/b/c.ts", "", "a/b/"].map((path) => [`json(parent_folders(${lit(path)}))`, wire(parentsOf(path))]));
  const kinds = ["a.ts", "a.TSX", "a.cjs", "a.mjsx", "x.d.ts", "a.css", "a.yaml", "a.yml", "bun.lock", "a.toml", "a.jpeg", "a.svg", "a.mdx", "README", "docs/readme-es", "LICENSE.html", "license.bin", "CHANGELOG/x", "Makefile", ".gitignore", ".ts", "a.", "a.ts/b", "myREADME", "a.b|c", "año.go"];
  test("what a file holds", kinds.map((path) => [`json(FileKind.of(${lit(path)}))`, wire(fileKinds.find(([pattern]) => pattern.test(path))?.[1] ?? "other")]));
  const changes = [change("src/b.ts"), change("docs/guía/uno.md", "renamed", "docs/one.md"), change("src/lib/x.ts", "deleted"), change("a.ts", "copied", "b.ts"), change("README.md", "unknown"), change("docs/😀.png", "added"), change("gone.ts"), change("Zeta/z", "type_changed")];
  const files = toTreeFiles(lists[2], changes);
  const node = await globalThis.draw(createElement(GitTree, { "aria-label": "Files", files }), 500);
  const drawn = [...node.querySelectorAll("[role=treeitem]")].map((row) => [
    row.style.getPropertyValue("--tree-level"), row.dataset.status ?? "", row.getAttribute("aria-expanded") ?? "", [...row.querySelectorAll("[title]")].map((x) => x.title).join(""),
    texts(row, ".truncate").join(""), texts(row, ".sr-only").join(""), texts(row, "[data-slot=git-tree-status]").join(""), row.querySelector("[data-slot=git-tree-changed]") ? "dot" : "",
  ].join("|"));
  test("the files at a commit", [[`git_tree_text(${wire(lists[2])}, ${read("Vec<nf.contracts.GitFileChange>", changes)})`, drawn.join("\n")]]);
}

{
  const scenes = [];
  const main = entry({ path: "C:/work/ledger/api" });
  const feat = entry({ path: "/w/api-feat", branch: "feat/git", main: false });
  const branch = (name) => ({ name, head: "a", current: name === "main", upstream: null, ahead: null, behind: null, unpushed: null, base: "main", updatedAt: null, author: null });
  const dirty = worktree({ staged: set(change("a.ts")) });
  const base = { repos: [repo(), repo({ id: "web", dirty: true })], worktrees: [main, feat], branches: [branch("main"), branch("feat/git")], log: { commits, total: 5, next: null }, changes: worktree(), location: place(), wide: true, project: "Ledger" };
  for (const scene of [
    {}, { wide: false }, { project: null }, { repos: [] }, { location: place({ repo: "web" }), changes: dirty }, { location: place({ repo: "web" }) }, { location: place({ repo: "web" }), changes: dirty, wide: false },
    { location: place({ worktree: "/w/api-feat" }) }, { location: place({ worktree: "/w/api-feat" }), changes: dirty }, { location: place({ worktree: "/w/gone", branch: "feat/git" }) }, { location: place({ worktree: "/w/api-feat" }), worktrees: "wait" },
    { location: place({ worktree: "/w/api-feat" }), worktrees: "fail" }, { location: place({ commit: "9be07d2" }) }, { location: place({ repo: "gone", branch: "lost" }) }, { log: { commits: [], total: 0, next: null } },
    { branches: [branch("main")], worktrees: [main] }, { log: "wait" }, { log: "wait", wide: false }, { changes: "wait", location: place({ repo: "web" }) }, { api: "/elsewhere" },
  ]) scenes.push({ ...base, ...scene });
  const rows = [];
  for (const scene of scenes) {
    const asked = new Set();
    globalThis.fetch = (url) => {
      asked.add(url);
      const route = /\/api\/git\/(\w+)\?/.exec(url)[1];
      const body = { repos: scene.repos, worktrees: scene.worktrees, branches: scene.branches, log: scene.log, worktree: scene.changes, commit: { commit: commits[0], parent: null, files: [], patch: "", truncated: false, tree: [], treeTruncated: false } }[route];
      if (body === "wait") return new Promise(() => {});
      return Promise.resolve(body === "fail" ? { ok: false, status: 500, json: async () => ({ error: "no" }) } : { ok: true, status: 200, json: async () => structuredClone(body) });
    };
    window.matchMedia = (query) => ({ matches: query.includes("min-width") ? scene.wide : !scene.wide, addEventListener() {}, removeEventListener() {} });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const api = scene.api ?? "http://localhost:4646/api/board";
    const node = await globalThis.draw(createElement(QueryClientProvider, { client }, createElement(GitTab, { api, project: scene.project, timeZone: "UTC", location: scene.location, onLocationChange() {} })), 1200);
    for (let i = 0; i < 8; i += 1) await act(async () => new Promise((done) => setTimeout(done, 1)));
    const routed = scene.location.commit !== null;
    const pane = node.querySelector("section[aria-label^='Commit ']") ? "commit" : node.querySelector("section[aria-label='Uncommitted changes']") ? "changes" : /No uncommitted changes in [^.]*\./.exec(node.textContent)?.[0] ?? (/No commit selected|No repositories/.exec(node.textContent)?.[0] ?? "");
    const loading = scene.changes === "wait" || scene.worktrees === "wait" || (scene.log === "wait" && scene.wide);
    const value = (x) => (typeof x === "string" ? ".None" : `.Some(${x})`);
    rows.push([
      `tab_text(${lit(api)}, ${opt(scene.project)}, ${read("Vec<nf.contracts.GitRepo>", scene.repos)}, ${typeof scene.worktrees === "string" ? ".None" : `.Some(${read("Vec<nf.contracts.GitWorktreeEntry>", scene.worktrees)})`}, ${scene.worktrees === "wait"}, ${read("Vec<nf.contracts.GitBranch>", scene.branches)}, ${typeof scene.log === "string" ? ".None" : `.Some(${read(API, scene.log.commits)})`}, ${typeof scene.changes === "string" ? ".None" : `.Some(${read("nf.contracts.GitWorktree", scene.changes)})`}, ${read(LOCATION, scene.location)}, ${scene.wide})`,
      wire([[...asked].sort(), routed ? "page" : loading ? "loading" : pane, node.querySelector("[role=combobox][aria-label=Branch], button[aria-label=Branch]") !== null]),
    ]);
  }
  test("what the tab reads and shows", rows);
}

write([
  `priv fn plain(pieces: Vec<MessagePiece>) -> str {
    let out = ""
    for piece in pieces {
        out.push(match piece {
            .Text(text) => text.clone(),
            .File(text) => text.clone(),
            .Branch(text) => text.clone(),
            .Code(text) => text.clone(),
        })
    }
    out
}`,
  `priv fn repository_text(repo: nf.contracts.GitRepo) -> str {
    let item = RepositoryOption.of(repo)
    items([json(item.value), json(item.name), json(item.path), json(item.branch), json([badge.text.clone() for badge in item.badges]), json(upstream_text(repo))])
}`,
  `priv fn status_text(repo: nf.contracts.GitRepo, branch: Option<str>, commits: u64) -> str {
    if CheckoutStatus.of(repo, branch, commits) is .Some(status) { plain(status.pieces) } else { "" }
}`,
  `priv fn worktree_text(worktree: nf.contracts.GitWorktree) -> str {
    let counts = WorktreeCounts.of(worktree)
    let heading = WorktreeHeading.of(worktree)
    let name = if WorkingTreeRow.of(counts) is .Some(row) { row.name.clone() } else { "" }
    items([json(counts), json(name), json(plain(heading.place)), json(std.text.join(heading.counts, "·").replace("·the", "· the"))])
}`,
  `priv fn worktree_option_text(entry: nf.contracts.GitWorktreeEntry) -> str {
    let item = WorktreeOption.of(entry)
    items([json(item.label), json(item.branch_label), json(item.short_path)])
}`,
  `priv fn details_text(d: CommitDetails) -> str {
    let head = if d.author is .Some(name) { "$name·\${d.instant}" } else { d.instant.clone() }
    let line = d.hash.clone()
    if d.files is .Some(files) { line.push("·$files\${d.additions}\${d.additions_spoken}\${d.deletions}\${d.deletions_spoken}") }
    let parts = [head, line]
    let body = if d.body is .Some(text) { " / \${std.text.join([word.clone() for word in text.replace("\\n", " ").split(" ") if word.len() > 0], " ")}\${if text.ends_with("\\n") { " " } else { "" }}" } else { "" }
    "\${parts[0]} / \${parts[1]}$body"
}`,
  `priv fn open_set(ids: Vec<str>) -> Set<str> {
    let out: Set<str> = Set.new()
    for id in ids { out.insert(id.clone()) }
    out
}`,
  `priv fn rows_text(text: str, open: Vec<str>, upstream: Option<str>, zone: Zone) -> str {
    let graph = CommitGraph.new(read<Vec<HistoryCommit>>(text))
    let visible = visible_rows(graph, open_set(open))
    let layout = LaneLayout.new()
    LaneLayout.reach(mut layout, graph, visible, visible.rows.len(), Map.new())
    let head: Option<u64> = if upstream is .Some(id) { graph.row_of(id) } else { .None }
    let rows: Vec<str> = []
    for at in 0..visible.rows.len() {
        let row = CommitRow.of(graph, visible.rows[at], layout.rows[at], head, ${NOW}, zone, zone)
        rows.push("\${row.indent} \${row.indent_below} \${json(row.node).replace("\\"", "")} \${row.when} \${if row.node == .Pending { "" } else { row.instant }}")
    }
    let count = unpushed_count(graph.commits, head)
    "\${std.text.join(rows, "; ")} | \${if count > 0 { unpushed_text(count) } else { "" }} | $count"
}`,
  `priv fn tree_text(paths: Vec<str>) -> str {
    std.text.join(["\${node.path} \${node.label} \${node.folder} \${node.level} \${node.end}" for node in tree_from_paths(paths)], "; ")
}`,
  `priv fn shown_text(paths: Vec<str>, open: Vec<str>) -> str {
    let tree = tree_from_paths(paths)
    std.text.join(["\${tree[at].level} \${tree[at].path}" for at in visible_nodes(tree, open_set(open))], "; ")
}`,
  `priv fn git_tree_text(paths: Vec<str>, changes: Vec<nf.contracts.GitFileChange>) -> str {
    let tree = GitTree.of(paths, changes)
    let lines: Vec<str> = []
    for at in visible_nodes(tree.nodes, tree.changed_folders) {
        let row = tree.row(at, tree.changed_folders)
        let status = if row.status is .Some(mark) { json(mark).replace("\\"", "") } else { "" }
        let mark = if row.status is .Some(mark) { mark.mark() } else { "" }
        let open = if row.folder { "\${row.expanded}" } else { "" }
        lines.push("\${row.level}|$status|$open|\${row.title ?? ""}|\${row.label}|\${row.spoken}|$mark|\${if row.changed_folder { "dot" } else { "" }}")
    }
    std.text.join(lines, "\\n")
}`,
  `priv fn tab_text(
    api: str,
    project: Option<str>,
    repos: Vec<nf.contracts.GitRepo>,
    worktrees: Option<Vec<nf.contracts.GitWorktreeEntry>>,
    pending: bool,
    branches: Vec<nf.contracts.GitBranch>,
    log: Option<Vec<nf.contracts.GitCommit>>,
    changes: Option<nf.contracts.GitWorktree>,
    location: GitLocation,
    wide: bool,
) -> str {
    let checkout: Option<GitCheckout> = if project is .None { .None } else { GitCheckout.of(repos, worktrees, pending, location) }
    let shown = ""
    let pane: GitPane = .Hidden
    let switcher = false
    if checkout is .Some(at) {
        let counts: Option<WorktreeCounts> = if changes is .Some(found) { .Some(WorktreeCounts.of(found)) } else { .None }
        if at.awaiting { counts = .None }
        let commits = log ?? []
        let waiting = at.awaiting || log is .None
        let newest: Option<str> = if commits.len() > 0 { .Some(commits[0].sha.clone()) } else { .None }
        let maybe = at.maybe_dirty(if at.reads_changes() { counts } else { .None })
        pane = GitPane.of(if waiting { .None } else { .Some(git_selection(.None, at.selection_key("x"), maybe, newest)) }, wide)
        switcher = !waiting && at.switcher(branches).len() > 0
        shown = match pane {
            .Hidden => "",
            .Loading => "loading",
            .Empty => NO_COMMIT_SELECTED,
            .Commit(_) => "commit",
            .Changes => if counts is .Some(found) { if found.files > 0 { "changes" } else { no_changes_text(changes_path(changes)) } } else { "loading" },
        }
        if location.commit is .Some(_) {
            shown = "page"
            switcher = false
        }
    } else if project is .Some(_) { shown = NO_REPOSITORIES }
    let asked = [request.href.clone() for request in git_tab_requests(if project is .Some(name) { .Some(GitApi.of(api, name)) } else { .None }, checkout, location, pane)]
    items([json(nf.domain.sorted_units(asked)), json(shown), json(switcher)])
}`,
  `priv fn changes_path(changes: Option<nf.contracts.GitWorktree>) -> str { if changes is .Some(found) { found.path.clone() } else { "" } }`,
]);
process.exit(0);
