// node blood/desktop/build.mjs OUT.exe [--from BUILT.exe] : the window as one file that works alone.
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../..", import.meta.url))
const out = resolve(process.argv[2] ?? join(root, "target/desktop/nf-desktop.exe"))
const given = process.argv.indexOf("--from")
const CONSOLE = 3
const WINDOW = 2

/** Windows opens a console for a program marked as one; the compiler always marks it so. */
const withoutConsole = (program) => {
  const header = program.readUInt32LE(0x3c)
  const subsystem = header + 24 + 68
  if (program.toString("latin1", header, header + 4) !== "PE\0\0" || program.readUInt16LE(header + 24) !== 0x20b) throw Error("this is no 64-bit Windows program")
  if (program.readUInt16LE(subsystem) !== CONSOLE) throw Error(`the program's subsystem is ${program.readUInt16LE(subsystem)}, not ${CONSOLE}`)
  const changed = Buffer.from(program)
  changed.writeUInt16LE(WINDOW, subsystem)
  return changed
}

/** The fonts after the end of the program, as `fonts.blood` reads them. */
const packedFonts = () => {
  const folder = join(root, "blood/assets/fonts")
  const names = readdirSync(folder).filter((name) => name.endsWith(".ttf"))
  const listed = [...readFileSync(join(root, "blood/desktop/fonts.blood"), "utf8").matchAll(/"([\w-]+\.ttf)"/g)].map((match) => match[1])
  if (names.sort().join() !== listed.sort().join()) throw Error(`fonts.blood names ${listed} and the folder has ${names}`)
  const files = names.map((name) => readFileSync(join(folder, name)))
  const bytes = Buffer.concat(files)
  const id = createHash("sha256").update(bytes).digest("hex").slice(0, 12)
  const table = Buffer.from([id, ...names.map((name, at) => `${name} ${files[at].length}`)].join("\n"))
  const long = (length) => String(length).padStart(8, "0")
  return Buffer.concat([bytes, table, Buffer.from(`NF-FONTS${long(table.length)}${long(bytes.length)}`)])
}

let built = given > 0 ? resolve(process.argv[given + 1]) : `${out}.built.exe`
mkdirSync(dirname(out), { recursive: true })
if (given < 0) {
  const [compiler, ...before] = (process.env.BLOOD ?? "blood").split("|")
  execFileSync(compiler, [...before, "build", "nf.desktop.main", "--release", "-o", built], { cwd: root, stdio: "inherit" })
}
writeFileSync(out, Buffer.concat([withoutConsole(readFileSync(built)), packedFonts()]))
console.log(out)
