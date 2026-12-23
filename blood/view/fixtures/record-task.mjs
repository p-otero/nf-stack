import { act, createElement } from "react";
import { retryNotice, reviewTask, revisionOf } from "@/board-data";
import { uncommittedText } from "@/components/nf/branch-badges";
import { deliveryText, deliveryTone, isWaiting, mayRetry } from "@/components/nf/notice-wording";
import { withStaleAcceptance } from "@/components/nf/stale-acceptance";
import { TaskChangeList } from "@/components/nf/task-change-list";
import { TaskEvidence } from "@/components/nf/task-evidence";
import * as data from "@/components/nf/task-git-data";
import { TaskGitLine } from "@/components/nf/task-git-line";
import { stateText } from "@/components/nf/task-git-state";
import { TaskStatsStrip } from "@/components/nf/task-stats-strip";
import { toPatchSet } from "@/components/nf/git/patch-set";
import { AttemptTimeline } from "@/components/ui/attempt-timeline";
import { countAcceptance, formatAcceptanceSummary } from "@/components/ui/acceptance-list";
import { resolveLabels } from "@/components/ui/agent-task-labels";
import { TaskDetailContent } from "@/components/ui/task-detail-content";
import { UsageGrid } from "@/components/ui/usage-grid";
import { needsDecision } from "@/lib/agent-task-board-model";
import { lit, opt, read, suite, variant, wire } from "./blood-test.mjs";
import { attempts, task, tasks, usage } from "./task-samples.mjs";
import { zone } from "./zones.mjs";

const { test, write } = suite("task");
const NOW = Date.parse("2026-05-05T10:00:00Z");
Date.now = () => NOW;
const contract = (name, value) => read(`nf.contracts.${name}`, value);
const text = async (element) => (await globalThis.draw(element, 900)).textContent;
const thrown = (run) => { try { return run(); } catch (error) { return `! ${error.message}`; } };

const commit = (sha, over = {}) => ({ sha, parents: [], author: "Ana Ñ", email: "ana@example.test", date: "2026-05-05T08:30:00Z", subject: `Change ${sha} 😀`, body: "", refs: [], filesChanged: 1, insertions: 2, deletions: 3, pushed: true, ...over });
const branch = (over = {}) => ({ task: "BX-014", attempt: "BX-014-A1", repo: "api", repoPath: "C:/work/api", name: "feat/año a", head: "9be07d2", base: "main", upstream: "origin/x", ahead: 2, behind: null, unpushed: null, worktree: "C:/work/wt 1", uncommitted: null, commits: [commit("9be07d2aa"), commit("17c0ffee1", { pushed: false, date: "2026-01-02T08:30:00Z" })], commitsTruncated: false, pullRequest: null, ...over });
const change = (path, additions = 4, deletions = 1) => ({ path, status: "modified", from: null, additions, deletions });
const set = (...files) => ({ files, patch: "", truncated: false });
const worktree = (over = {}) => ({ repo: "api", path: "C:/work/wt 1", branch: "x", head: "1", staged: set(change("a"), change("b", null, null)), unstaged: set(change("a")), untracked: set(change("ñ")), untrackedTruncated: true, ...over });
const compare = { base: "main", head: "x", mergeBase: null, ahead: 1, behind: 0, commits: [], commitsTruncated: false, ...set(change("a"), change("b", 120, 0)) };

test("the project of a task key", ["BX-014", "bx9-1", "BX", "-1", "BX-", "BX-1a", "B X-1", "BX-1-2", "", "ñ-1", "9-9"].map((key) => [`project_of_task(${lit(key)}) ?? "! \${bad_task_key_text(${lit(key)})}"`, thrown(() => data.projectOfTask(key))]));
test("links to the Git tab", ["http://localhost:4646/", "http://localhost:4646/?view=inbox&project=N+F&x=1&commit=zz#a"].flatMap((href) => [branch(), branch({ worktree: null, repo: "." })].flatMap((one) => [
  [`branch_history_href(${lit(href)}, ${contract("TaskBranch", one)})`, data.branchHistoryHref(href, one)],
  [`commit_view_href(${lit(href)}, ${contract("TaskBranch", one)}, "17c0ffee1")`, data.commitViewHref(href, one, "17c0ffee1")],
])));

const calls = [];
let answer = [200, null];
globalThis.fetch = async (href, options) => {
  calls.push([href, options?.body]);
  return new Response(answer[1] === undefined ? "<html>" : JSON.stringify(answer[1]), { status: answer[0] });
};
const asked = async (run, status, body) => {
  answer = [status, body];
  calls.length = 0;
  const message = await run().then(() => "", (error) => `${error.name === "TaskChangedError" ? "changed" : error.message}`);
  return [...calls[0], message];
};
{
  const rows = [];
  for (const one of [branch(), branch({ repo: "a&b ñ", base: "release/1 2", head: "x+y" })]) for (const [blood, run] of [
    ["task_branch_request(b.task)", () => data.readTaskBranch(one.task)], ["task_worktree_request(b.task)", () => data.readTaskWorktree(one.task)],
    ["task_compare_request(b)", () => data.readTaskCompare("BX", one.repo, one.base, one.head)], [`task_commit_request(b, "17c0")`, () => data.readCommitDetail("BX", one.repo, "17c0")],
  ]) {
    const [href, , message] = await asked(run, 200, {});
    rows.push([`asked(${blood.replaceAll("b.", `${contract("TaskBranch", one)}.`).replaceAll("(b", `(${contract("TaskBranch", one)}`)})`, `${href} ${message}`]);
  }
  test("what the detail reads", rows);
  const errors = [];
  for (const [status, body] of [[500, { error: "no git" }], [404, {}], [502, undefined], [500, { error: 3 }]]) errors.push([`git_error_text(${status}, ${opt(typeof body?.error === "string" ? body.error : null)})`, (await asked(() => data.readTaskBranch("BX-1"), status, body))[2]]);
  test("a read that failed", errors);
}
test("a task without a branch to show", [["Unavailable", { kind: "unavailable" }], ["Loading", { kind: "loading" }], ["Missing", { kind: "none" }], [`Failed("no ñ")`, { kind: "error", message: "no ñ" }]].map(([blood, state]) => [`TaskBranchState.${blood}.text()`, stateText(state)]));

{
  const worktrees = [
    ["Fetched {}", { kind: "loading" }], [`Fetched { error: .Some("no worktree") }`, { kind: "error", message: "no worktree" }],
    ...[worktree(), worktree({ untracked: set(), untrackedTruncated: false, unstaged: set() }), worktree({ staged: set(), unstaged: set(), untracked: set(), untrackedTruncated: false })].map((x) => [`Fetched { data: .Some(${contract("GitWorktree", x)}) }`, { kind: "ready", worktree: x, changes: data.toWorktreeChanges(x) }]),
  ];
  const compares = [["Fetched {}", {}], [`Fetched { error: .Some("too big") }`, { error: "too big" }], [`Fetched { data: .Some(${contract("GitCompare", compare)}) }`, { set: toPatchSet(compare) }], [`Fetched { data: .Some(${contract("GitCompare", compare)}), error: .Some("late") }`, { set: toPatchSet(compare), error: "late" }]];
  const scenes = [];
  for (const [i, tree] of worktrees.entries()) scenes.push([branch(), tree, compares[i % compares.length]]);
  scenes.push([branch({ worktree: null, base: null, upstream: null, ahead: null, unpushed: 7, pullRequest: { url: "https://example.test/p/9", number: 9, state: null } }), worktrees[0], compares[0]]);
  scenes.push([branch({ ahead: null, behind: 3, unpushed: 0, head: null, commits: [], pullRequest: { url: "https://example.test/p", number: null, state: "open" } }), worktrees[3], compares[0]], [branch(), worktrees[2], compares[3]]);
  const lines = [];
  const lists = [];
  for (const [one, [bloodTree, tree], [bloodCompare, all]] of scenes) {
    const comparable = one.base !== null && one.head !== null;
    const changes = { commits: one.commits, unpushed: one.unpushed ?? one.commits.filter((x) => !x.pushed).length, all: all.set, allLoading: comparable && !all.set && !all.error, allError: comparable && all.error ? { message: all.error, retry() {} } : undefined, worktree: one.worktree === null ? { kind: "none" } : tree };
    const blood = `TaskChanges.of(${contract("TaskBranch", one)}, ${bloodCompare}, ${bloodTree})`;
    const node = await globalThis.draw(createElement(TaskGitLine, { state: { kind: "branch", branch: one }, changes, onOpenHistory() {} }), 900);
    node.querySelectorAll("button").forEach((x) => x.remove());
    lines.push([`line_text(TaskGitLine.of(${contract("TaskBranch", one)}, ${blood}))`, `${node.textContent} ${node.querySelector("a")?.getAttribute("href") ?? ""} ${uncommittedText(changes.worktree) ?? ""}`]);
    const list = await globalThis.draw(createElement(TaskChangeList, { base: one.base ?? one.name, changes, value: "all", onChange() {}, now: NOW }), 900);
    lists.push([`list_text(${blood})`, [...list.querySelectorAll("[role=option], [role=row], li")].filter((x) => !x.querySelector("li")).map((x) => x.textContent).join("\n")]);
  }
  test("the branch line of a task", lines);
  test("the list of a task's changes", lists);
}

{
  const notices = [];
  for (const state of ["pending", "sending", "sent", "failed", "no_coordinator", "expired"]) for (const delivery of [null, "queued", "started"]) for (const reason of [null, "the thread ended"]) notices.push({ id: "n1", state, delivery, reason });
  test("what became of a message", notices.map((x) => [`delivery_text(${contract("TaskNoticeView", x)})`, wire([deliveryText(x), deliveryTone(x), isWaiting(x), mayRetry(x)])]));
}
test("criteria checked before the latest attempt", tasks.map((x) => [`json(with_stale_acceptance(${contract("TaskView", x)}.acceptance))`, wire(withStaleAcceptance(x).acceptance.map(({ text, result, evidence, attempt, staleSince }) => ({ text, result, evidence, attempt, staleSince }))).replace(/,"\w+":null/g, "")]));
test("criteria counted", tasks.map((x) => [`AcceptanceCounts.of(${contract("TaskView", x)}.acceptance).text()`, formatAcceptanceSummary(countAcceptance(x.acceptance))]));
{
  const [stats, evidence, details] = [[], [], []];
  for (const one of tasks) {
    const strip = await globalThis.draw(createElement(TaskStatsStrip, { task: one, labels: resolveLabels(undefined) }), 900);
    stats.push([`stats_text(${contract("TaskView", one)})`, [...strip.querySelectorAll("dd")].slice(1).map((x) => x.textContent).join(" | ")]);
    const node = await globalThis.draw(createElement(TaskEvidence, { task: one, live: undefined }), 900);
    evidence.push([`evidence_text(${contract("TaskView", one)})`, wire([node.childNodes.length > 0, [...node.querySelectorAll("[data-slot=nf-attachment-attempt]")].map((x) => x.textContent), [...node.querySelectorAll("code")].map((x) => x.textContent)])]);
  }
  const more = [task({ goal: "g", decisionNeeded: "Which?", status: "blocked" }), task({ goal: "", status: "proposed", analysisMode: "review", dependsOn: [{ id: "BX-1", status: "done" }] }), task({ status: "proposed", analysisMode: "autonomous", links: [{ kind: "branch", href: "x", label: "x" }], location: { stage: "pr" }, usage: usage(1) })];
  const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
  for (const one of [...tasks, ...more]) {
    const node = await globalThis.draw(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(TaskDetailContent, { task: one, now: NOW, locale: "en", layout: "split", renderAttachments: (x) => createElement(TaskEvidence, { task: x, live: undefined }), hide: ["status", "cost", "attemptsSummary", "acceptance"] })), 900);
    details.push([`sections_text(${contract("TaskView", one)})`, `${[...node.querySelectorAll("h3")].map((x) => x.textContent).join(", ")} ${needsDecision(one)}`]);
  }
  test("the figures of a task", stats);
  test("the evidence of a task", evidence);
  test("the sections of a task", details);
  const grid = await globalThis.draw(createElement(UsageGrid, { usage: usage(3.5, 45_678), locale: "en", variant: "compact" }), 400);
  test("the consumption of a task", [[`std.text.join(["\${row.label}: \${row.value.text}\${row.value.spoken}" for row in usage_grid(${contract("UsageSummary", usage(3.5, 45_678))})], ", ")`, [...grid.querySelectorAll("[data-slot=usage-grid-item]")].map((x) => `${x.querySelector("dt").textContent}: ${x.querySelector("dd").textContent}`).join(", ")]]);
}
{
  const rows = [];
  const all = Object.values(attempts);
  for (const one of all) for (const zoneName of ["UTC", "Asia/Tokyo"]) {
    const node = await globalThis.draw(createElement(AttemptTimeline, { attempts: [one], now: NOW, locale: "en", timeZone: zoneName, usageOpenUpTo: 0 }), 900);
    node.querySelectorAll("button, [data-slot=attempt-thread], [data-agent-avatar]").forEach((x) => x.remove());
    rows.push([`attempt_text(${contract("AttemptView", one)}, ${read("Zone", zone(zoneName))})`, node.textContent.replaceAll(" from ", " ")]);
  }
  test("an attempt in the timeline", rows);
  const orders = [];
  const at = (id, startedAt) => ({ ...attempts.bare, id, startedAt });
  for (const list of [[], all.slice(0, 3), [at("a", "2026-05-05T10:00:00Z"), at("b", "2026-05-05T09:00:00Z"), at("c", "2026-05-05T10:00:00+01:00"), at("d", "2026-05-05T08:00:00Z"), at("e", "2026-05-05T12:00:00Z"), at("f", "2026-05-05T10:00:00Z"), at("g", "2026-05-01T10:00:00Z")]]) {
    const node = await globalThis.draw(createElement(AttemptTimeline, { attempts: list, now: NOW, locale: "en", timeZone: "UTC" }), 900);
    const toggle = [...node.querySelectorAll("button")].find((x) => x.textContent.startsWith("Show"));
    const label = toggle?.textContent ?? "";
    if (toggle) await act(async () => toggle.click());
    orders.push([`order_text(${contract("AttemptView", list).replace("read<nf.contracts.AttemptView>", "read<Vec<nf.contracts.AttemptView>>")})`, `${[...node.querySelectorAll("[data-attempt-status]")].map((x) => list.findIndex((y) => x.textContent.startsWith(`${/-(A\d+)$/.exec(y.id)?.[1] ?? y.id} ·`))).join(",")} ${label}`]);
  }
  test("the order of the attempts", orders);
}
{
  const channel = { actions: "/api/tasks", token: "t" };
  const answers = [[200, {}], [204, null], [409, { error: "BX-014 changed", code: "task_changed" }], [409, { error: "No longer in review" }], [500, undefined], [403, { error: 1, code: "task_changed" }], [400, []]];
  const rows = [];
  for (const [status, body] of answers) {
    const reply = `${status}, ${lit(body === undefined ? "<html>" : JSON.stringify(body))}`;
    const [href, sent, message] = await asked(() => reviewTask(channel, "BX 014/ñ", "reject", revisionOf(tasks[2]), "fix «it»\n😀"), status, body).catch(() => ["", "", ""]);
    rows.push([`written(review_request(channel(), "BX 014/ñ", .Reject, TaskRevision.of(${contract("TaskView", tasks[2])}), .Some(${lit("fix «it»\n😀")})), review_outcome(${reply}))`, `${href} ${sent} ${message}`]);
    const again = await asked(() => retryNotice(channel, "BX-014", "n/1"), status, body);
    rows.push([`written(notice_retry_request(channel(), "BX-014", "n/1"), notice_retry_outcome(${reply}))`, again.join(" ")]);
  }
  const [href, sent, message] = await asked(() => reviewTask(channel, "BX-014", "accept", revisionOf(tasks[0]), null), 200, {});
  rows.push([`written(review_request(channel(), "BX-014", .Accept, TaskRevision.of(${contract("TaskView", tasks[0])})), .Done)`, `${href} ${sent} ${message}`]);
  test("decisions and what they answer", rows);
}

write([
  `priv fn channel() -> WriteChannel { WriteChannel { actions: "/api/tasks", token: "t" } }`,
  `priv trait Asked { fn shown(x: Self) -> str }`,
  `impl Asked for GitRequest { fn shown(x: Self) -> str { "\${x.href} \${task_git_shape_text(x)}" } }`,
  `impl Asked for Option<GitRequest> { fn shown(x: Self) -> str { if x is .Some(found) { found.shown() } else { "none" } } }`,
  `priv fn asked<T: Asked>(request: T) -> str { T.shown(request) }`,
  `priv fn written(request: PostRequest, outcome: WriteOutcome) -> str {
    let end = match outcome {
        .Done => "",
        .Changed => "changed",
        .Failed(message) => message.clone(),
    }
    "\${request.href} \${request.body} $end"
}`,
  `priv fn badges_text(badges: Vec<StateBadge>) -> str { std.text.join([badge.text.clone() for badge in badges], "") }`,
  `priv fn totals_text(totals: Option<PatchTotals>) -> str {
    let .Some(found) = totals else { return "" }
    let (files, additions, deletions) = found.text()
    "$files$additions$deletions"
}`,
  `priv fn line_text(line: TaskGitLine) -> str {
    let uncommitted = ""
    for badge in line.badges { if badge.text.ends_with(" uncommitted") { uncommitted = badge.text.clone() } }
    "\${line.name}\${line.base ?? ""}\${line.distance ?? ""}\${line.upstream.text}\${totals_text(line.totals)}\${badges_text(line.badges)}\${line.pull_request} \${line.pull_request_href ?? ""} $uncommitted"
}`,
  `priv fn list_text(changes: TaskChanges) -> str {
    std.text.join(["\${item.title}\${item.subtitle}\${item.when}\${badges_text(item.badges)}\${item.additions}\${if item.additions.is_empty() { "" } else { " " }}\${item.deletions}" for item in changes.items(${NOW})], "\\n")
}`,
  `priv fn delivery_text(notice: nf.contracts.TaskNoticeView) -> str {
    let shown = Delivery.of(notice)
    items([json(shown.text()), json(shown.tone()), json(shown.is_waiting()), json(shown.may_retry())])
}`,
  `priv fn stats_text(task: nf.contracts.TaskView) -> str {
    let stats = TaskStats.of(task)
    std.text.join(["\${stats.cost.text}\${stats.cost.spoken}", "\${stats.tokens.text}\${stats.tokens.spoken}", stats.attempts.clone(), stats.repairs.clone(), stats.reviews.clone(), stats.people.clone(), stats.first_pass.clone()], " | ")
}`,
  `priv fn evidence_text(task: nf.contracts.TaskView) -> str {
    let groups = attachment_groups(task)
    let names: Vec<str> = []
    for i in 0..groups.len() { if i > 0 { names.push(groups[i].text()) } else if groups[i].attempt is .Some(name) { names.push(name.clone()) } }
    let commands: Vec<str> = if awaits_approval(task) { review_commands(task.id) } else { [] }
    items([json(has_evidence(task)), json(names), json(commands)])
}`,
  `priv fn sections_text(task: nf.contracts.TaskView) -> str {
    let (main, side) = detail_sections(task)
    let titles: Vec<str> = []
    for section in main { titles.push(section.title()) }
    for section in side { if section != .Details { titles.push(section.title()) } }
    "\${std.text.join(titles, ", ")} \${needs_decision(task)}"
}`,
  `priv fn agent_text(agent: nf.contracts.AgentRef) -> str { std.text.join(agent_parts(agent), "") }`,
  `priv fn attempt_text(attempt: nf.contracts.AttemptView, zone: Zone) -> str {
    let e = AttemptEntry.of(attempt, ${NOW}, zone, read<Zone>(${JSON.stringify(JSON.stringify(zone("Europe/Madrid"))).replaceAll("$", "")}))
    let checks = std.text.join(["\${c.name}\${c.result.text}\${c.note ?? ""}" for c in e.checks], "")
    let agents = "\${if e.requested is .Some(asked) { "\${agent_text(asked)}→$RAN_AS_TEXT" } else { "" }}\${agent_text(e.agent)}"
    "\${e.title}\${e.status.text}\${e.started}\${e.ended ?? ""}$agents\${e.context ?? ""}\${if e.source is .Some(_) { " " } else { "" }}\${e.repairs ?? ""}\${e.reason ?? ""}$checks\${std.text.join(e.commits, "")}\${std.text.join(e.blocker, "")}"
}`,
  `priv fn order_text(attempts: Vec<nf.contracts.AttemptView>) -> str {
    let timeline = AttemptTimeline.of(attempts)
    "\${std.text.join(["$at" for at in timeline.order], ",")} \${if timeline.folded > 0 { timeline.toggle_text(false) } else { "" }}"
}`,
]);
process.exit(0);
