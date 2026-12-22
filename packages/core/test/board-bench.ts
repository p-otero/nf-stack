// How long `nf serve` takes to build `/api/board` on an invented store the size of a busy owner's.
// Run with Node, never against a real NF_HOME: node packages/core/test/board-bench.ts [rounds]
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { DatabaseSync, StatementSync } from "node:sqlite";
import * as Effect from "effect/Effect";
import { boardCache, boardData, locationCache } from "../src/index.ts";
import type { BoardDataOptions } from "../src/index.ts";
import { LARGE_BOARD, boardStore } from "./board-store.ts";
import { openStore } from "./helpers.ts";
import { t3State } from "./t3-state.ts";

const AT = "2026-12-01T12:00:00.000Z";
const rounds = Number(process.argv[2] ?? 5);

let statements = 0;
for (const method of ["all", "get", "run", "iterate"] as const) {
  const original = StatementSync.prototype[method] as (...args: unknown[]) => unknown;
  Object.defineProperty(StatementSync.prototype, method, {
    value(this: StatementSync, ...args: unknown[]) {
      statements += 1;
      return original.apply(this, args);
    },
  });
}

const median = (values: readonly number[]): number =>
  values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)] ?? Number.NaN;

const dir = mkdtempSync(join(tmpdir(), "nf-board-bench-"));
try {
  const home = join(dir, "home");
  const t3 = t3State(dir);
  let started = performance.now();
  const made = await boardStore(home, dir, { size: LARGE_BOARD, t3: t3.db, at: AT });
  t3.db.close();
  console.log(
    `store: ${made.taskCount} tasks, ${made.attemptCount} attempts over ${made.prefixes.length} projects in ${Math.round(performance.now() - started)} ms`,
  );

  const opened = await openStore(home);
  const locations = locationCache({
    pullRequests: () => ({
      byHref: () => Effect.succeed(null),
      byHead: () => Effect.succeed(null),
    }),
  });
  const cache = boardCache();
  const options: BoardDataOptions = {
    projectId: null,
    at: AT,
    home,
    t3State: t3.file,
    artifactBase: "/artifacts",
    readPullRequest: locations.readPullRequest,
    gitProbe: locations.gitProbe,
    cache,
  };
  const delay = monitorEventLoopDelay({ resolution: 5 });
  const build = async () => {
    statements = 0;
    delay.reset();
    delay.enable();
    const start = performance.now();
    const data = await opened.run(boardData(options));
    const ms = performance.now() - start;
    delay.disable();
    const json = JSON.stringify(data);
    createHash("sha256").update(json).digest("hex");
    return { ms, statements, stallMs: delay.max / 1e6, bytes: json.length };
  };
  const report = (label: string, runs: readonly Awaited<ReturnType<typeof build>>[]) =>
    console.log(
      `${label}: median ${Math.round(median(runs.map((run) => run.ms)))} ms, ` +
        `max ${Math.round(Math.max(...runs.map((run) => run.ms)))} ms, ` +
        `${median(runs.map((run) => run.statements))} statements, ` +
        `longest event-loop stall ${Math.round(Math.max(...runs.map((run) => run.stallMs)))} ms, ` +
        `${runs[0]?.bytes ?? 0} bytes`,
    );

  started = performance.now();
  report("cold", [await build()]);
  const warm = [];
  for (let round = 0; round < rounds; round++) warm.push(await build());
  report("warm, store unchanged", warm);
  const writer = new DatabaseSync(join(home, "nf.db"));
  const changed = [];
  for (let round = 0; round < rounds; round++) {
    writer.prepare("UPDATE tasks SET title = title || '.' WHERE seq = 1").run();
    changed.push(await build());
  }
  writer.close();
  report("warm, store changed before each build", changed);
  await opened.close();
} finally {
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
