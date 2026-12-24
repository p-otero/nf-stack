// node blood/web/icons.mjs [BROWSER] : draws the icons of the page, NF's mark on its square, with the glyph and the colours of the sidebar.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { launch } from "./check/browser.mjs"

const here = dirname(fileURLToPath(import.meta.url))
const out = join(here, "icons")
const glyphs = readFileSync(resolve(here, "../assets/fonts/nf-icons.ttf")).toString("base64")
const LAYERS = "\\uE000", PRIMARY = "#171717", INK = "#fafafa"
/** The mark of the sidebar: a glyph of 16 on a square of 28 whose corners are 8. */
const GLYPH = 16 / 28, CORNER = 8 / 28
/** Those with corners are shown as they are; a system cuts the full ones to its own shape. */
const ICONS = [["nf-32.png", 32, CORNER], ["nf-192.png", 192, CORNER], ["nf-512.png", 512, CORNER], ["nf-full-180.png", 180, 0], ["nf-full-512.png", 512, 0]]

const browser = await launch(process.argv[2] ?? "chrome")
const page = await browser.open("about:blank", { ready: "true" })
mkdirSync(out, { recursive: true })
for (const [name, side, corner] of ICONS) {
  const image = await page.evaluate(`(async () => {
    const face = await new FontFace("Marks", Uint8Array.from(atob("${glyphs}"), own => own.charCodeAt(0))).load()
    document.fonts.add(face)
    const canvas = Object.assign(document.createElement("canvas"), { width: ${side}, height: ${side} }), ink = canvas.getContext("2d")
    ink.fillStyle = "${PRIMARY}"
    ink.beginPath()
    ink.roundRect(0, 0, ${side}, ${side}, ${side * corner})
    ink.fill()
    ink.fillStyle = "${INK}"
    ink.font = "${side * GLYPH}px Marks"
    const box = ink.measureText("${LAYERS}")
    ink.fillText("${LAYERS}", (${side} + box.actualBoundingBoxLeft - box.actualBoundingBoxRight) / 2, (${side} + box.actualBoundingBoxAscent - box.actualBoundingBoxDescent) / 2)
    return canvas.toDataURL("image/png").split(",")[1]
  })()`)
  writeFileSync(join(out, name), Buffer.from(image, "base64"))
}
await browser.close()
console.log(out)
process.exit(0)
