/**
 * Sends the same raw requests to the TypeScript server and to the Blood one, over the same invented
 * board, and compares status, headers and body.
 *
 *   node blood/board/fixtures/compare.mjs <dev executable> [--all]
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gunzipSync } from "node:zlib";

const [exe, ...flags] = process.argv.slice(2);
if (exe === undefined) throw new Error("usage: compare.mjs <dev executable> [--all]");
const ROOT = resolve(import.meta.dirname, "../../..");
const BIN = join(ROOT, "packages/cli/bin/nf.js");
const dir = realpathSync(mkdtempSync(join(tmpdir(), "nf-compare-")));
const home = join(dir, "home");
const bloodHome = join(dir, "blood");
const cwd = join(dir, "repo");
for (const path of [home, bloodHome, cwd]) mkdirSync(path);
const env = {
  ...process.env,
  NF_HOME: home,
  NF_OFFLINE: "1",
  NF_T3_STATE: join(dir, "absent.sqlite"),
  NF_PI_SESSIONS: join(dir, "absent-pi"),
  NF_PRICES: join(dir, "absent-rates.json"),
  NF_T3_CLI: join(dir, "absent-t3"),
  NF_TAILSCALE_CLI: join(dir, "absent-tailscale"),
  T3CODE_THREAD_ID: "",
};

const run = (command, args) => {
  const done = spawnSync(command, args, { cwd, env, encoding: "utf8" });
  if (done.status !== 0) throw new Error(`${args.join(" ")}: ${done.stderr}`);
  return done.stdout.trim();
};
const nf = (...args) => run(process.execPath, [BIN, ...args]);

const children = [];
function start(command, args, extra) {
  const child = spawn(command, args, { cwd, env: { ...env, ...extra }, stdio: ["ignore", "pipe", "inherit"] });
  children.push(child);
  return new Promise((found, reject) => {
    let out = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => {
      out += chunk;
      const port = /http:\/\/localhost:(\d+)\//.exec(out)?.[1];
      if (port !== undefined) found(Number(port));
    });
    child.once("exit", () => reject(new Error(`the server ended: ${out}`)));
  });
}

/** Sends bytes and reads one answer; `status` 0 when the server closed without one. */
function send(port, bytes, headOnly) {
  return new Promise((done) => {
    const socket = connect(port, "127.0.0.1");
    let got = Buffer.alloc(0);
    const finish = (closed) => {
      const answer = parse(got, closed, headOnly);
      if (answer === null) return;
      socket.destroy();
      done(answer);
    };
    socket.setTimeout(3_000, () => {
      socket.destroy();
      done({ status: -1, headers: {}, body: Buffer.alloc(0) });
    });
    socket.on("data", (chunk) => {
      got = Buffer.concat([got, chunk]);
      finish(false);
    });
    socket.on("error", () => undefined);
    socket.on("close", () => finish(true));
    socket.write(bytes);
  });
}

function parse(got, closed, headOnly) {
  const none = { status: 0, headers: {}, body: Buffer.alloc(0) };
  const end = got.indexOf("\r\n\r\n");
  if (end < 0) return closed ? none : null;
  const [first, ...lines] = got.subarray(0, end).toString("latin1").split("\r\n");
  const headers = {};
  for (const line of lines) {
    const at = line.indexOf(":");
    const name = line.slice(0, at).toLowerCase();
    const value = line.slice(at + 1).trim();
    headers[name] = headers[name] === undefined ? value : `${headers[name]} & ${value}`;
  }
  const status = Number(first.split(" ")[1]);
  let body = got.subarray(end + 4);
  if (headOnly || status === 304 || status === 204) {
    // Wait a moment longer would hide a body that must not be there, so it is compared as it came.
    return { status, headers, body };
  }
  const length = headers["content-length"];
  if (length === undefined) {
    if (!closed) return null;
  } else if (body.length < Number(length)) {
    return closed ? { ...none, status: -2 } : null;
  } else {
    body = body.subarray(0, Number(length));
  }
  return { status, headers, body };
}

/** Headers of the connection, not of the answer. */
const CONNECTION = ["date", "connection", "keep-alive"];

const stable = (data) => ({
  ...data,
  generatedAt: "",
  sync: { ...data.sync, running: false, error: null, skipped: null },
  telemetry: {
    strategy: { ...data.telemetry.strategy, range: { from: "", to: "" } },
    model: { ...data.telemetry.model, range: { from: "", to: "" } },
    coordinator: { ...data.telemetry.coordinator, range: { from: "", to: "" } },
  },
});

function comparable(answer, server, look) {
  const headers = Object.fromEntries(
    Object.entries(answer.headers).filter(([name]) => !CONNECTION.includes(name)),
  );
  let body = answer.body;
  if (headers["content-encoding"] === "gzip" && body.length > 0) {
    body = gunzipSync(body);
    delete headers["content-length"];
  }
  let text = body.toString("latin1");
  if (look === "status") return JSON.stringify({ status: answer.status });
  if (look === "board" && answer.status === 200) text = JSON.stringify(stable(JSON.parse(body.toString("utf8"))));
  if (look === "health" && text.startsWith('{"app"')) {
    text = JSON.stringify({ ...JSON.parse(text), pid: 0, nfHome: "" });
    delete headers["content-length"];
  }
  text = text.replace(server.token, "TOKEN");
  text = text.replaceAll(String(server.port), "PORT");
  return JSON.stringify({ status: answer.status, headers: Object.fromEntries(Object.entries(headers).toSorted()), body: text });
}

const CRLF = "\r\n";
/** A request with `{PORT}` and `{TOKEN}` where a server's own go. */
function raw(method, path, headers = {}, text = "", options = {}) {
  const body = Buffer.from(text, "utf8").toString("latin1");
  const lines = [`${method} ${path} HTTP/1.1`];
  const all = { Host: "127.0.0.1:{PORT}", ...headers };
  for (const [name, value] of Object.entries(all)) {
    if (value === null) continue;
    for (const one of Array.isArray(value) ? value : [value]) lines.push(`${name}: ${one}`);
  }
  if (options.chunked) lines.push("Transfer-Encoding: chunked");
  else if (body !== "" || options.length) lines.push(`Content-Length: ${String(options.length ?? body.length)}`);
  const sent = options.chunked && body !== "" ? `${body.length.toString(16)}${CRLF}${body}${CRLF}0${CRLF}${CRLF}` : options.chunked ? `0${CRLF}${CRLF}` : body;
  return `${lines.join(CRLF)}${CRLF}${CRLF}${sent}`;
}

function table(attachment, missing) {
  const cases = [];
  const add = (group, name, bytes, more = {}) => cases.push({ group, name, bytes, ...more });
  const get = (path) => (path.startsWith("/api/board") ? "board" : path === "/api/health" ? "health" : undefined);

  const emptyHost = (host) => (host === "" ? "pkg/http answers an empty Host itself: 400" : undefined);
  const hosts = ["localhost:{PORT}", "127.0.0.1:{PORT}", "LocalHost:{PORT}", "evil.test", "evil.test:{PORT}", "localhost", "127.0.0.1", "127.0.0.1:1", "localhost.:{PORT}", "[::1]:{PORT}", "0.0.0.0:{PORT}", "127.0.0.1.evil.test:{PORT}", "nfbox.example-tailnet.ts.net:{PORT}", ""];
  for (const host of hosts) {
    for (const path of ["/", "/api/health", "/api/board", `/artifacts/${attachment}`, "/nope"]) add("host", `${host} ${path}`, raw("GET", path, { Host: host }), { look: get(path), known: emptyHost(host) });
    add("host", `${host} POST sync`, raw("POST", "/api/sync", { Host: host, Origin: `http://${host}`, "X-NF-Board-Token": "wrong" }), { known: emptyHost(host) });
  }
  for (const name of ["X-Forwarded-For", "x-forwarded-host", "Tailscale-User-Login", "Tailscale-Funnel-Request", "Tailscale-Anything", "X-Forwarded-Proto", "Forwarded"]) {
    for (const path of ["/", "/api/health", "/api/board"]) add("forwarded", `${name} ${path}`, raw("GET", path, { [name]: "owner@example.test" }), { look: get(path) });
  }
  for (const method of ["HEAD", "POST", "PUT", "DELETE", "PATCH", "OPTIONS", "TRACE"]) {
    for (const path of ["/", "/api/health", "/api/board", "/api/questions", "/nope", "/api/sync", "/api/answers", "/api/tasks/BX-001/accept", "/api/messages/01JB/retry", "/api/tasks/BX-001/notices/01JA/retry"]) {
      if (method === "POST" && path.startsWith("/api/") && !["/api/health", "/api/board", "/api/questions"].includes(path)) continue;
      add("method", `${method} ${path}`, raw(method, path), { headOnly: method === "HEAD" });
    }
  }
  for (const path of ["/api/sync", "/api/answers", "/api/tasks/BX-001/accept", "/api/tasks/BX-001/reject", "/api/messages/01JB/retry", "/api/tasks/BX-001/notices/01JA/retry"]) add("method", `GET ${path}`, raw("GET", path));

  const paths = ["/", "/?a=1", "/api/health", "/api/board", "/api/board?project=BX", "/api/board?project=bx", "/api/board?project=NO", "/api/board?project=", "/api/board?project=%C3%B1", "/api/board?project=a+b", "/api/board?other=1&project=BX&project=NO", "/api/board/", "/api", "/api/", "/nope", "/nope?x=1", "/%C3%B1", "/a b".replace(" ", "%20"), "/index.html", "/favicon.ico", "/artifacts", "/artifacts/", `/artifacts/${attachment}`, `/artifacts/${attachment}/`, `/artifacts/${attachment}?x=1`, `/artifacts/${missing}`, "/artifacts/00000000000000000000000000", "/artifacts/a-b", "/api/git/", "/api/git/nope", "/api/tasks/BX-001", "/api/tasks/BX-001/approve", "/api/tasks/1-1/accept/x", "/api/messages/01JB", "//", "//evil.test/", "/./api/health", "http://127.0.0.1:{PORT}/api/health", "http://evil.test/api/health"];
  for (const path of paths) add("path", path, Buffer.from(raw("GET", path), "utf8").toString("latin1"), { look: get(path) ?? (path.endsWith("/api/health") ? "health" : undefined) });
  const traversal = ["/artifacts/../nf.db", "/artifacts/../../nf.db", "/../nf.db", "/artifacts/..", "/artifacts/%2e%2e/nf.db", "/artifacts/%2E%2E/%2E%2E/nf.db", "/artifacts/..%5c..%5cnf.db", "/artifacts/....//nf.db", `/artifacts/../artifacts/${attachment}`, `/x/../artifacts/${attachment}`, "/artifacts/C:", "/artifacts/%00", "/artifacts/nf.db", "/%2e%2e/%2e%2e/Windows/win.ini"];
  for (const path of traversal) add("traversal", path, raw("GET", path));
  for (const path of ["/artifacts/..%2F..%2Fnf.db", "/artifacts/%zz", "/api/tasks/BX-001%2Faccept", "/artifacts/..\\..\\nf.db"]) add("escape", path, raw("GET", path), { known: "pkg/http answers a backslash, an encoded slash or a broken escape itself: 400" });

  const PAGE = { Origin: "http://127.0.0.1:{PORT}", "X-NF-Board-Token": "{TOKEN}", "Content-Type": "application/json" };
  const writes = ["/api/tasks/BX-001/accept", "/api/tasks/bx-001/reject", "/api/answers", "/api/messages/01JB/retry", "/api/tasks/BX-001/notices/01JA/retry", "/api/sync"];
  const origins = [null, "http://evil.test", "null", "https://127.0.0.1:{PORT}", "http://localhost:{PORT}", "http://127.0.0.1", "http://127.0.0.1:{PORT}/", "HTTP://127.0.0.1:{PORT}", "http://nfbox.example-tailnet.ts.net:{PORT}"];
  for (const path of writes) {
    for (const origin of origins) add("csrf", `${path} origin ${origin}`, raw("POST", path, { ...PAGE, Origin: origin }, "{}"));
    for (const token of [null, "", "wrong", "{TOKEN}x", " "]) add("csrf", `${path} token '${token}'`, raw("POST", path, { ...PAGE, "X-NF-Board-Token": token }, "{}"));
    add("csrf", `${path} host localhost, origin 127.0.0.1`, raw("POST", path, { ...PAGE, Host: "localhost:{PORT}" }, "{}"));
    add("csrf", `${path} two tokens`, raw("POST", path, { ...PAGE, "X-NF-Board-Token": ["{TOKEN}", "{TOKEN}"] }, "{}"));
    add("csrf", `${path} forwarded`, raw("POST", path, { ...PAGE, "X-Forwarded-For": "100.64.0.1" }, "{}"));
    if (path === "/api/sync") continue;
    for (const kind of [null, "text/plain", "application/x-www-form-urlencoded", "application/jsonx", "application/json;", "Application/JSON; charset=utf-8", "application/json charset"]) add("type", `${path} ${kind}`, raw("POST", path, { ...PAGE, "Content-Type": kind }, "{}"), { look: path.includes("retry") ? "status" : undefined });
  }
  const bodies = ["", "{}", "[]", "null", "{", "\"x\"", '{"shown":null}', '{"shown":{}}', '{"shown":{"attempt":null,"commit":null}}', '{"shown":{"attempt":1,"commit":null,"updatedAt":"x"}}', '{"comment":1,"shown":{"attempt":null,"commit":null,"updatedAt":"x"}}', '{"comment":null,"shown":{"attempt":null,"commit":null,"updatedAt":"x"}}', '{"shown":{"attempt":null,"commit":null,"updatedAt":"x"}}', '\uFEFF{"shown":{"attempt":null,"commit":null,"updatedAt":"x"}}'];
  for (const body of bodies) {
    for (const path of ["/api/tasks/BX-999/accept", "/api/tasks/bx-999/reject", "/api/tasks/NO-1/accept"]) add("body", `${path} ${body}`, raw("POST", path, PAGE, body));
  }
  for (const body of ["", "{}", "[]", '{"answers":[]}', '{"answers":[{}]}', '{"answers":[{"question":1}]}', '{"answers":[{"question":"Q","option":1}]}', '{"answers":{}}', '{"answers":[{"question":"BX-Q9","text":"yes"}]', "x"]) add("body", `/api/answers ${body}`, raw("POST", "/api/answers", PAGE, body));

  const K = 1024;
  const sized = (n) => `{"pad":"${"a".repeat(n - 10)}"}`;
  for (const [path, limit] of [["/api/tasks/BX-999/accept", 16 * K], ["/api/tasks/BX-001/notices/01JA/retry", 16 * K], ["/api/answers", 64 * K]]) {
    for (const size of [limit - 1, limit, limit + 1]) add("size", `${path} ${size}`, raw("POST", path, PAGE, sized(size)));
    for (const size of [limit + 1, 10 ** 9]) add("size", `${path} says ${size}`, raw("POST", path, PAGE, "", { length: size }), { known: "TypeScript waits for the bytes; Blood refuses from the declared length" });
    add("size", `${path} chunked small`, raw("POST", path, PAGE, "{}", { chunked: true }));
    if (limit < 64 * K) add("size", `${path} chunked ${limit + 1}`, raw("POST", path, PAGE, sized(limit + 1), { chunked: true }));
  }
  add("wire", "chunked body over 64 KiB", raw("POST", "/api/answers", PAGE, sized(64 * K + 1), { chunked: true }), { known: "pkg/http refuses it: 413 in its own words" });
  add("wire", "no Host", raw("GET", "/nope", { Host: null }), { known: "pkg/http's own 400" });
  add("wire", "two Hosts", raw("GET", "/nope", { Host: ["127.0.0.1:{PORT}", "evil.test"] }), { known: "Node keeps the first Host; pkg/http answers 400" });
  add("wire", "40 headers", raw("GET", "/nope", Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`X-${i}`, "v"]))), { known: "pkg/http takes 32 headers: 431" });
  add("wire", "head of 12 KiB", raw("GET", "/nope", { "X-Long": "a".repeat(12 * K) }), { known: "pkg/http takes heads of 8 KiB: 431" });
  add("wire", "a target that is not ASCII", Buffer.from(raw("GET", "/ñ"), "utf8").toString("latin1"), { look: "status" });
  add("wire", "head of 20 KiB", raw("GET", "/nope", { "X-Long": "a".repeat(20 * K) }), { look: "status" });

  for (const accepted of ["gzip", "GZIP", "x-gzip", "br, gzip", "gzip;q=0", "gzip; q=0.0", "gzip;q=0.5", "gzip;q=00", "identity", "*", "gzip;q=0, gzip", "deflate,gzip;x=1", "gzipped", ""]) {
    for (const path of ["/api/board", "/nope", "/api/health", "/"]) add("gzip", `${accepted} ${path}`, raw("GET", path, { "Accept-Encoding": accepted }), { look: get(path) });
  }
  add("gzip", "two headers", raw("GET", "/nope", { "Accept-Encoding": ["br", "gzip"] }));
  for (const path of ["/api/board", "/api/board?project=BX", `/artifacts/${attachment}`]) {
    for (const given of ["{ETAG}", "*", 'W/{ETAG}', '{ETAG}, "x"', '"x"', ""]) add("etag", `${path} ${given}`, raw("GET", path, { "If-None-Match": given }), { look: get(path), etagOf: path });
  }
  return cases;
}

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

try {
  run("git", ["init", "-q", "-b", "main"]);
  nf("init", "--prefix", "BX");
  nf("task", "add", "--title", "A jardín <b>", "--goal", "g", "--acceptance", "a");
  nf("task", "set", "BX-001", "--ui");
  nf("attempt", "start", "BX-001", "--kind", "implementation", "--mechanism", "direct", "--provider", "pi", "--model", "gpt-x");
  for (const theme of ["light", "dark"]) {
    writeFileSync(join(cwd, `${theme}.png`), Buffer.concat([PNG, Buffer.from(theme)]));
    nf("attempt", "attach", "BX-001-A1", "--file", `${theme}.png`, "--kind", "screenshot", "--theme", theme, "--name", "board");
  }
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(join(home, "nf.db"));
  const [light, dark] = db.prepare("SELECT id, path, sha256 FROM attempt_attachments ORDER BY id").all();
  const project = db.prepare("SELECT id, prefix FROM projects").get();
  db.close();
  rmSync(dark.path);

  const ts = { port: await start(process.execPath, [BIN, "serve", "--port", "0"]) };
  const fetchText = (server, path) => fetch(`http://127.0.0.1:${String(server.port)}${path}`).then((response) => response.text());
  let body = await fetchText(ts, "/api/board");
  // The first telemetry pass writes the store; the fixture is taken once it has.
  for (let i = 0; i < 40 && JSON.parse(body).sync?.lastRunAt == null; i += 1) {
    await new Promise((resume) => setTimeout(resume, 100));
    body = await fetchText(ts, "/api/board");
  }
  const projectBody = await fetchText(ts, "/api/board?project=BX");
  const fixture = join(dir, "fixture.json");
  const page = join(dir, "page.html");
  writeFileSync(page, readFileSync(join(ROOT, "packages/board/dist/index.html")));
  writeFileSync(
    fixture,
    JSON.stringify({ body, stable: JSON.stringify(stable(JSON.parse(body))), project_body: projectBody, project_stable: JSON.stringify(stable(JSON.parse(projectBody))), projects: [project], tasks: ["BX-001"], waiting: [], attachments: [light, dark].map(({ id, path, sha256 }) => ({ id, path, sha256 })) }),
  );
  const attachmentHome = { NF_HOME: home };
  const blood = { port: await start(resolve(exe), ["serve", "--port", "0"], { ...attachmentHome, NF_DEV_FIXTURE: fixture, NF_DEV_PAGE: page }) };
  for (const server of [ts, blood]) {
    server.token = /"token":"([^"]+)"/.exec(await fetchText(server, "/"))[1];
    server.etags = {};
  }

  const cases = table(light.id, dark.id);
  for (const server of [ts, blood]) {
    for (const path of new Set(cases.flatMap((one) => one.etagOf ?? []))) {
      server.etags[path] = (await send(server.port, raw("GET", path).replaceAll("{PORT}", String(server.port)), false)).headers.etag;
    }
  }
  const ask = async (server, one) => {
    const bytes = one.bytes.replaceAll("{PORT}", String(server.port)).replaceAll("{TOKEN}", server.token).replaceAll("{ETAG}", server.etags[one.etagOf] ?? "");
    return send(server.port, Buffer.from(bytes, "latin1"), one.headOnly === true);
  };
  const groups = {};
  const different = [];
  const known = [];
  const silent = [];
  const statuses = {};
  const work = cases.values();
  const worker = async () => {
    for (const one of work) {
      const [a, b] = await Promise.all([ask(ts, one), ask(blood, one)]);
      const left = comparable(a, ts, one.look);
      const right = comparable(b, blood, one.look);
      groups[one.group] ??= { same: 0, different: 0, known: 0 };
      statuses[a.status] = (statuses[a.status] ?? 0) + 1;
      if (a.status === -1 && b.status === -1) silent.push(`${one.group}: ${one.name}`);
      if (left === right) groups[one.group].same += 1;
      else if (one.known !== undefined) {
        groups[one.group].known += 1;
        known.push({ ...one, left, right });
      } else {
        groups[one.group].different += 1;
        different.push({ ...one, left, right });
      }
    }
  };
  await Promise.all(Array.from({ length: 12 }, worker));
  console.table(groups);
  console.log(`${String(cases.length)} requests, statuses ${JSON.stringify(statuses)}, page ${createHash("sha256").update(readFileSync(page)).digest("hex").slice(0, 8)}`);
  for (const { group, name, known: why, left, right } of known) console.log(`known  ${group}: ${name}: ${why}\n   ts    ${left.slice(0, 300)}\n   blood ${right.slice(0, 300)}`);
  if (silent.length > 0) console.log(`no answer from either in three seconds: ${silent.join("; ")}`);
  const shown = flags.includes("--all") ? different : different.slice(0, 12);
  for (const { group, name, left, right } of shown) {
    const at = [...left].findIndex((char, index) => char !== right[index]);
    const from = Math.max(0, at - 120);
    console.log(`DIFFERENT ${group}: ${name}\n   ts    ${left.slice(from, from + 300)}\n   blood ${right.slice(from, from + 300)}`);
  }
  console.log(`${String(different.length)} unexpected differences`);
  process.exitCode = different.length === 0 ? 0 : 1;
} finally {
  await Promise.all(children.map((child) => new Promise((resume) => {
    if (child.exitCode !== null) return resume();
    child.once("exit", resume);
    child.kill();
  })));
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
