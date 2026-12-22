import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { TaskStore } from "../src/index.ts";
import type { Attempt } from "../src/index.ts";
import { openStore } from "./helpers.ts";
import { run, thread } from "./t3-state.ts";

/** The shape of a store like a busy owner's: many projects, tasks with retries, evidence and usage. */
export interface BoardStoreSize {
  readonly projects: number;
  readonly tasks: number;
  readonly attemptsPerTask: number;
  readonly reportsPerAttempt: number;
  /** Screens per writing attempt, each attached in light and dark. */
  readonly screensPerAttempt: number;
  readonly usagePerAttempt: number;
  /** Every n-th task changes UI. */
  readonly uiEvery: number;
  /** Every n-th task still has a live attempt. */
  readonly liveEvery: number;
}

export const LARGE_BOARD: BoardStoreSize = {
  projects: 9,
  tasks: 300,
  attemptsPerTask: 4,
  reportsPerAttempt: 2,
  screensPerAttempt: 1,
  usagePerAttempt: 40,
  uiEvery: 4,
  liveEvery: 10,
};

export interface BoardStore {
  readonly home: string;
  readonly roots: readonly string[];
  readonly prefixes: readonly string[];
  readonly taskCount: number;
  readonly attemptCount: number;
}

const WORDS = [
  "amber",
  "birch",
  "cobalt",
  "delta",
  "ember",
  "fjord",
  "garnet",
  "harbor",
  "indigo",
  "juniper",
  "kestrel",
  "lagoon",
  "meadow",
  "nimbus",
  "orchid",
  "prairie",
  "quartz",
  "ridge",
  "sierra",
  "tundra",
  "umber",
  "violet",
  "willow",
  "xenon",
  "yarrow",
  "zephyr",
];

const word = (n: number): string => WORDS[n % WORDS.length] ?? "amber";
const phrase = (seed: number, length: number): string =>
  Array.from({ length }, (_, index) => word(seed * 7 + index * 3)).join(" ");

const GIT_ENV = {
  GIT_AUTHOR_NAME: "Fixture",
  GIT_AUTHOR_EMAIL: "fixture@example.test",
  GIT_COMMITTER_NAME: "Fixture",
  GIT_COMMITTER_EMAIL: "fixture@example.test",
};

function git(cwd: string, args: readonly string[]): string {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, ...GIT_ENV },
  });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
  return result.stdout.trim();
}

interface Repo {
  readonly root: string;
  readonly base: string;
  readonly head: string;
}

/** A checkout with a base commit and one that changes a screen and a module on `feat/screens`. */
function repository(root: string, index: number): Repo {
  mkdirSync(join(root, "src", "components"), { recursive: true });
  git(root, ["init", "-q", "-b", "main"]);
  git(root, ["remote", "add", "origin", `https://github.com/example/${word(index)}-app.git`]);
  writeFileSync(join(root, "README.md"), `# ${word(index)}\n`);
  git(root, ["add", "-A"]);
  git(root, ["commit", "-q", "-m", "base"]);
  const base = git(root, ["rev-parse", "HEAD"]);
  git(root, ["checkout", "-q", "-b", "feat/screens"]);
  writeFileSync(
    join(root, "src", "components", "panel.tsx"),
    Array.from({ length: 40 }, (_, line) => `export const row${line} = ${line};`).join("\n"),
  );
  writeFileSync(join(root, "src", "logic.ts"), "export const answer = 42;\n");
  git(root, ["add", "-A"]);
  git(root, ["commit", "-q", "-m", "screens"]);
  const head = git(root, ["rev-parse", "HEAD"]);
  git(root, ["checkout", "-q", "main"]);
  return { root, base, head };
}

const PNG = Buffer.from(
  "89504e470d0a1a0a0000000d4948445200000001000000010806000000" +
    "1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082",
  "hex",
);

function artifact(home: string, attemptKey: string, name: string) {
  const dir = join(home, "artifacts", attemptKey);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, name);
  writeFileSync(path, PNG);
  return { path, bytes: PNG.byteLength, sha256: createHash("sha256").update(PNG).digest("hex") };
}

const KINDS = ["implementation", "review", "implementation", "review"] as const;
const PROVIDERS = [
  ["codex", "gpt-x"],
  ["claudeAgent", "opus-x"],
  ["pi", "deepseek-x"],
  ["pi", "glm-x"],
] as const;

/**
 * Fill `home` with an invented store of `size`: projects over real git checkouts under `rootsDir`,
 * tasks with dependencies and acceptance, attempts with checks, commits, reports and screenshots,
 * audit events and usage events. With `t3`, live attempts get threads and runs there.
 */
export async function boardStore(
  home: string,
  rootsDir: string,
  options: { size?: BoardStoreSize; t3?: DatabaseSync; at?: string } = {},
): Promise<BoardStore> {
  const size = options.size ?? LARGE_BOARD;
  const atMs = Date.parse(options.at ?? "2026-12-01T12:00:00.000Z");
  const opened = await openStore(home);
  const repos = Array.from({ length: size.projects }, (_, index) => {
    const root = join(rootsDir, `${word(index)}-app`);
    mkdirSync(root, { recursive: true });
    return repository(root, index);
  });
  const prefixes = repos.map((_, index) => `${word(index).slice(0, 3).toUpperCase()}${index}`);
  mkdirSync(join(home, "projects"), { recursive: true });
  for (const prefix of prefixes) {
    writeFileSync(
      join(home, "projects", `${prefix}.yaml`),
      "ui:\n  review:\n    paths: ['src/components/**']\n    maxChangedLines: 20\n",
    );
  }
  let attemptCount = 0;
  const usage: unknown[][] = [];
  await opened.run(
    Effect.gen(function* () {
      const store = yield* TaskStore;
      const sql = yield* SqlClient.SqlClient;
      yield* store.transaction(
        Effect.gen(function* () {
          const projectIds: string[] = [];
          for (const [index, repo] of repos.entries()) {
            const { project } = yield* store.registerProject({
              name: `${word(index)}-app`,
              prefix: prefixes[index] ?? `P${index}`,
              rootPath: repo.root,
              remoteUrl: `https://github.com/example/${word(index)}-app.git`,
            });
            projectIds.push(project.id);
          }
          const keysByProject = new Map<string, string[]>();
          for (let n = 0; n < size.tasks; n++) {
            const projectIndex = n % size.projects;
            const projectId = projectIds[projectIndex] ?? "";
            const repo = repos[projectIndex] as Repo;
            const known = keysByProject.get(projectId) ?? [];
            const ui = n % size.uiEvery === 0;
            const task = yield* store.addTask(projectId, {
              title: `${phrase(n, 3)} ${n}`,
              goal: `Make the ${phrase(n + 1, 4)} flow observable for ${word(n + 5)} users.`,
              acceptance: Array.from({ length: 2 + (n % 3) }, (_, item) => phrase(n + item, 6)),
              dependsOn: known.length > 0 && n % 5 === 0 ? [known[known.length - 1] ?? ""] : [],
              profile: n % 2 === 0 ? "bounded" : null,
              strategy: n % 3 === 0 ? "cheap" : null,
              ui,
            });
            known.push(task.key);
            keysByProject.set(projectId, known);
            yield* store.checkItem(projectId, task.key, 1, "pass", `check ${n}`);
            if (n % 7 === 0) yield* store.intervene(projectId, task.key, `nudge ${phrase(n, 2)}`);
            const live = n % size.liveEvery === 0;
            const count = live ? size.attemptsPerTask - 1 : size.attemptsPerTask;
            let firstKey: string | null = null;
            for (let a = 0; a < count; a++) {
              const kind = KINDS[a % KINDS.length] ?? "implementation";
              const [provider, model] = PROVIDERS[(n + a) % PROVIDERS.length] ?? ["pi", "x"];
              const attempt: Attempt = yield* store.startAttempt(projectId, task.key, {
                kind,
                mechanism: "delegate_task",
                provider,
                model,
                profile: "bounded",
                reason: `route ${word(a)}`,
                override: true,
                ...(kind === "implementation" && firstKey !== null ? { repairOf: firstKey } : {}),
                ...(kind === "implementation" ? { baseCommit: repo.base } : {}),
              });
              firstKey ??= attempt.key;
              attemptCount++;
              const threadId = `thread-${task.key}-${a}`;
              yield* store.updateAttempt(projectId, attempt.key, {
                thread_id: threadId,
                thread_link: `t3-thread://v2/env/${threadId}`,
                executed_model: model,
                ...(kind === "implementation"
                  ? {
                      branch: "feat/screens",
                      addCommits: [repo.head],
                      addChecks: [
                        { command: "bun test", result: "pass", detail: `${100 + n} tests` },
                        { command: "bun run lint", result: a === 0 ? "fail" : "pass" },
                      ],
                    }
                  : {}),
              });
              for (let r = 0; r < size.reportsPerAttempt; r++) {
                yield* store.addReport(
                  projectId,
                  attempt.key,
                  r === size.reportsPerAttempt - 1 ? "result" : "checkpoint",
                  `RESULT: ${phrase(n + r, 12)}\n${phrase(n + a, 40)}\n`,
                );
              }
              if (kind === "implementation") {
                for (let s = 0; s < size.screensPerAttempt; s++) {
                  for (const theme of ["light", "dark"]) {
                    yield* store.addAttachment(projectId, attempt.key, {
                      kind: "screenshot",
                      theme,
                      name: `screen-${s}`,
                      ...artifact(home, attempt.key, `screen-${s}-${theme}.png`),
                    });
                  }
                }
              }
              const startedMs = atMs - (size.tasks - n) * 60 * 60 * 1000 - (count - a) * 600_000;
              yield* sql`UPDATE attempts SET started_at = ${new Date(startedMs).toISOString()}
                WHERE id = ${attempt.id}`;
              for (let u = 0; u < size.usagePerAttempt; u++) {
                const ts = new Date(startedMs + u * 30_000).toISOString();
                usage.push([
                  `usage-${attempt.id}-${u}`,
                  "t3",
                  `t3:turn:${attempt.id}:${u}`,
                  store.machine,
                  threadId,
                  `session-${attempt.id}`,
                  `run-${attempt.id}`,
                  `turn-${u}`,
                  provider,
                  model,
                  ts,
                  1_000 + ((n * 31 + u * 17) % 9_000),
                  200 + ((n * 13 + u * 7) % 2_000),
                  (n * 101 + u * 53) % 40_000,
                  u % 5 === 0 ? 500 : null,
                  u % 3 === 0 ? 120 : null,
                  "complete",
                  0,
                  provider === "pi" ? 0.0004 * (1 + (u % 4)) : null,
                  provider === "pi" ? "reported" : "unknown",
                  provider === "pi" ? "pi" : null,
                  null,
                  attempt.id,
                  "attempt",
                  ts,
                ]);
              }
              yield* store.finishAttempt(projectId, attempt.key, {
                status: kind === "review" && n % 6 === 0 ? "failed" : "succeeded",
                outcome: phrase(n + a, 8),
                ...(kind === "review" && n % 6 === 0
                  ? { failure_class: "rejected", failure_detail: phrase(n, 10) }
                  : {}),
                ...(kind === "review" && n % 6 !== 0 ? { verdict: "accept" } : {}),
                override: true,
                reason: "fixture",
              });
            }
            if (live) {
              const attempt = yield* store.startAttempt(projectId, task.key, {
                kind: "implementation",
                mechanism: "delegate_task",
                provider: "pi",
                model: "deepseek-x",
                reason: "live",
                override: true,
                baseCommit: repo.base,
              });
              attemptCount++;
              const threadId = `thread-${task.key}-live`;
              yield* store.updateAttempt(projectId, attempt.key, {
                status: "active",
                thread_id: threadId,
                branch: "feat/screens",
              });
              if (options.t3 !== undefined) {
                thread(options.t3, threadId);
                run(options.t3, {
                  id: `run-${threadId}`,
                  thread: threadId,
                  ordinal: 1,
                  status: "active",
                  requestedAt: new Date(atMs - 120_000).toISOString(),
                });
              }
            }
          }
        }),
      );
    }),
  );
  const columns = `id, source, source_key, machine_id, t3_thread_id, native_session_id, run_id,
    turn_id, provider, model, ts, input_tokens, output_tokens, cache_read_tokens,
    cache_write_tokens, reasoning_tokens, usage_status, is_subagent, cost_usd, cost_quality,
    price_source, price_date, attempt_id, bucket, created_at`;
  const BATCH = 400;
  await opened.sql("BEGIN");
  for (let start = 0; start < usage.length; start += BATCH) {
    const rows = usage.slice(start, start + BATCH);
    const placeholders = rows.map((row) => `(${row.map(() => "?").join(",")})`).join(",");
    await opened.sql(
      `INSERT INTO usage_events (${columns}) VALUES ${placeholders}`,
      ...rows.flat(),
    );
  }
  await opened.sql("COMMIT");
  await opened.close();
  return {
    home,
    roots: repos.map((repo) => repo.root),
    prefixes,
    taskCount: size.tasks,
    attemptCount,
  };
}
