import { afterEach, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  DEFAULT_QUOTA_BLOCK_MINUTES,
  DEFAULT_QUOTA_PROBE_MINUTES,
  autoBlockQuotaRoute,
  blockRoute,
  listActiveRouteBlocks,
  listRouteBlocks,
  listRouteProbes,
  probeDue,
  probeRoute,
  removeRouteBlock,
  ulid,
} from "../src/index.ts";
import type { RouteBlock } from "../src/index.ts";
import { addTask, cleanupAll, fixture, rejection, startImpl } from "./helpers.ts";
import type { Fixture } from "./helpers.ts";

afterEach(cleanupAll);

const NOW = new Date("2026-12-06T10:00:00.000Z");
const NOW_ISO = NOW.toISOString();
const probeAfter = (from: Date): string =>
  new Date(from.getTime() + DEFAULT_QUOTA_PROBE_MINUTES * 60_000).toISOString();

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

  test("a 5-hour limit blocks until the reset it names, and no probe fires before it", async () => {
    const f = await fixture();
    const failedAt = new Date("2026-12-09T22:00:00.000Z");
    const done = await failedAttempt(f, {
      failureClass: "quota",
      failureDetail:
        '429: {"error":{"code":"1308","message":"Your 5-hour usage limit will reset at 2026-12-10 07:18:02"}}',
    });
    const created = blocked(await autoBlock(f, done, failedAt));
    expect(created).toMatchObject({
      reset_at: "2026-12-09T23:18:02.000Z",
      ends_at: "2026-12-09T23:18:02.000Z",
      probe_after: "2026-12-09T23:18:02.000Z",
    });
    expect(probeDue(created, Date.parse("2026-12-09T23:18:01.999Z"))).toBe(false);
    expect(await f.run(listActiveRouteBlocks("2026-12-09T23:18:01.999Z"))).toEqual([created]);
    expect(await f.run(listActiveRouteBlocks("2026-12-09T23:18:02.000Z"))).toEqual([]);
  });

  test("a reset the provider states in UTC is not read as UTC+8", async () => {
    const f = await fixture();
    const done = await failedAttempt(f, {
      failureClass: "quota",
      failureDetail:
        '429: {"error":{"code":"1308","message":"Your 5-hour usage limit will reset at 2026-12-10T07:18:02Z"}}',
    });
    expect(await autoBlock(f, done)).toMatchObject({
      reset_at: "2026-12-10T07:18:02.000Z",
      ends_at: "2026-12-10T07:18:02.000Z",
      probe_after: "2026-12-10T07:18:02.000Z",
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

  test("a reset beyond the parsing limit or already past falls back to the default block", async () => {
    const fallbackEnds = new Date(
      NOW.getTime() + DEFAULT_QUOTA_BLOCK_MINUTES * 60_000,
    ).toISOString();

    const far = await fixture();
    const farDone = await failedAttempt(far, {
      failureClass: "quota",
      failureDetail:
        '429: {"error":{"code":"1308","message":"Your limit will reset at 2126-12-07 06:54:00"}}',
    });
    const farBlock = blocked(await autoBlock(far, farDone));
    expect(farBlock).toMatchObject({
      reset_at: null,
      ends_at: fallbackEnds,
      probe_after: probeAfter(NOW),
    });
    expect(probeDue(farBlock, Date.parse(probeAfter(NOW)))).toBe(true);

    const past = await fixture();
    const pastDone = await failedAttempt(past, {
      failureClass: "quota",
      failureDetail:
        '{"error":{"code":"1308","message":"Your limit will reset at 2026-12-05 06:54:00"}}',
    });
    expect(await autoBlock(past, pastDone)).toMatchObject({
      reset_at: null,
      ends_at: fallbackEnds,
      probe_after: probeAfter(NOW),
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
            probe_after: new Date(NOW.getTime() + 45 * 60_000).toISOString(),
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
            probe_after: null,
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

describe("quota probes", () => {
  test("a quota block opens its probe window after the policy interval", async () => {
    const f = await fixture();
    const done = await failedAttempt(f, {
      failureClass: "quota",
      failureDetail: "usage limit, try again in 2 hours",
    });
    const auto = blocked(await autoBlock(f, done));
    expect(auto.probe_after).toBe(probeAfter(NOW));
    expect(probeDue(auto, NOW.getTime() + 44 * 60_000)).toBe(false);
    expect(probeDue(auto, NOW.getTime() + DEFAULT_QUOTA_PROBE_MINUTES * 60_000)).toBe(true);

    const configured = await fixture();
    writeFileSync(
      join(configured.home, "policy.yaml"),
      POLICY.replace(
        "reasoning_escalations: 1",
        "reasoning_escalations: 1, quota_probe_minutes: 5",
      ),
    );
    const other = await failedAttempt(configured, {
      failureClass: "quota",
      failureDetail: "usage limit",
    });
    const block = blocked(await autoBlock(configured, other));
    expect(block.probe_after).toBe(new Date(NOW.getTime() + 5 * 60_000).toISOString());
  });

  test("another reason and a block without a window are never probe due", async () => {
    const auth: RouteBlock = {
      provider_instance_id: "pi",
      model: "zai/glm-5.3",
      reason: "auth",
      source: "manual",
      attempt: null,
      reset_at: null,
      ends_at: null,
      probe_after: new Date(NOW.getTime() - 60_000).toISOString(),
      evidence: null,
      blocked_at: NOW_ISO,
    };
    expect(probeDue(auth, NOW.getTime())).toBe(false);
    expect(probeDue({ ...auth, reason: "quota", probe_after: null }, NOW.getTime())).toBe(false);
  });

  test("a failed probe opens the next window, records the event and creates no attempt", async () => {
    const f = await fixture();
    const done = await failedAttempt(f, {
      failureClass: "quota",
      failureDetail: "usage limit, try again in 2 hours",
    });
    const block = blocked(await autoBlock(f, done));
    const probeAt = new Date(NOW.getTime() + DEFAULT_QUOTA_PROBE_MINUTES * 60_000);

    const report = await f.run(
      probeRoute({
        home: f.home,
        machine: f.store.machine,
        provider: "pi",
        model: "zai/glm-5.3",
        result: "fail",
        note: "still 429",
        now: probeAt,
      }),
    );
    expect(report).toMatchObject({ result: "fail", note: "still 429", unblocked: false });
    expect(report.probe_after).toBe(
      new Date(probeAt.getTime() + DEFAULT_QUOTA_PROBE_MINUTES * 60_000).toISOString(),
    );
    expect(await f.run(listRouteProbes())).toEqual([
      {
        provider_instance_id: "pi",
        model: "zai/glm-5.3",
        result: "fail",
        note: "still 429",
        probed_at: probeAt.toISOString(),
      },
    ]);
    expect(await f.run(listRouteBlocks())).toEqual([{ ...block, probe_after: report.probe_after }]);
    expect(await f.sql("SELECT COUNT(*) AS n FROM attempts")).toEqual([{ n: 1 }]);

    const active = await f.run(listActiveRouteBlocks(probeAt.toISOString()));
    expect(active.map((b) => probeDue(b, probeAt.getTime()))).toEqual([false]);
    expect(probeDue(active[0] as RouteBlock, probeAt.getTime() + 45 * 60_000)).toBe(true);
  });

  test("a successful probe ends the block and creates no attempt", async () => {
    const f = await fixture();
    const done = await failedAttempt(f, {
      failureClass: "quota",
      failureDetail: "usage limit",
    });
    const block = blocked(await autoBlock(f, done));
    const probeAt = new Date(NOW.getTime() + DEFAULT_QUOTA_PROBE_MINUTES * 60_000);

    const report = await f.run(
      probeRoute({
        home: f.home,
        machine: f.store.machine,
        provider: "pi",
        model: "zai/glm-5.3",
        result: "ok",
        note: null,
        now: probeAt,
      }),
    );
    expect(report).toMatchObject({ result: "ok", unblocked: true, probe_after: null });
    expect(await f.run(listActiveRouteBlocks(probeAt.toISOString()))).toEqual([]);
    expect(await f.run(listRouteBlocks())).toEqual([{ ...block, ends_at: probeAt.toISOString() }]);
    expect(await f.run(listRouteProbes())).toEqual([
      {
        provider_instance_id: "pi",
        model: "zai/glm-5.3",
        result: "ok",
        note: null,
        probed_at: probeAt.toISOString(),
      },
    ]);
    expect(await f.sql("SELECT COUNT(*) AS n FROM attempts")).toEqual([{ n: 1 }]);
  });

  test("a probe needs an active quota block", async () => {
    const f = await fixture();
    const attempt = () =>
      probeRoute({
        home: f.home,
        machine: f.store.machine,
        provider: "pi",
        model: "zai/glm-5.3",
        result: "ok",
        note: null,
        now: NOW,
      });
    expect(await rejection(f.run(attempt()))).toMatchObject({ code: "no_route_block" });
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
          probe_after: null,
          evidence: null,
          blocked_at: NOW_ISO,
        },
        attemptId: null,
        at: NOW_ISO,
      }),
    );
    expect(await rejection(f.run(attempt()))).toMatchObject({ code: "not_quota_block" });
    expect(await f.run(listRouteProbes())).toEqual([]);
  });
});
