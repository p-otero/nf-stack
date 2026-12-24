// node blood/samples/check.mjs FOLDER [--shots FOLDER] : the page `run.mjs FOLDER web` built, in a browser.
import { mkdirSync } from "node:fs"
import { join, resolve } from "node:path"
import { launch, serve, until } from "../web/check/browser.mjs"

const at = process.argv.indexOf("--shots")
const shots = at > 0 ? resolve(process.argv[at + 1]) : undefined
if (shots) mkdirSync(shots, { recursive: true })
const same = (seen, wanted, what) => { if (seen !== wanted) throw Error(`${what}: ${JSON.stringify(seen)}, wanted ${JSON.stringify(wanted)}`) }
const showing = (sample) => `{ const real = window.fetch; window.fetch = (url, ...rest) => (url === 'board.json' ? Promise.resolve(new Response(JSON.stringify({ error: '${sample}' }), { status: 500 })) : real(url, ...rest)) }`
const spot = (text, nth = 0) => `(() => { const node = [...document.querySelectorAll('.words span')].filter(node => node.textContent.startsWith(${JSON.stringify(text)}) && node.getBoundingClientRect().top > 60)[${nth}]; const range = document.createRange(); range.selectNodeContents(node); const box = range.getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2, left: box.x, right: box.right } })()`

const [server, browser] = await Promise.all([serve(join(process.argv[2], "page")), launch()])
let wrong = 0
const check = async (name, sample, media, body, size = {}) => {
  try {
    const page = await browser.open(server.url, { before: showing(sample), media, ...size })
    await browser.send("Browser.grantPermissions", { browserContextId: page.context, origin: server.url.slice(0, -1), permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"] })
    await until("the texts", () => page.evaluate("document.querySelectorAll('.words span').length > 9"))
    await page.settle(500)
    await body?.(page)
    if (shots) await page.shot(join(shots, `${name}.png`))
    same(page.errors.filter((error) => !/board\.json/.test(error)).join(), "", "errors")
    console.log(`ok   ${name}`)
  } catch (error) {
    wrong++
    console.log(`FAIL ${name}: ${error.message}`)
  }
}
const copied = async (page) => (await page.evaluate("navigator.clipboard.readText()")).replaceAll("\r\n", "\n")
const code = async (page) => {
  const from = await page.evaluate(spot("export ")), to = await page.evaluate(spot("export ", 1))
  await page.drag([from.left + 1, from.y], [to.left + 1, to.y])
  await page.settle()
  await page.key("c", { code: "KeyC", vk: 67, modifiers: 2, commands: ["copy"] })
  const lines = (await copied(page)).split("\n")
  same(lines[3], "", "the empty line")
  same(lines[4], "    // Two boats may share a berth when both ask for it.", "the leading spaces")
  same(lines[8], "\tif (error) throw new Error(`No berth for ${night}`)", "the tab")
  same(lines[9], "  \"quoted\" + 'text'   +   3", "the spaces inside")
}
await Promise.all([
  check("drawings-dark", "drawings", { "prefers-color-scheme": "dark" }),
  check("diff-dark", "diff", { "prefers-color-scheme": "dark" }),
])
// One after the other: the pages of a browser share the clipboard.
await check("drawings-light", "drawings", {}, async (page) => {
  const button = await page.evaluate(spot("Copy"))
  await page.click(button.x, button.y)
  await page.settle(300)
  same(await copied(page), "feat/berths\nC:\\new\\harbour", "the copy button")
  await page.evaluate("navigator.clipboard.writeText('')")
  await page.key("Tab", { code: "Tab", vk: 9 })
  await page.key("Enter", { code: "Enter", vk: 13 })
  await page.settle(300)
  same(await copied(page), "feat/berths\nC:\\new\\harbour", "Enter on the copy button")
  await page.mouse("mouseMoved", 1200, 800)
  await page.settle(300)
})
await check("diff-light", "diff", {}, code)
const F8 = { code: "F8", vk: 119 }
const press = async (page, name) => {
  const box = await page.evaluate(`(() => { const box = [...document.querySelectorAll('#access button')].find(node => node.getAttribute('aria-label') === ${JSON.stringify(name)} || node.textContent === ${JSON.stringify(name)}).getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 } })()`)
  await page.click(box.x, box.y)
  await page.settle(200)
}
const lines = (page) => page.evaluate("[...document.querySelectorAll('.words span')].map(node => node.textContent).filter(text => text.length > 9)")
await check("log-light", "log", {}, async (page) => {
  const from = await page.evaluate(spot("INFO GET /weather")), to = await page.evaluate(spot("WARN"))
  await page.drag([from.left + 1, from.y], [to.left + 5, to.y])
  await page.settle()
  await page.key("c", { code: "KeyC", vk: 67, modifiers: 2, commands: ["copy"] })
  const text = await copied(page)
  if (!text.startsWith("INFO GET /weather?harbour=north 200 in 96 ms\nGET /")) throw Error(`the selection: ${JSON.stringify(text)}`)
  await press(page, "Copy log")
  const all = await copied(page)
  if (!all.startsWith("[web] $ bun install\n[web] Resolving dependencies\n") || all.includes("\x1b")) throw Error(`the whole log: ${JSON.stringify(all.slice(0, 80))}`)
  await page.key("F8", { ...F8, modifiers: 8 })
  await page.settle(200)
  if (!(await lines(page)).some((line) => line.startsWith("ERROR"))) throw Error("F8 shows no error")
  await press(page, "web")
  if ((await lines(page)).some((line) => line.startsWith("GET /"))) throw Error("web is still shown")
  await press(page, "web")
  await page.wheel(600, 500, 0, -5000)
  await page.settle(300)
  if (!(await lines(page)).some((line) => line.endsWith("bun install"))) throw Error("the wheel does not reach the start")
})
await check("log-phone", "log-live", { "prefers-color-scheme": "dark" }, async (page) => {
  await page.touch("touchStart", [[200, 400]])
  for (let y = 420; y <= 700; y += 20) await page.touch("touchMove", [[200, y]])
  await page.touch("touchEnd", [])
  await until("new lines under the reader", () => page.evaluate("[...document.querySelectorAll('#access button')].some(node => /Jump to end, .* new/.test(node.getAttribute('aria-label') ?? node.textContent))"), 5000)
  await until("the news of an error", () => page.evaluate("/new errors?/.test(document.getElementById('spoken').textContent)"), 9000)
  const small = await page.evaluate("[...document.querySelectorAll('#access button')].map(node => [node.getAttribute('aria-label') ?? node.textContent, node.getBoundingClientRect()]).filter(([, box]) => box.width < 43.5 || box.height < 43.5 || box.right > 390.5).map(([name]) => name).join()")
  same(small, "", "too small to press")
}, { width: 390, height: 844, scale: 2, touch: true })
await browser.close()
server.close()
process.exit(wrong ? 1 : 0)
