// node blood/samples/check.mjs FOLDER [--shots FOLDER] : the page `run.mjs FOLDER web` built, in a browser.
import { mkdirSync } from "node:fs"
import { join, resolve } from "node:path"
import { launch, serve, until } from "../web/check/browser.mjs"

const at = process.argv.indexOf("--shots")
const shots = at > 0 ? resolve(process.argv[at + 1]) : undefined
if (shots) mkdirSync(shots, { recursive: true })
const same = (seen, wanted, what) => { if (seen !== wanted) throw Error(`${what}: ${JSON.stringify(seen)}, wanted ${JSON.stringify(wanted)}`) }
const showing = (sample) => `{ const real = window.fetch; window.fetch = (url, ...rest) => (url === 'board.json' ? Promise.resolve(new Response(JSON.stringify({ error: '${sample}' }), { status: 500 })) : real(url, ...rest)) }`
const spot = (text, nth = 0) => `(() => { const node = [...document.querySelectorAll('.words span')].filter(node => node.textContent.startsWith(${JSON.stringify(text)}))[${nth}]; const range = document.createRange(); range.selectNodeContents(node); const box = range.getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2, left: box.x, right: box.right } })()`

const [server, browser] = await Promise.all([serve(join(process.argv[2], "page")), launch()])
let wrong = 0
const check = async (name, sample, media, body) => {
  try {
    const page = await browser.open(server.url, { before: showing(sample), media })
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
await browser.close()
server.close()
process.exit(wrong ? 1 : 0)
