import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { renameSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import * as Effect from "effect/Effect";
import {
  boardCache,
  boardData,
  locationCache,
  selectBoardRecords,
  storeGeneration,
} from "../src/index.ts";
import type { BoardCache, PriceFile, PullRequestSource } from "../src/index.ts";
import { boardStore } from "./board-store.ts";
import type { BoardStoreSize } from "./board-store.ts";
import { cleanupAll, litellmRates, openStore, pricesOf, tempDir } from "./helpers.ts";
import type { OpenStore } from "./helpers.ts";
import { t3State } from "./t3-state.ts";

setDefaultTimeout(120_000);
afterEach(cleanupAll);

const AT = "2026-12-01T12:00:00.000Z";

const SMALL: BoardStoreSize = {
  projects: 2,
  tasks: 12,
  attemptsPerTask: 4,
  reportsPerAttempt: 1,
  screensPerAttempt: 1,
  usagePerAttempt: 3,
  uiEvery: 3,
  liveEvery: 4,
};

const NO_FACTS: PullRequestSource = {
  byHref: () => Effect.succeed(null),
  byHead: () => Effect.succeed(null),
};

interface Board {
  readonly home: string;
  readonly roots: readonly string[];
  readonly opened: OpenStore;
  /** The page data as `nf serve` answers it, from a fresh derivation or through `cache`. */
  readonly build: (options?: {
    cache?: BoardCache;
    at?: string;
    prices?: PriceFile;
  }) => Promise<string>;
}

async function withBoard(
  size: BoardStoreSize,
  body: (board: Board) => Promise<void>,
): Promise<void> {
  const home = tempDir("nf-home-");
  const t3 = t3State();
  const made = await boardStore(home, tempDir("nf-roots-"), { size, t3: t3.db, at: AT });
  t3.db.close();
  const opened = await openStore(home);
  const locations = locationCache({ pullRequests: () => NO_FACTS });
  const build: Board["build"] = async (options = {}) =>
    JSON.stringify(
      await opened.run(
        boardData({
          projectId: null,
          at: options.at ?? AT,
          home,
          t3State: t3.file,
          artifactBase: "/artifacts",
          prices: options.prices,
          readPullRequest: locations.readPullRequest,
          gitProbe: locations.gitProbe,
          cache: options.cache,
        }),
      ),
    );
  try {
    await body({ home, roots: made.roots, opened, build });
  } finally {
    await opened.close();
  }
}

describe("board cache", () => {
  test("one project's board records match the store's per-task reads", async () => {
    await withBoard(SMALL, async ({ opened }) => {
      const { store } = opened;
      for (const project of await store.listProjects()) {
        const records = await opened.run(selectBoardRecords(project.id));
        const tasks = await store.listTasks({ projectId: project.id });
        expect(records.tasks).toEqual(tasks);
        expect([...records.readyKeys].toSorted()).toEqual(
          (await store.readyTasks(project.id)).map((task) => task.key).toSorted(),
        );
        for (const task of tasks) {
          const attempts = await store.listAttempts(project.id, task.key);
          expect(records.attempts.get(task.id) ?? []).toEqual(attempts);
          for (const attempt of attempts) {
            expect(records.attachments.get(attempt.id) ?? []).toEqual(
              await store.listAttachments(project.id, attempt.key),
            );
          }
          expect(records.uiEvents.get(task.id) ?? []).toEqual(
            task.ui ? await store.listEvents(project.id, task.key) : [],
          );
        }
      }
    });
  });

  test("a cached build answers byte for byte what a fresh build does as the store changes", async () => {
    await withBoard(SMALL, async ({ home, opened, build }) => {
      const cache = boardCache();
      const fresh = await build();
      expect(await build({ cache })).toBe(fresh);
      expect(await build({ cache })).toBe(fresh);

      const [project] = await opened.store.listProjects();
      await opened.store.addTask(project?.id ?? "", {
        title: "Written through the server's own connection",
        goal: "g",
        acceptance: ["a"],
      });
      const afterOwnWrite = await build({ cache });
      expect(afterOwnWrite).toContain("Written through the server's own connection");
      expect(afterOwnWrite).toBe(await build());

      const other = new DatabaseSync(join(home, "nf.db"));
      other.prepare("UPDATE tasks SET title = 'Renamed by another process' WHERE seq = 1").run();
      other
        .prepare(
          "UPDATE usage_events SET cost_usd = 7.5, cost_quality = 'reported' WHERE rowid = 1",
        )
        .run();
      other.close();
      const afterOtherWrite = await build({ cache });
      expect(afterOtherWrite).toContain("Renamed by another process");
      expect(afterOtherWrite).toBe(await build());
    });
  });

  test("telemetry follows the prices and, without usage, the build time", async () => {
    await withBoard(SMALL, async ({ build }) => {
      const cache = boardCache();
      const cheap = pricesOf(() => litellmRates(0.000001, 0.000002));
      const dear = pricesOf(() => ({ ...litellmRates(0.00001, 0.00002), cache_read: 0.000001 }));
      expect(await build({ cache, prices: cheap })).toBe(await build({ prices: cheap }));
      const repriced = await build({ cache, prices: dear });
      expect(repriced).toBe(await build({ prices: dear }));
      expect(repriced).not.toBe(await build({ prices: cheap }));
    });
    await withBoard({ ...SMALL, usagePerAttempt: 0 }, async ({ build }) => {
      const cache = boardCache();
      const later = "2026-12-02T08:00:00.000Z";
      expect(await build({ cache })).toBe(await build());
      const moved = await build({ cache, at: later });
      expect(moved).toBe(await build({ at: later }));
      expect(JSON.parse(moved).telemetry.strategy.range).toEqual({ from: later, to: later });
    });
  });

  test("git answers about a UI change are kept between builds", async () => {
    await withBoard({ ...SMALL, projects: 1 }, async ({ roots, build }) => {
      const cache = boardCache();
      const first = await build({ cache });
      const sized = JSON.parse(first).tasks.filter((task: { uiChange?: string }) => task.uiChange);
      expect(sized.length).toBeGreaterThan(0);
      const root = roots[0] ?? "";
      renameSync(join(root, ".git"), join(root, ".git-away"));
      try {
        expect(await build({ cache })).toBe(first);
      } finally {
        renameSync(join(root, ".git-away"), join(root, ".git"));
      }
    });
  });

  test("the store generation moves with every write, from any connection", async () => {
    await withBoard({ ...SMALL, projects: 1, tasks: 2 }, async ({ home, opened }) => {
      const generation = () => opened.run(storeGeneration());
      const start = await generation();
      expect(start).not.toBeNull();
      expect(await generation()).toBe(start);
      const [project] = await opened.store.listProjects();
      await opened.store.addTask(project?.id ?? "", { title: "t", goal: "g", acceptance: ["a"] });
      const afterOwn = await generation();
      expect(afterOwn).not.toBe(start);
      const other = new DatabaseSync(join(home, "nf.db"));
      other.prepare("UPDATE tasks SET title = 'x' WHERE seq = 1").run();
      other.close();
      expect(await generation()).not.toBe(afterOwn);
    });
  });
});
