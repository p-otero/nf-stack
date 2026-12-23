// node blood/web/check/real.mjs FOLDER NF_EXE HOME_FOLDER [--browser chrome|edge] [--only WORD] [--shots FOLDER] : the built page against `nf serve`,
// each case with its own copy of the invented home, made in HOME_FOLDER the first time. FOLDER is where `nf serve` reads the Blood page from.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { createServer } from "node:net"
import { join, resolve } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { copyHome, dataHome } from "../../board/fixtures/data-home.mjs"
import { start, stopAll } from "../../board/fixtures/servers.mjs"
import { until } from "./browser.mjs"
import { assert, press, runCases, same, seen } from "./person.mjs"

const [, , , nf, folder] = process.argv
const dir = resolve(folder), saved = join(dir, "data.json")
const shows = (page, words, ms = 9000) => until(`"${words}" to show`, () => seen(page, words), ms)
const rows = (home, sql) => {
  const db = new DatabaseSync(join(home, "nf.db"), { readOnly: true })
  try { return db.prepare(sql).all() } finally { db.close() }
}

const CASES = {
  "is served with its files and its rules, beside the React page": async (open, { url, root }) => {
    const page = await fetch(url)
    same([page.status, page.headers.get("content-type"), page.headers.get("cache-control")], [200, "text/html; charset=utf-8", "no-store"], "the page")
    assert(/script-src 'self' 'wasm-unsafe-eval'/.test(page.headers.get("content-security-policy")), "its policy")
    assert((await page.text()).includes('"kind":"live"'), "its source")
    const wasm = await fetch(`${url}surface.wasm`), etag = wasm.headers.get("etag")
    same([wasm.status, wasm.headers.get("content-type"), wasm.headers.get("content-encoding")], [200, "application/wasm", "gzip"], "the program")
    same((await fetch(`${url}surface.wasm`, { headers: { "If-None-Match": etag } })).status, 304, "the program again")
    for (const path of ["..%2fnf.db", "index.html", "fonts/", "nope.js"]) assert((await fetch(url + path)).status >= 400, path)
    const react = await fetch(root)
    assert(react.status === 200 && !(await react.text()).includes("surface.wasm"), "the React page")
    same((await fetch(url.slice(0, -1), { redirect: "manual" })).headers.get("location"), "/blood/", "its address without the bar")
  },
  "sends a task back with a comment": async (open, { home }, shot) => {
    const page = await open({ query: "?project=BX" })
    await shows(page, "Reject")
    await shot(page, "real-board")
    const task = () => rows(home, "SELECT status FROM tasks WHERE title = 'Open pull request with a large UI change'")[0].status
    same(task(), "review", "the task before")
    await press(page, "Reject")
    await page.call("Input.insertText", { text: "One more screen" })
    await page.settle(200)
    await press(page, "Send back to working")
    await until("the task to go back", () => task() === "working", 8000)
    assert(JSON.stringify(rows(home, "SELECT * FROM task_events ORDER BY rowid DESC LIMIT 5")).includes("One more screen"), "its comment is recorded")
    await until("the buttons to go", async () => !(await seen(page, "Reject")), 8000)
  },
  "approves a task": async (open, { home }) => {
    const page = await open({ query: "?project=BX" })
    await shows(page, "Approve")
    await press(page, "Approve")
    await until("the task to be done", () => rows(home, "SELECT status FROM tasks WHERE title = 'Open pull request with a large UI change'")[0].status === "done", 8000)
  },
  "answers a question and tries its message again": async (open, { home, logs }, shot) => {
    const page = await open({ query: "?project=BX&view=inbox", height: 1600 })
    await shows(page, "Broken thread?")
    await shot(page, "real-inbox")
    const nth = await page.evaluate("wordsOf().filter(node => node.textContent === 'Yes').findIndex((node, i, all) => { const q = boxOf('Broken thread?'); return node.getBoundingClientRect().top > q.top && Math.abs(node.getBoundingClientRect().left - q.left) < 120 })")
    const spots = await page.evaluate("wordsOf().filter(node => node.textContent === 'Yes').map(node => { const r = node.getBoundingClientRect(); return [r.left + 5, r.top + 5] })")
    await page.click(...spots[nth])
    await shows(page, "1 answer ready", 2000)
    await press(page, "Send")
    await shows(page, "1 answer saved, not delivered", 12000)
    const sends = () => readFileSync(logs.t3, "utf8").trim().split("\n").filter((line) => line.includes("coord-broken")).length
    const before = sends()
    await press(page, "Notify again")
    await until("another try", () => sends() > before, 8000)
    await press(page, "History")
    await shows(page, "Old question", 4000)
    await shot(page, "real-history")
  },
  "refreshes telemetry": async (open, _server, shot) => {
    const page = await open({ query: "?project=BX&view=telemetry" })
    await shows(page, "Refresh")
    await press(page, "Refresh")
    await until("the sync", async () => page.evaluate("fetch('/api/board').then(answer => answer.json()).then(board => board.sync?.lastRunAt !== null && !board.sync?.running)"), 12000)
    assert(!(await seen(page, "The telemetry sync failed")), "it failed")
    await shot(page, "real-telemetry")
  },
}

if (!existsSync(saved)) {
  mkdirSync(dir, { recursive: true })
  writeFileSync(saved, JSON.stringify(await dataHome(dir)))
}
const data = JSON.parse(readFileSync(saved, "utf8"))
const freePort = () => new Promise((done) => {
  const probe = createServer().listen(0, "127.0.0.1", () => {
    const { port } = probe.address()
    probe.close(() => done(port))
  })
})
let made = 0
process.on("exit", () => { stopAll() })
await runCases(CASES, async () => {
  const own = copyHome(data, `web-${process.pid}-${++made}`), port = await freePort()
  if (port === 4646) throw Error("4646 is the person's own board")
  const env = { ...own.env, USERPROFILE: join(dir, "nobody"), HOME: join(dir, "nobody") }
  const root = `http://127.0.0.1:${await start(resolve(nf), ["serve", "--port", String(port)], { cwd: own.home, env })}/`
  return { url: `${root}blood/`, extra: [{ ...own, url: `${root}blood/`, root }] }
})
