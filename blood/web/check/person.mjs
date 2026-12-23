// How the checks act as a person on the page, and how they run.
import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { launch } from "./browser.mjs"

export const option = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined)
const shots = option("--shots"), only = option("--only") ?? "", browserName = option("--browser") ?? "chrome"
if (shots) mkdirSync(shots, { recursive: true })

export const assert = (good, what, seen) => { if (!good) throw Error(`${what}${seen === undefined ? "" : `: ${JSON.stringify(seen)}`}`) }
export const same = (seen, wanted, what) => assert(JSON.stringify(seen) === JSON.stringify(wanted), `${what}, wanted ${JSON.stringify(wanted)}`, seen)

const helpers = `
  const wordsOf = () => [...document.querySelectorAll('.words span:not(.control):not(.shield)')]
  const boxOf = (start, nth = 0) => {
    const node = wordsOf().filter(node => node.textContent.startsWith(start))[nth]
    if (!node) return null
    const range = document.createRange()
    range.selectNodeContents(node)
    const { left, top, right, bottom } = range.getBoundingClientRect()
    return { left, top, right, bottom, x: (left + right) / 2, y: (top + bottom) / 2 }
  }
  const mainArea = () => [...document.querySelectorAll('.area')].filter(a => a.scrollHeight > a.clientHeight + 1).sort((a, b) => b.clientHeight * b.clientWidth - a.clientHeight * a.clientWidth)[0]
`
export const box = async (page, start, nth = 0) => {
  const found = await page.evaluate(`boxOf(${JSON.stringify(start)}, ${nth})`)
  assert(found, `"${start}" is not on the page`)
  return found
}
export const seen = (page, start) => page.evaluate(`boxOf(${JSON.stringify(start)}) !== null`)
export const press = async (page, start, nth) => {
  const at = await box(page, start, nth)
  await page.click(at.x, at.y)
  await page.settle(150)
}

/** Tries `cases` three at a time in one browser; `site` gives each one its page and what else it needs. */
export const runCases = async (cases, site) => {
  const browser = await launch(browserName)
  if (!browser) throw Error(`${browserName} is not installed`)
  await browser.send("Browser.getVersion").then(({ product }) => console.log(product))
  let wrong = 0
  const run = async ([name, body]) => {
    const pages = [], start = Date.now(), { url, extra = [], close } = await site()
    const open = async ({ query = "?project=TDW", at = url, ...options } = {}) => {
      const page = await browser.open(at + query, { ...options, before: `${helpers};${options.before ?? ""}` })
      pages.push(page)
      if (at === url) await browser.send("Browser.grantPermissions", { browserContextId: page.context, origin: new URL(url).origin, permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"] })
      await page.settle(300)
      return page
    }
    try {
      await body(open, ...extra, (page, file) => shots && page.shot(join(shots, `${file}.png`)))
      same(pages.flatMap((page) => page.errors), [], "errors")
      console.log(`ok   ${name} (${Date.now() - start} ms)`)
    } catch (error) {
      wrong++
      console.log(`FAIL ${name}: ${error.message}`)
      if (shots && pages.length) await pages.at(-1).shot(join(shots, `fail-${name.replaceAll(" ", "-")}.png`)).catch(() => {})
    }
    for (const page of pages) await page.close().catch(() => {})
    await close?.()
  }
  const queue = Object.entries(cases).filter(([name]) => name.includes(only))
  await Promise.all(Array.from({ length: 3 }, async () => { while (queue.length) await run(queue.shift()) }))
  await browser.close()
  process.exit(wrong ? 1 : 0)
}
