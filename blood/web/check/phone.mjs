// node --no-warnings blood/web/check/phone.mjs NF_EXE : the way in from the phone against the real program, with a fake Tailscale, a home and
// a port of its own. A request from the phone is one with the tailnet's name and the login that Tailscale adds.
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { request } from "node:http"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { fakeTailscale, GUEST_LOGIN, OWNER_LOGIN, statusJson, TAILNET_HOST } from "../../../packages/cli/test/fake-tailscale.ts"
import { start, stopAll } from "../../board/fixtures/servers.mjs"
import { until } from "./browser.mjs"
import { assert, same } from "./person.mjs"

const exe = resolve(process.argv[2])
const dir = mkdtempSync(join(tmpdir(), "nf-phone-")), tailscale = fakeTailscale()
const home = join(dir, "home")
for (const name of ["home", "local", "pi"]) mkdirSync(join(dir, name))
const env = {
  ...process.env, ...tailscale.env, NF_HOME: home, LOCALAPPDATA: join(dir, "local"), NF_T3_STATE: join(dir, "nobody.sqlite"), NF_PI_SESSIONS: join(dir, "pi"),
}
const port = await new Promise((done) => {
  const probe = createServer().listen(0, "127.0.0.1", () => {
    const { port: free } = probe.address()
    probe.close(() => done(free))
  })
})
const local = `localhost:${port}`, far = `${TAILNET_HOST}:${port}`
const ask = (method, path, headers = {}) => new Promise((done, failed) => {
  const sent = request({ host: "127.0.0.1", port, method, path, headers: { host: local, ...headers } }, (response) => {
    const chunks = []
    response.on("data", (chunk) => chunks.push(chunk)).on("end", () => {
      const text = Buffer.concat(chunks).toString()
      done({ status: response.statusCode, type: response.headers["content-type"], text, json: /json/.test(response.headers["content-type"]) ? JSON.parse(text) : null })
    })
  })
  sent.on("error", failed).end()
})
const phone = (login = OWNER_LOGIN) => ({ host: far, "tailscale-user-login": login })
const nf = (...args) => execFileSync(exe, [...args, "--json"], { env, cwd: dir, encoding: "utf8" })

try {
  await start(exe, ["serve", "--port", String(port)], { cwd: dir, env })
  const token = /"token":"([^"]+)"/.exec((await ask("GET", "/")).text)[1]
  const press = (path, headers = {}) => ask("POST", path, { origin: `http://${headers.host ?? local}`, "x-nf-board-token": token, ...headers })
  const url = `http://${far}/`
  // Only a server in the background writes down its port, which is the one that private access follows.
  mkdirSync(join(home, "serve"), { recursive: true })
  writeFileSync(join(home, "serve/server.json"), JSON.stringify({ port, pid: 0, version: "0.0.0" }))

  const causes = {
    tailscale_not_running: { daemon: "down" }, tailscale_turned_off: { status: statusJson("Stopped") }, tailscale_signed_out: { status: statusJson("NeedsLogin") },
    tailscale_needs_approval: { status: statusJson("NeedsMachineAuth") }, tailscale_tagged: { status: statusJson("Running", ["tag:server"]) },
    port_on_funnel: { serve: { AllowFunnel: { [far]: true } } }, port_served_by_tailscale: { serve: { TCP: { [port]: { TCPForward: "127.0.0.1:22" } } } },
  }
  for (const [code, state] of Object.entries(causes)) {
    tailscale.set(state)
    const before = JSON.stringify(tailscale.serveConfig())
    const looked = (await ask("GET", "/api/phone")).json, pressed = (await press("/api/phone/on")).json
    same([looked.state, looked.trouble?.code, pressed.state, pressed.url, pressed.trouble?.code], ["off", code, "off", null, code], code)
    same(JSON.stringify(tailscale.serveConfig()), before, `${code}: what Tailscale serves`)
  }
  tailscale.set({ refusal: "not allowed" })
  same((await press("/api/phone/on")).json.trouble.code, "tailscale_failed", "a change that Tailscale refuses")
  same(JSON.parse(nf("serve", "--private", "status")).private, false, "it stays off")
  tailscale.set({})
  console.log("ok   each cause has its name, and changes nothing")

  same((await ask("GET", "/api/phone")).json, { state: "off", url: null, port, trouble: null }, "ready to turn on")
  same((await ask("GET", "/", phone())).status, 403, "the phone before")
  same((await press("/api/phone/on")).json, { state: "on", url, port, trouble: null }, "turned on")
  same((await ask("GET", "/api/phone")).json, { state: "on", url, port, trouble: null }, "and it is")
  same(JSON.parse(nf("serve", "--private", "status")).url, url, "the terminal agrees")
  same(Object.keys(tailscale.serveConfig().Web), [far], "what Tailscale serves")
  console.log("ok   turns on")

  const page = await ask("GET", "/", phone())
  assert(page.status === 200 && page.text.includes("apple-touch-icon"), "the page on the phone", page.status)
  for (const [path, type] of [["/manifest.json", "application/json"], ["/icons/nf-full-180.png", "image/png"], ["/icons/nf-512.png", "image/png"]]) {
    const file = await ask("GET", path, phone())
    assert(file.status === 200 && file.type.startsWith(type), path, [file.status, file.type])
  }
  same((await ask("GET", "/api/board", phone())).status, 200, "the board on the phone")
  same((await ask("GET", "/", phone(GUEST_LOGIN))).status, 403, "another person of the tailnet")
  for (const own of [await ask("GET", "/api/phone", phone()), await press("/api/phone/off", phone()), await press("/api/phone/on", phone())]) same([own.status, own.json.code], [403, "only_here"], "the phone decides nothing")
  same((await press("/api/phone/off", { "x-nf-board-token": "another" })).status, 403, "nor does another page of this machine")
  console.log("ok   the phone comes in, and only reads and reviews")

  tailscale.set({ status: statusJson("NeedsLogin"), serve: tailscale.serveConfig() })
  const out = (await ask("GET", "/api/phone")).json
  same([out.state, out.url, out.trouble.code], ["stopped", url, "tailscale_signed_out"], "signed out later")
  tailscale.set({ serve: {} })
  same((await ask("GET", "/api/phone")).json.trouble.code, "not_published", "an entry somebody removed")
  same((await press("/api/phone/on")).json.state, "on", "turning it on again repairs it")
  console.log("ok   says what broke later, and repairs it")

  same((await press("/api/phone/off")).json, { state: "off", url: null, port, trouble: null }, "turned off")
  same([tailscale.serveConfig().Web, (await ask("GET", "/", phone())).status, (await ask("GET", "/api/health")).status], [{}, 403, 200], "no entry, no phone, and the server goes on")
  console.log("ok   turns off, and the server goes on")
} catch (error) {
  console.log(`FAIL ${error.message}`)
  process.exitCode = 1
} finally {
  stopAll()
  for (const folder of [dir, tailscale.dir]) {
    await until("the server to leave its folder", () => {
      try {
        rmSync(folder, { recursive: true, force: true })
        return true
      } catch {
        return false
      }
    }, 8000)
  }
}
