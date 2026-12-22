import { afterEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { deliverTask, proposalCheck, rejectReviewOnBoard } from "../src/index.ts";
import type { StartAttemptInput } from "../src/index.ts";
import {
  addTask,
  cleanupAll,
  fixture,
  passAll,
  rejection,
  startImpl,
  type Fixture,
} from "./helpers.ts";

afterEach(cleanupAll);

const FIRST = "1111111aaaaaaa";
const SECOND = "2222222bbbbbbb";
const INTEGRATION = { kind: "integration", branch: "main" } as const;

const finish = (f: Fixture, key: string, input: Record<string, unknown> = {}) =>
  f.store.finishAttempt(f.projectId, key, { status: "succeeded", ...input });

const commit = (f: Fixture, key: string, sha: string) =>
  f.store.updateAttempt(f.projectId, key, { addCommits: [sha] });

const deliver = (f: Fixture, key: string, pass: readonly number[] | "all" = []) =>
  f.run(deliverTask(f.projectId, key, { pass, t3State: join(f.home, "absent.sqlite") }));

const taskOf = (f: Fixture, key: string) => f.store.getTask(f.projectId, key);

/** T-001 in review: A1 recorded FIRST and passed both items. */
async function inReview(f: Fixture): Promise<string> {
  const task = await addTask(f, { acceptance: ["it builds", "it ships"] });
  const attempt = await startImpl(f, task.key);
  await commit(f, attempt.key, FIRST);
  await passAll(f, task.key);
  await finish(f, attempt.key);
  return task.key;
}

/** A finished review of the task with a verdict on a commit. */
async function review(f: Fixture, taskKey: string, verdict: string, head?: string) {
  const attempt = await startImpl(f, taskKey, { kind: "review" });
  await finish(f, attempt.key, {
    verdict,
    outcome: verdict === "accept" ? "ACCEPT" : "REQUEST_CHANGES",
    ...(head === undefined ? {} : { reviewed_head: head }),
  });
  return attempt.key;
}

const accept = (f: Fixture, key: string, over: Record<string, unknown> = {}) =>
  f.store.acceptTask(f.projectId, key, over);

async function refused(promise: Promise<unknown>, code: string): Promise<string> {
  const error = await rejection(promise);
  expect(error).toMatchObject({ code });
  return error.message;
}

describe("acceptance results belong to an attempt", () => {
  test("a result records the attempt, its commit and when it was checked", async () => {
    const f = await fixture();
    const key = await inReview(f);
    const [item] = (await taskOf(f, key)).acceptance;
    expect(item).toMatchObject({ result: "pass", evidence: "ok", attempt: "T-001-A1" });
    expect(item?.commit).toBe(FIRST);
    expect(Date.parse(item?.checked_at ?? "")).not.toBeNaN();
    expect(item?.stale_since).toBeUndefined();
  });

  test("a repair does not deliver the results of the attempt before it", async () => {
    const f = await fixture();
    const key = await inReview(f);
    await f.store.rejectReview(f.projectId, key, "it does not ship");
    await startImpl(f, key, { repairOf: "T-001-A1" });
    await commit(f, "T-001-A2", SECOND);

    const { task } = await deliver(f, key);
    expect(task.status).toBe("working");
    expect(task.acceptance).toMatchObject([
      { result: "pass", evidence: "ok", attempt: "T-001-A1", stale_since: "T-001-A2" },
      { result: "pass", evidence: "ok", attempt: "T-001-A1", stale_since: "T-001-A2" },
    ]);

    const message = await refused(
      f.store.setStatus(f.projectId, key, "review"),
      "acceptance_unverified",
    );
    expect(message).toContain("stale");
    expect(message).toContain("T-001-A1");

    await f.store.checkItem(f.projectId, key, 1, "pass", "cmd: bun test");
    const [first, second] = (await taskOf(f, key)).acceptance;
    expect(first).toMatchObject({ attempt: "T-001-A2", commit: SECOND });
    expect(first?.stale_since).toBeUndefined();
    expect(second?.stale_since).toBe("T-001-A2");
    await f.store.checkItem(f.projectId, key, 2, "pass", "cmd: bun ship");
    expect((await deliver(f, key)).task.status).toBe("review");
  });

  test("--pass all confirms stale items only with the evidence the repair proposed", async () => {
    const f = await fixture();
    const key = await inReview(f);
    await f.store.rejectReview(f.projectId, key, "it does not ship");
    await startImpl(f, key, { repairOf: "T-001-A1" });
    const message = await refused(deliver(f, key, "all"), "evidence_missing");
    expect(message).toContain(`nf task check ${key} --item 1`);
    expect(message).toContain(`nf task check ${key} --item 2`);
    await f.store.updateAttempt(f.projectId, "T-001-A2", {
      addChecks: (await taskOf(f, key)).acceptance.map((item) => proposalCheck(item, "ok")),
    });
    const { task, passed } = await deliver(f, key, "all");
    expect(passed).toEqual([1, 2]);
    expect(task.status).toBe("review");
    expect(task.acceptance.map((item) => item.attempt)).toEqual(["T-001-A2", "T-001-A2"]);
  });

  test("a finish keeps the task in working while a result is stale", async () => {
    const f = await fixture();
    const key = await inReview(f);
    await startImpl(f, key, { repairOf: "T-001-A1" });
    const { reviewBlock } = await finish(f, "T-001-A2");
    expect(reviewBlock).toContain("#1 (it builds; checked on T-001-A1");
    expect(reviewBlock).toContain("T-001-A1");
    expect((await taskOf(f, key)).status).toBe("working");
  });

  test("a stale pass does not close a task", async () => {
    const f = await fixture();
    const key = await inReview(f);
    await startImpl(f, key, { repairOf: "T-001-A1" });
    await finish(f, "T-001-A2", { override: true, reason: "look at it first" });
    expect((await taskOf(f, key)).status).toBe("review");
    const message = await refused(f.store.acceptTask(f.projectId, key), "acceptance_incomplete");
    expect(message).toContain("stale");
    expect(message).toContain(`nf task check ${key} --item 1`);
  });

  test("reviews and integrations leave the results as they are", async () => {
    const f = await fixture();
    const key = await inReview(f);
    await review(f, key, "accept", FIRST);
    await startImpl(f, key, INTEGRATION);
    const { acceptance } = await taskOf(f, key);
    expect(acceptance.map((item) => item.stale_since)).toEqual([undefined, undefined]);
  });

  test("editing the brief keeps where an unchanged result came from", async () => {
    const f = await fixture();
    const key = await inReview(f);
    await startImpl(f, key, { repairOf: "T-001-A1" });
    const edited = await f.store.editBrief(f.projectId, key, {
      removeAcceptance: [1],
      addAcceptance: ["it is documented"],
    });
    expect(edited.acceptance[0]).toMatchObject({
      text: "it ships",
      attempt: "T-001-A1",
      commit: FIRST,
      stale_since: "T-001-A2",
    });
    expect(edited.acceptance[1]?.attempt).toBeUndefined();
  });
});

describe("the review gate reads the verdict and the reviewed commit", () => {
  test("a review that asked for changes opens nothing", async () => {
    const f = await fixture();
    const key = await inReview(f);
    await review(f, key, "changes", FIRST);
    const message = await refused(startImpl(f, key, INTEGRATION), "review_required");
    expect(message).toContain("T-001-A2 asked for changes");
    expect(message).toContain(`nf attempt start ${key} --repair-of T-001-A1`);
  });

  test("an accepted review opens the gate until the head moves", async () => {
    const f = await fixture();
    const key = await inReview(f);
    await review(f, key, "accept", FIRST.slice(0, 7));
    await commit(f, "T-001-A1", SECOND);
    const message = await refused(startImpl(f, key, INTEGRATION), "review_required");
    expect(message).toContain(SECOND);
    expect(message).toContain(`nf attempt start ${key} --kind review`);
    await review(f, key, "accept", SECOND);
    expect((await startImpl(f, key, INTEGRATION)).key).toBe("T-001-A4");
  });

  test("an accepted review of the attempt before a repair opens nothing", async () => {
    const f = await fixture();
    const key = await inReview(f);
    await review(f, key, "accept", FIRST);
    await startImpl(f, key, { repairOf: "T-001-A1" });
    await finish(f, "T-001-A3", { override: true, reason: "test" });
    const unrecorded = await refused(startImpl(f, key, INTEGRATION), "review_required");
    expect(unrecorded).toContain("nf attempt update T-001-A3 --add-commit");
    await commit(f, "T-001-A3", SECOND);
    await refused(startImpl(f, key, INTEGRATION), "review_required");
  });

  test("the newest verdict on the current head counts", async () => {
    const f = await fixture();
    const key = await inReview(f);
    await review(f, key, "accept", FIRST);
    await review(f, key, "changes", FIRST);
    await refused(startImpl(f, key, INTEGRATION), "review_required");
    await review(f, key, "accept", FIRST);
    await startImpl(f, key, INTEGRATION);
  });

  test("the commit recorded on the review is its reviewed head", async () => {
    const f = await fixture();
    const key = await inReview(f);
    const reviewKey = await review(f, key, "accept");
    const message = await refused(startImpl(f, key, INTEGRATION), "review_required");
    expect(message).toContain(`nf attempt update ${reviewKey} --add-commit`);
    await commit(f, reviewKey, FIRST);
    expect(await f.store.getAttempt(f.projectId, reviewKey)).toMatchObject({
      verdict: "accept",
      reviewed_head: FIRST,
    });
    await startImpl(f, key, INTEGRATION);
  });

  test("an override still starts the integration and is recorded", async () => {
    const f = await fixture();
    const key = await inReview(f);
    await review(f, key, "changes", FIRST);
    await startImpl(f, key, { ...INTEGRATION, override: true, reason: "the user decided" });
    const events = await f.store.listEvents(f.projectId, key);
    expect(events.find((event) => event.kind === "override")?.note).toContain("the user decided");
  });

  test("a review recorded before verdicts existed keeps opening the gate", async () => {
    const f = await fixture();
    const key = await inReview(f);
    const legacy = await review(f, key, "accept", FIRST);
    await f.sql("UPDATE attempts SET verdict = NULL, reviewed_head = NULL WHERE key = ?", legacy);
    await commit(f, "T-001-A1", SECOND);
    await startImpl(f, key, INTEGRATION);
  });

  test("a succeeded review needs its verdict, and nothing else takes one", async () => {
    const f = await fixture();
    const key = await inReview(f);
    const attempt = await startImpl(f, key, { kind: "review" });
    expect(await refused(finish(f, attempt.key), "verdict_required")).toContain("--verdict");
    await refused(finish(f, attempt.key, { verdict: "maybe" }), "invalid_value");
    await refused(
      finish(f, attempt.key, { verdict: "accept", reviewed_head: "HEAD" }),
      "invalid_value",
    );
    await refused(finish(f, attempt.key, { status: "failed", verdict: "accept" }), "invalid_value");
    await finish(f, attempt.key, { status: "failed" });
    const writer = await startImpl(f, key);
    await refused(finish(f, writer.key, { verdict: "accept" }), "invalid_value");
  });
});

describe("a task without an integration attempt closes on its reviews", () => {
  test("a review that asked for changes keeps it open and names the repair", async () => {
    const f = await fixture();
    const key = await inReview(f);
    await review(f, key, "accept", FIRST);
    await review(f, key, "changes", FIRST);
    const why = await refused(accept(f, key), "review_changes");
    expect(why).toContain(`T-001-A3 asked for changes on ${FIRST}`);
    expect(why).toContain("nf attempt start T-001 --repair-of T-001-A1");
    await refused(f.store.setStatus(f.projectId, key, "done"), "review_changes");
    expect((await taskOf(f, key)).status).toBe("review");
  });

  test("a later accept of that commit closes it, one of another commit does not", async () => {
    const f = await fixture();
    const key = await inReview(f);
    await review(f, key, "changes", FIRST);
    await review(f, key, "accept", SECOND);
    await refused(accept(f, key), "review_changes");
    await review(f, key, "accept", FIRST);
    expect((await accept(f, key)).task.status).toBe("done");
  });

  test("a delivered repair answers it", async () => {
    const f = await fixture();
    const key = await inReview(f);
    await review(f, key, "changes", FIRST);
    const repair = await startImpl(f, key, { repairOf: "T-001-A1" });
    await commit(f, repair.key, SECOND);
    await passAll(f, key);
    await finish(f, repair.key);
    expect((await accept(f, key)).task.status).toBe("done");
  });

  test("a failed repair answers nothing", async () => {
    const f = await fixture();
    const key = await inReview(f);
    await review(f, key, "changes", FIRST);
    const repair = await startImpl(f, key, { repairOf: "T-001-A1" });
    await f.store.finishAttempt(f.projectId, repair.key, { status: "failed" });
    await passAll(f, key);
    await f.store.setStatus(f.projectId, key, "review");
    await refused(accept(f, key), "review_changes");
  });

  test("an override closes it and is recorded", async () => {
    const f = await fixture();
    const key = await inReview(f);
    await review(f, key, "changes", FIRST);
    await refused(accept(f, key, { override: true }), "invalid_value");
    const reason = "follow-up task T-002";
    expect((await accept(f, key, { override: true, reason })).task.status).toBe("done");
    const events = await f.store.listEvents(f.projectId, key);
    expect(events.filter((e) => e.kind === "override").map((e) => e.note)).toEqual([reason]);
  });

  test("a review recorded before verdicts existed does not hold it", async () => {
    const f = await fixture();
    const key = await inReview(f);
    const reviewed = await review(f, key, "changes", FIRST);
    await f.sql("UPDATE attempts SET verdict = NULL, reviewed_head = NULL WHERE key = ?", reviewed);
    expect((await accept(f, key)).task.status).toBe("done");
  });
});

describe("a reject belongs to a task in review", () => {
  test("a todo task is refused by the store and by the board", async () => {
    const f = await fixture();
    const { key } = await addTask(f);
    const message = await refused(
      f.store.rejectReview(f.projectId, key, "move it"),
      "illegal_transition",
    );
    expect(message).toContain("todo");
    await refused(f.run(rejectReviewOnBoard(f.projectId, key, "move it")), "illegal_transition");
    expect(await taskOf(f, key)).toMatchObject({ status: "todo", decision_needed: null });
  });

  test("its note ends with the repair, so a reopened task is ready again", async () => {
    const f = await fixture();
    const key = await inReview(f);
    await f.store.rejectReview(f.projectId, key, "move it");
    await startImpl(f, key, { repairOf: "T-001-A1" });
    expect((await taskOf(f, key)).decision_needed).toBe("move it");
    await passAll(f, key);
    expect((await deliver(f, key)).task).toMatchObject({ status: "review", decision_needed: null });
    await f.store.acceptTask(f.projectId, key);
    await f.store.setStatus(f.projectId, key, "todo", { reopen: true });
    expect((await f.store.readyTasks(f.projectId)).map((task) => task.key)).toEqual([key]);
  });

  test("a task accepted with an old note loses it when it reopens", async () => {
    const f = await fixture();
    const key = await inReview(f);
    await f.store.rejectReview(f.projectId, key, "move it");
    await f.store.setStatus(f.projectId, key, "review");
    await f.store.acceptTask(f.projectId, key);
    await f.sql("UPDATE tasks SET decision_needed = 'move it' WHERE key = ?", key);
    await f.store.setStatus(f.projectId, key, "todo", { reopen: true });
    expect(await f.store.readyTasks(f.projectId)).toHaveLength(1);
  });

  test("a decision somebody else recorded stays", async () => {
    const f = await fixture();
    const key = await inReview(f);
    await f.store.rejectReview(f.projectId, key, "move it");
    await f.store.updateTask(f.projectId, key, { decision_needed: "which color?" });
    await f.store.setStatus(f.projectId, key, "review");
    expect((await taskOf(f, key)).decision_needed).toBe("which color?");
  });
});

test("an attempt start reads the task again inside its transaction", async () => {
  const f = await fixture();
  const key = await inReview(f);
  const other = new DatabaseSync(join(f.home, "nf.db"));
  const input: StartAttemptInput = {
    kind: "implementation",
    provider: "codex",
    model: "gpt-x",
    get mechanism() {
      other.exec("UPDATE tasks SET status = 'done'");
      return "delegate_task";
    },
  };
  try {
    await refused(f.store.startAttempt(f.projectId, key, input), "illegal_state");
  } finally {
    other.close();
  }
  expect(await f.store.liveAttempts(f.projectId)).toEqual([]);
});
