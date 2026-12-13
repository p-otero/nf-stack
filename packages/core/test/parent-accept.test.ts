import { afterEach, describe, expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import { NfError, TaskStore } from "../src/index.ts";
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

async function rejectionError(promise: Promise<unknown>): Promise<NfError> {
  const error = await rejection(promise);
  expect(error).toBeInstanceOf(NfError);
  return error as NfError;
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

/** A task of this suite's shape walks to review: working, then review with its items passing. */
async function inReview(f: Fixture, key: string): Promise<void> {
  await f.store.setStatus(f.projectId, key, "working");
  await f.store.setStatus(f.projectId, key, "review");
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

describe("every path to done runs the accept checks", () => {
  test("a 0.4.0 parent edge names its repair command, and the repair unblocks the accept", async () => {
    const f = await fixture();
    const parent = await addTask(f, { title: "Parent" });
    const dependency = await addTask(f, { title: "Dependency" });
    const child = await addTask(f, {
      title: "Child",
      parent: parent.key,
      dependsOn: [dependency.key],
    });
    await f.sql(
      "UPDATE task_deps SET kind = 'parent' WHERE task_id = ? AND depends_on_task_id = ?",
      child.id,
      dependency.id,
    );
    await passAll(f, dependency.key);
    await inReview(f, dependency.key);

    const refused = await rejectionError(f.store.acceptTask(f.projectId, dependency.key));
    expect(refused.code).toBe("children_incomplete");
    expect(refused.message).toContain(`children not done: ${child.key} (todo)`);
    expect(refused.message).toContain(
      "if that extra parent edge was meant as --depends-on and 0.4.0 stored it as parent",
    );
    expect(refused.message).toContain(
      `repair it with 'nf task depend ${child.key} --on ${dependency.key} --kind needs'`,
    );
    expect((await f.store.getTask(f.projectId, dependency.key)).status).toBe("review");

    await f.store.addDependency(f.projectId, child.key, dependency.key, "coordinator", "needs");
    const accepted = await f.store.acceptTask(f.projectId, dependency.key);
    expect(accepted.task.status).toBe("done");
    expect((await f.store.getTask(f.projectId, child.key)).dependencies).toEqual([
      { key: parent.key, kind: "parent" },
      { key: dependency.key, kind: "needs" },
    ]);
  });

  test("a real parent child is named without a repair command", async () => {
    const f = await fixture();
    const app = await addTask(f, { title: "App" });
    const child = await addTask(f, { title: "Child", parent: app.key });
    await passAll(f, app.key);
    await inReview(f, app.key);

    const refused = await rejectionError(f.store.acceptTask(f.projectId, app.key));
    expect(refused.code).toBe("children_incomplete");
    expect(refused.message).toContain(`children not done: ${child.key} (todo)`);
    expect(refused.message).not.toContain("nf task depend");
  });

  test("setStatus done refuses open children and audits a --override --reason bypass", async () => {
    const f = await fixture();
    const app = await addTask(f, { title: "App" });
    const open = await addTask(f, { title: "Open child", parent: app.key });
    await passAll(f, app.key);
    await inReview(f, app.key);

    await rejects(
      () => f.store.setStatus(f.projectId, app.key, "done"),
      "children_incomplete",
      new RegExp(`cannot be accepted from review; children not done: ${open.key} \\(todo\\)`),
    );
    await rejects(
      () => f.store.setStatus(f.projectId, app.key, "done", { override: true }),
      "invalid_value",
      /--override needs a reason/,
    );
    expect((await f.store.getTask(f.projectId, app.key)).status).toBe("review");

    const closed = await f.store.setStatus(f.projectId, app.key, "done", {
      override: true,
      reason: "the child moved to the next round",
    });
    expect(closed.status).toBe("done");
    const events = await f.store.listEvents(f.projectId, app.key);
    expect(events.at(-2)).toMatchObject({
      kind: "override",
      from_status: "review",
      to_status: "done",
      note: "the child moved to the next round",
    });
    expect(events.at(-1)).toMatchObject({ kind: "status", to_status: "done" });
  });

  test("setStatus done refuses a design task without a person and a ui task without evidence", async () => {
    const f = await fixture();
    const design = await addTask(f, { title: "Design", kind: "design" });
    await passAll(f, design.key);
    await inReview(f, design.key);
    await rejects(
      () => f.store.setStatus(f.projectId, design.key, "done"),
      "design_needs_approval",
      new RegExp(
        `a person accepts it: use Approve on the board or 'nf task accept ${design.key} --approved-by-user'`,
      ),
    );
    expect((await f.store.getTask(f.projectId, design.key)).status).toBe("review");

    const ui = await addTask(f, { title: "Ui", ui: true });
    await passAll(f, ui.key);
    await inReview(f, ui.key);
    await rejects(
      () => f.store.setStatus(f.projectId, ui.key, "done"),
      "ui_not_approved",
      new RegExp(
        `acceptance is missing an attempt with a screenshot per project theme \\(light, dark\\); a person's approval \\(UI change: not sized;.*ui\\.review\\): use Approve on the board or 'nf task accept ${ui.key} --approved-by-user'`,
      ),
    );
    expect((await f.store.getTask(f.projectId, ui.key)).status).toBe("review");
  });

  test("a close is checked as the kind and ui flag the task had before the same call's edit", async () => {
    const f = await fixture();
    const wasDesign = await addTask(f, { title: "Was design" });
    await passAll(f, wasDesign.key);
    await inReview(f, wasDesign.key);
    await rejects(
      () => f.store.setStatus(f.projectId, wasDesign.key, "done", { previousKind: "design" }),
      "design_needs_approval",
      /is a design task/,
    );
    expect((await f.store.getTask(f.projectId, wasDesign.key)).status).toBe("review");

    const wasUi = await addTask(f, { title: "Was ui" });
    await passAll(f, wasUi.key);
    await inReview(f, wasUi.key);
    await rejects(
      () => f.store.setStatus(f.projectId, wasUi.key, "done", { previousUi: true }),
      "ui_not_approved",
      /is a UI task/,
    );
    expect((await f.store.getTask(f.projectId, wasUi.key)).status).toBe("review");
  });

  test("overriding open children still runs the ui evidence check", async () => {
    const f = await fixture();
    const ui = await addTask(f, { title: "Ui parent", ui: true });
    await addTask(f, { title: "Open child", parent: ui.key });
    await passAll(f, ui.key);
    await inReview(f, ui.key);

    await rejects(
      () =>
        f.store.setStatus(f.projectId, ui.key, "done", {
          override: true,
          reason: "the child moved to the next round",
        }),
      "ui_not_approved",
      new RegExp(
        `acceptance is missing an attempt with a screenshot per project theme \\(light, dark\\); a person's approval \\(UI change: not sized;.*ui\\.review\\): use Approve on the board or 'nf task accept ${ui.key} --approved-by-user'`,
      ),
    );
    const task = await f.store.getTask(f.projectId, ui.key);
    expect(task.status).toBe("review");
    expect(
      (await f.store.listEvents(f.projectId, ui.key)).map((event) => event.kind),
    ).not.toContain("override");
  });

  test("an accept rolled back by its caller leaves no partial writes", async () => {
    const f = await fixture();
    const app = await addTask(f, { title: "App" });
    await addTask(f, { title: "Open child", parent: app.key });
    await passAll(f, app.key);
    await inReview(f, app.key);

    await rejection(
      f.run(
        Effect.gen(function* () {
          const store = yield* TaskStore;
          return yield* store.transaction(
            Effect.gen(function* () {
              yield* store.acceptTask(f.projectId, app.key, {
                override: true,
                reason: "the child moved to the next round",
              });
              return yield* new NfError({ code: "test", message: "rollback" });
            }),
          );
        }),
      ),
    );
    const task = await f.store.getTask(f.projectId, app.key);
    expect(task.status).toBe("review");
    expect(task.accepted_first_pass).toBe(null);
    const kinds = (await f.store.listEvents(f.projectId, app.key))
      .filter((event) => event.kind === "override" || event.kind === "accept")
      .map((event) => event.kind);
    expect(kinds).toEqual([]);
  });
  test("a setStatus close rolled back by its caller leaves no partial writes", async () => {
    const f = await fixture();
    const app = await addTask(f, { title: "App" });
    await addTask(f, { title: "Open child", parent: app.key });
    await passAll(f, app.key);
    await inReview(f, app.key);
    const before = await f.store.listEvents(f.projectId, app.key);

    await rejection(
      f.run(
        Effect.gen(function* () {
          const store = yield* TaskStore;
          return yield* store.transaction(
            Effect.gen(function* () {
              yield* store.setStatus(f.projectId, app.key, "done", {
                override: true,
                reason: "the child moved to the next round",
              });
              return yield* new NfError({ code: "test", message: "rollback" });
            }),
          );
        }),
      ),
    );
    const task = await f.store.getTask(f.projectId, app.key);
    expect(task.status).toBe("review");
    expect(await f.store.listEvents(f.projectId, app.key)).toEqual(before);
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
