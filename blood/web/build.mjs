import { execFileSync } from "node:child_process"
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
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

const replaceOnce = (name, source, from, to) => {
  if (source.split(from).length !== 2) throw Error(`${name}: expected this text exactly once: ${from}`)
  return source.replace(from, () => to)
}

const FACES = `const FACES = {
  16: '400 {s}px Geist,sans-serif',
  17: '500 {s}px Geist,sans-serif',
  18: '600 {s}px Geist,sans-serif',
  19: '650 {s}px Geist,sans-serif',
  20: '400 {s}px "Geist Mono",monospace',
  21: '400 {s}px "NF Icons"',`

const BASELINE = `ink.textBaseline = 'alphabetic'
    const line = ink.measureText(text)
    const rise = Math.round(line.fontBoundingBoxAscent), drop = Math.round(line.fontBoundingBoxDescent)
    ink.fillText(text, x + (align & 3) * w / 2, Math.round((y + h / 2 + (rise - drop) / 2) * scale) / scale)`

mkdirSync(join(out, "fonts"), { recursive: true })
if (!process.argv.includes("--keep-wasm")) {
  const blood = process.env.BLOOD ?? "blood"
  execFileSync(blood, ["build", "nf.web", "--cdylib", "--target", "wasm32-unknown-unknown", "-o", join(out, "surface.wasm")], {
    cwd: root,
    stdio: "inherit",
  })
}

const host = join(packageWith("js/host.js"), "js")
for (const file of ["abi.js", "trap.js", "editor.js"]) copyFileSync(join(host, file), join(out, file))

let access = readFileSync(join(host, "host.js"), "utf8")
access = replaceOnce("host.js", access, "if (b.ariaLabel !== c.name) b.ariaLabel = c.name", "if (b.ariaLabel !== (c.name || c.value)) b.ariaLabel = c.name || c.value\n        if (input && b.placeholder !== c.name) b.placeholder = c.name")
writeFileSync(join(out, "host.js"), access)

let render = readFileSync(join(host, "render.js"), "utf8")
render = replaceOnce("render.js", render, "const FACES = {", FACES)
render = replaceOnce("render.js", render, "ink.fillText(text, x + (align & 3) * w / 2, Math.round((y + h / 2) * scale) / scale, w)", BASELINE)
writeFileSync(join(out, "render.js"), render)

let surface = readFileSync(join(host, "window.js"), "utf8")
surface = replaceOnce("window.js", surface, "    get dead() { return dead },", "    exports: e,\n    handle,\n    get dead() { return dead },")
writeFileSync(join(out, "surface.js"), surface)

copyFileSync(join(packageWith("linux/shaders.wgsl.inc"), "linux/shaders.wgsl.inc"), join(out, "ui.wgsl"))
for (const file of readdirSync(join(here, "page"))) copyFileSync(join(here, "page", file), join(out, file))
for (const file of readdirSync(join(root, "blood/assets/fonts"))) copyFileSync(join(root, "blood/assets/fonts", file), join(out, "fonts", file))
copyFileSync(join(root, "blood/page/fixtures/board.json"), join(out, "board.json"))
console.log(out)
