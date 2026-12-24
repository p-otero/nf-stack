import { execFileSync } from "node:child_process"
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, "../..")
const out = resolve(process.argv[2] ?? join(root, "target/web"))
const packages = join(root, ".blood/pkgs")

const packageWith = (file) => {
  const found = readdirSync(packages).filter((name) => existsSync(join(packages, name, file)))
  if (found.length !== 1) throw Error(`${file}: ${found.length} packages have it`)
  return join(packages, found[0])
}

/** The one script that runs by itself, before the page's modules. */
const EARLY = "early.js"

const replaceOnce = (name, source, from, to) => {
  if (source.split(from).length !== 2) throw Error(`${name}: expected this text exactly once: ${from}`)
  return source.replace(from, () => to)
}

const FACES = `const LIFTS = new Map()
const FACES = {
  16: '400 {s}px Geist,sans-serif',
  17: '500 {s}px Geist,sans-serif',
  18: '600 {s}px Geist,sans-serif',
  19: '650 {s}px Geist,sans-serif',
  20: '400 {s}px "Geist Mono",monospace',
  21: '400 {s}px "NF Icons"',`

const BASELINE = `ink.textBaseline = 'alphabetic'
    const key = face * 4096 + size
    if (!LIFTS.has(key)) {
      const line = ink.measureText('')
      LIFTS.set(key, (Math.round(line.fontBoundingBoxAscent) - Math.round(line.fontBoundingBoxDescent)) / 2)
    }
    ink.fillText(text, x + (align & 3) * w / 2, Math.round((y + h / 2 + LIFTS.get(key)) * scale) / scale)`

/** Every change to a file of Blood: why, the text it replaces and the new one. */
const PATCHES = {
  "host.js": [
    ["a field shows its label as the hint while it is empty, and a control named by its value has a name",
      "if (b.ariaLabel !== c.name) b.ariaLabel = c.name",
      "if (b.ariaLabel !== (c.name || c.value)) b.ariaLabel = c.name || c.value\n        if (input && b.placeholder !== c.name) b.placeholder = c.name"],
    ["a field with several lines is a real text area",
      "import { bindEditor } from './editor.js'",
      "import { bindEditor } from './editor.js'\nimport { isArea, textArea } from './area.js'"],
    ["the same field", "  function create(id, input) {\n    const b = document.createElement(input ? 'input' : 'button')",
      "  function create(id, input, area) {\n    const b = area ? textArea() : document.createElement(input ? 'input' : 'button')"],
    ["the same field", "b ??= create(c.id, input)", "b ??= create(c.id, input, input && isArea(c.rect))"],
    ["what is pasted in it keeps its line breaks, which Blood makes spaces",
      "return commit(cid, op, anchor, caret, text, basis)", "return commit(cid, op, anchor, caret, b.held?.(text) ?? text, basis)"],
    ["a text area is a field too",
      "const isInputElement = node => !!node && (", "const isInputElement = node => !!node && (node.tagName === 'TEXTAREA' ? true : "],
    ["a press on text may start a selection, which preventing it stops",
      "e.preventDefault()\n      const pt = readPoint(e)",
      "if (!e.target.closest?.('.words')) e.preventDefault()\n      const pt = readPoint(e)"],
    ["and a captured pointer cannot extend one",
      "if (typeof surface.setPointerCapture === 'function') {",
      "if (!e.target.closest?.('.words') && typeof surface.setPointerCapture === 'function') {"],
    ["the page needs to know when a frame is painted and its controls are placed",
      "sync(frame, type === ev.down)",
      "sync(frame, type === ev.down)\n      frame.placed?.()"],
    ["a canvas of 1251.25 device pixels is stretched and blurs, so the page takes whole ones",
      "const nextW = posFinite(surface.clientWidth)\n    const nextH = fixedHeight || posFinite(surface.clientHeight)\n    const rawDpr = typeof devicePixelRatio === 'number' ? posFinite(devicePixelRatio) : 0\n    const nextS = Math.min(rawDpr || 1, 3)",
      "const rawDpr = typeof devicePixelRatio === 'number' ? posFinite(devicePixelRatio) : 0\n    const nextS = Math.min(rawDpr || 1, 3)\n    const whole = v => Math.floor(v * nextS + 1e-3) / nextS\n    const nextW = whole(posFinite(surface.clientWidth))\n    const nextH = whole(fixedHeight || posFinite(surface.clientHeight))"],
    ["the same whole pixels on the screen",
      "canvas.height = Math.round(height * scale)",
      "canvas.height = Math.round(height * scale)\n      canvas.style.width = `${width}px`\n      canvas.style.height = `${height}px`"],
  ],
  "render.js": [
    ["a saved page carries its files inside, packed",
      "const r = await fetch(path)",
      "const inner = document.getElementById(path)?.textContent\n  if (inner) return new Response((await fetch(`data:;base64,${inner}`)).body.pipeThrough(new DecompressionStream('gzip')))\n  const r = await fetch(path)"],
    ["the app's fonts", "const FACES = {", FACES],
    ["the baseline sits where the browser and the native window put it, and a line is never squeezed",
      "ink.fillText(text, x + (align & 3) * w / 2, Math.round((y + h / 2) * scale) / scale, w)", BASELINE],
    ["the state each text resets is the one its save and restore already keep",
      "    reset2dPaintState(ink)\n    clip(ink, bounds, radii)", "    clip(ink, bounds, radii)"],
    ["strokes, triangles and images, which reach the browser and nobody paints, are painted in the order of the texts",
      "    ink.font = (FACES[face]", "    if (r.paint) return r.paint(ink)\n    ink.font = (FACES[face]"],
  ],
  "window.js": [
    ["the page calls its own exports", "    get dead() { return dead },", "    exports: e,\n    handle,\n    get dead() { return dead },"],
  ],
}

for (const folder of ["fonts", "icons"]) mkdirSync(join(out, folder), { recursive: true })
if (!process.argv.includes("--keep-wasm")) {
  const blood = process.env.BLOOD ?? "blood"
  execFileSync(blood, ["build", "nf.web", "--cdylib", "--target", "wasm32-unknown-unknown", "-o", join(out, "surface.wasm")], {
    cwd: root,
    stdio: "inherit",
  })
}

/** The page's modules as one, with what it imports before it: a phone waits for each file that another one names. */
const bundled = (modules, first) => {
  const parts = [], done = new Set()
  const nameOf = (file) => `from_${file.replace(".js", "")}`
  const add = (file) => {
    if (done.has(file)) return
    done.add(file)
    const names = []
    const body = modules.get(file)
      .replace(/^import \{([^}]*)\} from '\.\/(\w+\.js)'$/gm, (_, list, from) => {
        add(from)
        return `const {${list.replaceAll(" as ", ": ")}} = ${nameOf(from)}`
      })
      .replace(/^export \{([^}]*)\}$/gm, (_, list) => {
        names.push(...list.split(",").map((name) => name.trim()))
        return ""
      })
      .replace(/^export ((?:const|async function|function) (\w+))/gm, (_, kept, name) => {
        names.push(name)
        return kept
      })
    if (/^\s*(import|export)\b/m.test(body)) throw Error(`${file}: an import or an export of another form`)
    parts.push(`const ${nameOf(file)} = (() => {\n${body}\nreturn { ${names.join(", ")} }\n})()\n`)
  }
  add(first)
  return parts.join("")
}

const host = join(packageWith("js/host.js"), "js")
const modules = new Map(["abi.js", "trap.js", "editor.js"].map((file) => [file, readFileSync(join(host, file), "utf8")]))
for (const [file, patches] of Object.entries(PATCHES)) {
  const patched = patches.reduce((source, [, from, to]) => replaceOnce(file, source, from, to), readFileSync(join(host, file), "utf8"))
  modules.set(file === "window.js" ? "surface.js" : file, patched)
}
for (const file of readdirSync(out)) if (file.endsWith(".js")) rmSync(join(out, file))
const own = readdirSync(join(here, "page"))
for (const file of own) if (file.endsWith(".js") && file !== EARLY) modules.set(file, readFileSync(join(here, "page", file), "utf8"))
writeFileSync(join(out, "host.js"), bundled(modules, "host.js"))

copyFileSync(join(packageWith("linux/shaders.wgsl.inc"), "linux/shaders.wgsl.inc"), join(out, "ui.wgsl"))
for (const file of own) if (!modules.has(file)) copyFileSync(join(here, "page", file), join(out, file))
for (const file of readdirSync(join(here, "icons"))) copyFileSync(join(here, "icons", file), join(out, "icons", file))
for (const file of readdirSync(join(root, "blood/assets/fonts"))) copyFileSync(join(root, "blood/assets/fonts", file), join(out, "fonts", file))
copyFileSync(join(root, "blood/page/fixtures/board.json"), join(out, "board.json"))
console.log(out)
