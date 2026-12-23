import { mock } from "node:test";
import { focusManager, QueryClient, QueryObserver } from "@tanstack/react-query";
import { boardHref, parseBoardSource, projectOf, readBoard, readHistory, refreshTelemetry } from "@/board-data";
import { GIT_READS } from "@/components/nf/git/hooks/use-git-tab";
import { lit, opt, suite, wire } from "./blood-test.mjs";
import { task } from "./task-samples.mjs";
import { views } from "./telemetry-sample.mjs";

const { test, write } = suite("reads");
const flush = async () => {
  for (let i = 0; i < 4; i += 1) await new Promise((done) => setImmediate(done));
};

/** When a query of the board asks, over a script of what happens to the page. */
const starts = async (options, script, { latency = 300, failing = [], end = 40_000 } = {}) => {
  mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 1_000_000 });
  focusManager.setFocused(true);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.mount();
  const asked = [];
  const began = Date.now();
  const queryFn = () => {
    const at = asked.push(Date.now() - began) - 1;
    return new Promise((done, fail) => setTimeout(() => (failing.includes(at) ? fail(new Error("no")) : done(at)), latency));
  };
  const observe = () => new QueryObserver(client, { queryKey: ["board", "x"], queryFn, ...options }).subscribe(() => {});
  let leave = observe();
  await flush();
  for (let now = 100; now <= end; now += 100) {
    mock.timers.tick(100);
    await flush();
    for (const [at, what] of script) {
      if (at !== now) continue;
      if (what === "hide") focusManager.setFocused(false);
      if (what === "show") focusManager.setFocused(true);
      if (what === "change") void client.invalidateQueries({ queryKey: ["board"] });
      if (what === "close") leave();
      if (what === "open") leave = observe();
      await flush();
    }
  }
  leave();
  client.unmount();
  mock.timers.reset();
  return asked;
};
const rules = {
  "board_reads()": { refetchInterval: 5000, refetchIntervalInBackground: false },
  "task_git_reads()": { refetchInterval: 15_000 },
  "task_commit_reads()": { staleTime: Infinity },
  "git_tab_reads()": GIT_READS,
  "questions_reads()": {},
};
const scripts = [
  [[], {}],
  [[[7_000, "hide"], [21_200, "show"]], {}],
  [[[7_000, "change"], [7_100, "change"], [12_300, "change"]], {}],
  [[[100, "change"], [200, "change"]], {}],
  [[[6_000, "close"], [9_000, "open"], [12_000, "close"], [30_000, "open"]], {}],
  [[[6_000, "close"], [9_000, "open"], [18_000, "hide"], [18_500, "show"]], { failing: [0, 2] }],
  [[[3_000, "hide"], [3_500, "show"], [20_000, "hide"], [20_100, "show"], [20_200, "hide"], [20_300, "show"]], { failing: [1] }],
  [[], { latency: 7_300 }],
  [[[4_000, "hide"], [30_000, "change"]], { latency: 1_000 }],
];
{
  const rows = [];
  for (const [rule, options] of Object.entries(rules)) for (const [script, how] of scripts) {
    const asked = await starts(options, script, how);
    rows.push([`starts(${rule}, [${script.map(([at, what]) => `Step { at: ${at}, what: "${what}" }`).join(", ")}], ${how.latency ?? 300}, [${(how.failing ?? []).join(", ")}])`, asked.join(" ")]);
  }
  test("when each read is asked again", rows);
}

const search = ["", "?project=", "?project=BX&project=N", "?view=git&project=N%20F+x"];
test("the project of the page", search.map((x) => [`project_of_search(${lit(x)}) ?? "all"`, projectOf(x) ?? "all"]));
test("the address of a project", ["http://localhost:4646/", "http://localhost:4646/b?view=inbox&project=N+F&x=1#a"].flatMap((href) => [null, "BX", "a b&ñ"].map((x) => [`board_href(${lit(href)}, ${opt(x)})`, boardHref(href, x)])));
const source = { kind: "live", api: "/api/board", actions: "/api/tasks", token: "t" };
test("the source of a live page", [JSON.stringify(source), JSON.stringify({ ...source, x: 1 }), JSON.stringify({ ...source, kind: "snapshot" }), JSON.stringify({ ...source, token: 3 }), "", "null", "[]", "{"].map((x) => {
  const { kind, ...found } = parseBoardSource(x) ?? {};
  return [`json(BoardSource.parse(${lit(x)}))`, wire(kind ? found : null)];
}));

const inbox = { questions: [], messages: [], coordinators: [], waiting: { BX: 2 } };
const board = {
  tasks: [task({ title: "Año 😀" })], stages: [{ id: "pr", label: "PR" }], telemetry: { strategy: views.full, model: views.full, coordinator: views.full },
  sync: { lastRunAt: null, running: false, error: null, skipped: null }, inbox, project: null, projects: [{ prefix: "BX", name: "Box" }], generatedAt: "2026-05-05T10:00:00.000Z", timeZone: "Europe/Madrid",
};
const calls = [];
let answer;
globalThis.fetch = async (href, options) => {
  calls.push(`${options?.method ?? "GET"} ${href}`);
  return new Response(answer[1], { status: answer[0] });
};
const asked = async (run, status, body) => {
  answer = [status, body];
  calls.length = 0;
  return run().then((x) => [x, null], (error) => [null, error.message]);
};
{
  const { sync, ...without } = board;
  const bodies = [[200, JSON.stringify(board)], [200, JSON.stringify({ ...board, project: "BX", more: 1 })], [200, JSON.stringify(without)], [200, JSON.stringify({ ...board, tasks: [{}] })], [200, "<html>"], [500, "<html>"], [503, `{"error":"the store is busy"}`], [404, `{"error":1}`]];
  const rows = [];
  for (const [status, body] of bodies) for (const project of [null, "a b"]) {
    const [found, error] = await asked(() => readBoard("/x/api/board", project), status, body);
    rows.push([`board_text(board_request("/x/api/board", ${opt(project)}), board_answer(${status}, ${lit(body)}))`, `${calls[0]} ${found === null ? error : `${found.tasks[0].title} ${found.project ?? "all"} ${found.inbox.waiting.BX}`}`]);
  }
  test("a board and its failures", rows);
  const lists = [];
  const question = { id: "q", key: "BX-Q1", project: "BX", thread: "t", title: "Which? ñ", options: [], blocks: [], state: "withdrawn", askedAt: "2026-05-05T10:00:00Z" };
  for (const [status, body] of [[200, JSON.stringify({ questions: [question, { id: 3 }] })], [200, `{"questions":[]}`], [200, "[]"], [200, `{"questions":{}}`], [500, "x"], [400, `{"error":"no such project"}`]]) for (const [api, project, words] of [["/api/board", null, ""], ["/x/api/board", "BX", "  año & 1 "], ["/other", "BX", " "]]) {
    const [found, error] = await asked(() => readHistory(api, project, words), status, body);
    lists.push([`questions_text(questions_request(${lit(api)}, ${opt(project)}, ${lit(words)}), questions_answer(${status}, ${lit(body)}))`, `${calls[0]} ${found === null ? error : found.map((x) => x.title).join("|")}`]);
  }
  test("the closed questions and their failures", lists);
  const syncs = [];
  for (const api of ["/api/board", "/x/api/board", "/other"]) for (const [status, body] of [[200, "{}"], [500, "x"], [409, `{"error":"already running"}`]]) {
    const [, error] = await asked(() => refreshTelemetry({ api, token: "t" }), status, body);
    syncs.push([`"POST \${sync_request(${lit(api)}).href} \${json(sync_outcome(${status}, ${lit(body)}))}"`, `${calls[0]} ${error === null ? `"Done"` : wire({ Failed: { 0: error } })}`]);
  }
  test("a telemetry sync", syncs);
}

write([
  `priv struct Step {
    at: i64,
    what: str,
}`,
  `priv fn starts(rule: ReadRule, script: Vec<Step>, latency: i64, failing: Vec<u64>) -> str {
    let clock = ReadClock {}
    let asked: Vec<i64> = []
    let ends: i64 = -1
    let (seen, open) = (true, true)
    let now: i64 = 0
    while now <= 40000 {
        if ends >= 0 && now >= ends {
            ends = -1
            if failing.contains(asked.len() - 1) { ReadClock.failed(mut clock, now) } else { ReadClock.answered(mut clock, now) }
        }
        let send = now == 0
        if open && seen { if clock.next_poll(rule) is .Some(at) { if now >= at { send = true } } }
        for step in script {
            if step.at != now { continue }
            if step.what == "hide" { seen = false }
            if step.what == "show" {
                seen = true
                if open && clock.sends_on_return(rule, now) { send = true }
            }
            if step.what == "close" { open = false }
            if step.what == "open" {
                open = true
                if clock.sends_on_open(rule, now) { send = true }
            }
            if step.what == "change" { if ReadClock.sends_on_change(mut clock) { send = true } }
        }
        if send {
            asked.push(now)
            ends = now + latency
            ReadClock.started(mut clock, now)
        }
        now += 100
    }
    std.text.join(["$at" for at in asked], " ")
}`,
  `priv fn board_text(href: str, answer: Fetched<BoardData>) -> str {
    let .Some(board) = answer.data else { return "GET $href \${answer.error ?? ""}" }
    "GET $href \${board.tasks[0].title} \${board.project ?? "all"} \${waiting_count(board.inbox, .Some("BX"))}"
}`,
  `priv fn questions_text(href: str, answer: Fetched<Vec<nf.contracts.QuestionView>>) -> str {
    let .Some(found) = answer.data else { return "GET $href \${answer.error ?? ""}" }
    "GET $href \${std.text.join([question.title.clone() for question in found], "|")}"
}`,
]);
process.exit(0);
