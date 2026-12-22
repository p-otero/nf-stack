import { afterEach, describe, expect, test } from "bun:test";
import { NfError, importTasksJson } from "../src/index.ts";
import {
  addTask,
  cleanupAll,
  fixture,
  openStore,
  passAll,
  rejection,
  implementedAndReviewed,
  startImpl,
} from "./helpers.ts";
import type { Fixture } from "./helpers.ts";

afterEach(cleanupAll);

async function refused(promise: Promise<unknown>, code: string): Promise<string> {
  const error = await rejection(promise);
  expect(error).toBeInstanceOf(NfError);
  expect((error as NfError).code).toBe(code);
  return error.message;
}

const depend = (f: Fixture, task: string, on: string, kind?: "parent" | "needs") =>
  f.store.addDependency(f.projectId, task, on, undefined, kind);

/** T-001 has child T-002, which needs T-003: one `T-003 needs T-001` closes the loop. */
async function almostLoop(f: Fixture): Promise<void> {
  const app = await addTask(f, { title: "App" });
  const child = await addTask(f, { title: "Child", parent: app.key });
  const dependency = await addTask(f, { title: "Dependency" });
  await depend(f, child.key, dependency.key);
}

/** The loop as a store written before the check holds it. */
async function storedLoop(f: Fixture): Promise<void> {
  await almostLoop(f);
  await f.sql(`INSERT INTO task_deps (task_id, depends_on_task_id, kind)
    SELECT d.id, p.id, 'needs' FROM tasks d, tasks p WHERE d.key = 'T-003' AND p.key = 'T-001'`);
}

async function closed(f: Fixture, taskKey: string): Promise<void> {
  const attempt = await startImpl(f, taskKey);
  await passAll(f, taskKey);
  await f.store.finishAttempt(f.projectId, attempt.key, { status: "succeeded" });
  await f.store.acceptTask(f.projectId, taskKey);
}

const imported = (id: string, dependsOn: string) => ({
  id,
  title: id,
  status: "todo",
  acceptance: ["works"],
  depends_on: [dependsOn],
});

const LOOP = "T-003 needs T-001, T-001 waits on its child T-002, T-002 needs T-003";

describe("an edge that closes a parent and needs loop", () => {
  test("task depend refuses the needs edge, names the tasks and stores nothing", async () => {
    const f = await fixture();
    await almostLoop(f);
    expect(await refused(depend(f, "T-003", "T-001"), "cycle")).toContain(LOOP);
    expect((await f.store.getTask(f.projectId, "T-003")).dependencies).toEqual([]);
    expect(
      (await f.store.listEvents(f.projectId, "T-003")).filter((e) => e.kind === "dependency"),
    ).toEqual([]);
  });

  test("task depend refuses a new parent edge that closes it", async () => {
    const f = await fixture();
    await addTask(f, { title: "App" });
    await addTask(f, { title: "Child" });
    await addTask(f, { title: "Dependency", dependsOn: ["T-001"] });
    await depend(f, "T-002", "T-003");
    // T-002 already reaches T-001 through needs, so only the parent link adds the wait back.
    const message = await refused(depend(f, "T-002", "T-001", "parent"), "cycle");
    expect(message).toContain("T-001 waits on its child T-002, T-002 needs T-003");
    expect(message).toContain("T-003 needs T-001");
  });

  test("task depend refuses a kind change that closes it and keeps the old kind", async () => {
    const f = await fixture();
    await almostLoop(f);
    await depend(f, "T-003", "T-001", "parent");
    expect(await refused(depend(f, "T-003", "T-001", "needs"), "cycle")).toContain(LOOP);
    expect((await f.store.getTask(f.projectId, "T-003")).dependencies).toEqual([
      { key: "T-001", kind: "parent" },
    ]);
  });

  test("task add refuses a child that needs a task waiting on its parent", async () => {
    const f = await fixture();
    const app = await addTask(f, { title: "App" });
    const dependent = await addTask(f, { title: "Dependent", dependsOn: [app.key] });
    const message = await refused(
      addTask(f, { title: "Child", parent: app.key, dependsOn: [dependent.key] }),
      "cycle",
    );
    expect(message).toContain("T-003 needs T-002, T-002 needs T-001");
    expect(message).toContain("T-001 waits on its child T-003");
    expect(await f.store.listTasks({ projectId: f.projectId })).toHaveLength(2);
  });

  test("a loop through a grandparent is refused too", async () => {
    const f = await fixture();
    const app = await addTask(f, { title: "App" });
    const feature = await addTask(f, { title: "Feature", parent: app.key });
    const slice = await addTask(f, { title: "Slice", parent: feature.key });
    const message = await refused(depend(f, slice.key, app.key), "cycle");
    expect(message).toContain("T-001 waits on its child T-002, T-002 waits on its child T-003");
  });

  test("parents, sibling dependencies, needs chains and shared dependencies keep working", async () => {
    const f = await fixture();
    const library = await addTask(f, { title: "Library" });
    const app = await addTask(f, { title: "App", dependsOn: [library.key] });
    const api = await addTask(f, { title: "Api", parent: app.key, dependsOn: [library.key] });
    const page = await addTask(f, { title: "Page", parent: app.key, dependsOn: [api.key] });
    const next = await addTask(f, { title: "Next app", dependsOn: [app.key] });
    const nextPage = await addTask(f, {
      title: "Next page",
      parent: next.key,
      dependsOn: [page.key, app.key],
    });
    await depend(f, page.key, library.key);
    for (const task of [library, api, page, app, nextPage, next]) await closed(f, task.key);
    const tasks = await f.store.listTasks({ projectId: f.projectId });
    expect(tasks.every((task) => task.status === "done")).toBe(true);
  });

  test("a closed task holds nobody, so the edge is allowed", async () => {
    const f = await fixture();
    await almostLoop(f);
    await f.store.setStatus(f.projectId, "T-002", "cancelled");
    expect((await depend(f, "T-003", "T-001")).depends_on).toEqual(["T-001"]);
  });

  test("a parent already integrated does not hold the tasks that need it", async () => {
    const f = await fixture();
    await almostLoop(f);
    await implementedAndReviewed(f, "T-001");
    const attempt = await startImpl(f, "T-001", { kind: "integration", branch: "main" });
    await f.store.finishAttempt(f.projectId, attempt.key, { status: "succeeded" });
    await depend(f, "T-003", "T-001");
    await closed(f, "T-003");
    await closed(f, "T-002");
    expect((await f.store.getTask(f.projectId, "T-002")).status).toBe("done");
  });

  test("an import with a circle stores nothing", async () => {
    const f = await fixture();
    const tasks = [imported("T-001", "T-002"), imported("T-002", "T-001")];
    await refused(f.run(importTasksJson(f.projectId, { schema_version: 2, tasks })), "cycle");
    expect(await f.store.listTasks({ projectId: f.projectId })).toEqual([]);
  });
});

describe("a store that already has the loop", () => {
  const FROM_PARENT = "T-001 waits on its child T-002, T-002 needs T-003, T-003 needs T-001";

  test("opens, lists it and still takes links that close no new loop", async () => {
    const f = await fixture();
    await storedLoop(f);
    const reopened = await openStore(f.home);
    expect(await reopened.store.listTasks({ projectId: f.projectId })).toHaveLength(3);
    await reopened.close();
    const other = await addTask(f, { title: "Other", dependsOn: ["T-003"] });
    expect(other.depends_on).toEqual(["T-003"]);
    const free = await addTask(f, { title: "Free" });
    expect((await depend(f, "T-002", free.key)).depends_on).toContain(free.key);
  });

  test("accept names the loop, and relinking the named edge frees every task", async () => {
    const f = await fixture();
    await storedLoop(f);
    const message = await refused(f.store.acceptTask(f.projectId, "T-001"), "children_incomplete");
    expect(message).toContain("children not done: T-002 (todo)");
    expect(message).toContain(FROM_PARENT);
    expect(message).toContain("nf task depend T-003 --on T-001 --kind parent");
    expect(message).toContain("nf task accept T-001 --override --reason");

    await depend(f, "T-003", "T-001", "parent");
    for (const key of ["T-003", "T-002", "T-001"]) await closed(f, key);
    expect((await f.store.getTask(f.projectId, "T-001")).status).toBe("done");
  });

  test("the override the refusal names closes the parent and frees the rest", async () => {
    const f = await fixture();
    await storedLoop(f);
    await passAll(f, "T-001");
    const { task } = await f.store.acceptTask(f.projectId, "T-001", {
      override: true,
      reason: "the loop holds it",
    });
    expect(task.status).toBe("done");
    for (const key of ["T-003", "T-002"]) await closed(f, key);
    expect((await f.store.getTask(f.projectId, "T-002")).status).toBe("done");
  });

  test("a parent outside the loop that waits on it names it as well", async () => {
    const f = await fixture();
    await storedLoop(f);
    const suite = await addTask(f, { title: "Suite" });
    await depend(f, "T-001", suite.key, "parent");
    expect(
      await refused(f.store.acceptTask(f.projectId, suite.key), "children_incomplete"),
    ).toContain(FROM_PARENT);
  });

  test("a parent with open children and no loop keeps its refusal", async () => {
    const f = await fixture();
    await almostLoop(f);
    expect(await refused(f.store.acceptTask(f.projectId, "T-001"), "children_incomplete")).toBe(
      "T-001: cannot be accepted from todo; children not done: T-002 (todo)",
    );
  });
});
