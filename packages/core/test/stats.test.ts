import { afterEach, describe, expect, test } from "bun:test";
import { blockRoute, listRouteBlocks, taskUsage, ulid, usageStats } from "../src/index.ts";
import type { RouteBlock } from "../src/index.ts";
import { addTask, cleanupAll, fixture, startImpl } from "./helpers.ts";
import type { Fixture } from "./helpers.ts";

afterEach(cleanupAll);

async function event(
  f: Fixture,
  input: { key: string; attemptId: string; model: string; ts: string },
): Promise<void> {
  await f.sql(
    `INSERT INTO usage_events (id, source, source_key, machine_id, t3_thread_id, provider, model,
       ts, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, reasoning_tokens,
       usage_status, is_subagent, cost_usd, cost_quality, price_source, price_date, attempt_id,
       bucket, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    `ev-${input.key}`,
    "t3",
    `t3:turn:${input.key}`,
    f.store.machine,
    "thread-a",
    "pi",
    input.model,
    input.ts,
    10,
    5,
    null,
    null,
    null,
    "complete",
    0,
    0.01,
    "estimated",
    "litellm",
    null,
    input.attemptId,
    "attempt",
    input.ts,
  );
}

async function spawn(
  f: Fixture,
  input: { key: string; attemptId: string | null; model: string | null; ts: string },
): Promise<void> {
  await f.sql(
    `INSERT INTO subagent_spawns (id, source_key, parent_t3_thread_id, provider, model, kind,
       started_at, attempt_id, created_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    `sp-${input.key}`,
    `t3:subagent:${input.key}`,
    "thread-a",
    "pi",
    input.model,
    "native",
    input.ts,
    input.attemptId,
    input.ts,
  );
}

function routeBlock(period: {
  provider: string;
  model: string;
  from: string;
  to: string | null;
}): RouteBlock {
  return {
    provider_instance_id: period.provider,
    model: period.model,
    reason: "quota",
    source: "manual",
    attempt: null,
    reset_at: null,
    ends_at: period.to,
    probe_after: null,
    evidence: null,
    blocked_at: period.from,
  };
}

function block(
  f: Fixture,
  input: { provider: string; model: string; from: string; to: string | null },
) {
  return f.run(
    blockRoute({
      id: ulid(),
      machine: f.store.machine,
      block: routeBlock(input),
      attemptId: null,
      at: input.from,
    }),
  );
}

/** A task whose attempts and acceptance sit at fixed instants, for a deterministic wall time. */
async function fixedTask(f: Fixture) {
  const task = await addTask(f);
  const first = await startImpl(f, task.key, {
    kind: "research",
    provider: "pi",
    model: "zai/glm-5.3",
  });
  const second = await startImpl(f, task.key, {
    kind: "research",
    provider: "pi",
    model: "opencode-go/deepseek-v4.1-flash",
  });
  await f.sql(
    `UPDATE attempts SET started_at = ?, ended_at = ? WHERE key = ?`,
    "2026-03-01T10:00:00.000Z",
    "2026-03-01T10:30:00.000Z",
    first.key,
  );
  await event(f, {
    key: "first",
    attemptId: first.id,
    model: "zai/glm-5.3",
    ts: "2026-03-01T10:05:00.000Z",
  });
  await f.sql(
    `UPDATE attempts SET started_at = ?, ended_at = ?, fallbacks = ? WHERE key = ?`,
    "2026-03-01T10:40:00.000Z",
    "2026-03-01T11:10:00.000Z",
    JSON.stringify([
      { agent: { provider: "pi", model: "openai-codex/gpt-6.1-terra" }, reason: "quota" },
    ]),
    second.key,
  );
  await event(f, {
    key: "second",
    attemptId: second.id,
    model: "opencode-go/deepseek-v4.1-flash",
    ts: "2026-03-01T10:45:00.000Z",
  });
  await f.sql(
    `INSERT INTO task_events (id, machine_id, task_id, attempt_id, kind, actor_role, from_status,
       to_status, note, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
    "ev-accept",
    f.store.machine,
    task.id,
    second.id,
    "accept",
    "coordinator",
    "review",
    "done",
    null,
    "2026-03-01T11:20:00.000Z",
  );
  await f.sql(`UPDATE tasks SET status = 'done' WHERE id = ?`, task.id);
  return task;
}

describe("stats by model", () => {
  test("one row per model joins route-prefixed spawns with bare token rows", async () => {
    const f = await fixture();
    const task = await addTask(f);
    const attempt = await startImpl(f, task.key, { kind: "research" });
    await event(f, {
      key: "bare-a",
      attemptId: attempt.id,
      model: "deepseek-v4.1-flash",
      ts: "2026-03-01T10:00:00.000Z",
    });
    await event(f, {
      key: "bare-b",
      attemptId: attempt.id,
      model: "deepseek-v4.1-flash",
      ts: "2026-03-01T10:01:00.000Z",
    });
    await spawn(f, {
      key: "route",
      attemptId: attempt.id,
      model: "pi/opencode-go/deepseek-v4.1-flash",
      ts: "2026-03-01T10:02:00.000Z",
    });
    await spawn(f, {
      key: "provider",
      attemptId: attempt.id,
      model: "opencode-go/deepseek-v4.1-flash",
      ts: "2026-03-01T10:03:00.000Z",
    });
    await spawn(f, {
      key: "single",
      attemptId: attempt.id,
      model: "zai/glm-5.3",
      ts: "2026-03-01T10:04:00.000Z",
    });

    const stats = await f.run(usageStats({ by: "model", projectId: f.projectId }));
    const rows = new Map(stats.rows.map((row) => [row.key, row]));
    expect(rows.get("deepseek-v4.1-flash")).toMatchObject({ events: 2, spawns: 2 });
    expect(rows.get("zai/glm-5.3")).toMatchObject({ events: 0, spawns: 1 });
    expect(rows.has("pi/opencode-go/deepseek-v4.1-flash")).toBe(false);
    expect(rows.has("opencode-go/deepseek-v4.1-flash")).toBe(false);
    expect(stats.spawns).toBe(3);
    expect(stats.totals.events).toBe(2);
  });
});

describe("stats by task wall time", () => {
  test("wall time and the part spent on blocked routes, in the json and the task view", async () => {
    const f = await fixture();
    const task = await fixedTask(f);
    await block(f, {
      provider: "pi",
      model: "zai/glm-5.3",
      from: "2026-03-01T10:10:00.000Z",
      to: "2026-03-01T10:20:00.000Z",
    });
    await block(f, {
      provider: "pi",
      model: "deepseek-v4.1-flash",
      from: "2026-03-01T10:15:00.000Z",
      to: "2026-03-01T10:25:00.000Z",
    });
    await block(f, {
      provider: "pi",
      model: "gpt-6.1-terra",
      from: "2026-03-01T10:50:00.000Z",
      to: "2026-03-01T11:00:00.000Z",
    });
    await block(f, {
      provider: "pi",
      model: "opencode-go/deepseek-v4.1-flash",
      from: "2026-03-01T11:15:00.000Z",
      to: null,
    });
    await block(f, {
      provider: "codex",
      model: "gpt-6.1-terra",
      from: "2026-03-01T10:00:00.000Z",
      to: "2026-03-01T11:20:00.000Z",
    });
    await block(f, {
      provider: "pi",
      model: "zai/glm-5.3",
      from: "2026-03-01T12:00:00.000Z",
      to: "2026-03-01T13:00:00.000Z",
    });
    expect((await f.run(listRouteBlocks())).length).toBe(6);

    const stats = await f.run(usageStats({ by: "task", projectId: f.projectId }));
    expect(stats.rows.map((row) => row.key)).toEqual(["T-001"]);
    expect(stats.rows[0]).toMatchObject({
      wall_ms: 4_800_000,
      blocked_on_route_ms: 1_800_000,
      wall_ms_excluding_blocks: 3_000_000,
    });

    const usage = await f.run(taskUsage(f.projectId, task.key));
    expect(usage).toMatchObject({
      done: true,
      wall_ms: 4_800_000,
      blocked_on_route_ms: 1_800_000,
      wall_ms_excluding_blocks: 3_000_000,
    });
  });

  test("a task whose attempts are on no blocked route keeps its whole wall time", async () => {
    const f = await fixture();
    const task = await addTask(f);
    const attempt = await startImpl(f, task.key, {
      kind: "research",
      provider: "pi",
      model: "x/y",
    });
    await f.sql(
      `UPDATE attempts SET started_at = ?, ended_at = ? WHERE key = ?`,
      "2026-03-01T10:00:00.000Z",
      "2026-03-01T10:05:00.000Z",
      attempt.key,
    );
    await event(f, {
      key: "only",
      attemptId: attempt.id,
      model: "x/y",
      ts: "2026-03-01T10:02:00.000Z",
    });
    const stats = await f.run(usageStats({ by: "task", projectId: f.projectId }));
    expect(stats.rows[0]).toMatchObject({
      wall_ms: 300_000,
      blocked_on_route_ms: 0,
      wall_ms_excluding_blocks: 300_000,
    });
  });
});
