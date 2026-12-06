import { afterEach, describe, expect, test } from "bun:test";
import { ACTOR_ROLE, REVIEW_DECISION_EVENT, reviewStats } from "../src/index.ts";
import type { Task } from "../src/index.ts";
import type { Fixture } from "./helpers.ts";
import { addTask, cleanupAll, fixture, passAll, startImpl, tempDir } from "./helpers.ts";

afterEach(cleanupAll);

/**
 * todo -> working -> review -> done, verifying acceptance before review as the transition requires.
 * A succeeded attempt has already left the task in working while acceptance is unverified.
 */
async function accept(f: Fixture, key: string): Promise<Task> {
  if ((await f.store.getTask(f.projectId, key)).status !== "working")
    await f.store.setStatus(f.projectId, key, "working");
  await passAll(f, key);
  await f.store.setStatus(f.projectId, key, "review");
  return (await f.store.acceptTask(f.projectId, key)).task;
}

/** A decision event as `nf review decide` records it; the reason and diff do not matter here. */
function decide(f: Fixture, task: Task, review: boolean, rule: string): Promise<string> {
  const note = JSON.stringify({
    review,
    rule,
    reason: "fixture decision",
    diff_lines: 12,
    touched_note_paths: [],
  });
  return f.store.event(task.id, REVIEW_DECISION_EVENT, ACTOR_ROLE.COORDINATOR, { note });
}

describe("review stats", () => {
  test("groups each task's latest decision by rule with its branch outcome", async () => {
    const f = await fixture();

    const firstPass = await addTask(f, { title: "Reviewed on the first attempt" });
    const firstAttempt = await startImpl(f, firstPass.key);
    await f.store.finishAttempt(f.projectId, firstAttempt.key, {
      status: "succeeded",
      outcome: "ok",
    });
    await accept(f, firstPass.key);
    await decide(f, firstPass, true, "always_when.kinds");

    const repaired = await addTask(f, { title: "Reviewed after a repair" });
    const failed = await startImpl(f, repaired.key);
    await f.store.finishAttempt(f.projectId, failed.key, { status: "failed", outcome: "no" });
    const repair = await startImpl(f, repaired.key, { repairOf: failed.key });
    await f.store.finishAttempt(f.projectId, repair.key, {
      status: "succeeded",
      outcome: "ok",
    });
    await accept(f, repaired.key);
    await decide(f, repaired, true, "always_when.kinds");

    const skipped = await addTask(f, { title: "Skipped and accepted" });
    const skipAttempt = await startImpl(f, skipped.key);
    await f.store.finishAttempt(f.projectId, skipAttempt.key, {
      status: "succeeded",
      outcome: "ok",
    });
    await accept(f, skipped.key);
    await decide(f, skipped, false, "never_when.diff_lines_under");

    const undecided = await addTask(f, { title: "Never decided" });
    expect(undecided.status).toBe("todo");

    const stats = await f.run(reviewStats({ projectId: f.projectId }));
    expect(stats.by).toBe("review");
    expect(stats.project?.name).toBe("demo");
    expect(stats.rows.map((row) => row.rule)).toEqual([
      "always_when.kinds",
      "never_when.diff_lines_under",
      "no_decision",
    ]);

    const [reviewedRow, skippedRow, undecidedRow] = stats.rows;
    expect(reviewedRow).toMatchObject({
      decisions: 2,
      reviewed: 2,
      skipped: 0,
      reviewed_outcome: { repairs: 1, n: 2, first_pass: 1, first_pass_rate: 0.5 },
      skipped_outcome: { repairs: 0, n: 0, first_pass: 0, first_pass_rate: null },
    });
    expect(skippedRow).toMatchObject({
      decisions: 1,
      reviewed: 0,
      skipped: 1,
      reviewed_outcome: { repairs: 0, n: 0, first_pass_rate: null },
      skipped_outcome: { repairs: 0, n: 1, first_pass: 1, first_pass_rate: 1 },
    });
    expect(undecidedRow).toMatchObject({
      decisions: 1,
      reviewed: 0,
      skipped: 0,
      reviewed_outcome: { repairs: 0, n: 0, first_pass_rate: null },
      skipped_outcome: { repairs: 0, n: 0, first_pass_rate: null },
    });
  });

  test("re-deciding moves a task to its latest rule", async () => {
    const f = await fixture();
    const task = await addTask(f, { title: "Decided twice" });
    await decide(f, task, true, "always_when.paths");
    await decide(f, task, false, "never_when.all_acceptance_by_command");

    const stats = await f.run(reviewStats({ projectId: f.projectId }));
    expect(stats.rows).toHaveLength(1);
    expect(stats.rows[0]).toMatchObject({ rule: "never_when.all_acceptance_by_command" });
    expect(stats.rows[0]).toMatchObject({ decisions: 1, reviewed: 0, skipped: 1 });
  });

  test("scopes to a project, and --all-projects adds the other one", async () => {
    const f = await fixture();
    const other = await f.store.registerProject({
      name: "otra",
      prefix: "O",
      rootPath: tempDir("nf-otra-"),
      remoteUrl: "https://example.test/otra.git",
    });
    const here = await addTask(f, { title: "Decided here" });
    const there = await f.store.addTask(other.project.id, {
      title: "Decided there",
      goal: "Something observable",
      acceptance: ["it works"],
    });
    await decide(f, here, true, "always_when.strategy");
    await decide(f, there, false, "always_when.strategy");

    const scoped = await f.run(reviewStats({ projectId: f.projectId }));
    expect(scoped.rows).toHaveLength(1);
    expect(scoped.rows[0]).toMatchObject({
      rule: "always_when.strategy",
      decisions: 1,
      reviewed: 1,
    });

    const all = await f.run(reviewStats({ allProjects: true }));
    expect(all.all_projects).toBe(true);
    expect(all.project).toBeNull();
    expect(all.rows[0]).toMatchObject({ decisions: 2, reviewed: 1, skipped: 1 });
  });

  test("an unreadable decision note counts as no decision", async () => {
    const f = await fixture();
    const task = await addTask(f, { title: "Broken record" });
    await f.store.event(task.id, REVIEW_DECISION_EVENT, ACTOR_ROLE.COORDINATOR, {
      note: "not json",
    });

    const stats = await f.run(reviewStats({ projectId: f.projectId }));
    expect(stats.rows).toEqual([
      {
        rule: "no_decision",
        decisions: 1,
        reviewed: 0,
        skipped: 0,
        reviewed_outcome: { repairs: 0, n: 0, first_pass: 0, first_pass_rate: null },
        skipped_outcome: { repairs: 0, n: 0, first_pass: 0, first_pass_rate: null },
      },
    ]);
  });

  test("a store without tasks has no rows", async () => {
    const f = await fixture();
    const stats = await f.run(reviewStats({ projectId: f.projectId }));
    expect(stats.rows).toEqual([]);
  });
});
