// node blood/view/dev/qr.mjs [DEV_EXE] : has another program's reader, `quirc` in ffmpeg, read the QR codes that nf.view makes.
// DEV_EXE is `blood build nf.view.dev.main -o DEV_EXE`; without it this builds one. FFMPEG names an ffmpeg that is not on PATH.
import { execFileSync, spawnSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { crc32, deflateSync } from "node:zlib"

const MARGIN = 4, SIZES = [2, 3, 8]
const dir = mkdtempSync(join(tmpdir(), "nf-qr-"))
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8)
  out.writeUInt32BE(data.length, 0)
  body.copy(out, 4)
  out.writeUInt32BE(crc32(body), body.length + 4)
  return out
}
/** The code in shades of grey, `size` pixels for each square. */
const picture = (rows, size) => {
  const side = (rows.length + 2 * MARGIN) * size, lines = []
  const isDark = (x, y) => rows[Math.floor(y / size) - MARGIN]?.[Math.floor(x / size) - MARGIN] === "#"
  for (let y = 0; y < side; y++) lines.push(Buffer.from([0, ...Array.from({ length: side }, (_, x) => (isDark(x, y) ? 0 : 255))]))
  const head = Buffer.alloc(13)
  head.writeUInt32BE(side, 0)
  head.writeUInt32BE(side, 4)
  head.set([8, 0], 8)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(Buffer.concat(lines))), chunk("IEND", Buffer.alloc(0))])
}
const read = (file) => {
  const { stderr, error } = spawnSync(process.env.FFMPEG ?? "ffmpeg", ["-hide_banner", "-i", file, "-vf", "quirc,metadata=print", "-frames:v", "1", "-f", "null", "-"], { encoding: "utf8" })
  if (error) throw error
  return /lavfi\.quirc\.0\.payload=(.*)/.exec(stderr)?.[1].trim() ?? null
}

try {
  const exe = process.argv[2] ? resolve(process.argv[2]) : join(dir, "dev.exe")
  if (!process.argv[2]) execFileSync(process.env.BLOOD ?? "blood", ["build", "nf.view.dev.main", "-o", exe], { cwd: resolve(dirname(fileURLToPath(import.meta.url)), "../../.."), stdio: "ignore" })
  const address = "http://board-pc.demo-net.ts.net:8443/?project=TDW&view=inbox&n="
  // One for each version, and as full as they get.
  const texts = ["http://a.ts.net", "http://board-pc.demo-net.ts.net", "https://board-pc.demo-net.ts.net:8443/", ...[14, 26, 42, 62, 84, 106, 122, 152, 180, 213].map((length) => address.padEnd(length, "0123456789").slice(0, length))]
  const list = join(dir, "texts.txt")
  writeFileSync(list, texts.join("\n"))
  const codes = execFileSync(exe, ["qr", list], { encoding: "utf8" }).split("==").map((code) => code.trim().split(/\r?\n/))
  const wrong = []
  for (const [i, text] of texts.entries()) {
    for (const size of SIZES) {
      const file = join(dir, `${i}-${size}.png`)
      writeFileSync(file, picture(codes[i], size))
      const found = read(file)
      if (found !== text) wrong.push(`${codes[i].length} squares at ${size} px: ${found} instead of ${text}`)
    }
  }
  if (wrong.length) throw Error(wrong.join("\n"))
  console.log(`${texts.length * SIZES.length} pictures of ${texts.length} codes read, ${Math.min(...codes.slice(0, -1).map((code) => code.length))} to ${Math.max(...codes.map((code) => code.length))} squares wide`)
} finally {
  rmSync(dir, { recursive: true, force: true })
}
