// node compare-versions.mjs <nf.exe> [--only migrate|switch|together|real] [--real <home>]: whether a person can go from the
// TypeScript nf to the Blood one and back over the same home. Stores of every older version are
// opened by each side; a long history is written by both in turns and read by both after each turn;
// the two write at once. `--real` reads a copy of a real home and prints counts and hashes only.
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { cliImport } from "./blood-test.mjs";

const { values: flags, positionals } = parseArgs({ allowPositionals: true, options: { real: { type: "string" }, only: { type: "string" }, show: { type: "string", default: "5" } } });
const exe = resolve(positionals[0] ?? "");
if (!existsSync(exe)) throw new Error(`no executable at ${exe}`);
const root = fileURLToPath(new URL("../../../", import.meta.url));
const fixtures = join(root, "packages/core/test/fixtures");
const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "nf-switch-")));
const user = join(dir, "user");
const repo = join(dir, "repo");
for (const path of [user, repo]) mkdirSync(path);
const kept = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:NF_|T3CODE_|T3_|GIT_|NODE_|PI_|HOME$|USERPROFILE$)/i.test(name)));
const envOf = (home) => ({
  ...kept, HOME: user, USERPROFILE: user, NF_HOME: home, NF_OFFLINE: "1", NF_T3_STATE: join(user, "statev2.sqlite"), NF_PRICES: join(user, "prices.json"), NF_PI_SESSIONS: join(user, "sessions"), NF_T3_CLI: join(user, "no-t3.cmd"),
});
for (const name of Object.keys(process.env)) if (kept[name] === undefined) delete process.env[name];
Object.assign(process.env, envOf(join(dir, "never")));
process.chdir(repo);
process.emitWarning = () => undefined;
const { main } = await cliImport("main.ts");
const { MIGRATIONS } = await cliImport("../../core/src/persistence/migration-sql.ts");
const { migrationStatements } = await cliImport("../../core/src/persistence/migrations.ts");

const spawned = (command, words, home, input = "") =>
  new Promise((done) => {
    const child = spawn(command, words, { cwd: repo, env: envOf(home), stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    const said = { out: "", err: "" };
    for (const [name, stream] of [["out", child.stdout], ["err", child.stderr]]) stream.setEncoding("utf8").on("data", (chunk) => (said[name] += chunk));
    child.stdin.on("error", () => undefined).end(input);
    child.on("close", (code) => done({ code, ...said }));
  });
const RUN = {
  ts: async (words, home, input = "") => {
    const said = { code: 0, out: "", err: "" };
    process.env.NF_HOME = home;
    said.code = await main([...words], { out: (text) => (said.out += text), err: (text) => (said.err += text), readStdin: async () => input }, envOf(home), repo);
    return said;
  },
  blood: (words, home, input) => spawned(exe, words, home, input),
  launched: (words, home) => spawned(process.execPath, ["--no-warnings", join(root, "packages/cli/bin/nf.js"), ...words], home),
};
const each = async (items, width, work) => {
  const queue = items.values();
  await Promise.all(Array.from({ length: width }, async () => { for (const item of queue) await work(item); }));
};

const results = [];
const hash = (value) => createHash("sha256").update(typeof value === "string" ? value : JSON.stringify(value)).digest("hex").slice(0, 16);
const check = (name, one, other) => {
  const [a, b] = [one, other].map((value) => (typeof value === "string" ? value : JSON.stringify(value, null, 1)));
  results.push({ name, same: a === b, a, b });
};
const reading = (file, read) => {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return read(db);
  } finally {
    db.close();
  }
};
const schemaOf = (file) => reading(file, (db) => db.prepare("SELECT type, name, sql FROM sqlite_master ORDER BY type, name").all());
const versionOf = (file) => reading(file, (db) => db.prepare("PRAGMA user_version").get().user_version);
const healthOf = (file) => reading(file, (db) => JSON.stringify([db.prepare("PRAGMA integrity_check").all(), db.prepare("PRAGMA foreign_key_check").all().length, db.prepare("PRAGMA user_version").get().user_version]));
/** Every row in the order it was written, with new ids by order of appearance and the run's moments as one word. */
const rowsOf = (file) =>
  reading(file, (db) => {
    const ids = new Map();
    return db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().flatMap(({ name }) =>
      db.prepare(`SELECT * FROM "${name}" ORDER BY rowid`).all().map((row) =>
        `${name} ${JSON.stringify(row).replaceAll(JSON.stringify(file.slice(0, -"nf.db".length)).slice(1, -1), "<home>")}`
          .replaceAll(/[0-9A-HJKMNP-TV-Z]{26}/g, (id) => (ids.has(id) || ids.set(id, `<id ${ids.size + 1}>`), ids.get(id)))
          .replaceAll(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z/g, (at) => (Math.abs(Date.parse(at) - Date.now()) < 3_600_000 ? "<now>" : at)),
      ),
    );
  });
const settled = (said, home) => {
  let text = JSON.stringify(said);
  for (const form of [home, home.replaceAll("\\", "/")]) for (const times of [2, 1, 0]) text = text.replaceAll(Array.from({ length: times }).reduce((it) => JSON.stringify(it).slice(1, -1), form), "<home>");
  return text.replaceAll(/\d{8}T\d{6}Z(?:-\d+)?/g, "<stamp>").replaceAll(/(?<=_ms(?:_excluding_blocks)?\\":)\d+/g, "<ms>").replaceAll(/(?<=active|review|blocks?|open|wall)( +)\d+[smhd]\d*[smhd]?/g, "$1<time>");
};
const homeOf = (name) => {
  const home = join(dir, name);
  mkdirSync(home, { recursive: true });
  return home;
};
const twin = (home, name) => {
  const copy = join(dir, name);
  cpSync(home, copy, { recursive: true });
  return copy;
};

/** The v2 store the first nf wrote, taken to `version`; v1 is what it had before. */
const oldStore = (home, version, more = []) => {
  copyFileSync(join(fixtures, "nf-v2.machine-id"), join(home, "machine-id"));
  copyFileSync(join(fixtures, "nf-v2.db"), join(home, "nf.db"));
  const db = new DatabaseSync(join(home, "nf.db"));
  db.exec("PRAGMA foreign_keys = OFF");
  if (version === 1) for (const table of ["usage_events", "sync_state"]) db.exec(`DROP TABLE ${table}`);
  for (let at = 2; at < version; at += 1) {
    for (const statement of migrationStatements(MIGRATIONS[at])) db.exec(statement);
    if (at === 5) db.exec("UPDATE projects SET prefix = 'OLD' || rowid; UPDATE tasks SET key = (SELECT prefix FROM projects p WHERE p.id = project_id) || '-' || printf('%03d', seq); UPDATE attempts SET key = (SELECT key FROM tasks t WHERE t.id = task_id) || '-A' || seq");
  }
  for (const statement of more) db.exec(statement);
  db.exec(`PRAGMA user_version = ${version}`);
  db.close();
};
const READS = [["task", "list", "--all-projects", "--full"], ["task", "list", "--all-projects", "--json"], ["stats", "--all-projects"], ["stats", "--all-projects", "--by", "model", "--json"], ["route", "list", "--json"], ["policy", "status", "--json"]];
const both = (words, home) => Promise.all(["ts", "blood"].map((side) => RUN[side](words, home))).then((said) => said.map((one) => settled(one, home)));
const keysIn = (home) => reading(join(home, "nf.db"), (db) => db.prepare("SELECT p.id AS project, t.key AS task, a.key AS attempt FROM projects p JOIN tasks t ON t.project_id = p.id LEFT JOIN attempts a ON a.task_id = t.id ORDER BY a.rowid").all());

/** Fills the first page of a table with what is not a page. */
const damage = (file, table) => {
  const { page, size } = reading(file, (db) => ({ page: db.prepare("SELECT rootpage FROM sqlite_master WHERE name = ?").get(table).rootpage, size: db.prepare("PRAGMA page_size").get().page_size }));
  const bytes = readFileSync(file);
  bytes.fill(0xee, (page - 1) * size, page * size);
  writeFileSync(file, bytes);
};

const migrate = async () => {
  for (let version = 1; version <= 17; version += 1) {
    const homes = {};
    for (const side of ["ts", "blood"]) {
      const home = homeOf(`v${version}-${side}`);
      oldStore(home, version);
      homes[side] = { home, said: settled(await RUN[side](READS[0], home), home) };
    }
    const [a, b] = [homes.ts, homes.blood];
    const files = [a, b].map(({ home }) => join(home, "nf.db"));
    check(`v${version}: what the first command says`, a.said, b.said);
    check(`v${version}: the schema it leaves`, ...files.map(schemaOf));
    check(`v${version}: the rows it leaves`, ...files.map(rowsOf));
    check(`v${version}: the store is whole`, ...files.map(healthOf));
    const copies = [a, b].map(({ home }) => (existsSync(join(home, "backups")) ? readdirSync(join(home, "backups")).map((name) => join(home, "backups", name)) : []));
    check(`v${version}: its copy`, ...copies.map((names) => names.map((name) => [name.split(/[\\/]/).at(-1).replace(/\d{8}T\d{6}Z/, "<stamp>"), versionOf(name), schemaOf(name), rowsOf(name)])));
    check(`v${version}: one copy, unless it is new`, String(copies[0].length), version === 17 ? "0" : "1");
    for (const [side, { home }] of Object.entries(homes)) await each(READS, 6, async (words) => check(`v${version} migrated by ${side}: nf ${words.join(" ")}`, ...(await both(words, home))));
    if (copies[1].length === 0) continue;
    const back = homeOf(`v${version}-back`);
    copyFileSync(join(a.home, "machine-id"), join(back, "machine-id"));
    copyFileSync(copies[1][0], join(back, "nf.db"));
    check(`v${version}: the copy Blood took, restored and opened by TypeScript`, settled(await RUN.ts(READS[1], back), back), JSON.stringify({ ...JSON.parse(settled(await RUN.ts(READS[1], a.home), a.home)), err: JSON.parse(a.said).err }));
  }
  const bytesOf = (home) => readdirSync(home, { recursive: true }).toSorted().filter((name) => !existsSync(join(home, name, "."))).map((name) => `${name} ${hash(readFileSync(join(home, name)).toString("latin1"))}`);
  const ODD = {
    "a damaged store": [17, [], "task_events"], "a damaged v5 store": [5, [], "task_events"],
    "a newer store": [18], "a much newer store": [400], "a store before the first version": [-1], "a v5 store with a broken reference": [5, ["UPDATE tasks SET project_id = 'nobody'"]], "a v16 store with a broken reference": [16, ["UPDATE attempts SET task_id = 'nobody' WHERE rowid = (SELECT MIN(rowid) FROM attempts)"]], "a v4 store without a table": [4, ["DROP TABLE attempt_checks", "DROP TABLE attempt_commits"]], "a v3 store that has what v4 adds": [3, ["ALTER TABLE tasks ADD COLUMN strategy TEXT"]],
  };
  for (const [name, [version, more = [], damaged]] of Object.entries(ODD)) {
    const told = {};
    for (const side of ["ts", "blood"]) {
      const home = homeOf(`${name.replaceAll(" ", "-")}-${side}`);
      oldStore(home, Math.min(Math.max(version, 1), 17), more);
      if (version > 17 || version < 1) {
        const db = new DatabaseSync(join(home, "nf.db"));
        db.exec(`PRAGMA user_version = ${version}`);
        db.close();
      }
      if (damaged !== undefined) damage(join(home, "nf.db"), damaged);
      const before = bytesOf(home);
      const run = side === "ts" ? RUN.launched : RUN.blood;
      const said = [await run(["task", "list", "--all-projects"], home), await run(["backup"], home)].map((one) => settled(one, home));
      if (version > 17) check(`${name}, by ${side}: nothing is touched`, before, bytesOf(home));
      if (damaged !== undefined) check(`${name}, by ${side}: the copy is refused`, String(said[1].includes("cannot copy the store to")), "true");
      told[side] = [said, damaged === undefined ? rowsOf(join(home, "nf.db")) : [], schemaOf(join(home, "nf.db")), versionOf(join(home, "nf.db"))];
    }
    check(name, told.ts, told.blood);
  }
};

const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GIT_AUTHOR_DATE: "2026-01-02T03:04:05Z", GIT_COMMITTER_DATE: "2026-01-02T03:04:05Z" } }).trim();
const prepareRepo = () => {
  git("init", "-q", "-b", "main");
  for (const [key, value] of [["user.name", "Test"], ["user.email", "test@example.test"], ["core.autocrlf", "false"], ["commit.gpgsign", "false"]]) git("config", key, value);
  writeFileSync(join(repo, "start.txt"), "start\n");
  writeFileSync(join(repo, "shot.txt"), "one ñ\n");
  git("add", "-A");
  git("commit", "-q", "-m", "start");
};
/** A quarter of a project's life, with the numbers its tasks, attempts and questions get. */
const quarter = (turn) => {
  const base = git("rev-parse", "HEAD");
  const key = (n) => `H-${String(turn * 6 + n).padStart(3, "0")}`;
  const ROUTE = ["--mechanism", "delegate_task", "--provider", turn % 2 === 0 ? "pi" : "codex", "--model", `acme/model-${turn}`];
  const text = (words) => words.split(" ");
  const start = (n, ...more) => ["attempt", "start", key(n), "--kind", "implementation", ...ROUTE, "--base-commit", base, ...more];
  const done = (n) => [text(`task check ${key(n)} --item 1 --result pass --evidence cmd:ok`), text(`task check ${key(n)} --item 2 --result pass`)];
  return [
    ...(turn === 0 ? [["init", "--name", "history", "--prefix", "H"], text("coordinator register --thread lead-0")] : [text(`coordinator register --thread lead-${turn}`)]),
    ...[1, 2, 3, 4, 5, 6].map((n) => ["task", "add", "--title", `Task ${turn}.${n} ñ 😀`, "--goal", `line one\nline ${n}`, "--acceptance", "it works", "--acceptance", "it's \"fast\"", ...(n === 5 ? ["--status", "proposed"] : []), ...(n === 6 ? ["--ui"] : []), ...(n === 2 ? ["--depends-on", key(1)] : []), ...(turn > 0 && n === 3 ? ["--depends-on", `H-${String(turn * 6 - 3).padStart(3, "0")}`] : [])]),
    start(1), text(`attempt update ${key(1)}-A1 --thread-id worker-${turn} --status active --branch feat/${turn} --add-commit ${base} --pr https://example.test/acme/pull/${turn + 1}`),
    [["attempt", "report", `${key(1)}-A1`, "--kind", "result", "--check", "1=saw it", "--file", "start.txt"]], ["attempt", "attach", `${key(1)}-A1`, "--file", "shot.txt", "--kind", "file"],
    text(`attempt finish ${key(1)}-A1 --status failed --failure-class tool --failure-detail broke --remaining all`),
    start(1, "--repair-of", `${key(1)}-A1`), ...done(1), text(`attempt update ${key(1)}-A2 --add-commit ${base}`), text(`attempt finish ${key(1)}-A2 --status succeeded --outcome done`),
    ["attempt", "start", key(1), "--kind", "review", ...ROUTE], text(`attempt finish ${key(1)}-A3 --status succeeded --verdict accept --reviewed-head ${base} --outcome fine`),
    ["attempt", "start", key(1), "--kind", "integration", ...ROUTE, "--branch", "main"], text(`attempt finish ${key(1)}-A4 --status succeeded`), text(`task accept ${key(1)} --reason good --approved-by-user`),
    start(2), text(`attempt finish ${key(2)}-A1 --status cancelled --reason stop`), ["task", "set", key(2), "--status", "blocked", "--blocker", '{"class":"external","detail":"key"}'], text(`task set ${key(2)} --status todo --reason found`),
    text(`task depend ${key(4)} --on ${key(3)} --kind parent`), text(`task set ${key(4)} --title renamed --profile bounded --strategy plan`), text(`task approve ${key(5)} --reason ok`), text(`task intervene ${key(3)} --note helped`),
    ["question", "ask", "--thread", `worker-${turn}`, "--title", "Red or blue?", "--context", "colour", "--option", "Red", "--option", "Blue :: calm", "--recommend", "2", "--why", "calm", "--blocks", key(3)], ["question", "ask", "--thread", "worker", "--title", "Open", "--context", "c"], ["question", "answered", `H-Q${turn * 2 + 1}`, "--option", "1"],
    text(`route block --provider pi --model acme/model-${turn} --reason quota --reset-at 2027-0${turn + 1}-01T00:00:00Z`), text(`route probe-result fail --provider pi --model acme/model-${turn} --note still`), ...(turn > 1 ? [text(`route unblock --provider pi --model acme/model-${turn - 1}`)] : []),
    text(`review decide ${key(3)} --base ${base} --head ${base}`), start(3, "--override", "--reason", "first"), ...done(3), text(`attempt finish ${key(3)}-A1 --status succeeded`), text(`task reject ${key(3)} --comment darker`), text("backup"), text("policy show"),
  ].map((one) => (Array.isArray(one[0]) ? one[0] : one));
};
const change = async () => {
  prepareRepo();
  const lives = { switched: ["ts", "blood", "ts", "blood"], typescript: ["ts", "ts", "ts", "ts"], blood: ["blood", "blood", "blood", "blood"], "blood first": ["blood", "ts", "blood", "ts"] };
  const homes = Object.fromEntries(Object.keys(lives).map((name) => [name, homeOf(`life-${name.replace(" ", "-")}`)]));
  for (let turn = 0; turn < 4; turn += 1) {
    const said = Object.fromEntries(Object.keys(lives).map((name) => [name, []]));
    const runOne = async (words, name, side) => said[name].push(`${words.join(" ")} ${settled(await RUN[side](words, homes[name]), homes[name])}`.replaceAll(/[0-9A-HJKMNP-TV-Z]{26}/g, "<id>").replaceAll(/20\d\d-\d\d-\d\dT[\d:.]+Z/g, "<time>"));
    for (const words of quarter(turn)) {
      const native = Object.entries(lives).filter(([, sides]) => sides[turn] === "blood").map(([name]) => runOne(words, name, "blood"));
      for (const [name, sides] of Object.entries(lives)) if (sides[turn] === "ts") await runOne(words, name, "ts");
      await Promise.all(native);
    }
    const accepted = said.typescript.filter((line) => line.includes('"code":0')).length;
    results.push({ name: `turn ${turn + 1}: ${accepted} of ${said.typescript.length} commands are accepted`, same: accepted === said.typescript.length, a: said.typescript.filter((line) => !line.includes('"code":0')).map((line) => line.slice(0, 200)).join("\n"), b: "" });
    for (const name of ["switched", "blood", "blood first"]) {
      const files = ["typescript", name].map((one) => join(homes[one], "nf.db"));
      check(`turn ${turn + 1}, ${name}: what every command said`, said.typescript.join("\n"), said[name].join("\n"));
      check(`turn ${turn + 1}, ${name}: every row`, ...files.map(rowsOf));
      check(`turn ${turn + 1}, ${name}: the store is whole`, ...files.map(healthOf));
      check(`turn ${turn + 1}, ${name}: the schema`, ...files.map(schemaOf));
    }
    const seen = keysIn(homes.switched).filter(({ task }) => turn === 3 || Number(task.slice(2)) > turn * 6);
    const reads = [...READS, ["status"], ["status", "--json"], ["task", "next"], ["question", "list", "--all", "--json"], ["clean", "--older-than", "0"], ...["task", "coordinator", "review", "strategy", "context", "month"].map((by) => ["stats", "--by", by]), ...[...new Set(seen.map(({ task }) => task))].flatMap((task) => [["task", "show", task, "--events", "--json"], ["task", "show", task]]), ...seen.filter(({ attempt }) => attempt !== null).map(({ attempt }) => ["attempt", "show", attempt, "--reports", "--json"])];
    for (const name of ["switched", "blood first"]) await each(reads, 6, async (words) => check(`turn ${turn + 1}, ${name}: nf ${words.join(" ")}`, ...(await both(words, homes[name]))));
  }
  for (const [name, maker] of [["switched", "Blood"], ["blood first", "TypeScript"]]) {
    const copies = readdirSync(join(homes[name], "backups")).toSorted();
    check(`the backups of both are kept together, ${name}`, String(copies.length), "4");
    const back = homeOf(`restored-${name.replace(" ", "-")}`);
    copyFileSync(join(homes[name], "machine-id"), join(back, "machine-id"));
    copyFileSync(join(homes[name], "backups", copies.at(-1)), join(back, "nf.db"));
    check(`the last backup, by ${maker}, restored`, ...(await both(READS[1], back)));
    check(`the last backup, by ${maker}, is whole`, healthOf(join(back, "nf.db")), healthOf(join(homes[name], "nf.db")));
  }
};

const together = async () => {
  if (!existsSync(join(repo, ".git"))) prepareRepo();
  const home = homeOf("together");
  await RUN.ts(["init", "--name", "both", "--prefix", "B"], home);
  const writers = Array.from({ length: 24 }, (_, n) => {
    const words = ["task", "add", "--title", `by ${n}`, "--goal", "g", "--acceptance", "a"];
    return n % 2 === 0 ? RUN.launched(words, home) : RUN.blood(words, home);
  });
  const said = await Promise.all(writers);
  check("24 writers at once, half of each side: all are served", said.filter(({ code }) => code !== 0).map(({ err }) => err), []);
  check("their keys follow one another", reading(join(home, "nf.db"), (db) => db.prepare("SELECT seq FROM tasks ORDER BY seq").all().map(({ seq }) => seq)), Array.from({ length: 24 }, (_, n) => n + 1));
  check("the store is whole", healthOf(join(home, "nf.db")), JSON.stringify([[{ integrity_check: "ok" }], 0, 17]));
};

/** Only counts and hashes of a real home leave this function. */
const real = async (source) => {
  const home = join(dir, "real");
  mkdirSync(home);
  for (const name of ["nf.db", "machine-id", "policy.yaml", "config.yaml"]) if (existsSync(join(source, name))) copyFileSync(join(source, name), join(home, name));
  const [first, second] = [twin(home, "real-ts"), twin(home, "real-blood")];
  const compared = { calls: 0, different: 0, bytes: 0, kinds: {} };
  const blind = (words, one, other) => {
    compared.calls += 1;
    compared.bytes += one.length;
    if (one === other) return;
    compared.different += 1;
    const kind = words.filter((word) => /^[a-z-]+$/.test(word)).join(" ");
    compared.kinds[kind] = (compared.kinds[kind] ?? 0) + 1;
  };
  for (const [side, at] of [["ts", first], ["blood", second]]) await RUN[side](["route", "list"], at);
  const same = (what) => {
    const [a, b] = [first, second].map((at) => rowsOf(join(at, "nf.db")));
    console.log(`real: ${what}: ${a.length} rows, ${a.filter((row, index) => row !== b[index]).length + Math.abs(a.length - b.length)} different, ${hash(a.join("\n"))} ${hash(b.join("\n"))}, schema ${versionOf(join(first, "nf.db"))} and ${versionOf(join(second, "nf.db"))}`);
    results.push({ name: `real: ${what}`, same: hash(a.join("\n")) === hash(b.join("\n")), a: "", b: "" });
  };
  same("after opening it");
  const seen = keysIn(first);
  const lines = [...READS, ...[...new Set(seen.map(({ project }) => project))].flatMap((project) => [
    ["status", "--project", project], ["status", "--json", "--project", project], ["task", "next", "--project", project], ["question", "list", "--all", "--json", "--project", project], ...["model", "task", "profile", "coordinator", "review", "strategy", "context", "month", "attempt"].map((by) => ["stats", "--by", by, "--json", "--project", project]),
    ...[...new Set(seen.filter((row) => row.project === project).map(({ task }) => task))].flatMap((task) => [["task", "show", task, "--events", "--json", "--project", project], ["task", "show", task, "--project", project], ["stats", "task", task, "--project", project]]),
    ...seen.filter((row) => row.project === project && row.attempt !== null).map(({ attempt }) => ["attempt", "show", attempt, "--reports", "--attachments", "--json", "--project", project]),
  ])];
  await each(lines, 6, async (words) => blind(words, ...(await both(words, second))));
  console.log(`real: ${compared.calls} reads, ${compared.different} different, ${compared.bytes} characters ${JSON.stringify(compared.kinds)}`);
  results.push({ name: "real: every read", same: compared.different === 0, a: "", b: "" });
  const open = reading(join(first, "nf.db"), (db) => db.prepare("SELECT project_id AS project, key FROM tasks WHERE status = 'todo' ORDER BY rowid LIMIT 5").all());
  for (const { project, key } of open) for (const words of [["task", "intervene", key, "--note", "x"], ["task", "set", key, "--title", "renamed"], ["task", "check", key, "--item", "1", "--result", "pass"]]) for (const [side, at] of [["ts", first], ["blood", second]]) await RUN[side]([...words, "--project", project], at);
  same(`after ${open.length * 3} changes`);
  const again = [...READS, ...open.flatMap(({ project, key }) => [["task", "show", key, "--events", "--json", "--project", project], ["task", "show", key, "--project", project]])];
  const before = compared.different;
  for (const at of [first, second]) await each(again, 6, async (words) => blind(words, ...(await both(words, at))));
  console.log(`real: ${again.length * 2} reads after the changes, ${compared.different - before} different`);
  results.push({ name: "real: each reads what the other wrote", same: compared.different === before, a: "", b: "" });
};

const PARTS = { migrate, switch: change, together, ...(flags.real === undefined ? {} : { real: () => real(flags.real) }) };
const started = Date.now();
try {
  for (const [name, part] of Object.entries(PARTS)) {
    if (flags.only !== undefined && flags.only !== name) continue;
    const [from, at] = [results.length, Date.now()];
    await part();
    const own = results.slice(from);
    console.log(`${name}: ${own.filter(({ same }) => same).length} of ${own.length} checks hold, ${Math.round((Date.now() - at) / 1000)} s`);
  }
} finally {
  process.chdir(tmpdir());
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  } catch {
    console.log(`${dir} stays: something still holds a file of it`);
  }
}
const wrong = results.filter(({ same }) => !same);
for (const { name, a, b } of wrong.slice(0, Number(flags.show))) {
  let at = 0;
  while (at < a.length && a[at] === b[at]) at += 1;
  console.log(`DIFFERENT ${name}\n  ${a.slice(Math.max(0, at - 120), at + 240)}\n  ${b.slice(Math.max(0, at - 120), at + 240)}`);
}
console.log(`${results.length - wrong.length} of ${results.length} checks hold, ${Math.round((Date.now() - started) / 1000)} s`);
process.exitCode = wrong.length === 0 ? 0 : 1;
