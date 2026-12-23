// node blood/web/check/live.mjs FOLDER [--browser chrome|edge] [--only WORD] [--shots FOLDER] : the built page against an invented server.
import { boardServer } from "./board-server.mjs"
import { sleep, until } from "./browser.mjs"
import { assert, press, runCases, same, seen } from "./person.mjs"

const folder = process.argv[2]
const reads = (server) => server.count("GET", "/api/board")
const posts = (server) => server.heard.filter((own) => own.method === "POST")
const shows = (page, words, ms = 9000) => until(`"${words}" to show`, () => seen(page, words), ms)
const hide = (page, hidden) => page.evaluate(`Object.defineProperty(document, 'hidden', { value: ${hidden}, configurable: true }); document.dispatchEvent(new Event('visibilitychange'))`)
const say = async (page, text) => {
  await page.call("Input.insertText", { text })
  await page.settle(200)
}

const CASES = {
  "reads the board every five seconds, and not while hidden": async (open, server, shot) => {
    const page = await open()
    await shows(page, "Harbour map")
    const [first] = server.heard
    same([first.path, first.headers.accept, first.headers["x-nf-board-token"]], ["/api/board?project=TDW", "application/json", undefined], "the read")
    server.task("TDW-005").title = "Quay map"
    await shows(page, "Quay map")
    const [a, b] = server.heard.map((own) => own.at)
    assert(b - a > 4900 && b - a < 6500, "the time between two reads", b - a)
    await hide(page, true)
    const before = reads(server)
    await sleep(6500)
    same(reads(server), before, "reads while hidden")
    await hide(page, false)
    await until("a read as soon as it is seen", () => reads(server) > before, 1000)
  },
  "approves once, says what was seen and reads the board at once": async (open, server) => {
    const page = await open()
    await shows(page, "Approve")
    const task = server.task("TDW-005"), was = task.updatedAt, before = reads(server)
    server.rules["/api/tasks/TDW-005/accept"] = async () => { await sleep(400) }
    await press(page, "Approve")
    await press(page, "Approve")
    await until("the task to leave review", async () => !(await seen(page, "Approve")), 3000)
    const [sent, ...more] = posts(server)
    same([sent.path, more.length], ["/api/tasks/TDW-005/accept", 0], "the decision")
    same([sent.headers["content-type"], sent.headers.origin], ["application/json", server.url.slice(0, -1)], "its headers")
    assert(sent.headers["x-nf-board-token"]?.length > 40, "its token")
    assert(task.status === "done" && task.updatedAt !== was, "the server took it", task.status)
    assert(reads(server) > before, "and the board was read")
  },
  "a rejection keeps its words when the task changed": async (open, server, shot) => {
    const page = await open()
    await shows(page, "Reject")
    await press(page, "Reject")
    await say(page, "The pier is missing")
    server.touch(server.task("TDW-005"))
    await sleep(5500)
    await press(page, "Send back to working")
    await until("an answer", () => posts(server).length === 1)
    await page.settle(400)
    same(server.task("TDW-005").status, "review", "the task")
    await press(page, "Reject")
    assert(await seen(page, "The pier is missing"), "the comment is still there")
    await shot(page, "kept-comment")
    await page.key("Enter", { vk: 13 })
    await say(page, "and the lights")
    await press(page, "Send back to working")
    await until("the task to go back", () => server.task("TDW-005").status === "working", 3000)
    await until("the card to go", async () => !(await seen(page, "Approve")), 3000)
    same(JSON.parse(posts(server).at(-1).body).comment, "The pier is missing\nand the lights", "its comment")
  },
  "no server, one that breaks and one that comes back": async (open, server, shot) => {
    server.rules["/api/board"] = () => [500, { error: "the store is locked" }]
    const page = await open()
    await shows(page, "the store is locked")
    await shot(page, "broken")
    server.rules["/api/board"] = () => [200, '{"tasks":']
    await shows(page, "The board's answer is not in a form")
    delete server.rules["/api/board"]
    await press(page, "Retry")
    await shows(page, "Harbour map", 1500)
    await server.stop()
    await sleep(7500)
    assert(await seen(page, "Harbour map"), "the board stays while the server is away")
    server.task("TDW-005").title = "Quay map"
    await server.start()
    await shows(page, "Quay map")
  },
  "a server that starts again takes decisions": async (open, server) => {
    const page = await open()
    await shows(page, "Approve")
    await server.stop()
    await server.start()
    await press(page, "Approve")
    await until("the decision", () => server.task("TDW-005").status === "done", 4000)
    const tokens = posts(server).map((own) => own.headers["x-nf-board-token"])
    same([tokens.length, new Set(tokens).size], [2, 2], "one refusal and one new token")
  },
  "a late answer from before a decision is not shown": async (open, server) => {
    const page = await open()
    await shows(page, "Approve")
    let held = 0
    server.rules["/api/board"] = async () => {
      if (held++) return undefined
      const old = JSON.stringify({ ...server.board, tasks: server.board.tasks.filter((own) => own.id.startsWith("TDW")) })
      await sleep(2500)
      return [200, old]
    }
    await until("the slow read to leave", () => held === 1, 7000)
    await press(page, "Approve")
    await until("the card to go", async () => !(await seen(page, "Approve")), 2000)
    for (let i = 0; i < 12; i++) {
      await sleep(250)
      assert(!(await seen(page, "Approve")), "the old board came back")
    }
  },
  "keeps the choices, by the names the React board uses": async (open, server, shot) => {
    const page = await open({ before: "if (!localStorage.length) { localStorage.setItem('nf-board.color-scheme', 'dark'); localStorage.setItem('nf-board.density', 'compact'); localStorage.setItem('nf-board.theme', 'liquid'); localStorage.setItem('nf-board.reject-drafts', JSON.stringify({ 'TDW-005': 'From the other board' })) }" })
    await shows(page, "Reject")
    same(await page.evaluate("document.documentElement.dataset.scheme"), "dark", "the scheme of the other board")
    await press(page, "Reject")
    assert(await seen(page, "From the other board"), "its comment")
    await shot(page, "choices")
    await say(page, ", and more")
    const kept = () => page.evaluate("Object.fromEntries(Object.entries(localStorage))")
    await until("the comment to be kept", async () => JSON.parse((await kept())["nf-board.reject-drafts"])["TDW-005"].includes("and more"), 2000)
    await press(page, "Cancel")
    await until("no comment to be kept", async () => (await kept())["nf-board.reject-drafts"] === "{}", 2000)
    const other = await open({ context: page.context })
    await other.evaluate("localStorage.setItem('nf-board.color-scheme', 'light')")
    await until("the choice of another tab", () => page.evaluate("document.documentElement.dataset.scheme === 'light'"), 3000)
    same((await kept())["nf-board.theme"], "liquid", "a choice this page does not have")
  },
  "answers a question, sends its message again and finds it in the history": async (open, server, shot) => {
    const page = await open({ query: "?project=TDW&view=inbox" })
    await shows(page, "Keep the price it was sold at")
    await press(page, "Keep the price it was sold at")
    await shows(page, "1 answer ready", 1000)
    const kept = () => page.evaluate("localStorage.getItem('nf-board.inbox-drafts')")
    assert((await kept())?.includes("keep"), "the draft is kept", await kept())
    await press(page, "Send")
    await shows(page, "1 answer saved, not delivered", 3000)
    const [sent] = posts(server)
    same([sent.path, JSON.parse(sent.body)], ["/api/answers", { answers: [{ question: "01M7H0JBEGKFHSADG282SQE0E7", option: "keep" }] }], "the answer")
    await shot(page, "not-delivered")
    server.rules["/api/messages/message-1/retry"] = () => [500, { error: "T3 is still not running" }]
    await press(page, "Notify again")
    await shows(page, "T3 is still not running", 2000)
    delete server.rules["/api/messages/message-1/retry"]
    await press(page, "Notify again")
    await until("the delivered answer to go", async () => !(await seen(page, "1 answer")), 3000)
    await press(page, "History")
    await until("the history", () => server.count("GET", "/api/questions?state=closed&project=TDW") === 1, 2000)
    await shows(page, "What happens to a booking", 2000)
    await shot(page, "history")
  },
  "refreshes telemetry": async (open, server, shot) => {
    const page = await open({ query: "?project=TDW&view=telemetry" })
    await shows(page, "Refresh")
    server.rules["/api/sync"] = () => [500, { error: "the sync is broken" }]
    await press(page, "Refresh")
    await shows(page, "the sync is broken", 3000).catch(() => shows(page, "The telemetry sync failed", 100))
    await shot(page, "sync-failed")
    delete server.rules["/api/sync"]
    await press(page, "Refresh")
    await until("the failure to go", async () => !(await seen(page, "The telemetry sync failed")) && !(await seen(page, "the sync is broken")), 3000)
    same(posts(server).map((own) => [own.path, own.body ?? ""]), [["/api/sync", ""], ["/api/sync", ""]], "the requests")
  },
  "says the time as it passes, in the person's zone": async (open, server) => {
    const page = await open({ query: "?project=TDW&view=inbox", before: "const start = Date.now(); window.__ahead = 0; const real = Date.now; Date.now = () => real() + window.__ahead" })
    await shows(page, "Asked ")
    const asked = () => page.evaluate("wordsOf().map(node => node.textContent).filter(text => text.startsWith('Asked '))")
    const first = await asked()
    server.rules["/api/board"] = () => [500, { error: "away" }]
    await page.evaluate("window.__ahead = 2 * 86_400_000")
    await until("the texts to move on", async () => JSON.stringify(await asked()) !== JSON.stringify(first), 6500)
  },
  "the address follows the page, with Back and Forward": async (open, server) => {
    const page = await open({ query: "?project=TDW&view=table&repo=x&look=1#here" })
    await shows(page, "Harbour map")
    const at = () => page.evaluate("location.search + location.hash")
    const reaches = (wanted) => until(`the address ${wanted}`, async () => (await at()) === wanted, 2000).catch(async (error) => { throw Error(`${error.message}, it is ${await at()}`) })
    const steps = () => page.evaluate("history.length")
    const first = await steps()
    same(await at(), "?project=TDW&view=table&repo=x&look=1#here", "an address that says it all stays")
    assert(await seen(page, "Attempts"), "the table")
    await press(page, "Backlog")
    await reaches("?project=TDW&view=backlog&look=1#here")
    await press(page, "Inbox")
    await reaches("?project=TDW&view=inbox&look=1#here")
    same((await steps()) - first, 2, "two steps")
    await page.evaluate("history.back()")
    await reaches("?project=TDW&view=backlog&look=1#here")
    await shows(page, "TDW-013", 1000)
    await page.evaluate("history.back()")
    await reaches("?project=TDW&view=table&repo=x&look=1#here")
    await page.evaluate("history.go(2)")
    await reaches("?project=TDW&view=inbox&look=1#here")
    await until("no more tasks", async () => !(await seen(page, "TDW-013")), 1000)
    await press(page, "Tasks")
    await reaches("?project=TDW&view=table&look=1#here")
    const reads = () => server.heard.filter((own) => own.method === "GET").map((own) => own.path).at(-1)
    await press(page, "Tidewater")
    await press(page, "All projects")
    await reaches("?view=table&look=1#here")
    await until("the board of every project", () => reads() === "/api/board", 1000)
    await page.evaluate("history.back()")
    await until("the board of the project again", () => reads() === "/api/board?project=TDW", 1000)
    await page.evaluate("location.reload()")
    await sleep(500)
    await shows(page, "TDW-010")
    same(await at(), "?project=TDW&view=table&look=1#here", "the same after a reload")
    const odd = await open({ query: "?view=liquid&task=TDW-005" })
    await shows(odd, "Harbour map")
    same(await odd.evaluate("history.length"), first, "an address nobody knows is corrected without a step")
  },
}

await runCases(CASES, async () => {
  const server = await boardServer(folder)
  return { url: server.url, extra: [server], close: () => server.stop() }
})
