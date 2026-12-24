import { createHash, randomBytes } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import { createServer } from "node:http"
import { extname, join, normalize } from "node:path"
import { fileURLToPath } from "node:url"
import { TYPES } from "./browser.mjs"

const FIXTURE = fileURLToPath(new URL("../../page/fixtures/board.json", import.meta.url))
const MARKER = "<!-- nf-board-data -->"

const revisionOf = (task) => ({
  attempt: task.attempts.at(-1)?.id ?? null,
  commit: task.attempts.findLast((attempt) => attempt.commits?.length > 0)?.commits.at(-1) ?? null,
  updatedAt: task.updatedAt,
})

const bodyOf = async (request) => {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  return Buffer.concat(chunks).toString()
}

/**
 * An `nf serve` with an invented board and the guards of the real one, on a port of its own. `rules` answers a path
 * before it does: a function that returns nothing, or `[status, body]`, and may wait. `files` holds the pictures of the attachments.
 */
export const boardServer = async (folder, { port = 0, home = "invented" } = {}) => {
  const board = JSON.parse(readFileSync(FIXTURE, "utf8"))
  const heard = [], rules = {}, files = {}, open = new Set()
  let token = "", messages = 0, server
  const task = (id) => board.tasks.find((own) => own.id === id)
  const touch = (own) => { own.updatedAt = new Date(Date.parse(own.updatedAt) + 60_000).toISOString() }

  const decide = (id, action, body) => {
    const own = task(id)
    if (!own) return [404, { error: `task '${id}' is not recorded` }]
    if (JSON.stringify(body.shown) !== JSON.stringify(revisionOf(own))) return [409, { error: `${id} changed since the page showed it`, code: "task_changed" }]
    if (action === "reject" && !body.comment?.trim()) return [400, { error: "a rejection needs a comment" }]
    own.status = action === "accept" ? "done" : "working"
    own.awaitingApproval = false
    touch(own)
    return [200, { key: id, action, status: own.status, notice: { state: "pending" } }]
  }
  /** Records the answers in a message to their coordinator that does not arrive until it is sent again. */
  const answers = ({ answers: given = [] }) => {
    if (given.length === 0) return [400, { error: "the body must be JSON like {\"answers\": []}" }]
    const id = `message-${++messages}`
    const outcomes = given.map(({ question, option, text }) => {
      const own = board.inbox.questions.find((one) => one.id === question && one.state === "waiting")
      if (!own) return { question, key: null, outcome: "refused", reason: `${question} is not waiting` }
      Object.assign(own, { state: "answered", answer: { ...(option && { option }), ...(text && { text }) }, message: id, closedAt: new Date().toISOString() })
      board.inbox.waiting[own.project]--
      const known = board.inbox.messages.find((one) => one.id === id)
      if (!known) board.inbox.messages.push({ id, thread: own.thread, state: "failed", delivery: null, reason: "T3 is not running", createdAt: new Date().toISOString() })
      return { question, key: own.key, outcome: "answered" }
    })
    const refused = outcomes.flatMap((one) => one.reason ?? [])
    return refused.length === outcomes.length ? [409, { error: refused.join("\n"), answers: outcomes, messages: [] }] : [200, { answers: outcomes, messages: [] }]
  }
  const retry = (id) => {
    const own = board.inbox.messages.find((one) => one.id === id)
    if (!own) return [404, { error: `message '${id}' is not recorded` }]
    Object.assign(own, { state: "sent", delivery: "started", reason: null })
    return [200, { message: own }]
  }
  const write = async (request, path, call) => {
    const mine = [`http://127.0.0.1:${port}`, `http://localhost:${port}`]
    if (request.headers["x-nf-board-token"] !== token || !mine.includes(request.headers.origin) || request.headers.origin !== `http://${request.headers.host}`) return [403, { error: "review actions come from this board's own page" }]
    const text = (call.body = await bodyOf(request))
    if (path === "/api/sync") {
      board.sync.lastRunAt = new Date().toISOString()
      return [202, board.sync]
    }
    if (!/^application\/json\s*(;|$)/i.test(request.headers["content-type"] ?? "")) return [415, { error: "review actions take an application/json body" }]
    const body = JSON.parse(text)
    const [, id, action, notice] = /^\/api\/tasks\/([A-Z]+-\d+)\/(accept|reject|notices\/(\w+)\/retry)$/.exec(path) ?? []
    if (notice) return [200, { key: id, notice: { state: "sent" } }]
    if (path === "/api/answers") return answers(body)
    const [, message] = /^\/api\/messages\/([\w-]+)\/retry$/.exec(path) ?? []
    if (message) return retry(message)
    return id ? decide(id, action, body) : [404, { error: `'${path}' is not an nf serve route` }]
  }
  const read = (path, query) => {
    if (path === "/api/health") return [200, { app: "nf", version: "0.0.0", nfHome: home }]
    if (path === "/api/questions") {
      const words = (query.get("search") ?? "").toLowerCase()
      return [200, { questions: board.inbox.questions.filter((own) => own.state !== "waiting" && own.title.toLowerCase().includes(words)) }]
    }
    if (path !== "/api/board") return null
    const prefix = query.get("project")
    if (prefix && !board.projects.some((own) => own.prefix === prefix)) return [404, { error: `project '${prefix}' is not registered` }]
    const shown = { ...board, tasks: board.tasks.filter((own) => !prefix || own.id.startsWith(`${prefix}-`)), generatedAt: "" }
    return [200, { ...shown, generatedAt: new Date().toISOString() }, `"${createHash("sha256").update(JSON.stringify(shown)).digest("hex")}"`]
  }
  const file = (path) => {
    const at = join(folder, normalize(path))
    return path !== "/" && existsSync(at) && extname(at) ? readFileSync(at) : null
  }
  const answer = async (request, response) => {
    const url = new URL(request.url, "http://x"), path = decodeURIComponent(url.pathname)
    const call = { method: request.method, path: path + url.search, headers: request.headers, at: Date.now() }
    if (path.startsWith("/api/")) heard.push(call)
    const say = (status, type, body, etag) => {
      call.status = status
      call.bytes = Buffer.byteLength(body)
      response.writeHead(status, { "content-type": type, "content-length": call.bytes, "cache-control": "no-store", ...(etag && { etag }) })
      response.end(body)
    }
    const ruled = await rules[path]?.(request, url)
    const found = ruled ?? (request.method === "POST" ? await write(request, path, call) : read(path, url.searchParams))
    if (found?.[2] && request.headers["if-none-match"] === found[2]) return say(304, "application/json", "", found[2])
    if (found) return say(found[0], "application/json", typeof found[1] === "string" ? found[1] : JSON.stringify(found[1]), found[2])
    if (path === "/") {
      const source = JSON.stringify({ kind: "live", api: "/api/board", actions: "/api/tasks", token })
      return say(200, "text/html", (folder ? readFileSync(join(folder, "index.html"), "utf8") : MARKER).replace(MARKER, `<script type="application/json" id="board-source">${source}</script>`))
    }
    if (files[path]) return say(200, "image/png", files[path])
    const bytes = folder && file(path)
    return bytes ? say(200, TYPES[extname(path)] ?? "application/octet-stream", bytes) : say(404, "application/json", JSON.stringify({ error: `'${path}' is not an nf serve route` }))
  }

  const renew = () => { token = randomBytes(32).toString("base64url") }
  const start = async () => {
    renew()
    server = createServer((request, response) => { answer(request, response).catch((error) => { response.destroy(error) }) })
    server.on("connection", (socket) => {
      open.add(socket)
      socket.on("close", () => open.delete(socket))
    })
    await new Promise((ready, failed) => server.on("error", failed).listen(port, "127.0.0.1", ready))
    port = server.address().port
  }
  const stop = async () => {
    for (const socket of open) socket.destroy()
    await new Promise((done) => server.close(done))
  }
  await start()
  return { board, task, touch, heard, rules, files, renew, start, stop, url: `http://127.0.0.1:${port}/`, port, count: (method, start) => heard.filter((own) => own.method === method && own.path.startsWith(start)).length }
}
