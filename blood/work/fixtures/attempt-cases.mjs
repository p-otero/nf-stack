// Attempts the TypeScript tests do not cover: odd reports, deliveries, repairs, artifacts and T3 states.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, test } from "bun:test";
import { addTask, cleanupAll, fixture, startImpl, tempDir } from "../../../packages/core/test/helpers.ts";
import { delegatedThreadId, delegation, run, t3State, thread } from "../../../packages/core/test/t3-state.ts";
import * as core from "./mirrored-core.mjs";

afterEach(cleanupAll);

/** The outcome, whichever it is: both sides must agree on it. */
const attempted = (f, effect) => f.run(effect).catch(() => undefined);
const store = (operation) => operation.catch(() => undefined);

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const commit = (cwd, file, text = `${file}\n`) => {
  writeFileSync(join(cwd, file), text);
  git(cwd, "add", "-A");
  git(cwd, "commit", "-q", "-m", `edit ${file}`);
  return git(cwd, "rev-parse", "HEAD");
};
/** A project whose checkout is on main, with a linked worktree on a branch of its own. */
const lab = async () => {
  const f = await fixture();
  git(f.root, "init", "-q", "-b", "main");
  for (const [key, value] of [["user.name", "Test"], ["user.email", "test@example.test"], ["core.autocrlf", "false"], ["commit.gpgsign", "false"]]) git(f.root, "config", key, value);
  const base = commit(f.root, "start.txt");
  const work = join(tempDir(), "tree ñ");
  git(f.root, "worktree", "add", "-q", "-b", "feat/lamp", work);
  const state = t3State();
  const report = (key, over = {}) => attempted(f, core.reportAttempt(f.projectId, key, { kind: "result", body: "done", cwd: work, t3State: state.file, defaultBranch: null, proposals: [], ...over }));
  const deliver = (key, over = {}) => attempted(f, core.deliverTask(f.projectId, key, { pass: "all", t3State: state.file, ...over }));
  return { ...f, f, base, work, state, report, deliver };
};

describe("reports", () => {
  test("texts, kinds, items and places", async () => {
    const { f, base, work, report } = await lab();
    const task = await addTask(f, { acceptance: ["one", "two", "three"] });
    const { key } = await startImpl(f, task.key, { baseCommit: base });
    for (const kind of ["result", "RESULT", " result ", "checkpoint", "nonsense", ""]) await report(key, { kind });
    for (const body of ["", "  ", " trimmed \n", "ñ 😀\r\nwindows"]) await report(key, { body });
    for (const ref of ["t-001-a1", "T-001-A9", "T-9-A1", "A1", "", "T-001"]) await report(ref);
    const item = (position, evidence) => ({ item: position, evidence });
    for (const proposals of [[item(1, "ran it")], [item(1, "a"), item(1, "b")], [item(4, "x")], [item(0, "x")], [item(2, "  ")], [item(2, " two\nlines "), item(3, "😀")]]) await report(key, { proposals });
    for (const cwd of [tempDir(), f.root, join(work, "absent")]) await report(key, { cwd });
    commit(work, "one.txt");
    writeFileSync(join(work, "loose.txt"), "x");
    await report(key, { actor: "coordinator" });
    writeFileSync(join(work, "loose 2.txt"), "x");
    await report(key);
    commit(work, "two.txt");
    mkdirSync(join(work, "deep"));
    await report(key, { cwd: join(work, "deep") });
    git(work, "checkout", "-q", "--detach");
    commit(work, "three.txt");
    await report(key);
    git(work, "checkout", "-q", "-b", "feat/other");
    await report(key);
    git(work, "checkout", "-q", "-b", "feat/apart", base);
    commit(work, "four.txt");
    await report(key);
    await store(f.store.finishAttempt(f.projectId, key, { status: "succeeded" }));
    await report(key);
  });

  test("a wrong base, a rebased branch, a merge and a clone", async () => {
    const { f, base, work, report } = await lab();
    const start = async (over) => (await startImpl(f, (await addTask(f)).key, over)).key;
    const keys = [await start({}), await start({ baseCommit: "0".repeat(40) }), await start({ baseCommit: base }), await start({ baseCommit: base, mechanism: "direct" })];
    for (const key of keys) await report(key);
    commit(work, "one.txt");
    for (const key of keys) await report(key);
    commit(f.root, "main.txt");
    git(work, "merge", "-q", "--no-edit", "main");
    for (const key of keys) await report(key, { defaultBranch: "main" });
    git(work, "commit", "-q", "--amend", "-m", "amended");
    for (const key of keys) await report(key, { defaultBranch: "absent" });
    const [clone, stranger] = [join(tempDir(), "clone"), join(tempDir(), "stranger")];
    for (const dir of [clone, stranger]) git(f.root, "clone", "-q", work, dir);
    git(clone, "remote", "set-url", "origin", "https://example.test/demo.git");
    for (const cwd of [clone, stranger]) for (const key of [keys[2], await start({ baseCommit: base })]) await report(key, { cwd });
    git(f.root, "merge", "-q", "--no-edit", "feat/lamp");
    await report(await start({ baseCommit: base }));
    await report(await start({ baseCommit: base, mechanism: "direct" }), { cwd: f.root });
  });
});

describe("deliveries", () => {
  test("which attempt and which items", async () => {
    const { f, base, work, report, deliver } = await lab();
    const task = await addTask(f, { acceptance: ["one", "two"] });
    const other = await addTask(f);
    await deliver(task.key);
    await deliver("T-404");
    const { key } = await startImpl(f, task.key, { baseCommit: base });
    const strange = await startImpl(f, other.key, { baseCommit: base });
    const review = await startImpl(f, task.key, { kind: "review" });
    for (const attempt of [strange.key, review.key, "T-001-A9", "nonsense", ""]) await deliver(task.key, { attempt });
    commit(work, "one.txt");
    await deliver(task.key);
    await report(key, { proposals: [{ item: 1, evidence: "first" }] });
    for (const pass of ["all", [2], [3], [0], [1, 1, 2], [2, 9]]) await deliver(task.key, { pass });
    await deliver(task.key, { pass: [1, 1], prUrl: " https://example.test/pr/1 " });
    await deliver(task.key, { pass: [1], prUrl: "" });
    await report(key, { proposals: [{ item: 2, evidence: "second" }, { item: 1, evidence: "first, again" }] });
    await deliver(task.key, { pass: [1, 2], actor: "user" });
    await deliver(task.key);
    await store(f.store.finishAttempt(f.projectId, strange.key, { status: "failed", failure_class: "failed" }));
    await deliver(other.key);
    await deliver(other.key, { attempt: strange.key });
    const landing = await f.store.startAttempt(f.projectId, other.key, { kind: "integration", mechanism: "delegate_task", provider: "p", model: "m", branch: "main", override: true, reason: "test" }).catch(() => undefined);
    if (landing !== undefined) await deliver(other.key);
    if (landing !== undefined) await deliver(other.key, { attempt: landing.key });
  });

  test("the thread T3 gave the attempt", async () => {
    const { f, base, work, state, report, deliver } = await lab();
    await f.run(core.registerCoordinatorThread(f.projectId, "thread-main"));
    const prompts = [(key) => `Work on ${key}`, (key) => `Work on ${key}0 and x${key}`, (key) => `(${key.toLowerCase()})`, (key) => `ñ${key}ñ _${key}_`, (key) => `Attempt: ${key}. Then T-001-A1`];
    for (const [i, prompt] of prompts.entries()) {
      const task = await addTask(f);
      const attempt = await startImpl(f, task.key, { baseCommit: base });
      delegation(state.db, { id: `sub-${i}`, parent: "thread-main", child: `thread-child-${i}`, prompt: prompt(attempt.key), startedAt: new Date(Date.now() + 5).toISOString() });
      thread(state.db, `thread-child-${i}`);
      await f.run(core.delegatedThreadBinding(f.projectId, attempt, state.file));
      if (i === 0) commit(work, "one.txt");
      await report(attempt.key, { proposals: [{ item: 1, evidence: "ok" }] });
      await deliver(task.key);
    }
    const exact = await startImpl(f, (await addTask(f)).key, { clientRequestId: "a b/ñ%20" });
    thread(state.db, delegatedThreadId("a b/ñ%20"));
    await f.run(core.delegatedThreadBinding(f.projectId, exact, state.file));
    await f.run(core.delegatedThreadBinding(f.projectId, exact, join(tempDir(), "absent.sqlite")));
    await deliver(exact.task_key, { pass: [] });
  });
});

describe("repairs", () => {
  test("of every kind of attempt, with and without a record", async () => {
    const { f, base, work } = await lab();
    const head = commit(work, "one.txt");
    const repair = async (task, repairOf, over = {}) => attempted(f, core.repairStart({ task: await f.store.getTask(f.projectId, task), repairOf, root: f.root, ...over }));
    const other = await addTask(f);
    for (const [start, patch, status] of [
      [{ baseCommit: base }, { thread_id: "thread-a", addCommits: [head] }, "succeeded"],
      [{ baseCommit: base }, { thread_id: "thread-b", branch: "feat/lamp" }, "failed"],
      [{ baseCommit: base }, { thread_id: "thread-c", worktree: work }, "failed"],
      [{ baseCommit: base }, { thread_id: "thread-d" }, "cancelled"],
      [{ baseCommit: base }, { thread_id: "thread-e", addCommits: ["f".repeat(40)] }, "failed"],
      [{ baseCommit: base }, { thread_id: "thread-f", addCommits: [base], branch: "main" }, "succeeded"],
      [{ baseCommit: base }, { thread_id: "thread-g", addCommits: [head], branch: "main" }, "succeeded"],
      [{ baseCommit: "f".repeat(40) }, { thread_id: "thread-h" }, "failed"],
      [{}, { thread_id: "thread-i" }, "failed"],
      [{ baseCommit: base, environmentId: "env-1", profile: null }, {}, "failed"],
      [{ baseCommit: base }, { thread_id: "thread-j" }, undefined],
      [{ kind: "review" }, { thread_id: "thread-k" }, "failed"],
    ]) {
      const task = await addTask(f);
      const { key } = await startImpl(f, task.key, start);
      await f.store.updateAttempt(f.projectId, key, patch);
      if (status !== undefined) await store(f.store.finishAttempt(f.projectId, key, { status, ...(status === "failed" ? { failure_class: "failed" } : {}) }));
      await repair(task.key, key);
      await repair(task.key, key, { baseCommit: "HEAD~0", actor: "user" });
      await repair(other.key, key);
      await repair(task.key, `${task.key}-A7`);
      await repair(task.key, "nonsense");
      await repair(task.key, key, { root: tempDir() });
    }
  });
});

describe("artifacts", () => {
  test("names, kinds and files", async () => {
    const f = await fixture();
    const { key } = await startImpl(f, (await addTask(f)).key);
    const dir = tempDir();
    const file = (name, bytes = name) => {
      writeFileSync(join(dir, name), bytes);
      return join(dir, name);
    };
    const attach = (input) => attempted(f, core.attachArtifact(f.projectId, key, { home: f.home, ...input }));
    const png = file("Checkout page.PNG");
    for (const over of [{}, { kind: "screenshot" }, { kind: "screenshot", theme: "light" }, { kind: "screenshot", theme: "dark" }, { kind: "screenshot", theme: "sepia" }, { kind: "recording" }, { kind: "video" }, { theme: "light" }]) await attach({ file: png, ...over });
    for (const name of ["", "  ", "a/b\\c:d", "../../up", "ñandú 😀", "CON", "x".repeat(300), "trailing. ", "."]) await attach({ file: png, name });
    for (const name of ["movie.mp4", "movie.WEBM", "noextension", ".hidden", "two.dots.txt", "empty.txt", "ñ.png"]) await attach({ file: file(name, name === "empty.txt" ? "" : name) });
    await attach({ file: file("clip.mov"), kind: "recording", theme: "dark" });
    for (const missing of [join(dir, "absent.txt"), dir, "", "relative.txt"]) await attach({ file: missing });
    mkdirSync(join(f.home, "projects"), { recursive: true });
    const detach = (reference, deleteFile, over) => attempted(f, core.detachArtifact(f.projectId, key, { home: f.home, reference, deleteFile, ...over }));
    await f.sql("UPDATE attempt_attachments SET path = ? WHERE name = 'noextension'", join(dir, "noextension"));
    for (const [reference, deleteFile] of [["", true], ["absent", true], ["Checkout page", true], ["noextension", true], ["movie", false], ["two.dots", undefined], ["ñ", true], [" empty ", true]]) await detach(reference, deleteFile);
    const [row] = await f.sql("SELECT id FROM attempt_attachments LIMIT 1");
    await detach(row.id, true, { actor: "user" });
    await detach(row.id, true);
  });
});

describe("liveness", () => {
  test("states of T3 that say little or nothing", async () => {
    const { f } = await lab();
    const state = t3State();
    const at = (seconds) => new Date(Date.now() + seconds * 1000).toISOString();
    const statuses = ["queued", "running", "waiting", "completed", "failed", "interrupted", "cancelled", "unheard"];
    for (const [i, status] of statuses.entries()) {
      const { key } = await startImpl(f, (await addTask(f)).key);
      await f.store.updateAttempt(f.projectId, key, { status: "active", thread_id: `thread-${i}` });
      thread(state.db, `thread-${i}`);
      run(state.db, { id: `run-${i}`, thread: `thread-${i}`, ordinal: 1, status, requestedAt: at(5), ...(i > 2 ? { completedAt: at(60) } : {}) });
    }
    for (const over of [{ thread_id: "thread-none" }, { thread_id: "thread-gone" }, {}]) {
      const { key } = await startImpl(f, (await addTask(f)).key);
      await f.store.updateAttempt(f.projectId, key, { status: "active", ...over });
    }
    thread(state.db, "thread-none");
    thread(state.db, "thread-gone", { deletedAt: at(1) });
    const judge = (options) => attempted(f, core.attemptLiveness(f.projectId, { t3State: state.file, ...options }));
    for (const minutes of [0, 14, 15, 16, 600, -5]) await judge({ now: new Date(Date.now() + minutes * 60_000) });
    await judge({ stallMinutes: 1, dispatchTimeoutMinutes: 1, now: new Date(Date.now() + 90_000) });
    const broken = join(tempDir(), "broken.sqlite");
    writeFileSync(broken, "no database at all, only some text ".repeat(40));
    for (const t3 of [broken, tempDir(), join(tempDir(), "absent.sqlite")]) for (const bestEffort of [false, true]) await judge({ t3State: t3, bestEffort });
    await judge({ apply: true, now: new Date(Date.now() + 3_600_000) });
    await judge({ apply: true, now: new Date(Date.now() + 3_600_000) });
    await attempted(f, core.attemptLiveness("nothing", { t3State: state.file }));
  });
});

describe("what git still holds", () => {
  test("uncommitted work and a base that main already has", async () => {
    const { f, base, work } = await lab();
    const task = await addTask(f);
    const { key } = await startImpl(f, task.key, { baseCommit: base });
    const attempts = () => f.store.listAttempts(f.projectId, task.key);
    const ask = async () => {
      const [attempt] = await attempts();
      await attempted(f, core.uncommittedWork(attempt, await attempts()));
      for (const range of [{ base, head: "feat/lamp" }, { base: "main", head: "HEAD" }, { base: "feat/lamp", head: "main" }, { base: "absent", head: "main" }])
        for (const configured of [null, "main", "absent"]) await attempted(f, core.mergedMain(f.root, range, await attempts(), configured));
    };
    await ask();
    await f.store.updateAttempt(f.projectId, key, { worktree: work, branch: "feat/lamp" });
    writeFileSync(join(work, "loose.txt"), "x");
    await ask();
    commit(work, "one.txt");
    const onMain = commit(f.root, "main.txt");
    git(work, "merge", "-q", "--no-edit", "main");
    await ask();
    await f.store.updateAttempt(f.projectId, key, { worktree: join(work, "absent"), addCommits: [git(work, "rev-parse", "HEAD")] });
    await ask();
    await f.store.updateAttempt(f.projectId, key, { addCommits: [onMain] });
    await ask();
  });

  test("the approval a screen's change already has", async () => {
    const { f, base, work } = await lab();
    const task = await addTask(f);
    const { key } = await startImpl(f, task.key, { baseCommit: base });
    commit(work, "page.tsx", "one\ntwo\n");
    await f.store.updateAttempt(f.projectId, key, { branch: "feat/lamp" });
    const attempts = await f.store.listAttempts(f.projectId, task.key);
    const [first] = await f.store.listEvents(f.projectId, task.key);
    const event = (to_status, note, minutes, kind = "ui_change") => ({ ...first, kind, to_status, note, created_at: new Date(Date.parse(attempts[0].started_at) + minutes * 60_000).toISOString() });
    const review = { paths: ["**/*.tsx"], maxChangedLines: 20, maxChangedFiles: 3, newScreens: "human", themeOrTokens: "human" };
    for (const events of [
      [],
      [event("done", "approved", 1)],
      [event("done", "approved before", -1)],
      [event("review", "looked at", 1)],
      [event("done", "approved", 1), event("review", "looked at", 2)],
      [event("done", "one", 1), event("done", "two", 2)],
      [event("done", "accepted", 1, "status_changed")],
      [event("done", null, 1)],
    ])
      for (const policy of [review, { ...review, newScreens: "coordinator" }, null]) {
        await attempted(f, core.taskUiChange({ root: f.root, attempts, review: policy, events }));
        await attempted(f, core.uiChangeOf({ root: f.root, attempts, review: policy, events }));
      }
  });
});
