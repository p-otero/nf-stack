// Writes `clean_tests.blood` from what the TS finds in invented folders and a throwaway repository.
// Run from the repository root: node --no-warnings blood/cli/fixtures/record-clean.mjs
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { cliImport, list, lit, opt, privateImport, suite } from "./blood-test.mjs";

const plan = await privateImport("clean-plan.ts", ["looksLikeCheckout"]);
const { itemLine, itemJson, sizeText } = await privateImport("commands/clean.ts", ["itemLine", "itemJson"]);
const { main } = await cliImport("main.ts");
const base = realpathSync(mkdtempSync(join(tmpdir(), "nf-clean-")));
process.on("exit", () => rmSync(base, { recursive: true, force: true, maxRetries: 5 }));
/** Every path of the recording lies in `C:\t`. */
const moved = (text) => text.replaceAll(JSON.stringify(base).slice(1, -1), "C:\\\\t").replaceAll(base, "C:\\t").replaceAll(base.replaceAll("\\", "/"), "C:/t");
const path = (value) => lit(moved(value));
const s = suite("clean");

s.test("sizes", [0, 1, 1023, 1024, 1075, 1076, 1536, 1048575, 1048576, 1e9, 1024 ** 3, 1024 ** 4, 1024 ** 5, 12345678901].map((bytes) => [`size_text(${bytes})`, sizeText(bytes)]));
s.test("what lies inside the home", [
  ["C:\\h", "C:\\h"], ["C:\\h", "C:\\h\\a"], ["C:\\h", "c:/H/a/b"], ["C:\\h\\", "C:\\h\\a"], ["C:\\h", "C:\\hh\\a"], ["C:\\h", "C:\\h\\..\\a"], ["C:\\h", "C:\\h\\..a"], ["C:\\h", "C:\\h\\a\\..b"],
  ["C:\\h", "D:\\h\\a"], ["C:\\h", "C:\\"], ["C:\\", "C:\\a"], ["C:/h/x/..", "C:\\h\\a"], ["C:\\ÑU", "C:\\ñu\\a"], ["\\\\srv\\s\\h", "\\\\srv\\s\\h\\a"], ["\\\\srv\\s\\h", "\\\\srv\\t\\h\\a"],
].map(([home, file]) => [`"\${inside_home(${lit(home)}, ${lit(file)})}"`, plan.insideHome(home, file)]));

const fill = (dir, names) => {
  mkdirSync(dir, { recursive: true });
  for (const [name, size] of names) if (size === null) mkdirSync(join(dir, name)); else writeFileSync(join(dir, name), "x".repeat(size));
};
const listed = (dir) => `[${readdirSync(dir).map((name) => {
  const stat = lstatSync(join(dir, name));
  return `FoundFile { name: ${lit(name)}, bytes: ${stat.isDirectory() ? 0 : stat.size}, is_folder: ${stat.isDirectory()} }`;
}).join(", ")}]`;
const shown = (items) => JSON.stringify(items.map(({ kind, path: at, bytes, files, project }) => [kind, at, bytes, files, project ?? null]));
const home = join(base, "h");
const db = (day, hour = "00") => `nf-202601${day}T${hour}0000Z`;
fill(join(home, "backups"), [
  [`${db("01")}.db`, 10], [`${db("01")}.db-shm`, 5], [`${db("01")}.db-wal`, 7], [`${db("02")}.db`, 2000], [`${db("02")}-1.db`, 3], [`${db("03")}.db`, 4], [`nf-pre-v6-20260101T000000Z.db`, 9], [`nf-pre-v7-20260102T000000Z.db`, 8],
  [`${db("04")}.db`, 1], [`${db("04")}.db-journal`, 1], [`${db("05")}.db-wal`, 1], ["notes.txt", 1], ["nf-2026.db", 1], [`nf-20260106T000000Z.db.bak`, 1],
]);
const at = (project, day, ext) => `${project}-202601${day}T000000Z.${ext}`;
fill(join(home, "boards"), [
  ...["01", "02", "03", "04"].flatMap((day) => [[at("havana", day, "html"), 100 + Number(day)], [at("havana", day, "json"), 10]]), [at("Zeta", "01", "html"), 1], [at("año", "02", "html"), 2], [at("año", "01", "html"), 3], [at("ano", "01", "html"), 4],
  [at("a-20260101T000000Z", "05", "json"), 5], [at("a-20260101T000000Z", "04", "json"), 5], ["-20260101T000000Z.html", 1], ["20260101T000000Z.html", 1], ["havana.html", 1], [at("havana", "09", "txt"), 1], [`x-20260101T00000Z.html`, 1], [`😀-20260101t000000Z.html`, 1], [at("folder", "01", "html"), null],
]);
for (const [name, find, blood, keeps] of [["backups", plan.backupItems, "backup_plan", [1, 2, 4, 9]], ["boards", plan.boardItems, "board_plan", [0, 1, 3, 4]]])
  s.test(`the ${name} past the newest ones`, keeps.map((keep) => [`plan_rows(${blood}(${path(join(home, name))}, ${listed(join(home, name))}, ${keep}))`, moved(shown(find(home, keep)))]));

s.test("a checkout that lost its .git", [
  [[], []], [["a"], []], [["a"], ["a"]], [["a"], ["a", "b"]], [["a", "b"], ["b", "a"]], [["a", "b"], ["a", "b", "c"]], [["a", "b", "c", "z"], ["a", "b", "c", "d", "e"]], [["a", "b"], ["a", "b", "c", "d", "e"]],
  ...[3, 4, 5].map((count) => [Array.from({ length: count }, (_, i) => `f${i}`), Array.from({ length: 17 }, (_, i) => `f${i}`)]),
].map(([present, tracked], index) => {
  const dir = join(base, `look-${index}`);
  fill(dir, present.map((name) => [name, 1]));
  return [`"\${looks_like_checkout(${list(present)}, ${list(tracked)})}"`, plan.looksLikeCheckout(dir, tracked)];
}));

const root = join(base, "Repo");
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=x", "-c", "user.email=x@x.test", "-c", "core.autocrlf=false", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const names = ["a.txt", "b.txt", "c.txt", "d.txt", "e.txt"];
fill(root, names.map((name) => [name, 1]));
git(root, "init", "-q", "-b", "main");
git(root, "add", ".");
git(root, "commit", "-q", "-m", "one");
const trees = join(base, "Trees");
for (const name of ["kept", "forgotten", "Broken"]) git(root, "worktree", "add", "-q", "--detach", join(trees, name));
git(root, "worktree", "add", "-q", "--detach", join(base, "beside"));
git(root, "worktree", "add", "-q", "--detach", join(base, "recorded", "deep", "one"));
for (const name of ["forgotten", "Broken", "one"]) rmSync(join(root, ".git", "worktrees", name), { recursive: true });
rmSync(join(trees, "Broken", ".git"));
rmSync(join(trees, "Broken", "a.txt"));
fill(join(trees, "other"), [["a.txt", 1], ["z.txt", 1]]);
fill(join(trees, "empty-link"), names.map((name) => [name, 1]));
writeFileSync(join(trees, "empty-link", ".git"), "gitdir: \n");
fill(join(trees, "elsewhere"), []);
writeFileSync(join(trees, "elsewhere", ".git"), `gitdir: ${join(base, "Repo2", ".git", "worktrees", "x")}\n`);
fill(join(trees, "relative"), []);
writeFileSync(join(trees, "relative", ".git"), "gitdir: ../../repo/.git/worktrees/x  \n");
cpSync(root, join(trees, "clone"), { recursive: true });
const recorded = [join(base, "recorded", "deep", "one"), join(base, "gone", "two"), join(trees, "kept"), root];
const porcelain = git(root, "worktree", "list", "--porcelain");
const common = git(root, "rev-parse", "--path-format=absolute", "--git-common-dir").trim();
const known = porcelain.split("\n").filter((line) => line.startsWith("worktree ")).map((line) => line.slice(9).trim());
const parents = [];
for (const one of [...known.slice(1), ...recorded]) {
  const parent = dirname(resolve(one));
  if (parent.toLowerCase() !== dirname(root).toLowerCase() && !parents.includes(parent)) parents.push(parent);
}
const folders = [...parents.filter(existsSync).flatMap((parent) => readdirSync(parent).map((name) => join(parent, name))), ...recorded].filter((one) => existsSync(one) && lstatSync(one).isDirectory());
const entry = (folder) => {
  const dot = join(folder, ".git");
  return !existsSync(dot) ? ".Absent" : lstatSync(dot).isDirectory() ? ".Folder" : `.File(${path(readFileSync(dot, "utf8"))})`;
};
const candidates = `[${folders.map((folder) => `Candidate { path: ${path(folder)}, git: ${entry(folder)}, names: ${list(readdirSync(folder))} }`).join(", ")}]`;
const stray = plan.strayWorktrees(root, recorded);
if (stray.length !== 4) throw new Error(`expected four forgotten worktrees, found ${JSON.stringify(stray)}`);
s.test("worktrees git no longer knows", [
  [`std.text.join(known_worktrees(${path(porcelain)}), "|")`, moved(known.join("|"))],
  [`std.text.join(worktree_parents(${path(root)}, ${list(known, path)}, ${list(recorded, path)}), "|")`, moved(parents.join("|"))],
  [`std.text.join(stray_worktrees(${path(common)}, ${list(known, path)}, ${list(names)}, ${candidates}), "|")`, moved(stray.join("|"))],
]);

const items = [
  { kind: "attachments", path: "C:\\h\\a", bytes: 2048, files: ["x"], dirs: ["C:\\h\\a"], project: "havana", projectId: "p1", task: "HV-001", closed_at: "2026-01-02T03:04:05.006Z", records: 0 },
  { kind: "backup", path: "C:\\h\\b.db", bytes: 0, files: [], dirs: [] },
  { kind: "backup", path: "C:\\h\\b.db", bytes: 1023, files: ["a", "b", "c"], dirs: [] },
  { kind: "board", path: "C:\\h\\año.html", bytes: 5e12, files: ["a"], dirs: [], project: "año" },
  { kind: "worktree", path: "C:\\w", bytes: null, files: [], dirs: [], project: "havana" },
];
const I = (one) => `CleanItem { kind: .${one.kind[0].toUpperCase()}${one.kind.slice(1)}, path: ${lit(one.path)}, bytes: ${opt(one.bytes)}, files: ${list(one.files)}, dirs: ${list(one.dirs)}, project: ${opt(one.project)}, project_id: ${opt(one.projectId)}, task: ${opt(one.task)}, closed_at: ${opt(one.closed_at)}, records: ${opt(one.records)} }`;
s.test("one thing to clean, in text and in JSON", items.flatMap((one) => [[`item_line(${I(one)})`, itemLine(one)], [`nf.contracts.encode(item_view(${I(one)}))`, JSON.stringify(itemJson(one))]]));

const run = async (...args) => {
  let out = "";
  const io = { out: (text) => (out += text), err: (text) => { throw new Error(text); }, readStdin: async () => "" };
  const code = await main(["clean", ...args], io, { NF_HOME: home, NF_OFFLINE: "1" }, base);
  if (code !== 0) throw new Error(`nf clean ended with ${code}`);
  return moved(out);
};
const B = `backup_plan(${path(join(home, "backups"))}, ${listed(join(home, "backups"))}, 2)`;
const S = `board_plan(${path(join(home, "boards"))}, ${listed(join(home, "boards"))}, 3)`;
const flags = ["--keep-backups", "2", "--keep-boards", "3"];
const rows = [
  [`previewed(${B}, ${S})`, await run(...flags)],
  [`previewed_json(${B}, ${S})`, await run(...flags, "--json")],
  [`previewed([], [])`, await run("--keep-backups", "50", "--keep-boards", "50")],
  [`previewed_json([], [])`, await run("--keep-backups", "50", "--keep-boards", "50", "--json").then((text) => text.replaceAll(":50,", ":2,").replace('"keep_boards":2', '"keep_boards":3'))],
  [`cleaned(${B}, ${S})`, await run(...flags, "--yes")],
];
fill(join(home, "backups"), [[`${db("01")}.db`, 10]]);
rows.push([`cleaned_json(${`backup_plan(${path(join(home, "backups"))}, ${listed(join(home, "backups"))}, 2)`})`, await run(...flags, "--yes", "--json")]);
rows.push([`cleaned([], [])`, await run(...flags, "--yes")]);
s.test("the whole of nf clean", rows);
s.write([
  `priv fn plan_rows(items: Vec<CleanItem>) -> str {
    let rows: Vec<str> = []
    for item in items {
        rows.push("[\${nf.contracts.encode(item.kind)},\${nf.contracts.encode(item.path)},\${nf.contracts.encode(item.bytes)},\${nf.contracts.encode(item.files)},\${nf.contracts.encode(item.project)}]")
    }
    "[\${std.text.join(rows, ",")}]"
}`,
  `priv fn both(backups: Vec<CleanItem>, boards: Vec<CleanItem>) -> Vec<CleanItem> {
    let out = backups.clone()
    for item in boards { out.push(item.clone()) }
    out
}`,
  `priv fn previewed(backups: Vec<CleanItem>, boards: Vec<CleanItem>) -> str { "\${clean_preview_text(both(backups, boards))}\\n" }`,
  `priv fn previewed_json(backups: Vec<CleanItem>, boards: Vec<CleanItem>) -> str {
    let items = both(backups, boards)
    let preview = CleanPreview { dry_run: true, older_than_days: 30, keep_backups: 2, keep_boards: 3, items: [item_view(item) for item in items], total_bytes: total_bytes(items) }
    "\${nf.contracts.encode(preview)}\\n"
}`,
  `priv fn all_removed(items: Vec<CleanItem>) -> Vec<Removal> { [Removal { item: item.clone(), bytes: item.bytes ?? 0, failed: [] } for item in items] }`,
  `priv fn cleaned(backups: Vec<CleanItem>, boards: Vec<CleanItem>) -> str { "\${clean_result_text(all_removed(both(backups, boards)), [], 0)}\\n" }`,
  `priv fn cleaned_json(backups: Vec<CleanItem>) -> str {
    let views: Vec<CleanItemView> = [CleanItemView { freed_bytes: item.bytes, failed: .Some([]), ..item_view(item) } for item in backups]
    let result = CleanResult { dry_run: false, older_than_days: 30, keep_backups: 2, keep_boards: 3, items: views, freed_bytes: total_bytes(backups), detached_attachments: 0, failed: [] }
    "\${nf.contracts.encode(result)}\\n"
}`,
]);
