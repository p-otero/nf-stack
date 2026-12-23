import { spawn } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { extname, join, normalize } from "node:path"

const PLACES = {
  chrome: ["C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/google-chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"],
  edge: ["C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/microsoft-edge"],
}
export const TYPES = { ".html": "text/html", ".js": "text/javascript", ".wasm": "application/wasm", ".json": "application/json", ".png": "image/png", ".ttf": "font/ttf" }

const READY = "document.querySelectorAll('#access button').length > 3 || document.querySelectorAll('.words span').length > 3 || document.getElementById('error')?.hidden === false"

export const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

export const until = async (what, probe, ms = 15000) => {
  const start = Date.now()
  for (;;) {
    const value = await probe()
    if (value) return value
    if (Date.now() - start > ms) throw Error(`timed out: ${what}`)
    await sleep(25)
  }
}

/** Serves one folder on a free port of this machine; `extra` answers other paths with what its functions return. */
export const serve = async (folder, extra = {}) => {
  const server = createServer(async (request, response) => {
    const path = normalize(decodeURIComponent(new URL(request.url, "http://x").pathname)).replaceAll("\\", "/")
    const file = join(folder, path === "/" ? "index.html" : path)
    const body = (await extra[path]?.()) ?? (existsSync(file) && extname(file) ? readFileSync(file) : null)
    response.writeHead(body === null ? 404 : 200, { "content-type": TYPES[extname(path === "/" ? "x.html" : path)] ?? "application/octet-stream", "cache-control": "no-store" })
    response.end(body ?? "")
  })
  await new Promise((ready) => server.listen(0, "127.0.0.1", ready))
  return { url: `http://127.0.0.1:${server.address().port}/`, close: () => server.close() }
}

/** A headless browser with a profile of its own, or null where it is not installed. */
export const launch = async (name = "chrome", flags = []) => {
  const exe = PLACES[name].find(existsSync)
  if (!exe) return null
  const profile = mkdtempSync(join(tmpdir(), "nf-browser-"))
  spawn(exe, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--hide-scrollbars", "--force-color-profile=srgb", ...flags, "about:blank"], { stdio: "ignore" })
  const address = await until(`${name} to start`, () => {
    const [port, path] = existsSync(join(profile, "DevToolsActivePort")) ? readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n") : []
    return path && `ws://127.0.0.1:${port}${path}`
  })
  const socket = new WebSocket(address)
  const waiting = new Map(), heard = new Set()
  let last = 0
  await new Promise((ready, failed) => {
    socket.onopen = ready
    socket.onerror = failed
  })
  const closed = new Promise((done) => { socket.onclose = done })
  closed.then(() => { for (const [, failed] of waiting.values()) failed(Error(`${name} closed`)) })
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data)
    if (!message.id) {
      for (const hear of heard) hear(message)
      return
    }
    const [done, failed] = waiting.get(message.id)
    waiting.delete(message.id)
    if (message.error) failed(Error(message.error.message))
    else done(message.result)
  }
  const send = (method, params = {}, sessionId) => new Promise((done, failed) => {
    const id = ++last
    waiting.set(id, [done, failed])
    socket.send(JSON.stringify({ id, method, params, sessionId }))
  })

  const open = async (url, { width = 1440, height = 900, scale = 1, touch = false, media = {}, before = "", ready = READY, context } = {}) => {
    const browserContextId = context ?? (await send("Target.createBrowserContext")).browserContextId
    const { targetId } = await send("Target.createTarget", { url: "about:blank", browserContextId, ...(context ? {} : { width, height }) })
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true })
    const errors = []
    heard.add(({ sessionId: from, method, params }) => {
      if (from !== sessionId) return
      if (method === "Runtime.exceptionThrown") errors.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text)
      if (method === "Runtime.consoleAPICalled" && params.type === "error") errors.push(params.args.map((arg) => arg.value ?? arg.description).join(" "))
    })
    const call = (method, params) => send(method, params, sessionId)
    await call("Runtime.enable")
    await call("Page.enable")
    await call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: scale, mobile: touch })
    if (touch) await call("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 2 })
    const dress = (extra) => call("Emulation.setEmulatedMedia", { features: Object.entries({ "prefers-color-scheme": "light", "prefers-reduced-motion": "reduce", ...media, ...extra }).map(([name, value]) => ({ name, value })) })
    await dress({})
    if (before) await call("Page.addScriptToEvaluateOnNewDocument", { source: before })
    await call("Page.navigate", { url })
    const evaluate = async (expression) => {
      const { result, exceptionDetails } = await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true })
      if (exceptionDetails) throw Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
      return result.value
    }
    const page = {
      media: dress,
      errors, call, evaluate, context: browserContextId,
      settle: async (ms = 120) => {
        await evaluate("new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))")
        await sleep(ms)
      },
      shot: async (file) => {
        const { data } = await call("Page.captureScreenshot", { format: "png" })
        const bytes = Buffer.from(data, "base64")
        if (file) writeFileSync(file, bytes)
        return bytes
      },
      mouse: (type, x, y, more = {}) => call("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" && !more.buttons ? "none" : "left", clickCount: type === "mouseMoved" ? 0 : 1, ...more }),
      click: async (x, y, more) => {
        await page.mouse("mouseMoved", x, y)
        await page.mouse("mousePressed", x, y, more)
        await page.mouse("mouseReleased", x, y, more)
      },
      drag: async (from, to, steps = 8) => {
        await page.mouse("mouseMoved", ...from)
        await page.mouse("mousePressed", ...from)
        for (let i = 1; i <= steps; i++) await page.mouse("mouseMoved", from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps, { buttons: 1 })
        await page.mouse("mouseReleased", ...to)
      },
      wheel: (x, y, deltaX, deltaY) => call("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX, deltaY }),
      touch: (type, points) => call("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) }),
      key: async (key, { code = key, vk = 0, modifiers = 0, text, commands } = {}) => {
        await call("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", key, code, windowsVirtualKeyCode: vk, modifiers, text, commands })
        await call("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: vk, modifiers })
      },
      close: () => send("Target.closeTarget", { targetId }),
    }
    await until(`${url} to be ready`, () => evaluate(ready).catch(() => false))
    await page.settle()
    return page
  }

  return {
    open, send, name,
    close: async () => {
      send("Browser.close").catch(() => {})
      await Promise.race([closed, sleep(3000)])
      await until("the profile to be free", () => {
        try {
          rmSync(profile, { recursive: true, force: true })
          return true
        } catch {
          return false
        }
      }, 8000).catch(() => {})
    },
  }
}
