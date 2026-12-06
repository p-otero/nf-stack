import { afterEach, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  DEFAULT_QUOTA_BLOCK_MINUTES,
  autoBlockQuotaRoute,
  blockRoute,
  listActiveRouteBlocks,
  listRouteBlocks,
  removeRouteBlock,
  ulid,
} from "../src/index.ts";
import type { RouteBlock } from "../src/index.ts";
import { addTask, cleanupAll, fixture, startImpl } from "./helpers.ts";
import type { Fixture } from "./helpers.ts";

afterEach(cleanupAll);

const NOW = new Date("2026-12-06T10:00:00.000Z");
const NOW_ISO = NOW.toISOString();

const POLICY = `version: 1
analysis_mode: review
profiles:
  bounded:
    - { provider: pi, model: zai/glm-5.3 }
disabled: []
context_transfer: { default: fresh, never_reuse_for: [ review ] }
recovery: { pi_usage_limit_with_reset: schedule_task, max_repair_cycles: 2, reasoning_escalations: 1 }
`;

async function failedAttempt(
  f: Fixture,
  input: { failureClass: string | null; failureDetail: string | null },
) {
  await addTask(f);
  const attempt = await startImpl(f, "T-001", { provider: "pi", model: "zai/glm-5.3" });
  return f.store.finishAttempt(f.projectId, attempt.key, {
    status: "failed",
    failure_class: input.failureClass,
    failure_detail: input.failureDetail,
    actor: "coordinator",
  });
}

function blocked(block: RouteBlock | null): RouteBlock {
  if (block === null) throw new Error("expected the route to be blocked");
  return block;
}

function autoBlock(f: Fixture, done: Awaited<ReturnType<typeof failedAttempt>>, now = NOW) {
  return f.run(
    autoBlockQuotaRoute({
      home: f.home,
      machine: f.store.machine,
      attempt: done.attempt,
      failureClass: done.attempt.failure_class,
      failureDetail: done.attempt.failure_detail,
      now,
    }),
  );
}

describe("automatic route blocks on quota failures", () => {
  test("a quota failure blocks the route until the provider reset and names the attempt", async () => {
    const f = await fixture();
    const done = await failedAttempt(f, {
      failureClass: "quota",
      failureDetail:
        "429: Usage limit reached for 5 hour, your limit will reset at 2026-12-07 06:54.",
    });
    const created = blocked(await autoBlock(f, done));
    expect(created).toMatchObject({
      provider_instance_id: "pi",
      model: "zai/glm-5.3",
      reason: "quota",
      source: "auto",
      attempt: "T-001-A1",
      reset_at: "2026-12-06T22:54:00.000Z",
      ends_at: "2026-12-06T22:54:00.000Z",
    });

    const active = await f.run(listActiveRouteBlocks(NOW_ISO));
    expect(active).toEqual([created]);
    const history = await f.run(listRouteBlocks());
    expect(history).toEqual([created]);
  });

  test("a failure detail with the provider's 429 body blocks without the failure class", async () => {
    const f = await fixture();
    const done = await failedAttempt(f, {
      failureClass: null,
      failureDetail:
        '{"error":{"code":"1308","message":"Your limit will reset at 2026-12-07 03:04:05"}}',
    });
    expect(await autoBlock(f, done)).toMatchObject({
      source: "auto",
      attempt: "T-001-A1",
      reset_at: "2026-12-06T19:04:05.000Z",
    });
  });

  test("an unparseable reset uses recovery.quota_block_minutes, default 60", async () => {
    const f = await fixture();
    const done = await failedAttempt(f, {
      failureClass: "quota",
      failureDetail: "You have hit your usage limit. Try again at 10:48 PM.",
    });
    expect(await autoBlock(f, done)).toMatchObject({
      reset_at: null,
      ends_at: new Date(NOW.getTime() + DEFAULT_QUOTA_BLOCK_MINUTES * 60_000).toISOString(),
    });

    const configured = await fixture();
    writeFileSync(
      join(configured.home, "policy.yaml"),
      POLICY.replace(
        "reasoning_escalations: 1",
        "reasoning_escalations: 1, quota_block_minutes: 5",
      ),
    );
    const other = await failedAttempt(configured, {
      failureClass: "quota",
      failureDetail: "usage limit",
    });
    expect(await autoBlock(configured, other)).toMatchObject({
      ends_at: new Date(NOW.getTime() + 5 * 60_000).toISOString(),
    });
  });

  test("a non-quota failure leaves the route unblocked", async () => {
    const f = await fixture();
    const done = await failedAttempt(f, {
      failureClass: "throttled",
      failureDetail: "429 Too Many Requests. Please slow down.",
    });
    expect(await autoBlock(f, done)).toBeNull();
    expect(await f.run(listRouteBlocks())).toEqual([]);
  });
});

describe("route block history", () => {
  test("a manual block wins over an automatic one", async () => {
    const f = await fixture();
    const done = await failedAttempt(f, {
      failureClass: "quota",
      failureDetail: "usage limit, try again in 2 hours",
    });
    const manual = blocked(
      await f.run(
        blockRoute({
          id: ulid(),
          machine: f.store.machine,
          block: {
            provider_instance_id: "pi",
            model: "zai/glm-5.3",
            reason: "quota",
            source: "manual",
            attempt: null,
            reset_at: null,
            ends_at: null,
            evidence: "blocked by hand",
            blocked_at: NOW_ISO,
          },
          attemptId: null,
          at: NOW_ISO,
        }),
      ),
    );
    expect(await autoBlock(f, done)).toBeNull();
    expect(await f.run(listActiveRouteBlocks(NOW_ISO))).toEqual([manual]);
    expect((await f.run(listRouteBlocks())).map((b) => b.source)).toEqual(["manual"]);
  });

  test("an automatic block is replaced by a manual one and every period keeps its end", async () => {
    const f = await fixture();
    const done = await failedAttempt(f, {
      failureClass: "quota",
      failureDetail: "usage limit, try again in 2 hours",
    });
    const auto = blocked(await autoBlock(f, done));
    const manualAt = new Date(NOW.getTime() + 30 * 60_000);
    const manual = blocked(
      await f.run(
        blockRoute({
          id: ulid(),
          machine: f.store.machine,
          block: {
            provider_instance_id: "pi",
            model: "zai/glm-5.3",
            reason: "auth",
            source: "manual",
            attempt: null,
            reset_at: null,
            ends_at: null,
            evidence: "api key rejected",
            blocked_at: manualAt.toISOString(),
          },
          attemptId: null,
          at: manualAt.toISOString(),
        }),
      ),
    );
    const unblockAt = new Date(NOW.getTime() + 45 * 60_000);
    expect(await f.run(removeRouteBlock("pi", "zai/glm-5.3", unblockAt.toISOString()))).toEqual([
      manual,
    ]);
    expect(await f.run(listActiveRouteBlocks(unblockAt.toISOString()))).toEqual([]);

    const history = await f.run(listRouteBlocks());
    expect(history).toEqual([
      { ...auto, ends_at: manualAt.toISOString() },
      { ...manual, ends_at: unblockAt.toISOString() },
    ]);
  });
});
