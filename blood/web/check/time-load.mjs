// node --no-warnings blood/web/check/time-load.mjs NF_EXE TS_LAUNCHER HOME_FOLDER [ROUNDS] : how long each board takes to show
// its tasks in Chrome, in turns, and what it downloads. `new` is a browser that never saw it; `again` has its files kept.
import { existsSync, readFileSync } from "node:fs"
import { createServer } from "node:net"
import { join, resolve } from "node:path"
import { copyHome } from "../../board/fixtures/data-home.mjs"
import { start, stopAll } from "../../board/fixtures/servers.mjs"
import { launch, until } from "./browser.mjs"

const [exe, launcher, folder, rounds = "11"] = process.argv.slice(2)
const saved = join(resolve(folder), "data.json")
if (!existsSync(saved)) throw Error(`${saved} is made by real.mjs`)
const data = JSON.parse(readFileSync(saved, "utf8"))
const WATCH = `{
  const shown = () => document.querySelector('[aria-label*="UI to accept"]') !== null || document.body?.innerText.includes("UI to accept")
  const look = () => { if (shown()) requestAnimationFrame(() => { window.shownAt = performance.now() }); else setTimeout(look, 4) }
  look()
}`
const LOADED = `(() => {
  const all = [...performance.getEntriesByType("navigation"), ...performance.getEntriesByType("resource")].filter(({ name }) => !name.includes("/api/"))
  return { files: all.length, sent: all.reduce((sum, one) => sum + one.encodedBodySize, 0), whole: all.reduce((sum, one) => sum + one.decodedBodySize, 0) }
})()`
const freePort = () => new Promise((done) => {
  const probe = createServer().listen(0, "127.0.0.1", () => {
    const { port } = probe.address()
    probe.close(() => done(port))
  })
})

process.on("exit", stopAll)
const sides = {}
for (const [side, command, before] of [["ts", process.execPath, [resolve(launcher)]], ["blood", resolve(exe), []]]) {
  const own = copyHome(data, `load-${side}-${process.pid}`), port = await freePort()
  if (port === 4646) throw Error("4646 is the person's own board")
  const nobody = join(resolve(folder), "nobody")
  await start(command, [...before, "serve", "--port", String(port)], { cwd: own.home, env: { ...own.env, USERPROFILE: nobody, HOME: nobody } })
  sides[side] = { url: `http://127.0.0.1:${port}/?project=BX`, new: [], again: [] }
  await fetch(`http://127.0.0.1:${port}/api/board`)
}
const browser = await launch("chrome")
const visit = async ({ url }, context) => {
  const page = await browser.open(url, { before: WATCH, ready: "window.shownAt !== undefined", context })
  const answer = [await page.evaluate("window.shownAt"), await page.evaluate(LOADED), page.context]
  await page.close()
  return answer
}
for (let round = 0; round <= Number(rounds); round += 1) {
  for (const one of Object.values(sides)) {
    const [first, loaded, context] = await visit(one)
    const [second] = await visit(one, context)
    if (round === 0) continue
    one.new.push(first)
    one.again.push(second)
    one.loaded = loaded
  }
}
const middle = (list) => Math.round(list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)])
console.table(Object.fromEntries(Object.entries(sides).map(([side, one]) => [side, { "new, ms": middle(one.new), "again, ms": middle(one.again), files: one.loaded.files, "sent, KiB": Math.round(one.loaded.sent / 1024), "whole, KiB": Math.round(one.loaded.whole / 1024) }])))
await browser.close()
process.exit(0)
