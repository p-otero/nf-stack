import { afterEach, describe, expect, test } from "bun:test";
import { NfError, TASK_KIND, asksForPersonApproval, boardViews } from "../src/index.ts";
import { addTask, cleanupAll, fixture, rejection } from "./helpers.ts";
import type { Fixture } from "./helpers.ts";

afterEach(cleanupAll);

const AT = "2026-01-01T12:00:00.000Z";

const rejectionError = async (promise: Promise<unknown>): Promise<NfError> => {
  const error = await rejection(promise);
  expect(error).toBeInstanceOf(NfError);
  return error as NfError;
};

async function inReview(f: Fixture, key: string): Promise<void> {
  await f.store.setStatus(f.projectId, key, "working");
  await f.store.setStatus(f.projectId, key, "review", {
    override: true,
    reason: "a design review carries unchecked items to the person",
  });
}

describe("criteria that ask a person to approve", () => {
  test("approval, sign-off and a person's verdict are recognised", () => {
    for (const text of [
      "Approved by the user",
      "Explicit human approval",
      "The user's sign-off on the final flow",
      "Final approval from the reviewer",
      "An operator approves the mocked screens",
      "The user approved the mocked screens",
      "A stakeholder signs off on the flow",
    ]) {
      expect(asksForPersonApproval(text)).toBe(true);
    }
  });

  test("deliverable criteria and functional approval do not match", () => {
    for (const text of [
      "The board lists design tasks",
      "Returns 200 for a valid login",
      "The user can filter the list",
      "The user can approve requests from the settings page",
    ]) {
      expect(asksForPersonApproval(text)).toBe(false);
    }
  });
});

describe("design tasks", () => {
  test("kind is stored, defaults to implementation and can be changed", async () => {
    const f = await fixture();
    const plain = await addTask(f);
    expect(plain.kind).toBe(TASK_KIND.IMPLEMENTATION);
    const design = await addTask(f, { kind: "design" });
    expect(design.kind).toBe(TASK_KIND.DESIGN);
    expect((await f.store.getTask(f.projectId, design.key)).kind).toBe(TASK_KIND.DESIGN);
    const bad = await rejectionError(addTask(f, { kind: "sketch" }));
    expect(bad.code).toBe("invalid_value");
    expect(
      (await f.store.updateTask(f.projectId, design.key, { kind: "implementation" })).kind,
    ).toBe(TASK_KIND.IMPLEMENTATION);
    expect((await f.store.updateTask(f.projectId, design.key, { kind: null })).kind).toBe(
      TASK_KIND.IMPLEMENTATION,
    );
  });

  test("an agent cannot accept a design task", async () => {
    const f = await fixture();
    const task = await addTask(f, {
      kind: "design",
      acceptance: ["A mockup with its error state", "Explicit human approval"],
    });
    await f.store.checkItem(f.projectId, task.key, 1, "pass", "mockup attached");
    await inReview(f, task.key);

    const refused = await rejectionError(f.store.acceptTask(f.projectId, task.key));
    expect(refused.code).toBe("design_needs_approval");
    expect(refused.message).toContain("design task");
    expect(refused.message).toContain(`nf task accept ${task.key} --approved-by-user`);
    expect((await f.store.getTask(f.projectId, task.key)).status).toBe("review");
  });

  test("a person's approval meets the approval criteria and accepts the deliverable", async () => {
    const f = await fixture();
    const task = await addTask(f, {
      kind: "design",
      acceptance: ["A mockup with its error state", "Approved by the user"],
    });
    await f.store.checkItem(f.projectId, task.key, 1, "pass", "mockup attached");
    await inReview(f, task.key);

    const { task: done } = await f.store.acceptTask(f.projectId, task.key, {
      approvedByUser: true,
    });
    expect(done.status).toBe("done");
    expect(done.acceptance.map((item) => item.result)).toEqual(["pass", "pass"]);
    expect(done.acceptance[1]?.evidence).toBe("approved by the user");
    const events = await f.store.listEvents(f.projectId, task.key);
    expect(events).toContainEqual(
      expect.objectContaining({
        kind: "check",
        actor_role: "user",
        note: "#2 pass: approved by the user",
      }),
    );
  });

  test("an unchecked deliverable still blocks the approval and changes nothing", async () => {
    const f = await fixture();
    const task = await addTask(f, {
      kind: "design",
      acceptance: ["A mockup with its error state", "Explicit human approval"],
    });
    await inReview(f, task.key);

    const refused = await rejectionError(
      f.store.acceptTask(f.projectId, task.key, { approvedByUser: true }),
    );
    expect(refused.code).toBe("acceptance_incomplete");
    expect(refused.message).toContain("#1 unverified");
    expect(refused.message).not.toContain("#2");
    const after = await f.store.getTask(f.projectId, task.key);
    expect(after.status).toBe("review");
    expect(after.acceptance.map((item) => item.result)).toEqual(["unverified", "unverified"]);
    expect((await f.store.listEvents(f.projectId, task.key)).some((e) => e.kind === "accept")).toBe(
      false,
    );
  });

  test("a non-design task still checks every criterion, approval wording included", async () => {
    const f = await fixture();
    const task = await addTask(f, { acceptance: ["it works", "Approved by the user"] });
    await f.store.checkItem(f.projectId, task.key, 1, "pass", "ok");
    await inReview(f, task.key);

    const refused = await rejectionError(
      f.store.acceptTask(f.projectId, task.key, { approvedByUser: true }),
    );
    expect(refused.code).toBe("acceptance_incomplete");
    expect(refused.message).toContain("#2 unverified");
    await f.store.checkItem(f.projectId, task.key, 2, "pass", "approved in the kickoff");
    expect((await f.store.acceptTask(f.projectId, task.key)).task.status).toBe("done");
  });

  test("the board marks a design review as awaiting approval and labels it Design", async () => {
    const f = await fixture();
    const task = await addTask(f, { kind: "design" });
    await inReview(f, task.key);

    const [view] = await f.run(boardViews(f.projectId, AT, { home: f.home }));
    expect(view).toMatchObject({
      id: task.key,
      status: "review",
      awaitingApproval: true,
      labels: ["Design"],
    });
  });

  test("a UI design task carries both labels", async () => {
    const f = await fixture();
    const task = await addTask(f, { kind: "design", ui: true });
    await inReview(f, task.key);

    const [view] = await f.run(boardViews(f.projectId, AT, { home: f.home }));
    expect(view?.labels).toEqual(["UI", "Design"]);
  });
});
