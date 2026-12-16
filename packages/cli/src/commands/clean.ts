import { existsSync } from "node:fs";
import * as Effect from "effect/Effect";
import { ACTOR_ROLE, FINAL_ATTEMPT_STATUSES, TASK_STATUS, artifactDirectory } from "@nf/core";
import type { Project, Task, TaskStore } from "@nf/core";
import { UsageError, parse } from "../args.ts";
import {
  CLEAN_KIND,
  backupItems,
  boardItems,
  insideHome,
  reallyInside,
  removeItem,
  strayWorktrees,
  walk,
} from "../clean-plan.ts";
import type { CleanItem, Removal } from "../clean-plan.ts";
import { COMMAND_SPECS } from "../command-specs.ts";
import { Cli } from "../context.ts";

const DEFAULTS = { olderThan: 30, keepBackups: 5, keepBoards: 10 } as const;

const DAY_MS = 24 * 60 * 60 * 1000;

const CLOSED: ReadonlySet<string> = new Set([TASK_STATUS.DONE, TASK_STATUS.CANCELLED]);

const FINISHED: ReadonlySet<string> = new Set(FINAL_ATTEMPT_STATUSES);

type Store = TaskStore["Service"];

/** The task's last change: its newest event of any kind, attempts and attachments included. */
const lastChange = Effect.fnUntraced(function* (store: Store, project: Project, task: Task) {
  const events = yield* store.listEvents(project.id, task.key);
  return Math.max(
    Date.parse(task.updated_at),
    ...events.map((event) => Date.parse(event.created_at)),
  );
});

const recordsUnder = Effect.fnUntraced(function* (
  store: Store,
  project: Project,
  task: Task,
  dir: string,
) {
  const attempts = yield* store.listAttempts(project.id, task.key);
  const found: { attempt: string; id: string; path: string }[] = [];
  for (const attempt of attempts) {
    for (const attachment of yield* store.listAttachments(project.id, attempt.key)) {
      if (insideHome(dir, attachment.path)) {
        found.push({ attempt: attempt.key, id: attachment.id, path: attachment.path });
      }
    }
  }
  return found;
});

const attachmentItems = Effect.fnUntraced(function* (
  store: Store,
  home: string,
  projects: readonly Project[],
  cutoff: number,
) {
  const items: CleanItem[] = [];
  for (const project of projects) {
    for (const task of yield* store.listTasks({ projectId: project.id })) {
      if (!CLOSED.has(task.status)) continue;
      const dir = artifactDirectory(home, project.name, task.key, "");
      if (!existsSync(dir) || !reallyInside(home, dir)) continue;
      const closed = yield* lastChange(store, project, task);
      if (!(closed < cutoff)) continue;
      const attempts = yield* store.listAttempts(project.id, task.key);
      if (attempts.some((attempt) => !FINISHED.has(attempt.status))) continue;
      const tree = walk(dir);
      items.push({
        kind: CLEAN_KIND.ATTACHMENTS,
        path: dir,
        bytes: tree.bytes,
        files: tree.files,
        dirs: tree.dirs,
        project: project.name,
        projectId: project.id,
        task: task.key,
        closed_at: new Date(closed).toISOString(),
        records: (yield* recordsUnder(store, project, task, dir)).length,
      });
    }
  }
  return items;
});

const worktreeItems = Effect.fnUntraced(function* (store: Store, projects: readonly Project[]) {
  const items: CleanItem[] = [];
  const seen = new Set<string>();
  for (const project of projects) {
    if (seen.has(project.root_path) || !existsSync(project.root_path)) continue;
    seen.add(project.root_path);
    const recorded: string[] = [];
    for (const task of yield* store.listTasks({ projectId: project.id })) {
      for (const attempt of yield* store.listAttempts(project.id, task.key)) {
        if (attempt.worktree !== null) recorded.push(attempt.worktree);
      }
    }
    for (const path of strayWorktrees(project.root_path, recorded)) {
      items.push({
        kind: CLEAN_KIND.WORKTREE,
        path,
        bytes: null,
        files: [],
        dirs: [],
        project: project.name,
      });
    }
  }
  return items;
});

/** Remove the attachment rows whose files are gone, so the board no longer links them. */
const detachRemoved = Effect.fnUntraced(function* (
  store: Store,
  projects: readonly Project[],
  item: CleanItem,
) {
  const project = projects.find((candidate) => candidate.id === item.projectId);
  if (project === undefined || item.task === undefined) return 0;
  const task = yield* store.getTask(project.id, item.task);
  let detached = 0;
  for (const record of yield* recordsUnder(store, project, task, item.path)) {
    if (existsSync(record.path)) continue;
    yield* store.removeAttachments(project.id, record.attempt, record.id, ACTOR_ROLE.SYSTEM);
    detached += 1;
  }
  return detached;
});

const UNITS = ["B", "KB", "MB", "GB", "TB"] as const;

export const sizeText = (bytes: number): string => {
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return unit === 0 ? `${String(value)} B` : `${value.toFixed(1)} ${UNITS[unit] ?? ""}`;
};

const itemLine = (item: CleanItem): string => {
  const size = item.bytes === null ? "-" : sizeText(item.bytes);
  const detail =
    item.kind === CLEAN_KIND.ATTACHMENTS
      ? `${item.task ?? ""} closed ${item.closed_at?.slice(0, 10) ?? ""}  ${item.path}`
      : item.kind === CLEAN_KIND.WORKTREE
        ? `${item.path}  (git no longer knows it; listed, never deleted)`
        : item.files.length > 1
          ? `${item.path} (+${String(item.files.length - 1)} files)`
          : item.path;
  return `${item.kind.padEnd(12)}${size.padStart(10)}  ${detail}`;
};

const itemJson = (item: CleanItem) => ({
  kind: item.kind,
  path: item.path,
  bytes: item.bytes,
  files: item.files.length,
  ...(item.project === undefined ? {} : { project: item.project }),
  ...(item.task === undefined ? {} : { task: item.task }),
  ...(item.closed_at === undefined ? {} : { closed_at: item.closed_at }),
  ...(item.records === undefined ? {} : { records: item.records }),
});

const count = (value: number, noun: string): string =>
  `${String(value)} ${noun}${value === 1 ? "" : "s"}`;

const positive = Effect.fnUntraced(function* (
  value: number | undefined,
  fallback: number,
  flag: string,
  min: number,
) {
  if (value === undefined) return fallback;
  if (value < min) return yield* new UsageError({ message: `--${flag} must be at least ${min}` });
  return value;
});

export const clean = Effect.fn("cli.clean")(function* (argv: string[]) {
  const cli = yield* Cli;
  const a = yield* parse(argv, COMMAND_SPECS.clean, 0);
  const olderThan = yield* positive(
    yield* a.int("older-than"),
    DEFAULTS.olderThan,
    "older-than",
    0,
  );
  const keepBackups = yield* positive(
    yield* a.int("keep-backups"),
    DEFAULTS.keepBackups,
    "keep-backups",
    1,
  );
  const keepBoards = yield* positive(
    yield* a.int("keep-boards"),
    DEFAULTS.keepBoards,
    "keep-boards",
    0,
  );
  const apply = a.bool("yes");
  const store = yield* cli.store;
  const projects = yield* store.listProjects();
  const cutoff = Date.now() - olderThan * DAY_MS;
  const items: CleanItem[] = [
    ...(yield* attachmentItems(store, cli.home, projects, cutoff)),
    ...backupItems(cli.home, keepBackups),
    ...boardItems(cli.home, keepBoards),
    ...(yield* worktreeItems(store, projects)),
  ];
  const deletable = items.filter((item) => item.kind !== CLEAN_KIND.WORKTREE);
  const total = deletable.reduce((sum, item) => sum + (item.bytes ?? 0), 0);
  const worktrees = items.length - deletable.length;
  const options = {
    older_than_days: olderThan,
    keep_backups: keepBackups,
    keep_boards: keepBoards,
  };

  if (!apply) {
    return yield* cli.emit(
      { dry_run: true, ...options, items: items.map(itemJson), total_bytes: total },
      () => {
        if (items.length === 0) return "nothing to clean";
        const summary =
          deletable.length === 0
            ? "nothing to delete"
            : `would free ${sizeText(total)} in ${count(deletable.length, "item")}; nf clean --yes deletes them`;
        return [
          ...items.map(itemLine),
          "",
          summary,
          ...(worktrees === 0
            ? []
            : [`${count(worktrees, "worktree folder")} listed only; nf clean never deletes them`]),
        ].join("\n");
      },
    );
  }

  let detached = 0;
  const removed: { item: CleanItem; removal: Removal }[] = [];
  for (const item of deletable) {
    const removal = removeItem(cli.home, item);
    removed.push({ item, removal });
    if (item.kind === CLEAN_KIND.ATTACHMENTS) {
      detached += yield* detachRemoved(store, projects, item);
    }
  }
  const freed = removed.reduce((sum, { removal }) => sum + removal.bytes, 0);
  const failed = removed.flatMap(({ removal }) => removal.failed);
  const deleted = removed.filter(({ removal }) => removal.failed.length === 0);
  const listedOnly = items.filter((item) => item.kind === CLEAN_KIND.WORKTREE);
  return yield* cli.emit(
    {
      dry_run: false,
      ...options,
      items: [
        ...removed.map(({ item, removal }) => ({
          ...itemJson(item),
          freed_bytes: removal.bytes,
          failed: removal.failed,
        })),
        ...listedOnly.map(itemJson),
      ],
      freed_bytes: freed,
      detached_attachments: detached,
      failed,
    },
    () => {
      if (items.length === 0) return "nothing to clean";
      return [
        ...removed.map(({ item, removal }) => itemLine({ ...item, bytes: removal.bytes })),
        ...listedOnly.map(itemLine),
        "",
        `deleted ${count(deleted.length, "item")}, freed ${sizeText(freed)}; ${count(detached, "attachment")} detached from the store`,
        ...failed.map((file) => `could not delete ${file}`),
        ...(worktrees === 0
          ? []
          : [`${count(worktrees, "worktree folder")} listed only; nf clean never deletes them`]),
      ].join("\n");
    },
  );
});
