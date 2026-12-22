import { afterEach, describe, expect, test } from "bun:test";
import type { PolicyLimits } from "@nf/contracts";
import { NfError, attemptLiveness } from "../src/index.ts";
import {
  addTask,
  cleanupAll,
  fixture,
  implementedAndReviewed,
  startImpl,
  tempDir,
} from "./helpers.ts";
import { t3State } from "./t3-state.ts";

afterEach(cleanupAll);

const minutesAgo = (minutes: number): string =>
  new Date(Date.now() - minutes * 60_000).toISOString();

async function rejects(fn: () => Promise<unknown>, code: string, match?: RegExp): Promise<NfError> {
  try {
    await fn();
  } catch (err) {
    expect(err).toBeInstanceOf(NfError);
    expect((err as NfError).code).toBe(code);
    if (match) expect((err as NfError).message).toMatch(match);
    return err as NfError;
  }
  throw new Error(`expected NfError(${code}), nothing thrown`);
}

describe("policy limits at attempt start", () => {
  test("without limits nothing is refused", async () => {
    const f = await fixture();
    const tasks = [await addTask(f), await addTask(f), await addTask(f)];
    for (const task of tasks) await startImpl(f, task.key);
    await startImpl(f, tasks[0]!.key, { kind: "review" });
    await startImpl(f, tasks[1]!.key, { kind: "review" });
    expect((await f.store.liveAttempts(f.projectId)).length).toBe(5);
  });

  test("max_writers refuses the writing attempt over the cap only", async () => {
    const f = await fixture();
    const cap: PolicyLimits = { max_writers: 2 };
    const [a, b, c] = [await addTask(f), await addTask(f), await addTask(f)];
    await startImpl(f, a.key, { limits: cap });
    await startImpl(f, b.key, { limits: cap });
    await rejects(() => startImpl(f, c.key, { limits: cap }), "writer_limit", /max_writers 2/);
    await startImpl(f, a.key, { kind: "review", limits: cap });
    expect((await f.store.liveAttempts(f.projectId)).length).toBe(3);
  });

  test("max_reviews refuses a review over the cap only", async () => {
    const f = await fixture();
    const cap: PolicyLimits = { max_reviews: 1 };
    const [a, b, c] = [await addTask(f), await addTask(f), await addTask(f)];
    await startImpl(f, a.key, { kind: "review", limits: cap });
    await rejects(
      () => startImpl(f, b.key, { kind: "review", limits: cap }),
      "review_limit",
      /max_reviews 1/,
    );
    await startImpl(f, b.key, { limits: cap });
    await startImpl(f, c.key, { limits: cap });
  });

  test("counts stay inside the project", async () => {
    const f = await fixture();
    const other = (
      await f.store.registerProject({ name: "other", prefix: "O", rootPath: tempDir() })
    ).project;
    const foreign = await f.store.addTask(other.id, {
      title: "Foreign writer",
      goal: "Occupy the other project's writers",
      acceptance: ["it works"],
    });
    await f.store.startAttempt(other.id, foreign.key, {
      kind: "implementation",
      mechanism: "delegate_task",
      limits: { max_writers: 1 },
    });
    const mine = await addTask(f);
    await startImpl(f, mine.key, { limits: { max_writers: 1 } });
  });

  test("a per_route cap on one route never blocks another eligible route", async () => {
    const f = await fixture();
    const cap: PolicyLimits = { per_route: { "codex:gpt-x": 1 } };
    const [a, b, c] = [await addTask(f), await addTask(f), await addTask(f)];
    await startImpl(f, a.key, { limits: cap });
    await rejects(
      () => startImpl(f, b.key, { limits: cap }),
      "route_limit",
      /per_route codex:gpt-x 1/,
    );
    await startImpl(f, b.key, { provider: "claudeAgent", model: "claude-sonnet-5-5", limits: cap });
    await startImpl(f, c.key, { provider: "claudeAgent", model: "claude-sonnet-5-5", limits: cap });
  });

  test("a per_route cap counts live attempts only", async () => {
    const f = await fixture();
    const cap: PolicyLimits = { per_route: { "codex:gpt-x": 1 } };
    const [a, b] = [await addTask(f), await addTask(f)];
    const first = await startImpl(f, a.key, { limits: cap });
    await rejects(() => startImpl(f, b.key, { limits: cap }), "route_limit");
    await f.store.finishAttempt(f.projectId, first.key, { status: "failed" });
    await startImpl(f, b.key, { limits: cap });
  });

  test("an integration needs a branch and holds that branch alone", async () => {
    const f = await fixture();
    const [a, b, c, d] = [await addTask(f), await addTask(f), await addTask(f), await addTask(f)];
    await implementedAndReviewed(f, a.key);
    await rejects(
      () => startImpl(f, a.key, { kind: "integration" }),
      "branch_required",
      /needs --branch/,
    );
    const main = await startImpl(f, a.key, { kind: "integration", branch: "main" });
    expect(main.branch).toBe("main");
    expect(main.key).toBe("T-001-A3");
    await rejects(
      () => startImpl(f, b.key, { kind: "integration", branch: "main" }),
      "integration_locked",
      /main already has a live integration \(T-001-A3\)/,
    );
    await implementedAndReviewed(f, b.key);
    await startImpl(f, b.key, { kind: "integration", branch: "release/x" });
    await rejects(
      () => startImpl(f, c.key, { kind: "integration", branch: "main" }),
      "integration_locked",
    );
    const split = await startImpl(f, c.key, {
      kind: "integration",
      branch: "main",
      override: true,
      reason: "two integrators split the files",
    });
    expect(split.branch).toBe("main");
    const branchless = await startImpl(f, d.key, {
      kind: "integration",
      override: true,
      reason: "branch recorded later",
    });
    expect(branchless.branch).toBeNull();
  });

  test("override with a reason bypasses every limit and records the bypass", async () => {
    const f = await fixture();
    const cap: PolicyLimits = { max_writers: 1, max_reviews: 1, per_route: { "codex:gpt-x": 1 } };
    const [a, b] = [await addTask(f), await addTask(f)];
    await startImpl(f, a.key, { kind: "review", limits: cap });
    await rejects(() => startImpl(f, b.key, { kind: "review", limits: cap }), "review_limit");
    const overridden = await startImpl(f, b.key, {
      kind: "review",
      limits: cap,
      override: true,
      reason: "round 1 needs a second opinion",
    });
    expect(overridden.kind).toBe("review");
    const events = await f.store.listEvents(f.projectId, b.key);
    expect(events.filter((event) => event.kind === "override").map((event) => event.note)).toEqual([
      "max_reviews: round 1 needs a second opinion",
      "per_route: round 1 needs a second opinion",
    ]);
  });

  test("override without a reason is refused and records nothing", async () => {
    const f = await fixture();
    const cap: PolicyLimits = { max_writers: 1 };
    const [a, b] = [await addTask(f), await addTask(f)];
    await startImpl(f, a.key, { limits: cap });
    await rejects(
      () => startImpl(f, b.key, { limits: cap, override: true, reason: null }),
      "override_reason_required",
      /max_writers/,
    );
    expect((await f.store.listEvents(f.projectId, b.key)).map((event) => event.kind)).toEqual([
      "created",
    ]);
    expect((await f.store.listAttempts(f.projectId, b.key)).length).toBe(0);
  });

  test("a stale dispatch holds its locks until reconcile --apply finishes it", async () => {
    const f = await fixture();
    const state = t3State();
    state.db.close();
    const [a, b, c] = [await addTask(f), await addTask(f), await addTask(f)];
    await implementedAndReviewed(f, a.key);
    await implementedAndReviewed(f, b.key);
    const cap: PolicyLimits = { max_writers: 1 };
    const held = await startImpl(f, a.key, { kind: "integration", branch: "main", limits: cap });
    await f.sql("UPDATE attempts SET started_at = ? WHERE key = ?", minutesAgo(30), held.key);
    await rejects(
      () => startImpl(f, b.key, { kind: "integration", branch: "main" }),
      "integration_locked",
      /main already has a live integration/,
    );
    await rejects(() => startImpl(f, c.key, { limits: cap }), "writer_limit", /max_writers 1/);

    const judged = await f.run(attemptLiveness(f.projectId, { t3State: state.file, apply: true }));
    expect(judged.changes).toEqual([
      { attempt: held.key, from: "dispatching", to: "failed", liveness: "stale_dispatch" },
    ]);
    expect(await f.store.getAttempt(f.projectId, held.key)).toMatchObject({
      status: "failed",
      failure_class: "dispatch_lost",
    });

    const writer = await startImpl(f, c.key, { limits: cap });
    await f.store.finishAttempt(f.projectId, writer.key, { status: "failed" });
    const next = await startImpl(f, b.key, { kind: "integration", branch: "main", limits: cap });
    expect(next.branch).toBe("main");
    expect((await f.store.liveAttempts(f.projectId)).map((attempt) => attempt.key)).toEqual([
      next.key,
    ]);
  });
});
