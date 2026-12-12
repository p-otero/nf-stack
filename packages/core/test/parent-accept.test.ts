import { afterEach, describe, expect, test } from "bun:test";
import { NfError } from "../src/index.ts";
import type { Task } from "../src/index.ts";
import { addTask, cleanupAll, fixture, passAll, rejection, startImpl } from "./helpers.ts";
import type { Fixture } from "./helpers.ts";

afterEach(cleanupAll);

async function rejects(fn: () => Promise<unknown>, code: string, match?: RegExp): Promise<void> {
  const error = await rejection(fn());
  expect(error).toBeInstanceOf(NfError);
  expect((error as NfError).code).toBe(code);
  if (match) expect((error as NfError).message).toMatch(match);
}

/** A child of `parent` that reaches `done` through the review the task contract asks for. */
async function doneChild(
  f: Fixture,
  parent: Task,
  title: string,
  edge: "parent" | "needs" = "needs",
): Promise<Task> {
  const child = await addTask(
    f,
    edge === "parent" ? { title, parent: parent.key } : { title, dependsOn: [parent.key] },
  );
  await passAll(f, child.key);
  await f.store.setStatus(f.projectId, child.key, "working");
  await f.store.setStatus(f.projectId, child.key, "review");
  return (await f.store.acceptTask(f.projectId, child.key)).task;
}

describe("a parent task closes from its children", () => {
  test("accept moves a parent from todo or working to done once every child is done", async () => {
    const f = await fixture();
    const app = await addTask(f, { title: "App", acceptance: ["the app works"] });
    const child = await doneChild(f, app, "Child");
    await passAll(f, app.key);

    const { task: fromTodo, eventId } = await f.store.acceptTask(f.projectId, app.key);
    expect(fromTodo.status).toBe("done");
    expect(child.status).toBe("done");
    expect(
      (await f.store.listEvents(f.projectId, app.key)).find((event) => event.id === eventId),
    ).toMatchObject({ kind: "accept", from_status: "todo", to_status: "done" });

    const second = await addTask(f, { title: "Second app" });
    await doneChild(f, second, "Second child");
    await passAll(f, second.key);
    await f.store.setStatus(f.projectId, second.key, "working");
    const fromWorking = await f.store.acceptTask(f.projectId, second.key);
    expect(fromWorking.task.status).toBe("done");
    expect(
      (await f.store.listEvents(f.projectId, second.key)).find(
        (event) => event.id === fromWorking.eventId,
      ),
    ).toMatchObject({ kind: "accept", from_status: "working", to_status: "done" });
  });

  test("an unfinished child refuses the acceptance and names it", async () => {
    const f = await fixture();
    const app = await addTask(f, { title: "App" });
    const first = await addTask(f, { title: "First", dependsOn: [app.key] });
    const second = await addTask(f, { title: "Second", dependsOn: [app.key] });
    await f.store.setStatus(f.projectId, first.key, "cancelled");
    await passAll(f, app.key);

    await rejects(
      () => f.store.acceptTask(f.projectId, app.key),
      "children_incomplete",
      new RegExp(`children not done: ${first.key} \\(cancelled\\), ${second.key} \\(todo\\)`),
    );
    expect((await f.store.getTask(f.projectId, app.key)).status).toBe("todo");

    await f.store.setStatus(f.projectId, app.key, "working");
    await rejects(
      () => f.store.acceptTask(f.projectId, app.key),
      "children_incomplete",
      new RegExp(`cannot be accepted from working; children not done: .*${second.key}`),
    );
    expect((await f.store.getTask(f.projectId, app.key)).status).toBe("working");
  });

  test("a cancelled child counts as closed once a sibling is done", async () => {
    const f = await fixture();
    const app = await addTask(f, { title: "App" });
    await doneChild(f, app, "Done child");
    const replaced = await addTask(f, { title: "Replaced", dependsOn: [app.key] });
    await f.store.setStatus(f.projectId, replaced.key, "cancelled");
    await passAll(f, app.key);

    const accepted = await f.store.acceptTask(f.projectId, app.key);
    expect(accepted.task.status).toBe("done");
    expect((await f.store.getTask(f.projectId, replaced.key)).status).toBe("cancelled");
  });

  test("a parent whose children are all cancelled is refused and names them", async () => {
    const f = await fixture();
    const app = await addTask(f, { title: "App" });
    const first = await addTask(f, { title: "First", dependsOn: [app.key] });
    const second = await addTask(f, { title: "Second", dependsOn: [app.key] });
    await f.store.setStatus(f.projectId, first.key, "cancelled");
    await f.store.setStatus(f.projectId, second.key, "cancelled");
    await passAll(f, app.key);

    await rejects(
      () => f.store.acceptTask(f.projectId, app.key),
      "children_incomplete",
      new RegExp(`children not done: ${first.key} \\(cancelled\\), ${second.key} \\(cancelled\\)`),
    );
    expect((await f.store.getTask(f.projectId, app.key)).status).toBe("todo");
  });

  test("accepting from review checks its parent children too", async () => {
    const f = await fixture();
    const app = await addTask(f, { title: "App" });
    await doneChild(f, app, "Done child", "parent");
    const open = await addTask(f, { title: "Open child", parent: app.key });
    await passAll(f, app.key);
    await f.store.setStatus(f.projectId, app.key, "working");
    await f.store.setStatus(f.projectId, app.key, "review");

    await rejects(
      () => f.store.acceptTask(f.projectId, app.key),
      "children_incomplete",
      new RegExp(`cannot be accepted from review; children not done: ${open.key} \\(todo\\)`),
    );
    expect((await f.store.getTask(f.projectId, app.key)).status).toBe("review");

    await f.store.setStatus(f.projectId, open.key, "cancelled");
    const accepted = await f.store.acceptTask(f.projectId, app.key);
    expect(accepted.task.status).toBe("done");
  });

  test("a needs dependent does not gate an acceptance from review", async () => {
    const f = await fixture();
    const first = await addTask(f, { title: "First" });
    const second = await addTask(f, { title: "Second", dependsOn: [first.key] });
    await passAll(f, first.key);
    await f.store.setStatus(f.projectId, first.key, "working");
    await f.store.setStatus(f.projectId, first.key, "review");

    const accepted = await f.store.acceptTask(f.projectId, first.key);
    expect(accepted.task.status).toBe("done");
    expect((await f.store.getTask(f.projectId, second.key)).status).toBe("todo");
    const events = await f.store.listEvents(f.projectId, first.key);
    expect(events.some((event) => event.kind === "override")).toBe(false);
  });

  test("--override --reason accepts a parent with unfinished children and audits it", async () => {
    const f = await fixture();
    const app = await addTask(f, { title: "App" });
    const open = await addTask(f, { title: "Open child", dependsOn: [app.key] });
    await passAll(f, app.key);

    await rejects(
      () => f.store.acceptTask(f.projectId, app.key, { override: true }),
      "invalid_value",
      /--override needs a reason/,
    );
    expect((await f.store.getTask(f.projectId, app.key)).status).toBe("todo");

    const accepted = await f.store.acceptTask(f.projectId, app.key, {
      override: true,
      reason: "the child moved to the next round",
    });
    expect(accepted.task.status).toBe("done");
    expect((await f.store.getTask(f.projectId, open.key)).status).toBe("todo");
    const events = await f.store.listEvents(f.projectId, app.key);
    expect(events.at(-2)).toMatchObject({
      kind: "override",
      from_status: "todo",
      to_status: "done",
      note: "the child moved to the next round",
    });
    expect(events.at(-1)).toMatchObject({
      kind: "accept",
      from_status: "todo",
      to_status: "done",
    });
  });

  test("a task without children still closes only from review", async () => {
    const f = await fixture();
    const t = await addTask(f);
    await passAll(f, t.key);
    await f.store.setStatus(f.projectId, t.key, "working");
    await rejects(() => f.store.acceptTask(f.projectId, t.key), "illegal_transition");
  });
});

describe("review needs verified acceptance", () => {
  test("setStatus review names every unverified item and leaves the task working", async () => {
    const f = await fixture();
    const t = await addTask(f, { acceptance: ["it builds", "it ships"] });
    await f.store.setStatus(f.projectId, t.key, "working");

    await rejects(
      () => f.store.setStatus(f.projectId, t.key, "review"),
      "acceptance_unverified",
      /acceptance unverified: #1 \(it builds\), #2 \(it ships\)/,
    );
    expect((await f.store.getTask(f.projectId, t.key)).status).toBe("working");

    await f.store.checkItem(f.projectId, t.key, 1, "fail", "broken build");
    await rejects(
      () => f.store.setStatus(f.projectId, t.key, "review"),
      "acceptance_unverified",
      /acceptance unverified: #2 \(it ships\)/,
    );
    await f.store.checkItem(f.projectId, t.key, 2, "fail", "not shipped");
    expect((await f.store.setStatus(f.projectId, t.key, "review")).status).toBe("review");
  });

  test("an override needs a reason, bypasses the gate and is audited", async () => {
    const f = await fixture();
    const t = await addTask(f, { acceptance: ["it builds"] });
    await f.store.setStatus(f.projectId, t.key, "working");
    await rejects(
      () => f.store.setStatus(f.projectId, t.key, "review", { override: true }),
      "invalid_value",
      /--override needs a reason/,
    );

    const reviewed = await f.store.setStatus(f.projectId, t.key, "review", {
      override: true,
      reason: "the worker's result covers the item",
    });
    expect(reviewed.status).toBe("review");
    const events = await f.store.listEvents(f.projectId, t.key);
    expect(events.at(-2)).toMatchObject({
      kind: "override",
      from_status: "working",
      to_status: "review",
      note: "the worker's result covers the item",
    });
    expect(events.at(-1)).toMatchObject({ kind: "status", to_status: "review" });
  });

  test("a succeeded attempt leaves the task in working and says why", async () => {
    const f = await fixture();
    const t = await addTask(f, { acceptance: ["it works"] });
    const attempt = await startImpl(f, t.key);
    const finished = await f.store.finishAttempt(f.projectId, attempt.key, {
      status: "succeeded",
    });
    expect(finished.attempt.status).toBe("succeeded");
    expect(finished.reviewBlock).toBe(
      `${t.key}: stays in working; acceptance unverified: #1 (it works)`,
    );
    expect((await f.store.getTask(f.projectId, t.key)).status).toBe("working");
  });

  test("finishing with an override moves the task and audits the reason", async () => {
    const f = await fixture();
    const t = await addTask(f, { acceptance: ["it works"] });
    const attempt = await startImpl(f, t.key);
    const finished = await f.store.finishAttempt(f.projectId, attempt.key, {
      status: "succeeded",
      override: true,
      reason: "the reviewer has the evidence",
    });
    expect(finished.reviewBlock).toBeNull();
    expect((await f.store.getTask(f.projectId, t.key)).status).toBe("review");
    expect((await f.store.listEvents(f.projectId, t.key)).at(-1)).toMatchObject({
      kind: "override",
      from_status: "working",
      to_status: "review",
      note: "the reviewer has the evidence",
    });
  });
});
