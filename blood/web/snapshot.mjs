import { readFileSync, readdirSync, writeFileSync } from "node:fs"
import { extname, join } from "node:path"
import { gzipSync } from "node:zlib"

const packed = (type, bytes) => `data:${type};base64,${Buffer.from(bytes).toString("base64")}`

/** Writes `snapshot.html`, the whole page in one file that opens from the disk: `nf board` puts its data inside. */
export const writeSnapshot = (folder) => {
  const read = (name) => readFileSync(join(folder, name), "utf8")
  const modules = readdirSync(folder).filter((name) => extname(name) === ".js" && name !== "scheme.js")
  const imports = Object.fromEntries(modules.map((name) => [`nf/${name}`, packed("text/javascript", read(name)
    .replace(/(from\s+)'\.\/([\w-]+\.js)'/g, "$1'nf/$2'")
    .replaceAll("new URL('ui.wgsl', import.meta.url)", "'ui.wgsl'"))]))
  const files = ["surface.wasm", "ui.wgsl"].map((name) => `<script type="application/octet-stream" id="${name}">${gzipSync(readFileSync(join(folder, name)), { level: 9 }).toString("base64")}</script>`)
  const parts = {
    '<script src="scheme.js"></script>': `<script>${read("scheme.js")}</script>\n<script type="importmap">${JSON.stringify({ imports })}</script>`,
    '<script type="module" src="host.js"></script>': `${files.join("\n")}\n<script type="module">import 'nf/host.js'</script>`,
  }
  let page = read("index.html").replace(/url\((fonts\/[\w-]+\.ttf)\)/g, (_, font) => `url(${packed("font/ttf", readFileSync(join(folder, font)))})`)
  for (const [from, to] of Object.entries(parts)) {
    if (page.split(from).length !== 2) throw Error(`index.html: expected this text exactly once: ${from}`)
    page = page.replace(from, () => to)
  }
  writeFileSync(join(folder, "snapshot.html"), page)
}
