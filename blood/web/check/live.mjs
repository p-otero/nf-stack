// node blood/web/check/live.mjs FOLDER [--browser chrome|edge] [--only WORD] [--shots FOLDER] : the built page against an invented server.
import { crc32, deflateSync } from "node:zlib"
import { boardServer } from "./board-server.mjs"
import { sleep, until } from "./browser.mjs"
import { assert, box, press, runCases, same, seen } from "./person.mjs"

const folder = process.argv[2]
const reads = (server) => server.count("GET", "/api/board")
const posts = (server) => server.heard.filter((own) => own.method === "POST")
const shows = (page, words, ms = 9000) => until(`"${words}" to show`, () => seen(page, words), ms)
const hide = (page, hidden) => page.evaluate(`Object.defineProperty(document, 'hidden', { value: ${hidden}, configurable: true }); document.dispatchEvent(new Event('visibilitychange'))`)
const say = async (page, text) => {
  await page.call("Input.insertText", { text })
  await page.settle(200)
}

const tab = async (page, back = false) => {
  await page.key("Tab", { vk: 9, modifiers: back ? 8 : 0 })
  await page.settle(120)
}
const holder = (page) => page.evaluate("document.activeElement.getAttribute('aria-label') ?? document.activeElement.tagName")
/** Presses Tab until the control called `name` has the keyboard, and returns the ones before it. */
const tabTo = async (page, name, back = false) => {
  const passed = []
  for (let i = 0; i < 40; i++) {
    await tab(page, back)
    const at = await holder(page)
    if (at.startsWith(name)) return passed
    passed.push(at)
  }
  throw Error(`Tab does not reach "${name}": ${passed.join(", ")}`)
}
/** A picture of three upright bands: red, green and blue. */
const bands = (width, height) => {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0)
  head.writeUInt32BE(height, 4)
  head.set([8, 2], 8)
  const row = Buffer.concat([Buffer.from([0]), ...Array.from({ length: width }, (_, x) => Buffer.from([0, 1, 2].map((band) => (band === Math.floor((3 * x) / width) ? 255 : 0))))])
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(Buffer.concat(Array(height).fill(row)))), chunk("IEND", Buffer.alloc(0))])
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
    const { x, y } = await box(page, "Approve")
    for (let i = 0; i < 2; i++) {
      await page.click(x, y)
      await page.settle(150)
    }
    await until("the task to leave review", async () => task.status === "done" && !(await seen(page, "Approve")), 3000)
    const [sent, ...more] = posts(server)
    same([sent.path, more.length], ["/api/tasks/TDW-005/accept", 0], "the decision")
    same([sent.headers["content-type"], sent.headers.origin], ["application/json", server.url.slice(0, -1)], "its headers")
    assert(sent.headers["x-nf-board-token"]?.length > 40, "its token")
    assert(task.status === "done" && task.updatedAt !== was, "the server took it", task.status)
    await until("the board to be read", async () => reads(server) > before, 1000)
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
    assert(await seen(page, "The pier is missing"), "what was written is shown with the news")
    await shot(page, "task-changed")
    await press(page, "Close")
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
  "a decision that finds no server says so and can go again": async (open, server, shot) => {
    const page = await open()
    await shows(page, "Reject")
    await press(page, "Reject")
    await say(page, "Not yet")
    await server.stop()
    await press(page, "Send back to working")
    await shows(page, "The board's server does not answer.", 4000)
    await shot(page, "decision-without-server")
    await server.start()
    await press(page, "Send back to working")
    await until("the task to go back", () => server.task("TDW-005").status === "working", 3000)
    await until("the dialog to close", async () => !(await seen(page, "Send back to working")), 2000)
  },
  "a review with the keyboard, in a window too low for it": async (open, server, shot) => {
    const page = await open({ height: 420 })
    await shows(page, "Harbour map")
    await press(page, "Harbour map")
    await until("the keyboard in the task", async () => (await holder(page)).startsWith("Details of"), 1000)
    const passed = await tabTo(page, "Usage for A2")
    assert(passed.some((name) => name.startsWith("Approve")) && passed.some((name) => name.startsWith("Reject")), "it goes by both decisions", passed)
    await shot(page, "low-window")
    const back = await tabTo(page, "Reject TDW-005", true)
    same(back.filter((name) => name === "BODY"), [], "and back")
    await page.key("Enter", { vk: 13, text: "\r" })
    await until("the comment's field", async () => (await holder(page)) === "Comment", 1000)
    await say(page, "one")
    await page.key("Enter", { vk: 13, text: "\r" })
    await say(page, "two")
    await page.key("Enter", { vk: 13, modifiers: 2 })
    await tabTo(page, "Send back")
    await page.key("Enter", { vk: 13, text: "\r" })
    await until("the task to go back", () => server.task("TDW-005").status === "working", 3000)
    same(JSON.parse(posts(server)[0].body).comment, "one\ntwo", "its comment")
  },
  "a tap opens the comment with the keyboard in it": async (open) => {
    const page = await open({ width: 390, height: 844, scale: 2, touch: true })
    await shows(page, "Reject")
    let at
    await until("the button to be in view", async () => {
      await page.evaluate(`(() => {
        const own = boxOf('Reject'), node = wordsOf().find(node => node.textContent === 'Reject')
        for (let area = node?.closest('.area'); area; area = area.parentElement.closest('.area')) {
          if (area.scrollWidth > area.clientWidth) area.scrollLeft += own.x - 195
          if (area.scrollHeight > area.clientHeight) area.scrollTop += own.y - 422
        }
      })()`)
      await page.settle(400)
      at = await page.evaluate("boxOf('Reject')")
      return at && at.left > 0 && at.right < 390
    }, 6000)
    await page.touch("touchStart", [[at.x, at.y]])
    await page.settle(60)
    await page.touch("touchEnd", [])
    await until("the comment's field", async () => (await holder(page)) === "Comment", 1500)
  },
  "the pictures of a task keep their proportions": async (open, server, shot) => {
    const task = server.task("TDW-005")
    task.attachments = [{ id: "wide", attempt: task.attempts.at(-1).id, name: "wide.png", kind: "image", src: "/api/attachments/wide", alt: "Three bands" }]
    server.files["/api/attachments/wide"] = bands(900, 100)
    const page = await open({ query: "?project=TDW&task=TDW-005" })
    const colours = (across) => page.evaluate(`(() => {
      const at = document.querySelector('[aria-label*="Three bands"], [aria-label*="wide.png"]')?.getBoundingClientRect()
      if (!at) return ['no picture']
      const inks = [...document.querySelectorAll('canvas')].map(node => node.getContext('2d')).filter(ink => ink)
      const pixel = part => inks.map(ink => ink.getImageData((at.left + at.width * part) * devicePixelRatio, (at.top + at.height / 2) * devicePixelRatio, 1, 1).data)
      return ${JSON.stringify(across)}.map(part => ['red', 'green', 'blue'].find((_, i) => pixel(part).some(data => data[i] > 200 && data[(i + 1) % 3] < 50 && data[(i + 2) % 3] < 50)) ?? 'none')
    })()`)
    await until("the picture", async () => (await colours([0.5]))?.[0] === "green", 4000)
    await shot(page, "thumbnail")
    same(await colours([0.05, 0.95]), ["green", "green"], "the thumbnail shows its middle and does not squeeze it")
  },
  "a task has its address": async (open) => {
    const page = await open()
    const reaches = (wanted) => until(`the address ${wanted}`, () => page.evaluate(`location.search === ${JSON.stringify(wanted)}`), 2000)
    const shown = (on) => until(`the task ${on ? "in" : "out of"} view`, () => page.evaluate(`(document.querySelector('[aria-label^="Details of TDW-006"]') !== null) === ${on}`), 2000)
    await shows(page, "Hold a berth")
    const first = await page.evaluate("history.length")
    await press(page, "Hold a berth")
    await reaches("?project=TDW&task=TDW-006")
    await shown(true)
    await page.evaluate("history.back()")
    await reaches("?project=TDW")
    await shown(false)
    await page.evaluate("history.forward()")
    await reaches("?project=TDW&task=TDW-006")
    await shown(true)
    await page.key("Escape", { vk: 27 })
    await reaches("?project=TDW")
    await shown(false)
    same(await page.evaluate("history.length"), first + 1, "closing leaves no step")
    const straight = await open({ query: "?project=TDW&view=table&task=TDW-006" })
    await until("the task at once", async () => (await holder(straight)).startsWith("Details of TDW-006"), 2000)
    await straight.key("Escape", { vk: 27 })
    await until("the table's address", () => straight.evaluate("location.search === '?project=TDW&view=table'"), 2000)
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
  "an unchanged board travels once, and the page's own first read is the only one": async (open, server) => {
    const page = await open()
    await shows(page, "Harbour map")
    await until("three reads", () => reads(server) >= 3, 13000)
    const boards = server.heard.filter((own) => own.path.startsWith("/api/board"))
    same(boards.slice(0, 3).map((own) => own.status), [200, 304, 304], "what the reads brought")
    assert(boards[1].at - boards[0].at > 4500, "the time between the first two reads", boards[1].at - boards[0].at)
    server.task("TDW-005").title = "Quay map"
    await shows(page, "Quay map")
    same(server.heard.filter((own) => own.path.startsWith("/api/board") && own.status === 200).length, 2, "whole boards")
  },
  "says that nobody answers, asks ever less often and is back at once when seen": async (open, server, shot) => {
    const page = await open({ width: 390, height: 844, scale: 2, touch: true })
    await shows(page, "Harbour map")
    await server.stop()
    const start = Date.now()
    await page.evaluate("window.__tries = []; const real = window.fetch; window.fetch = (...given) => { window.__tries.push(Date.now()); return real(...given) }")
    await shows(page, "The board's server does not answer. This is from", 12000)
    assert(await seen(page, "Harbour map"), "the board stays")
    await shot(page, "away")
    await sleep(Math.max(0, 26000 - (Date.now() - start)))
    const tries = await page.evaluate("window.__tries")
    const waits = tries.slice(1).map((at, i) => at - tries[i])
    assert(tries.length <= 5 && waits.every((wait, i) => i === 0 || wait > waits[i - 1]), "the waits between tries grow", waits)
    await server.start()
    await hide(page, true)
    await hide(page, false)
    await until("the note to go", async () => !(await seen(page, "The board's server does not answer")), 2000)
  },
  "copies without the clipboard of a secure page": async (open, server, shot) => {
    const page = await open({ query: "?project=TDW&task=TDW-006", before: "Object.defineProperty(navigator, 'clipboard', { value: undefined })" })
    await until("the task", async () => (await holder(page)).startsWith("Details of"), 3000)
    const buttons = await page.evaluate("[...document.querySelectorAll('[aria-label*=\\'opy\\']')].map(node => { const { left, top, width, height } = node.getBoundingClientRect(); return { name: node.getAttribute('aria-label'), x: left + width / 2, y: top + height / 2 } })")
    assert(buttons.length > 0, "a button that copies", buttons)
    await page.click(buttons[0].x, buttons[0].y)
    await page.settle(300)
    await shot(page, "copied-without-clipboard")
    assert((await holder(page)) !== "TEXTAREA", "the keyboard stays where it was")
    const other = await open({ context: page.context })
    same(await other.evaluate("navigator.clipboard.readText()"), buttons[0].name.split(" ").at(-1), "what was copied")
  },
  "a link opens beside the board, which stays": async (open, server) => {
    server.task("TDW-006").attempts.at(-1).thread.href = `${server.url}api/health`
    const page = await open({ query: "?project=TDW&task=TDW-006", before: "const real = window.open; window.open = (...given) => { const opened = real.apply(window, given); window.__opened = { href: given[0], own: opened }; return opened }" })
    await shows(page, "Open in T3")
    const { x, y } = await box(page, "Open in T3")
    // The new window takes the screen, and a page out of sight draws nothing to wait for.
    await page.click(x, y)
    await until("the new window", () => page.evaluate("window.__opened?.own?.location.pathname === '/api/health'"), 3000)
    same(await page.evaluate("[window.__opened.own.opener, location.pathname]"), [null, "/"], "it cannot reach the board, which is still here")
    await page.evaluate("window.__opened.own.close()")
  },
  "a link opens in place of the board where there are no new windows": async (open, server) => {
    server.task("TDW-006").attempts.at(-1).thread.href = `${server.url}api/health`
    const page = await open({ query: "?project=TDW&task=TDW-006", before: "window.open = () => null" })
    await page.call("Emulation.setFocusEmulationEnabled", { enabled: true })
    await shows(page, "Open in T3")
    await press(page, "Open in T3")
    await until("the link in this window", () => page.evaluate("location.pathname === '/api/health'"), 4000)
  },
  "draws the board without WebGPU": async (open, server, shot) => {
    const page = await open({ before: "Object.defineProperty(navigator, 'gpu', { value: undefined })" })
    await shows(page, "Harbour map")
    await shot(page, "no-webgpu")
    same(await page.evaluate("document.getElementById('error')?.hidden !== false"), true, "no error")
  },
  "can be kept on a phone's home screen": async (open, server) => {
    const page = await open({ media: { "prefers-color-scheme": "dark" } })
    const found = await page.evaluate(`(async () => {
      const of = (name) => document.querySelector('meta[name="' + name + '"]')?.content
      const size = async (path) => { const picture = new Image(); picture.src = path; await picture.decode(); return picture.naturalWidth }
      const manifest = await (await fetch(document.querySelector('link[rel="manifest"]').href)).json()
      const icons = await Promise.all(manifest.icons.map(async own => own.sizes === (await size(own.src)) + 'x' + (await size(own.src))))
      return {
        capable: of('apple-mobile-web-app-capable'), title: of('apple-mobile-web-app-title'), fit: of('viewport').includes('viewport-fit=cover'),
        touch: await size(document.querySelector('link[rel="apple-touch-icon"]').href), icons, display: manifest.display, short: manifest.short_name,
        colour: [...document.querySelectorAll('meta[name="theme-color"]')].map(own => own.content),
      }
    })()`)
    same([found.capable, found.title, found.fit, found.touch, found.display, found.short], ["yes", "NF", true, 180, "standalone", "NF"], "what the phone reads")
    assert(found.icons.length > 2 && found.icons.every((good) => good), "icons of the size they say", found.icons)
    assert(found.colour.length > 0, "the colour around the page", found.colour)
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
    same(await at(), "?project=TDW&view=table&look=1#here", "a repository means nothing outside Git, and what is not the page's stays")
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
    await reaches("?project=TDW&view=table&look=1#here")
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
