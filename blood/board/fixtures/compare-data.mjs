// The live board over real data: the same reads and writes to both servers over two copies of one
// invented home, comparing answers, database rows and what each sent to the fake `gh` and `t3`.
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { BIN, raw, send, start } from "./servers.mjs";
import { copyHome, dataHome } from "./data-home.mjs";

/** The home under `dir`, made once: a later run over the same folder takes it as it is. */
async function homeIn(dir) {
  const saved = join(dir, "data.json");
  if (existsSync(saved)) return JSON.parse(readFileSync(saved, "utf8"));
  const data = await dataHome(dir);
  writeFileSync(saved, JSON.stringify(data));
  return data;
}

const ULID = /\b[0-9A-HJKMNP-TV-Z]{26}\b/g;
const ISO = /\b20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/g;

/** Text with what may differ between two runs of the same thing taken out. */
function settled(text, server) {
  const inJson = JSON.stringify(server.home).slice(1, -1);
  const inUrl = server.home.replaceAll("\\", "/");
  return text
    .replaceAll(inJson, "HOME")
    .replaceAll(JSON.stringify(inJson).slice(1, -1), "HOME")
    .replaceAll(server.home, "HOME")
    .replaceAll(inUrl, "HOME")
    .replaceAll(`127.0.0.1:${server.port}`, "127.0.0.1:PORT")
    .replaceAll(ISO, (at) => (at >= server.since ? "NOW" : at))
    .replaceAll(ULID, (id) => {
      if (server.known.has(id)) return id;
      if (!server.made.has(id)) server.made.set(id, `NEW-${server.made.size + 1}`);
      return server.made.get(id);
    });
}

const DROPPED = ["date", "connection", "keep-alive", "content-length"];

/** An answer as text; `loose` leaves out the tag of a board that already differs in times and ids. */
function answerText(answer, server, loose = false) {
  const headers = Object.fromEntries(Object.entries(answer.headers).filter(([name]) => !DROPPED.includes(name) && !(loose && name === "etag")).toSorted());
  const type = answer.headers["content-type"] ?? "";
  const body = /json|text/.test(type) ? settled(answer.body.toString("utf8"), server) : createHash("sha256").update(answer.body).digest("hex");
  return `${answer.status} ${JSON.stringify(headers)}\n${body}`;
}

const tablesOf = (db) => db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(({ name }) => name);

/** The ids a store starts with, which both copies share. */
function idsOf(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  const ids = tablesOf(db).flatMap((name) => db.prepare(`SELECT * FROM "${name}"`).all().flatMap((row) => JSON.stringify(row).match(ULID) ?? []));
  db.close();
  return new Set(ids);
}

/** Every row of every table, in the order they were written. */
function rowsOf(server) {
  const db = new DatabaseSync(join(server.home, "nf.db"), { readOnly: true });
  const out = {};
  for (const name of tablesOf(db)) out[name] = db.prepare(`SELECT * FROM "${name}"`).all().map((row) => settled(JSON.stringify(row), server));
  db.close();
  return out;
}

/** Tables whose rows differ, with the first pair that does. */
function rowDifferences(a, b) {
  const out = [];
  for (const table of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const left = (a[table] ?? []).toSorted();
    const right = (b[table] ?? []).toSorted();
    const at = left.findIndex((row, index) => row !== right[index]);
    if (left.length !== right.length || at >= 0) out.push({ name: `rows of ${table} (${left.length} and ${right.length})`, left: left[at] ?? left.at(-1) ?? "", right: right[at] ?? right.at(-1) ?? "" });
  }
  return out;
}

const query = (path, params) => {
  const given = Object.entries(params).filter(([, value]) => value !== undefined);
  return given.length === 0 ? path : `${path}?${given.map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join("&")}`;
};

/** The git reads worth asking about one repository, from what TypeScript says it holds. */
async function gitPaths(ask, project, repo, box) {
  const at = (path, more = {}) => query(`/api/git/${path}`, { project, repo, ...more });
  const paths = [at("worktrees"), at("branches"), at("log"), at("log", { all: 1 }), at("log", { all: "true", limit: 7 }), at("log", { limit: 5, cursor: 5 }), at("log", { limit: 0 }), at("log", { limit: "x" }), at("log", { limit: 999 }), at("log", { cursor: -1 }), at("log", { branch: "--all" }), at("log", { branch: "nope" }), at("commit"), at("commit", { sha: "HEAD" }), at("commit", { sha: "0".repeat(40) }), at("commit", { sha: "--stat" }), at("compare", { base: "main" }), at("compare", { base: "main", head: "nope" }), at("branches", { worktree: "C:\\Windows" }), at("worktree"), at("worktree", { worktree: "" })];
  const read = async (path) => JSON.parse((await ask(path)).body.toString("utf8"));
  const trees = (await read(at("worktrees"))).worktrees ?? [];
  for (const { path } of trees) for (const kind of ["branches", "log", "worktree"]) paths.push(at(kind, { worktree: path }));
  const branches = (await read(at("branches"))).branches ?? [];
  for (const { name } of branches) paths.push(at("log", { branch: name, limit: 9 }), at("compare", { base: "main", head: name }), at("compare", { base: name, head: "main" }));
  if (box !== undefined) for (const sha of [box.base, box.merged, box.open, box.ahead, box.squash.slice(0, 9), box.gone, box.treeHead]) paths.push(at("commit", { sha }), at("compare", { base: box.base, head: sha }));
  return paths;
}

async function readPaths(ask, data) {
  const board = JSON.parse((await ask("/api/board")).body.toString("utf8"));
  const prefixes = board.projects.map((project) => project.prefix ?? project.id);
  const paths = ["/api/board", ...["BX", "amb0", "BIR1", "NOPE", ""].map((project) => query("/api/board", { project }))];
  for (const project of [undefined, "BX", "bx", "AMB0", "NOPE", ""]) {
    for (const state of [undefined, "waiting", "closed", "open"]) paths.push(query("/api/questions", { project, state }));
  }
  for (const search of ["old", "OLD QUESTION 1", "answer", "%", "_x_", "Red", "ñ", "zzz", ""]) paths.push(query("/api/questions", { search }), query("/api/questions", { search, state: "waiting", project: "BX" }));
  const closed = JSON.parse((await ask("/api/questions")).body.toString("utf8")).questions;
  for (const before of [closed.at(-1).id, closed[3].id, closed.at(-1).askedAt, "nope", ""]) paths.push(query("/api/questions", { before }));
  for (const path of ["repos", "worktrees", "branches", "log", "commit", "compare", "worktree", "nope"]) paths.push(`/api/git/${path}`, `/api/git/${path}?project=BX`, `/api/git/${path}?project=NOPE&repo=x`, query(`/api/git/${path}`, { project: "BX", repo: "C:\\Windows" }));
  for (const project of prefixes) {
    const repos = JSON.parse((await ask(query("/api/git/repos", { project }))).body.toString("utf8")).repos ?? [];
    paths.push(query("/api/git/repos", { project }));
    if (project !== "BX" && project !== prefixes[0]) continue;
    for (const [index, repo] of repos.entries()) paths.push(...(await gitPaths(ask, project, repo.path, project === "BX" && index === 0 ? data.box : undefined)));
  }
  for (const task of board.tasks) paths.push(`/api/tasks/${task.id}/branch`, query("/api/git/worktree", { task: task.id }));
  paths.push("/api/tasks/BX-999/branch", "/api/tasks/bx-003/branch");
  for (const task of board.tasks) for (const attachment of task.attachments ?? []) paths.push(attachment.src, ...(attachment.srcDark === undefined ? [] : [attachment.srcDark]));
  return [...new Set(paths)];
}

const HOST = { Host: "127.0.0.1:{PORT}" };

/** What the page sends with a decision: the task as it showed it. */
const revisionOf = (task) => ({ attempt: task.attempts.at(-1)?.id ?? null, commit: task.attempts.findLast((attempt) => (attempt.commits ?? []).length > 0)?.commits.at(-1) ?? null, updatedAt: task.updatedAt });

/** The writes, in order: each names its path and builds its body from the server's own board. */
function writeSteps() {
  const decide = (key, action, more = {}, change = {}) => ({
    name: `${action} ${key} ${JSON.stringify({ ...more, ...change })}`,
    path: `/api/tasks/${key}/${action}`,
    body: ({ shown }) => ({ shown: { ...shown(key.toUpperCase()), ...change }, ...more }),
  });
  const question = (server, title) => server.questions.find((one) => one.title === title).id;
  const answers = (name, list) => ({ name, path: "/api/answers", body: ({ server }) => ({ answers: list(server) }) });
  const retry = (kind) => ({ name: `retry every ${kind}`, retry: kind });
  return [
    decide("BX-009", "accept", {}, { updatedAt: "2020-01-01T00:00:00.000Z" }),
    decide("BX-009", "accept", {}, { commit: "abc" }),
    decide("BX-009", "accept"),
    decide("BX-009", "accept"),
    decide("bx-010", "accept", { comment: "  Good ñ\nwork  " }),
    decide("BX-011", "reject"),
    decide("BX-011", "reject", { comment: "   " }),
    decide("BX-011", "reject", { comment: "Fix \"this\" & <that>\nplease" }),
    decide("BX-012", "accept"),
    decide("BX-003", "accept"),
    decide("BX-008", "accept"),
    decide("BX-001", "accept"),
    decide("BX-013", "reject", { comment: "no" }),
    decide("AMB0-001", "accept"),
    decide("AMB0-002", "reject", { comment: "again" }),
    retry("notice"),
    answers("answers of three threads", (server) => [
      { question: question(server, "Which color?"), option: "o1", text: "but dark ñ" },
      { question: question(server, "Free text?"), text: "free\ntext" },
      { question: question(server, "Queued thread?"), option: "o2", text: null },
      { question: question(server, "Broken thread?"), option: "o1" },
      { question: "01JZZZZZZZZZZZZZZZZZZZZZZZ", text: "x" },
    ]),
    answers("an option it does not have", (server) => [{ question: question(server, "Queued thread?"), option: "Red" }]),
    answers("the same answers again", (server) => [{ question: question(server, "Which color?"), option: "o2" }]),
    retry("message"),
    { name: "an unknown message", path: "/api/messages/01JZZZZZZZZZZZZZZZZZZZZZZZ/retry", body: () => ({}) },
    { name: "an unknown notice", path: "/api/tasks/BX-009/notices/01JZZZZZZZZZZZZZZZZZZZZZZZ/retry", body: () => ({}) },
    { name: "a telemetry sync", path: "/api/sync", body: () => ({}) },
    { name: "a second sync", path: "/api/sync", body: () => ({}) },
  ];
}

export async function compareData(exe, dir, only) {
  mkdirSync(dir, { recursive: true });
  const data = await homeIn(dir);
  const names = [`ts-${process.pid}`, `blood-${process.pid}`];
  const since = new Date().toISOString();
  const servers = names.map((name) => ({ ...copyHome(data, name), since, made: new Map() }));
  const [ts, blood] = servers;
  const different = [];
  const counts = {};
  const statuses = {};
  const compare = (group, name, left, right) => {
    const status = /^\d{3}(?= \{)/.exec(left)?.[0];
    if (status !== undefined) statuses[status] = (statuses[status] ?? 0) + 1;
    if (process.env.NF_COMPARE_LOG !== undefined) appendFileSync(process.env.NF_COMPARE_LOG, `== ${group}: ${name}\n${left}\n`);
    counts[group] ??= { same: 0, different: 0 };
    counts[group][left === right ? "same" : "different"] += 1;
    if (left !== right) different.push({ group, name, left, right });
  };
  try {
    const known = idsOf(join(ts.home, "nf.db"));
    for (const server of servers) server.known = known;
    [ts.port, blood.port] = await Promise.all([
      start(process.execPath, [BIN, "serve", "--port", "0"], { cwd: ts.home, env: ts.env }),
      start(exe, ["serve", "--port", "0"], { cwd: blood.home, env: blood.env }),
    ]);
    const get = (server, path, headers = {}) => send(server.port, Buffer.from(raw("GET", path, { ...HOST, ...headers }).replaceAll("{PORT}", String(server.port)), "utf8"), false, 30_000);
    const boardOf = async (server) => JSON.parse((await get(server, "/api/board")).body.toString("utf8"));
    for (const server of servers) server.token = /"token":"([^"]+)"/.exec((await get(server, "/")).body.toString("utf8"))[1];
    const bothTexts = (path, loose) => Promise.all(servers.map(async (server) => answerText(await get(server, path), server, loose)));
    const both = async (group, path, loose = false) => compare(group, path, ...(await bothTexts(path, loose)));
    // The first look, while neither knows anything of git or gh yet.
    await both("cold", "/api/board");
    const paths = (await readPaths((path) => get(ts, path), data)).filter((path) => only === undefined || path.includes(only));
    const work = paths.values();
    const worker = async () => {
      for (const path of work) await both(path.startsWith("/artifacts/") ? "artifacts" : path.split("?")[0].split("/").slice(1, 3).join("/"), path);
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    // An unchanged store answers 304 to its own tag, and only to it.
    for (const path of ["/api/board", "/api/board?project=BX"]) {
      const texts = [];
      for (const server of servers) {
        const { etag } = (await get(server, path)).headers;
        const seen = [await get(server, path, { "If-None-Match": etag }), await get(server, path, { "If-None-Match": `W/${etag}` }), await get(server, path, { "If-None-Match": '"other"' })];
        texts.push(seen.map((one) => `${one.status} ${one.headers.etag === etag}`).join(", "));
      }
      compare("unchanged", path, ...texts);
    }
    for (const difference of rowDifferences(rowsOf(ts), rowsOf(blood))) compare("rows", `before the writes: ${difference.name}`, difference.left, difference.right);

    for (const step of only === undefined ? writeSteps() : []) {
      const answers = [];
      for (const server of servers) {
        const board = await boardOf(server);
        server.questions ??= JSON.parse((await get(server, "/api/questions?state=waiting")).body.toString("utf8")).questions;
        const post = (path, body) => send(server.port, Buffer.from(raw("POST", path, { ...HOST, Origin: `http://127.0.0.1:${server.port}`, "X-NF-Board-Token": server.token, "Content-Type": "application/json" }, "").replaceAll("{PORT}", String(server.port)).replace("\r\n\r\n", `\r\nContent-Length: ${Buffer.byteLength(JSON.stringify(body))}\r\n\r\n${JSON.stringify(body)}`), "utf8"), false, 30_000);
        if (step.retry !== undefined) {
          const rows = new DatabaseSync(join(server.home, "nf.db"), { readOnly: true });
          const targets = step.retry === "notice"
            ? rows.prepare("SELECT n.id, p.prefix || '-' || printf('%03d', t.seq) AS key FROM coordinator_notices n JOIN tasks t ON t.id = n.task_id JOIN projects p ON p.id = t.project_id ORDER BY n.id").all().map(({ id, key }) => `/api/tasks/${key}/notices/${id}/retry`)
            : rows.prepare("SELECT id FROM coordinator_messages ORDER BY id").all().map(({ id }) => `/api/messages/${id}/retry`);
          rows.close();
          const texts = [];
          for (const path of targets) texts.push(answerText(await post(path, {}), server));
          answers.push(texts.join("\n"));
        } else answers.push(answerText(await post(step.path, step.body({ server, shown: (key) => revisionOf(board.tasks.find((task) => task.id === key)) })), server));
      }
      compare("writes", step.name, ...answers);
      // A send that failed is tried again on its own: the rows are equal once both have done the same tries.
      const look = async () => [rowDifferences(rowsOf(ts), rowsOf(blood)), await bothTexts("/api/board", true)];
      let [differences, boards] = await look();
      for (let i = 0; i < 20 && (differences.length > 0 || boards[0] !== boards[1]); i += 1) {
        await new Promise((resume) => setTimeout(resume, 250));
        [differences, boards] = await look();
      }
      if (differences.length === 0) compare("rows", step.name, "", "");
      for (const difference of differences) compare("rows", `after ${step.name}: ${difference.name}`, difference.left, difference.right);
      compare("after writes", `/api/board after ${step.name}`, ...boards);
    }
    await both("after writes", "/api/questions");
    const calls = (server, log) => settled(readFileSync(server.logs[log], "utf8"), server);
    // Threads are written to at the same time, so the order holds within each one.
    const sent = (server) => Object.entries(Object.groupBy([...new Set(calls(server, "t3").split("\n"))], (line) => /coord-\w+/.exec(line)?.[0] ?? "")).toSorted().map(([thread, lines]) => [thread, ...lines].join("\n")).join("\n");
    compare("t3 calls", "what each thread received", sent(ts), sent(blood));
    const asked = (server) => [...new Set(calls(server, "gh").split("\n"))].toSorted().join("\n");
    compare("gh calls", "each question once", asked(ts), asked(blood));
  } catch (error) {
    different.push({ group: "run", name: "ended early", left: String(error?.stack ?? error), right: "" });
  }
  const cleanup = () => {
    for (const name of names) rmSync(join(dir, name), { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });
    for (const server of servers) for (const log of Object.values(server.logs)) rmSync(log, { force: true });
  };
  return { counts, statuses, different, cleanup };
}
