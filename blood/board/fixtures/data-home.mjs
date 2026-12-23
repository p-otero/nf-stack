// An invented NF home with everything the board reads: repositories, attempts, usage, T3 state,
// questions, prices, and a fake `gh` and `t3`.
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { ROOT } from "./servers.mjs";

const from = (path) => import(pathToFileURL(join(ROOT, path)).href);
const CSC = join(process.env.SystemRoot ?? "C:\\Windows", "Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe");
const WHO = { GIT_AUTHOR_NAME: "Fixture", GIT_AUTHOR_EMAIL: "fixture@example.test", GIT_COMMITTER_NAME: "Fixture", GIT_COMMITTER_EMAIL: "fixture@example.test" };

/** A program made from one C# file. */
export function buildFake(exe, source) {
  const built = spawnSync(CSC, ["/nologo", `/out:${exe}`, source], { encoding: "utf8" });
  if (built.status !== 0) throw new Error(`csc: ${built.stdout}`);
}
/** A `gh.exe` that comes before the real one when `bin` opens the path. */
export const buildFakeGh = (bin) => buildFake(join(bin, "gh.exe"), join(import.meta.dirname, "fake-gh.cs"));

let clock = Date.parse("2026-11-20T08:00:00Z") / 1000;
export function git(cwd, ...args) {
  clock += 60;
  const when = `${String(clock)} +0100`;
  const done = spawnSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, ...WHO, GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when } });
  if (done.status !== 0) throw new Error(`git ${args.join(" ")}: ${done.stderr}`);
  return done.stdout.trim();
}
const put = (root, path, text) => {
  mkdirSync(join(root, path, ".."), { recursive: true });
  writeFileSync(join(root, path), text);
};
const commit = (root, message) => {
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", message);
  return git(root, "rev-parse", "HEAD");
};

/** `box`: merged, open, squashed and gone branches, tags, a long history, worktrees and an inner repository. */
function boxRepository(dir) {
  const root = join(dir, "box");
  mkdirSync(root);
  git(root, "init", "-q", "-b", "main");
  git(root, "remote", "add", "origin", "https://github.com/example/box.git");
  put(root, ".gitignore", "tools/\n");
  put(root, "src/a.ts", Array.from({ length: 30 }, (_, i) => `export const a${i} = ${i};`).join("\n"));
  put(root, "src/components/card.tsx", "export const Card = () => null;\n");
  put(root, "logo.bin", Buffer.from([0, 1, 2, 3, 0, 255]));
  const base = commit(root, "base");
  const steps = Array.from({ length: 64 }, (_, i) => {
    const text = `step ${i} ñandú 😀 <b>`;
    clock += 60;
    return `commit refs/heads/main\ncommitter Fixture <fixture@example.test> ${clock} +0100\ndata ${Buffer.byteLength(text)}\n${text}\n${i === 0 ? `from ${base}\n` : ""}\n`;
  });
  spawnSync("git", ["fast-import", "--quiet"], { cwd: root, input: steps.join("") });
  git(root, "reset", "-q", "--hard", "main");
  git(root, "tag", "v1.0.0");
  git(root, "checkout", "-q", "-b", "feat/merged");
  put(root, "src/merged.ts", "export const merged = 1;\n");
  const merged = commit(root, "Merged work\n\nWith a body\nof two lines");
  git(root, "checkout", "-q", "main");
  git(root, "merge", "-q", "--no-ff", "-m", "Merge feat/merged", "feat/merged");
  git(root, "update-ref", "refs/remotes/origin/main", "main");
  git(root, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
  git(root, "update-ref", "refs/remotes/origin/develop", "main~3");
  git(root, "branch", "develop", "main~3");
  git(root, "checkout", "-q", "-b", "feat/open", "main~10");
  put(root, "src/components/card.tsx", Array.from({ length: 25 }, (_, i) => `export const card${i} = ${i};`).join("\n"));
  git(root, "mv", "src/a.ts", "src/renamed.ts");
  const open = commit(root, "Open work");
  git(root, "update-ref", "refs/remotes/origin/feat/open", "HEAD");
  put(root, "src/more.ts", "export const more = 1;\n");
  const ahead = commit(root, "One more, not pushed");
  git(root, "config", "branch.feat/open.remote", "origin");
  git(root, "config", "branch.feat/open.merge", "refs/heads/feat/open");
  git(root, "checkout", "-q", "-b", "feat/squash", "main~5");
  put(root, "src/squash.ts", "export const squash = 1;\n");
  const squash = commit(root, "To squash");
  git(root, "checkout", "-q", "-b", "feat/gone", "main~4");
  put(root, "gone.txt", "gone\n");
  const gone = commit(root, "Gone");
  git(root, "checkout", "-q", "main");
  git(root, "branch", "-q", "-D", "feat/gone");
  const tree = join(dir, "box-tree");
  git(root, "worktree", "add", "-q", "-b", "feat/tree", tree, "main");
  put(tree, "src/tree.ts", "export const tree = 1;\n");
  const treeHead = commit(tree, "Tree work");
  put(tree, "src/a.ts", "export const changed = 1;\n");
  git(tree, "add", "src/a.ts");
  put(tree, "src/a.ts", "export const changed = 2;\n");
  put(tree, "src/un tracked ñ.ts", "export const loose = 1;\n");
  put(tree, "logo.bin", Buffer.from([9, 0, 9]));
  git(tree, "mv", "src/merged.ts", "src/moved.ts");
  rmSync(join(tree, "src/components/card.tsx"));
  for (const tag of ["v1.9.0", "v1.10.0"]) git(root, "tag", tag, "v1.0.0^{commit}");
  git(root, "worktree", "add", "-q", "--detach", join(dir, "box-loose"), "v1.0.0");
  const inner = join(root, "tools", "inner");
  mkdirSync(inner, { recursive: true });
  git(inner, "init", "-q", "-b", "trunk");
  put(inner, "x.txt", "x\n");
  commit(inner, "inner");
  return { root, tree, base, merged, open, ahead, squash, gone, treeHead };
}

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

const FAKE_T3 = `
import { appendFileSync } from "node:fs";
let stdin = "";
for await (const chunk of process.stdin.setEncoding("utf8")) stdin += chunk;
const argv = process.argv.slice(2);
appendFileSync(process.env.NF_FAKE_T3_LOG, JSON.stringify({ argv, stdin }) + "\\n");
const thread = argv.find((word) => word.startsWith("coord-")) ?? "";
if (thread === "coord-broken" || stdin.startsWith("BX-012 ")) {
  process.stderr.write("Could not reach the T3 Code server at http://t3.\\n");
  process.exitCode = 1;
} else process.stdout.write(JSON.stringify({ threadId: thread, messageId: "message-1", runId: "run-1", delivery: thread === "coord-2" ? "queued" : "started" }));
`;

/** What the fake `gh` answers about `example/box`. */
function ghAnswers(dir) {
  mkdirSync(dir);
  const answer = (name, value) => writeFileSync(join(dir, `${name}.json`), typeof value === "string" ? value : JSON.stringify(value));
  const pull = (number, state, head, base = "main", isDraft = false) => ({ number, url: `https://github.com/example/box/pull/${number}`, state, isDraft, baseRefName: base, headRefName: head, mergedAt: state === "MERGED" ? "2026-11-25T10:00:00Z" : null });
  answer("pr-list-repo-example-box", [pull(9, "OPEN", "feat/tree", "main", true), pull(8, "CLOSED", "feat/tree"), pull(7, "MERGED", "feat/squash", "develop"), pull(5, "OPEN", "feat/open"), pull(4, "CLOSED", "feat/open"), pull(3, "MERGED", "feat/merged")]);
  answer("pr-view-https-github-com-example-box-pull-2-json", { state: "CLOSED", isDraft: false, baseRefName: "main" });
  answer("pr-list-repo-example-amber-app", "not JSON");
  answer("auth-token-user-example", "gho_invented\n");
}

/** Enough answered questions for the history to need a second page. */
function oldQuestions(file) {
  const db = new DatabaseSync(file);
  const model = db.prepare("SELECT * FROM questions WHERE title = 'Answered in the chat'").get();
  const columns = Object.keys(model);
  const insert = db.prepare(`INSERT INTO questions (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`);
  // Another random part, which no question of the same millisecond can have.
  const id = `${model.id.slice(0, 10)}${model.id[10] === "0" ? "1" : "0"}${model.id.slice(11, -2)}`;
  for (let i = 7; i < 60; i += 1) {
    const own = { ...model, id: `${id}${String(i).padStart(2, "0")}`, seq: i, title: `Old question ${i} 100% _x_`, answer_text: `answer ${i}` };
    insert.run(...columns.map((column) => own[column]));
  }
  db.close();
}

/** What T3 says the coordinator and one task's thread spent, for a sync to take in. */
function tokens(db) {
  db.exec("CREATE TABLE orchestration_v2_projection_provider_threads (provider_thread_id TEXT PRIMARY KEY, thread_id TEXT, provider TEXT NOT NULL, provider_instance_id TEXT, updated_at TEXT NOT NULL DEFAULT '', payload_json TEXT NOT NULL)");
  db.exec("CREATE TABLE orchestration_v2_projection_run_attempts (attempt_id TEXT PRIMARY KEY, run_id TEXT)");
  for (const [index, thread] of ["coord-1", "thread-open", "coord-1"].entries()) {
    const id = `pt-${thread}`;
    db.prepare("INSERT OR IGNORE INTO orchestration_v2_projection_provider_threads (provider_thread_id, thread_id, provider, provider_instance_id, payload_json) VALUES (?,?,'codex','codex',?)").run(id, thread, JSON.stringify({ nativeThreadRef: { driver: "codex", nativeId: `native-${thread}`, strength: "strong" } }));
    const turnTokenUsage = { usageScope: "main_agent", inputTokens: 1000 * (index + 1), outputTokens: 120, cachedInputTokens: 300, cacheCreationTokens: 0, reasoningTokens: 10, usageStatus: "complete", hasSubagents: false, models: ["gpt-x"], otherUsage: { inputTokens: 0, outputTokens: 0 } };
    db.prepare("INSERT INTO orchestration_v2_projection_provider_turns (provider_turn_id, thread_id, provider_thread_id, node_id, ordinal, status, started_at, completed_at, payload_json) VALUES (?,?,?,?,?,'completed',?,?,?)").run(`turn-${index}`, thread, id, `node-${index}`, index + 1, `2026-11-25T10:0${index}:00.000Z`, `2026-11-25T10:1${index}:00.000Z`, JSON.stringify({ model: "gpt-x", nativeTurnRef: { nativeId: `native-turn-${index}` }, turnTokenUsage }));
  }
}

export async function dataHome(dir) {
  const { boardStore } = await from("packages/core/test/board-store.ts");
  const t3 = await from("packages/core/test/t3-state.ts");
  const { main } = await from("packages/cli/src/main.ts");
  const home = join(dir, "source");
  const bin = join(dir, "bin");
  mkdirSync(bin);
  buildFakeGh(bin);
  ghAnswers(join(dir, "gh"));
  writeFileSync(join(dir, "fake-t3.mjs"), FAKE_T3);
  writeFileSync(join(dir, "fake-t3.cmd"), `@echo off\r\n"${process.execPath}" "${join(dir, "fake-t3.mjs")}" %*\r\n`);
  const prices = join(dir, "prices.json");
  const rate = (input, output, read) => ({ input_cost_per_token: input, output_cost_per_token: output, cache_read_input_token_cost: read, litellm_provider: "x", mode: "chat" });
  writeFileSync(prices, JSON.stringify({ fetchedAtMs: Date.parse("2026-11-30T00:00:00Z"), document: { "gpt-x": rate(2e-6, 1e-5, 2e-7), "opus-x": rate(5e-6, 2.5e-5, 5e-7), "deepseek-x": rate(3e-7, 1.1e-6, 3e-8) } }));

  const state = t3.t3State(dir);
  const at = "2026-12-01T12:00:00.000Z";
  await boardStore(home, dir, { size: { projects: 3, tasks: 36, attemptsPerTask: 3, reportsPerAttempt: 2, screensPerAttempt: 2, usagePerAttempt: 12, uiEvery: 3, liveEvery: 6 }, t3: state.db, at });
  const box = boxRepository(dir);
  const env = { ...process.env, NF_OFFLINE: "1", NF_HOME: home, NF_T3_STATE: state.file, NF_PI_SESSIONS: join(dir, "absent-pi"), NF_PRICES: prices, NF_TAILSCALE_CLI: join(dir, "absent-tailscale"), NF_T3_CLI: join(dir, "fake-t3.cmd"), NF_FAKE_T3_LOG: join(dir, "unused-t3.log"), NF_FAKE_GH_DIR: join(dir, "gh"), NF_FAKE_GH_LOG: join(dir, "unused-gh.log"), T3CODE_THREAD_ID: "coord-1", PATH: `${bin};${process.env.PATH ?? process.env.Path}` };
  delete env.Path;
  delete env.T3CODE_CLI_PATH;
  // Named, the project costs no git process per command.
  const nfIn = (cwd, thread) => async (...words) => {
    const args = cwd === home ? [...words, "--project", "box"] : words;
    let out = "";
    let err = "";
    const code = await main(args, { out: (t) => (out += t), err: (t) => (err += t), readStdin: async () => null }, { ...env, T3CODE_THREAD_ID: thread }, cwd);
    if (code !== 0) throw new Error(`nf ${args.join(" ")}: ${err}`);
    return out.trim();
  };
  await nfIn(box.root, "coord-1")("init", "--prefix", "BX");
  const nf = nfIn(home, "coord-1");
  await nf("coordinator", "register", "--thread", "coord-1");
  const config = (themes) => writeFileSync(join(home, "projects", "BX.yaml"), `stages:\n  dev: { branch: develop, label: Dev, tone: info }\n  release: { tag: 'v*' }\nui:\n  themes: [${themes}]\n  review:\n    paths: ['src/components/**']\n    maxChangedLines: 20\n`);
  config("light, dark");

  let made = 0;
  /** A task with one finished attempt on `branch`, left in `status`. */
  const work = async (title, { branch, commits = [], pr, ui = false, worktree, status = "review", thread, verdict, reviewBranch, themes = ["light", "dark"] } = {}) => {
    made += 1;
    const key = `BX-${String(made).padStart(3, "0")}`;
    await nf("task", "add", "--title", title, "--goal", `Goal of ${title}`, "--acceptance", "it works", "--acceptance", "it's \"quoted\" & <safe>", ...(ui ? ["--ui"] : []));
    if (branch === undefined) return key;
    const start = await nf("attempt", "start", key, "--kind", "implementation", "--mechanism", "delegate_task", "--provider", "pi", "--model", "glm-x", "--base-commit", box.base, "--options", '{"thinkingLevel":"high"}', "--reason", "fixture");
    const attempt = start.split(/\s+/)[0];
    await nf("attempt", "update", attempt, "--branch", branch, ...commits.flatMap((sha) => ["--add-commit", sha]), ...(pr === undefined ? [] : ["--pr", pr]), ...(worktree === undefined ? [] : ["--worktree", worktree]), ...(thread === undefined ? [] : ["--thread-id", thread, "--environment-id", "env-1"]));
    writeFileSync(join(dir, "report.md"), `RESULT: ${title}\n\n- item ñ\n\`\`\`ts\nconst x = 1;\n\`\`\`\n`);
    await nf("attempt", "report", attempt, "--kind", "result", "--file", join(dir, "report.md"), "--check", "1=cmd: bun test");
    if (ui) {
      for (const theme of themes) {
        for (const name of ["card", "menu ñ"]) {
          writeFileSync(join(dir, "shot.png"), Buffer.concat([PNG, Buffer.from(theme + name + key)]));
          await nf("attempt", "attach", attempt, "--file", join(dir, "shot.png"), "--kind", "screenshot", "--theme", theme, "--name", name);
        }
      }
      writeFileSync(join(dir, "notes.txt"), `notes of ${key}\n`);
      await nf("attempt", "attach", attempt, "--file", join(dir, "notes.txt"), "--name", "notes");
    }
    for (const item of ["1", "2"]) await nf("task", "check", key, "--item", item, "--result", "pass", "--evidence", `cmd: check ${item}`);
    await nf("attempt", "finish", attempt, "--status", "succeeded", "--outcome", `${title} is done`);
    if (verdict !== undefined) {
      const review = (await nf("attempt", "start", key, "--kind", "review", "--mechanism", "delegate_task", "--provider", "codex", "--model", "gpt-x", "--reason", "fixture")).split(/\s+/)[0];
      if (reviewBranch !== undefined) await nf("attempt", "update", review, "--branch", reviewBranch);
      await nf("attempt", "finish", review, "--status", "succeeded", "--verdict", verdict, "--reviewed-head", commits.at(-1), "--outcome", "Reviewed");
    }
    if (status !== "review") await nf("task", "set", key, "--status", status, "--reason", "fixture", "--override");
    return key;
  };
  await work("No branch yet");
  await work("Merged branch", { branch: "feat/merged", commits: [box.merged], status: "done" });
  await work("Open pull request with a large UI change", { branch: "feat/open", commits: [box.open, box.ahead], pr: "https://github.com/example/box/pull/5", ui: true, thread: "thread-open" });
  await work("Squashed", { branch: "feat/squash", commits: [box.squash.slice(0, 10)], status: "done" });
  await work("Branch that is gone", { branch: "feat/gone", commits: [box.gone] });
  await work("In its worktree", { branch: "feat/tree", commits: [box.treeHead], worktree: box.tree, verdict: "accept", reviewBranch: "feat/open" });
  await work("An old pull request", { branch: "feat/old", commits: [box.base], pr: "https://github.com/example/box/pull/2" });
  await work("Review asks for changes", { branch: "feat/merged", commits: [box.merged], verdict: "changes" });
  await work("To accept", { branch: "feat/merged", commits: [box.merged] });
  await work("To accept with a comment", { branch: "feat/merged", commits: [box.merged] });
  await work("To reject", { branch: "feat/merged", commits: [box.merged] });
  await work("UI to accept", { branch: "feat/merged", commits: [box.merged], ui: true, themes: ["dark"] });
  const blocked = await work("Blocked");
  await nf("task", "set", blocked, "--status", "working");
  await nf("task", "set", blocked, "--status", "blocked", "--reason", "fixture", "--blocker", '{"kind":"external","detail":"waits for a key"}');
  await nf("task", "depend", "BX-001", "--on", "BX-003");

  // A second coordinator, one t3 cannot reach and a project of its own without any.
  const ask = (thread, ...args) => nfIn(home, thread)("question", "ask", ...args);
  await ask("coord-1", "--title", "Which color?", "--context", "The card ñ\n\n- one\n- two", "--option", "Red :: warm", "--option", "Blue", "--recommend", "1", "--why", "It is warm", "--blocks", "BX-001,BX-003");
  await ask("coord-1", "--title", "Free text?");
  await ask("coord-2", "--title", "Queued thread?", "--option", "Yes", "--option", "No");
  await ask("coord-broken", "--title", "Broken thread?", "--option", "Yes", "--option", "No");
  await ask("coord-1", "--title", "Withdrawn question");
  await ask("coord-1", "--title", "Answered in the chat", "--option", "A", "--option", "B");
  await nf("question", "withdraw", "BX-Q5", "--reason", "not needed");
  await nf("question", "answered", "BX-Q6", "--option", "B", "--text", "because");
  oldQuestions(join(home, "nf.db"));

  t3.thread(state.db, "thread-open");
  t3.run(state.db, { id: "run-open", thread: "thread-open", ordinal: 1, status: "completed", requestedAt: "2026-11-25T10:00:00.000Z", completedAt: "2026-11-25T11:00:00.000Z" });
  tokens(state.db);
  state.db.close();
  // The screens were taken in both themes; from here on only the dark one is asked for.
  config("dark");
  // Without a schedule neither server writes on its own, so both boards keep the same tag.
  writeFileSync(join(home, "config.yaml"), "sync:\n  intervalMinutes: 0\n");
  const policy = readFileSync(join(ROOT, "skills/nf-meta/references/policy.example.yaml"), "utf8");
  writeFileSync(join(home, "policy.yaml"), policy.replace(/^prices: \{\}/m, "prices:\n  glm-x: { input_per_m: 0.6, output_per_m: 2.2 }"));
  return { dir, source: home, env, box };
}

/** `source` for one server: its own files, database paths and logs. */
export function copyHome(data, name) {
  const home = join(data.dir, name);
  cpSync(data.source, home, { recursive: true });
  const db = new DatabaseSync(join(home, "nf.db"));
  db.prepare("UPDATE attempt_attachments SET path = replace(path, ?, ?)").run(data.source, home);
  db.close();
  const logs = { t3: join(data.dir, `${name}-t3.log`), gh: join(data.dir, `${name}-gh.log`) };
  for (const log of Object.values(logs)) writeFileSync(log, "");
  return { home, logs, env: { ...data.env, NF_HOME: home, NF_FAKE_T3_LOG: logs.t3, NF_FAKE_GH_LOG: logs.gh, T3CODE_THREAD_ID: "" } };
}
