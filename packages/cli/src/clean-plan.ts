import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync, rmdirSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { backupsDir, outdatedBackups, pathKey, removeFile } from "@nf/core";

export const CLEAN_KIND = {
  ATTACHMENTS: "attachments",
  BACKUP: "backup",
  BOARD: "board",
  WORKTREE: "worktree",
} as const;
export type CleanKind = (typeof CLEAN_KIND)[keyof typeof CLEAN_KIND];

export interface CleanItem {
  readonly kind: CleanKind;
  readonly path: string;
  /** Space the item frees; null for a worktree folder, which is only listed. */
  readonly bytes: number | null;
  readonly files: readonly string[];
  readonly dirs: readonly string[];
  readonly project?: string;
  readonly projectId?: string;
  readonly task?: string;
  readonly closed_at?: string;
  readonly records?: number;
}

export const insideHome = (home: string, file: string): boolean => {
  const path = relative(resolve(home), resolve(file));
  return path !== "" && !path.startsWith("..") && !isAbsolute(path);
};

const listDir = (dir: string): string[] => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};

const sizeOf = (file: string): number => {
  try {
    return lstatSync(file).size;
  } catch {
    return 0;
  }
};

const isDirectory = (path: string): boolean => {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
};

export interface Tree {
  readonly files: string[];
  readonly dirs: string[];
  bytes: number;
}

/** Every file under `dir`, deepest directories first; a symbolic link is a file and is never followed. */
export const walk = (dir: string): Tree => {
  const tree: Tree = { files: [], dirs: [], bytes: 0 };
  const visit = (current: string) => {
    for (const name of listDir(current)) {
      const path = join(current, name);
      if (isDirectory(path)) visit(path);
      else {
        tree.files.push(path);
        tree.bytes += sizeOf(path);
      }
    }
    tree.dirs.push(current);
  };
  if (isDirectory(dir)) visit(dir);
  return tree;
};

const COMPANIONS = ["", "-shm", "-wal"] as const;

/** Backups past the newest `keep`, each `.db` with the `-shm` and `-wal` files beside it. */
export const backupItems = (home: string, keep: number): CleanItem[] => {
  const dir = backupsDir(home);
  const names = listDir(dir);
  const present = new Set(names);
  return outdatedBackups(names, keep).map((name) => {
    const files = COMPANIONS.map((suffix) => `${name}${suffix}`)
      .filter((file) => present.has(file))
      .map((file) => join(dir, file));
    return {
      kind: CLEAN_KIND.BACKUP,
      path: join(dir, name),
      bytes: files.reduce((sum, file) => sum + sizeOf(file), 0),
      files,
      dirs: [],
    };
  });
};

/** `nf board` names a snapshot `<project>-<UTC stamp>.html` or `.json`. */
const BOARD_NAME = /^(.+)-(\d{8}T\d{6}Z)\.(?:html|json)$/;

/** Snapshots past the newest `keep` of each project. */
export const boardItems = (home: string, keep: number): CleanItem[] => {
  const dir = join(home, "boards");
  const byProject = new Map<string, { name: string; stamp: string }[]>();
  for (const name of listDir(dir)) {
    const match = BOARD_NAME.exec(name);
    if (match === null || isDirectory(join(dir, name))) continue;
    const project = match[1] ?? "";
    const list = byProject.get(project) ?? [];
    list.push({ name, stamp: match[2] ?? "" });
    byProject.set(project, list);
  }
  const items: CleanItem[] = [];
  for (const [project, list] of [...byProject].toSorted(([a], [b]) => a.localeCompare(b))) {
    const newestFirst = list.toSorted((a, b) =>
      a.stamp === b.stamp ? b.name.localeCompare(a.name) : b.stamp.localeCompare(a.stamp),
    );
    for (const { name } of newestFirst.slice(keep)) {
      const path = join(dir, name);
      items.push({
        kind: CLEAN_KIND.BOARD,
        path,
        bytes: sizeOf(path),
        files: [path],
        dirs: [],
        project,
      });
    }
  }
  return items;
};

const git = (cwd: string, args: readonly string[]): string | null => {
  try {
    return execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
    });
  } catch {
    return null;
  }
};

const under = (parent: string, path: string): boolean =>
  pathKey(path).startsWith(`${pathKey(parent)}/`);

const linkedGitDir = (folder: string, dotGit: string): string | null => {
  try {
    const match = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, "utf8"));
    return match?.[1] === undefined ? null : resolve(folder, match[1].trim());
  } catch {
    return null;
  }
};

/**
 * A folder without `.git` that still holds a quarter of the repository's top-level entries, and at
 * least three: an interrupted removal deletes them in order and leaves the rest.
 */
const looksLikeCheckout = (folder: string, tracked: readonly string[]): boolean => {
  if (tracked.length === 0) return false;
  const present = new Set(listDir(folder));
  const shared = tracked.filter((name) => present.has(name)).length;
  return shared >= Math.max(Math.min(3, tracked.length), Math.ceil(tracked.length / 4));
};

const belongsTo = (common: string, tracked: readonly string[], folder: string): boolean => {
  const dotGit = join(folder, ".git");
  if (!existsSync(dotGit)) return looksLikeCheckout(folder, tracked);
  if (isDirectory(dotGit)) return false;
  const target = linkedGitDir(folder, dotGit);
  return target !== null && under(common, target);
};

/**
 * Folders next to this repository's worktrees, and those its attempts recorded, that `git worktree
 * list` no longer names: their `.git` still points into this repository, or, with `.git` gone, they
 * still look like a checkout of it.
 */
export const strayWorktrees = (root: string, recorded: readonly string[]): string[] => {
  const listed = git(root, ["worktree", "list", "--porcelain"]);
  const common = git(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"])?.trim();
  if (listed === null || common === undefined || common.length === 0) return [];
  const tracked = (git(root, ["ls-tree", "--name-only", "HEAD"]) ?? "")
    .split("\n")
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
  const known = listed
    .split("\n")
    .filter((line) => line.startsWith("worktree "))
    .map((line) => line.slice("worktree ".length).trim());
  const knownKeys = new Set(known.map(pathKey));
  const rootParent = pathKey(dirname(root));
  const parents = new Map<string, string>();
  for (const path of [...known.slice(1), ...recorded]) {
    const parent = dirname(resolve(path));
    if (pathKey(parent) !== rootParent) parents.set(pathKey(parent), parent);
  }
  const stray = new Map<string, string>();
  const consider = (folder: string) => {
    const key = pathKey(folder);
    if (knownKeys.has(key) || stray.has(key) || !isDirectory(folder)) return;
    if (belongsTo(common, tracked, folder)) stray.set(key, folder);
  };
  for (const parent of parents.values()) {
    for (const name of listDir(parent)) consider(join(parent, name));
  }
  for (const path of recorded) consider(resolve(path));
  return [...stray.values()].toSorted((a, b) => a.localeCompare(b));
};

const removeEmptyDir = (dir: string): boolean => {
  try {
    rmdirSync(dir);
    return true;
  } catch {
    return false;
  }
};

export interface Removal {
  readonly bytes: number;
  readonly failed: readonly string[];
}

/** Delete the item's files and then its emptied directories; nothing outside `home` is touched. */
export const removeItem = (home: string, item: CleanItem): Removal => {
  let bytes = 0;
  const failed: string[] = [];
  for (const file of item.files) {
    if (!insideHome(home, file)) {
      failed.push(file);
      continue;
    }
    const size = sizeOf(file);
    try {
      removeFile(file);
      bytes += size;
    } catch {
      failed.push(file);
    }
  }
  for (const dir of item.dirs) {
    if (insideHome(home, dir)) removeEmptyDir(dir);
  }
  return { bytes, failed };
};
