import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CLEAN_KIND, removeItem } from "../src/clean-plan.ts";

const NODE = process.env["NF_TEST_NODE"] ?? "node";
const BIN = join(import.meta.dir, "..", "bin", "nf.js");
const DAY_MS = 24 * 60 * 60 * 1000;

setDefaultTimeout(300_000);

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0)
    rmSync(dirs.pop() as string, { recursive: true, force: true, maxRetries: 5 });
});

function tmp(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  dirs.push(dir);
  return dir;
}

const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.test",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.test",
};

function git(cwd: string, args: string[]): string {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", env: GIT_ENV });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
  return result.stdout.trim();
}

const TRACKED = ["README.md", "package.json", "tsconfig.json", "src"] as const;

function repo(): string {
  const dir = tmp("nf-clean-repo-");
  git(dir, ["init", "-q"]);
  git(dir, ["remote", "add", "origin", "https://example.test/orchard.git"]);
  writeFileSync(join(dir, "README.md"), "# orchard\n");
  writeFileSync(join(dir, "package.json"), "{}\n");
  writeFileSync(join(dir, "tsconfig.json"), "{}\n");
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src", "index.ts"), "export {};\n");
  git(dir, ["add", "."]);
  git(dir, ["commit", "-q", "-m", "seed"]);
  return dir;
}

function run(home: string, cwd: string, args: string[]) {
  const r = spawnSync(NODE, [BIN, ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, NF_HOME: home },
  });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

function nf(home: string, cwd: string, args: string[]): string {
  const r = run(home, cwd, args);
  expect(r.err).toBe("");
  expect(r.code).toBe(0);
  return r.out.trim();
}

interface CleanJson {
  readonly dry_run: boolean;
  readonly items: readonly {
    readonly kind: string;
    readonly path: string;
    readonly bytes: number | null;
    readonly task?: string;
    readonly records?: number;
    readonly files?: number;
    readonly freed_bytes?: number;
    readonly failed?: readonly string[];
  }[];
  readonly total_bytes: number;
  readonly freed_bytes?: number;
  readonly detached_attachments?: number;
}

const cleanJson = (home: string, cwd: string, args: string[] = []): CleanJson =>
  JSON.parse(nf(home, cwd, ["clean", "--json", ...args])) as CleanJson;

function setup(): { home: string; cwd: string } {
  const home = tmp("nf-clean-home-");
  const cwd = repo();
  nf(home, cwd, ["init", "--json", "--name", "orchard", "--prefix", "ORC"]);
  return { home, cwd };
}

/** A task with one attempt and one screenshot; returns the screenshot's stored path. */
function taskWithShot(home: string, cwd: string, title: string): { key: string; shot: string } {
  const key = nf(home, cwd, ["task", "add", "--title", title, "--goal", "g", "--acceptance", "a"])
    .split(/\s+/)
    .at(0) as string;
  nf(home, cwd, [
    "attempt",
    "start",
    key,
    "--kind",
    "implementation",
    "--mechanism",
    "direct",
    "--provider",
    "pi",
    "--model",
    "gpt-x",
  ]);
  const source = join(cwd, `${title}.png`);
  writeFileSync(source, `pixels of ${title}`);
  const attached = JSON.parse(
    nf(home, cwd, [
      "attempt",
      "attach",
      `${key}-A1`,
      "--file",
      source,
      "--kind",
      "screenshot",
      "--theme",
      "light",
      "--name",
      title,
      "--json",
    ]),
  ) as { path: string };
  return { key, shot: attached.path };
}

function finish(home: string, cwd: string, key: string): void {
  nf(home, cwd, ["task", "check", key, "--item", "1", "--result", "pass", "--evidence", "ok"]);
  nf(home, cwd, ["attempt", "finish", `${key}-A1`, "--status", "succeeded", "--outcome", "ok"]);
  nf(home, cwd, ["task", "accept", key, "--reason", "done", "--evidence", "ok"]);
}

/**
 * Move the task's events written since `since` (all of them without it) into the past, a second
 * apart in their order, the newest `days` ago, as its updated_at. The events' append-only triggers
 * step aside for the fixture.
 */
function age(home: string, key: string, days: number, since = ""): void {
  const newest = Date.now() - days * DAY_MS;
  const db = new DatabaseSync(join(home, "nf.db"));
  const triggers = db
    .prepare(
      "SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'task_events'",
    )
    .all() as { name: string; sql: string }[];
  try {
    const row = db.prepare("SELECT id FROM tasks WHERE key = ?").get(key) as { id: string };
    db.prepare("UPDATE tasks SET updated_at = ? WHERE id = ?").run(
      new Date(newest).toISOString(),
      row.id,
    );
    const events = db
      .prepare(
        "SELECT rowid AS n FROM task_events WHERE task_id = ? AND created_at >= ? ORDER BY created_at, rowid",
      )
      .all(row.id, since) as { n: number }[];
    for (const trigger of triggers) db.exec(`DROP TRIGGER "${trigger.name}"`);
    const move = db.prepare("UPDATE task_events SET created_at = ? WHERE rowid = ?");
    for (const [index, event] of events.entries()) {
      const at = newest - (events.length - 1 - index) * 1000;
      move.run(new Date(at).toISOString(), event.n);
    }
  } finally {
    for (const trigger of triggers) {
      if (
        db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(trigger.name) === undefined
      ) {
        db.exec(trigger.sql);
      }
    }
    db.close();
  }
}

function startAttempt(home: string, cwd: string, key: string, kind: string): string {
  return nf(home, cwd, [
    "attempt",
    "start",
    key,
    "--kind",
    kind,
    "--mechanism",
    "direct",
    "--provider",
    "pi",
    "--model",
    "gpt-x",
  ])
    .split(/\s+/)
    .at(0) as string;
}

function attach(home: string, cwd: string, attempt: string, name: string): string {
  const source = join(cwd, `${name}.png`);
  writeFileSync(source, `pixels of ${name}`);
  const attached = JSON.parse(
    nf(home, cwd, [
      "attempt",
      "attach",
      attempt,
      "--file",
      source,
      "--kind",
      "screenshot",
      "--theme",
      "light",
      "--name",
      name,
      "--json",
    ]),
  ) as { path: string };
  return attached.path;
}

const attachmentTasks = (result: CleanJson): string[] =>
  result.items
    .filter((item) => item.kind === CLEAN_KIND.ATTACHMENTS)
    .map((item) => item.task ?? "")
    .toSorted();

const taskDir = (home: string, key: string) => join(home, "artifacts", "orchard", key);

describe("nf clean: attachments", () => {
  test("only closed tasks past --older-than lose their files, and the board keeps every task", () => {
    const { home, cwd } = setup();
    const old = taskWithShot(home, cwd, "old-done");
    finish(home, cwd, old.key);
    age(home, old.key, 45);
    const dropped = taskWithShot(home, cwd, "old-cancelled");
    nf(home, cwd, ["attempt", "finish", `${dropped.key}-A1`, "--status", "cancelled"]);
    nf(home, cwd, ["task", "set", dropped.key, "--status", "cancelled"]);
    age(home, dropped.key, 31);
    const recent = taskWithShot(home, cwd, "recent-done");
    finish(home, cwd, recent.key);
    age(home, recent.key, 5);
    const open = taskWithShot(home, cwd, "open-working");
    age(home, open.key, 400);

    const dry = cleanJson(home, cwd);
    expect(dry.dry_run).toBe(true);
    const listed = dry.items.filter((item) => item.kind === CLEAN_KIND.ATTACHMENTS);
    expect(listed.map((item) => item.task ?? "").toSorted()).toEqual(
      [old.key, dropped.key].toSorted(),
    );
    expect(listed.map((item) => item.path).toSorted()).toEqual(
      [taskDir(home, old.key), taskDir(home, dropped.key)].toSorted(),
    );
    for (const item of listed) {
      expect(item.bytes).toBeGreaterThan(0);
      expect(item.records).toBe(1);
    }
    expect(dry.total_bytes).toBe(listed.reduce((sum, item) => sum + (item.bytes ?? 0), 0));
    expect(existsSync(old.shot)).toBe(true);

    const text = nf(home, cwd, ["clean"]);
    expect(text).toContain(`${old.key} closed`);
    expect(text).toContain("would free");
    expect(text).not.toContain(recent.key);
    expect(text).not.toContain(open.key);

    const wider = cleanJson(home, cwd, ["--older-than", "3"]);
    expect(
      wider.items.filter((item) => item.kind === CLEAN_KIND.ATTACHMENTS).map((item) => item.task),
    ).toContain(recent.key);

    const done = cleanJson(home, cwd, ["--yes"]);
    expect(done.dry_run).toBe(false);
    expect(done.items.map(({ freed_bytes: _freed, failed: _failed, ...item }) => item)).toEqual([
      ...dry.items,
    ]);
    for (const item of done.items) {
      expect(item.failed ?? []).toEqual([]);
      if (item.kind !== CLEAN_KIND.WORKTREE) expect(item.freed_bytes ?? null).toBe(item.bytes);
    }
    expect(done.freed_bytes).toBe(dry.total_bytes);
    expect(done.detached_attachments).toBe(2);
    expect(existsSync(taskDir(home, old.key))).toBe(false);
    expect(existsSync(taskDir(home, dropped.key))).toBe(false);
    expect(existsSync(recent.shot)).toBe(true);
    expect(existsSync(open.shot)).toBe(true);

    const shown = JSON.parse(
      nf(home, cwd, ["attempt", "show", `${old.key}-A1`, "--attachments", "--json"]),
    ) as { attachments: unknown[] };
    expect(shown.attachments).toEqual([]);
    expect(nf(home, cwd, ["task", "show", old.key, "--events"])).toContain("attachment_detached");

    const boardFile = join(home, "board.json");
    const board = JSON.parse(
      nf(home, cwd, ["board", "--json-only", "--out", boardFile, "--json"]),
    ) as { tasks: number };
    expect(board.tasks).toBe(4);
    const html = join(home, "board.html");
    nf(home, cwd, ["board", "--out", html]);
    expect(existsSync(html)).toBe(true);

    expect(
      cleanJson(home, cwd).items.filter((item) => item.kind === CLEAN_KIND.ATTACHMENTS),
    ).toEqual([]);
  });

  test("a closed task's newest event counts, and a task with a running attempt is never touched", () => {
    const { home, cwd } = setup();
    const control = taskWithShot(home, cwd, "control");
    finish(home, cwd, control.key);
    age(home, control.key, 45);

    const fresh = taskWithShot(home, cwd, "fresh-shot");
    finish(home, cwd, fresh.key);
    age(home, fresh.key, 45);
    const freshShot = attach(home, cwd, `${fresh.key}-A1`, "added-today");

    const running = taskWithShot(home, cwd, "running");
    finish(home, cwd, running.key);
    const review = startAttempt(home, cwd, running.key, "review");
    const reviewShot = attach(home, cwd, review, "review-shot");
    age(home, running.key, 45);

    const reclosed = taskWithShot(home, cwd, "reclosed");
    finish(home, cwd, reclosed.key);
    age(home, reclosed.key, 60);
    const marker = new Date().toISOString();
    nf(home, cwd, ["task", "set", reclosed.key, "--reopen", "--status", "todo"]);
    nf(home, cwd, ["task", "set", reclosed.key, "--status", "cancelled"]);
    age(home, reclosed.key, 10, marker);

    expect(attachmentTasks(cleanJson(home, cwd))).toEqual([control.key]);
    expect(attachmentTasks(cleanJson(home, cwd, ["--older-than", "5"]))).toEqual(
      [control.key, reclosed.key].toSorted(),
    );
    expect(attachmentTasks(cleanJson(home, cwd, ["--older-than", "0"]))).not.toContain(running.key);

    const done = cleanJson(home, cwd, ["--yes"]);
    expect(attachmentTasks(done)).toEqual([control.key]);
    expect(existsSync(control.shot)).toBe(false);
    for (const kept of [fresh.shot, freshShot, running.shot, reviewShot, reclosed.shot]) {
      expect(existsSync(kept)).toBe(true);
    }
    const reviewShown = JSON.parse(
      nf(home, cwd, ["attempt", "show", review, "--attachments", "--json"]),
    ) as { attachments: unknown[] };
    expect(reviewShown.attachments).toHaveLength(1);
  });

  test("folders of tasks the store does not know stay", () => {
    const { home, cwd } = setup();
    const stray = join(home, "artifacts", "orchard", "notes-from-a-spike");
    mkdirSync(stray, { recursive: true });
    writeFileSync(join(stray, "sketch.png"), "pixels");
    nf(home, cwd, ["clean", "--yes", "--older-than", "0"]);
    expect(existsSync(join(stray, "sketch.png"))).toBe(true);
  });
});

describe("nf clean: backups and boards", () => {
  test("keeps the newest backups, each .db with its -shm and -wal", () => {
    const { home, cwd } = setup();
    const dir = join(home, "backups");
    mkdirSync(dir, { recursive: true });
    expect(readdirSync(dir)).toEqual([]);
    const names = [1, 2, 3, 4, 5, 6, 7].map((day) => `nf-2026010${String(day)}T000000Z.db`);
    for (const name of names) writeFileSync(join(dir, name), "store");
    writeFileSync(join(dir, `${names[0] ?? ""}-wal`), "wal");
    writeFileSync(join(dir, `${names[0] ?? ""}-shm`), "shm");
    writeFileSync(join(dir, "policy-20260101T000000Z.yaml"), "policy");

    const dry = cleanJson(home, cwd, ["--keep-backups", "5"]);
    const backups = dry.items.filter((item) => item.kind === CLEAN_KIND.BACKUP);
    expect(backups.map((item) => item.path)).toEqual(
      names
        .slice(0, 2)
        .toReversed()
        .map((name) => join(dir, name)),
    );
    const first = backups.find((item) => item.path === join(dir, names[0] ?? ""));
    expect(first?.bytes).toBe("store".length + "wal".length + "shm".length);

    nf(home, cwd, ["clean", "--yes", "--keep-backups", "5"]);
    const left = readdirSync(dir).toSorted();
    expect(left.filter((name) => name.endsWith(".db"))).toHaveLength(5);
    expect(left).not.toContain(`${names[0] ?? ""}-wal`);
    expect(left).not.toContain(`${names[0] ?? ""}-shm`);
    expect(left).toContain("policy-20260101T000000Z.yaml");
  });

  test("keeps the newest pre-migration backup beyond the kept count", () => {
    const { home, cwd } = setup();
    const dir = join(home, "backups");
    mkdirSync(dir, { recursive: true });
    const older = "nf-pre-v15-20260101T000000Z.db";
    const newest = "nf-pre-v16-20260102T000000Z.db";
    const names = [3, 4, 5, 6, 7, 8].map((day) => `nf-2026010${String(day)}T000000Z.db`);
    for (const name of [older, newest, ...names]) writeFileSync(join(dir, name), "store");

    const dry = cleanJson(home, cwd, ["--keep-backups", "5"]);
    const backups = dry.items.filter((item) => item.kind === CLEAN_KIND.BACKUP);
    expect(backups.map((item) => item.path).toSorted()).toEqual(
      [join(dir, older), join(dir, names[0] ?? "")].toSorted(),
    );

    nf(home, cwd, ["clean", "--yes", "--keep-backups", "5"]);
    expect(readdirSync(dir).toSorted()).toEqual([newest, ...names.slice(1)].toSorted());
  });

  test("keeps the newest snapshots of each project", () => {
    const { home, cwd } = setup();
    const dir = join(home, "boards");
    mkdirSync(dir, { recursive: true });
    const orchard = Array.from(
      { length: 12 },
      (_, index) => `orchard-202601${String(index + 10)}T000000Z.html`,
    );
    const twins = ["orchard-20260110T000000Z.json", "orchard-20260121T000000Z.json"];
    const grove = ["grove-hill-20260101T000000Z.json", "grove-hill-20260102T000000Z.html"];
    for (const name of [...orchard, ...twins, ...grove, "notes.txt"]) {
      writeFileSync(join(dir, name), name);
    }

    const byDefault = cleanJson(home, cwd).items.filter((item) => item.kind === CLEAN_KIND.BOARD);
    expect(byDefault.map((item) => item.path)).toEqual(
      orchard
        .slice(0, 2)
        .map((name) => join(dir, name))
        .toReversed(),
    );
    expect(byDefault.map((item) => item.files)).toEqual([1, 2]);

    const fewer = cleanJson(home, cwd, ["--keep-boards", "1"]).items.filter(
      (item) => item.kind === CLEAN_KIND.BOARD,
    );
    expect(fewer).toHaveLength(11 + 1);
    expect(fewer.map((item) => item.path)).toContain(join(dir, grove[0] ?? ""));

    nf(home, cwd, ["clean", "--yes"]);
    expect(readdirSync(dir).toSorted()).toEqual(
      [...orchard.slice(2), twins[1] ?? "", ...grove, "notes.txt"].toSorted(),
    );
  });

  test("a boards folder that links outside NF_HOME is left alone", () => {
    const { home, cwd } = setup();
    const outside = tmp("nf-clean-linked-boards-");
    const names = Array.from(
      { length: 12 },
      (_, index) => `orchard-202601${String(index + 10)}T000000Z.html`,
    );
    for (const name of names) writeFileSync(join(outside, name), name);
    symlinkSync(outside, join(home, "boards"), "junction");

    expect(cleanJson(home, cwd).items.filter((item) => item.kind === CLEAN_KIND.BOARD)).toEqual([]);
    nf(home, cwd, ["clean", "--yes"]);
    expect(readdirSync(outside)).toHaveLength(12);
  });

  test("a count below the minimum is a usage error", () => {
    const { home, cwd } = setup();
    expect(run(home, cwd, ["clean", "--keep-backups", "0"]).code).toBe(2);
    expect(run(home, cwd, ["clean", "--older-than", "soon"]).code).toBe(2);
  });
});

describe("nf clean: worktrees", () => {
  test("lists folders git no longer knows and never deletes them", () => {
    const { home, cwd } = setup();
    const container = tmp("nf-clean-trees-");
    const known = join(container, "orchard-known");
    git(cwd, ["worktree", "add", "-q", known]);
    const leftover = join(container, "orchard-gone.removing-x1");
    mkdirSync(leftover);
    for (const name of TRACKED.slice(0, 3)) writeFileSync(join(leftover, name), "copy");
    const pruned = join(container, "orchard-pruned");
    mkdirSync(pruned);
    writeFileSync(join(pruned, ".git"), `gitdir: ${join(cwd, ".git", "worktrees", "pruned")}\n`);
    const scratch = join(container, "screenshots");
    mkdirSync(scratch);
    writeFileSync(join(scratch, "a.png"), "pixels");
    const other = join(container, "other-repo");
    mkdirSync(other);
    git(other, ["init", "-q"]);

    const items = cleanJson(home, cwd).items.filter((item) => item.kind === CLEAN_KIND.WORKTREE);
    expect(items.map((item) => item.path).toSorted()).toEqual([leftover, pruned].toSorted());
    expect(items.every((item) => item.bytes === null)).toBe(true);

    const text = nf(home, cwd, ["clean", "--yes"]);
    expect(text).toContain("listed only");
    expect(existsSync(join(leftover, "README.md"))).toBe(true);
    expect(existsSync(join(pruned, ".git"))).toBe(true);
  });
});

describe("removeItem", () => {
  test("never deletes a file outside NF_HOME", () => {
    const home = tmp("nf-clean-guard-home-");
    const outside = join(tmp("nf-clean-guard-out-"), "keep.txt");
    writeFileSync(outside, "keep");
    const inside = join(home, "boards", "orchard-20260101T000000Z.html");
    mkdirSync(join(home, "boards"));
    writeFileSync(inside, "old");
    const removal = removeItem(home, {
      kind: CLEAN_KIND.BOARD,
      path: inside,
      bytes: 3,
      files: [inside, outside, home],
      dirs: [],
    });
    expect(existsSync(inside)).toBe(false);
    expect(existsSync(outside)).toBe(true);
    expect(removal.failed.toSorted()).toEqual([outside, home].toSorted());
    expect(removal.bytes).toBe(3);
  });

  test("never follows a junction out of NF_HOME", () => {
    const home = tmp("nf-clean-junction-home-");
    const outside = tmp("nf-clean-junction-out-");
    writeFileSync(join(outside, "precious.png"), "precious");
    const link = join(home, "artifacts", "orchard");
    mkdirSync(join(home, "artifacts"));
    symlinkSync(outside, link, "junction");
    const reached = join(link, "precious.png");
    const removal = removeItem(home, {
      kind: CLEAN_KIND.ATTACHMENTS,
      path: link,
      bytes: 8,
      files: [reached],
      dirs: [link],
    });
    expect(removal.failed).toEqual([reached]);
    expect(removal.bytes).toBe(0);
    expect(existsSync(join(outside, "precious.png"))).toBe(true);
  });
});
