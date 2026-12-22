import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "../src/main.ts";

setDefaultTimeout(60_000);

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0)
    rmSync(dirs.pop() as string, { recursive: true, force: true, maxRetries: 5 });
});

function tmp(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  dirs.push(dir);
  return dir;
}

function repo(): string {
  const dir = tmp("nf-brief-repo-");
  execFileSync("git", ["init", "-q"], { cwd: dir });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: dir });
  execFileSync("git", ["config", "user.email", "test@example.test"], { cwd: dir });
  execFileSync("git", ["remote", "add", "origin", "https://example.test/brief.git"], { cwd: dir });
  return dir;
}

interface Run {
  code: number;
  out: string;
  err: string;
  json: () => any;
}

/** `main` in this process: the same argv parsing, Effect programs and SQLite writes. */
function nf(home: string, cwd: string) {
  return async (args: string[]): Promise<Run> => {
    let out = "";
    let err = "";
    const code = await main(
      args,
      {
        out: (text) => {
          out += text;
        },
        err: (text) => {
          err += text;
        },
        readStdin: async () => "",
      },
      { ...process.env, NF_HOME: home, NF_OFFLINE: "1" },
      cwd,
    );
    return { code, out, err, json: () => JSON.parse(out) };
  };
}

interface Project {
  home: string;
  cwd: string;
  nf: (args: string[]) => Promise<Run>;
}

async function project(): Promise<Project> {
  const home = tmp("nf-brief-home-");
  const cwd = repo();
  const run = nf(home, cwd);
  await run(["init", "--json", "--prefix", "T"]);
  return { home, cwd, nf: run };
}

const addBrief = (p: Project, title = "Old title", goal = "Old goal") =>
  p.nf([
    "task",
    "add",
    "--title",
    title,
    "--goal",
    goal,
    "--acceptance",
    "first item",
    "--acceptance",
    "second item",
  ]);

const briefOf = async (p: Project) =>
  (await p.nf(["task", "show", "T-001", "--json"])).json() as {
    title: string;
    goal: string;
    status: string;
    decision_needed: string | null;
    acceptance: { position: number; text: string; result: string; evidence: string | null }[];
  };

const eventsOf = async (p: Project) =>
  (await p.nf(["task", "show", "T-001", "--events", "--json"])).json() as {
    events: { kind: string; note: string | null }[];
  };

describe("task set brief fields", () => {
  test("title and goal are editable, shown, and audited with the old and new value", async () => {
    const p = await project();
    await addBrief(p);

    const edited = await p.nf([
      "task",
      "set",
      "T-001",
      "--title",
      "New title",
      "--goal",
      "New goal",
      "--json",
    ]);
    expect(edited.code).toBe(0);
    expect(edited.json()).toMatchObject({ title: "New title", goal: "New goal" });

    const shown = await p.nf(["task", "show", "T-001"]);
    expect(shown.out).toContain("T-001  todo  New title");
    expect(shown.out).toContain("goal: New goal");
    expect(await briefOf(p)).toMatchObject({ title: "New title", goal: "New goal" });

    const events = (await eventsOf(p)).events.filter((e) => e.kind === "update");
    expect(events.map((e) => e.note)).toEqual([
      'title: "Old title" -> "New title"',
      'goal: "Old goal" -> "New goal"',
    ]);

    expect((await p.nf(["task", "set", "T-001", "--title", "  "])).code).toBe(1);
    expect((await p.nf(["task", "set", "T-001"])).code).toBe(2);
    expect((await p.nf(["help", "task", "set"])).out).toContain("--add-acceptance");
  });

  test("acceptance edits reset changed and new items and keep unchanged results", async () => {
    const p = await project();
    await addBrief(p);
    expect(
      (
        await p.nf([
          "task",
          "check",
          "T-001",
          "--item",
          "1",
          "--result",
          "pass",
          "--evidence",
          "ran it",
        ])
      ).code,
    ).toBe(0);

    const replaced = await p.nf([
      "task",
      "set",
      "T-001",
      "--acceptance",
      "first item",
      "--acceptance",
      "rewritten",
      "--json",
    ]);
    expect(replaced.code).toBe(0);
    expect(replaced.json().acceptance).toEqual([
      {
        position: 1,
        text: "first item",
        result: "pass",
        evidence: "ran it",
        checked_at: expect.any(String),
      },
      { position: 2, text: "rewritten", result: "unverified", evidence: null },
    ]);

    const added = await p.nf(["task", "set", "T-001", "--add-acceptance", "extra", "--json"]);
    expect(
      added
        .json()
        .acceptance.map((a: { position: number; text: string; result: string }) => [
          a.position,
          a.text,
          a.result,
        ]),
    ).toEqual([
      [1, "first item", "pass"],
      [2, "rewritten", "unverified"],
      [3, "extra", "unverified"],
    ]);

    const removed = await p.nf(["task", "set", "T-001", "--remove-acceptance", "2", "--json"]);
    expect(removed.json().acceptance).toEqual([
      {
        position: 1,
        text: "first item",
        result: "pass",
        evidence: "ran it",
        checked_at: expect.any(String),
      },
      { position: 2, text: "extra", result: "unverified", evidence: null },
    ]);

    const acceptance = (await eventsOf(p)).events.filter((e) => e.kind === "acceptance");
    expect(acceptance.map((e) => e.note)).toEqual([
      'acceptance: ["first item","second item"] -> ["first item","rewritten"]',
      'acceptance: ["first item","rewritten"] -> ["first item","rewritten","extra"]',
      'acceptance: ["first item","rewritten","extra"] -> ["first item","extra"]',
    ]);
  });

  test("a missing acceptance item and mixed acceptance flags are refused", async () => {
    const p = await project();
    await addBrief(p);

    const missing = await p.nf(["task", "set", "T-001", "--remove-acceptance", "9"]);
    expect(missing.code).toBe(1);
    expect(missing.err).toContain("T-001 has no acceptance item #9");

    const mixed = await p.nf([
      "task",
      "set",
      "T-001",
      "--acceptance",
      "a",
      "--add-acceptance",
      "b",
    ]);
    expect(mixed.code).toBe(2);
    expect(mixed.err).toContain("either --acceptance or --add-acceptance/--remove-acceptance");

    const notNumber = await p.nf(["task", "set", "T-001", "--remove-acceptance", "last"]);
    expect(notNumber.code).toBe(2);
    expect(notNumber.err).toContain("needs an acceptance number");
  });

  test("a done task refuses brief edits unless --reopen comes in the same call", async () => {
    const p = await project();
    await addBrief(p);
    await p.nf(["task", "check", "T-001", "--item", "1", "--result", "pass"]);
    await p.nf(["task", "check", "T-001", "--item", "2", "--result", "pass"]);
    await p.nf(["task", "set", "T-001", "--status", "working"]);
    await p.nf(["task", "set", "T-001", "--status", "review"]);
    expect((await p.nf(["task", "accept", "T-001"])).code).toBe(0);

    const refusedTitle = await p.nf(["task", "set", "T-001", "--title", "changed"]);
    expect(refusedTitle.code).toBe(1);
    expect(refusedTitle.err).toContain("T-001 is done; pass --reopen");

    const refusedAcceptance = await p.nf(["task", "set", "T-001", "--add-acceptance", "third"]);
    expect(refusedAcceptance.code).toBe(1);
    expect((await briefOf(p)).status).toBe("done");

    const reopened = await p.nf([
      "task",
      "set",
      "T-001",
      "--title",
      "changed",
      "--add-acceptance",
      "third",
      "--reopen",
      "--json",
    ]);
    expect(reopened.code).toBe(0);
    expect(reopened.json().status).toBe("todo");
    expect(await briefOf(p)).toMatchObject({
      title: "changed",
      status: "todo",
      acceptance: [
        { position: 1, text: "first item", result: "pass" },
        { position: 2, text: "second item", result: "pass" },
        { position: 3, text: "third", result: "unverified" },
      ],
    });
    expect((await eventsOf(p)).events.at(-1)?.kind).toBe("reopen");
  });

  test("a call that closes the task cannot drop acceptance that is not passing", async () => {
    const p = await project();
    await addBrief(p);
    await p.nf(["task", "check", "T-001", "--item", "1", "--result", "pass", "--evidence", "ran"]);
    await p.nf(["task", "check", "T-001", "--item", "2", "--result", "fail"]);
    await p.nf(["task", "set", "T-001", "--status", "working"]);
    await p.nf(["task", "set", "T-001", "--status", "review"]);
    const before = await briefOf(p);

    const closing = ["task", "set", "T-001", "--status", "done"];
    for (const edit of [
      ["--remove-acceptance", "2"],
      ["--acceptance", "first item"],
    ]) {
      const refused = await p.nf([...closing, ...edit]);
      expect(refused.code).toBe(1);
      expect(refused.err).toContain("this call drops acceptance that is not passing: #2 fail");
      expect(refused.err).toContain("edit the list in a separate call");
      expect(await briefOf(p)).toEqual(before);
    }

    await p.nf(["task", "check", "T-001", "--item", "2", "--result", "unverified"]);
    const unverified = await p.nf([...closing, "--remove-acceptance", "2"]);
    expect(unverified.code).toBe(1);
    expect(unverified.err).toContain("#2 unverified");

    expect((await p.nf(["task", "set", "T-001", "--remove-acceptance", "2"])).code).toBe(0);
    expect((await p.nf(closing)).code).toBe(0);
    expect((await briefOf(p)).status).toBe("done");
  });

  test("a call that closes the task can drop acceptance that passes", async () => {
    const p = await project();
    await addBrief(p);
    for (const item of ["1", "2"])
      await p.nf(["task", "check", "T-001", "--item", item, "--result", "pass"]);
    await p.nf(["task", "set", "T-001", "--status", "working"]);
    await p.nf(["task", "set", "T-001", "--status", "review"]);
    const closed = await p.nf([
      "task",
      "set",
      "T-001",
      "--remove-acceptance",
      "2",
      "--status",
      "done",
    ]);
    expect(closed.code).toBe(0);
    expect(await briefOf(p)).toMatchObject({
      status: "done",
      acceptance: [{ text: "first item" }],
    });
  });

  test("a cancelled task reopens with an explicit target in the same call", async () => {
    const p = await project();
    await addBrief(p);
    expect((await p.nf(["task", "set", "T-001", "--status", "cancelled"])).code).toBe(0);
    expect((await p.nf(["task", "set", "T-001", "--title", "changed"])).code).toBe(1);

    const reopened = await p.nf([
      "task",
      "set",
      "T-001",
      "--title",
      "changed",
      "--status",
      "todo",
      "--reopen",
      "--json",
    ]);
    expect(reopened.code).toBe(0);
    expect(reopened.json()).toMatchObject({ title: "changed", status: "todo" });
    expect((await eventsOf(p)).events.at(-1)?.kind).toBe("reopen");
  });

  test("the board data carries the edited brief", async () => {
    const p = await project();
    await addBrief(p);
    await p.nf([
      "task",
      "set",
      "T-001",
      "--title",
      "Board title",
      "--goal",
      "Board goal",
      "--add-acceptance",
      "third item",
    ]);

    const out = join(tmp("nf-brief-board-"), "board.json");
    expect((await p.nf(["board", "--json-only", "--out", out, "--json"])).code).toBe(0);
    const views = JSON.parse(readFileSync(out, "utf8")) as {
      title: string;
      goal: string;
      acceptance: { text: string; result: string }[];
    }[];
    expect(views[0]).toMatchObject({
      title: "Board title",
      goal: "Board goal",
      acceptance: [
        { text: "first item", result: "unverified" },
        { text: "second item", result: "unverified" },
        { text: "third item", result: "unverified" },
      ],
    });
  });
});

describe("task list json", () => {
  test("--json prints a summary per task and --full the whole record", async () => {
    const p = await project();
    await addBrief(p);
    await p.nf([
      "task",
      "add",
      "--title",
      "Child",
      "--goal",
      "g",
      "--acceptance",
      "a",
      "--parent",
      "T-001",
    ]);
    await p.nf([
      "task",
      "add",
      "--title",
      "Waiter",
      "--goal",
      "g",
      "--acceptance",
      "a",
      "--depends-on",
      "T-001",
    ]);
    await p.nf(["task", "add", "--title", "Second app", "--goal", "g", "--acceptance", "a"]);
    await p.nf(["task", "depend", "T-002", "--on", "T-004", "--kind", "parent"]);
    await p.nf(["task", "check", "T-001", "--item", "1", "--result", "pass"]);

    const summary = (await p.nf(["task", "list", "--json"])).json() as Record<string, unknown>[];
    const own = summary.find((row) => row["key"] === "T-001");
    expect(Object.keys(own ?? {}).toSorted()).toEqual([
      "acceptance",
      "blocker",
      "decision_needed",
      "key",
      "kind",
      "needs",
      "parents",
      "profile",
      "status",
      "strategy",
      "title",
      "ui",
      "updated_at",
    ]);
    expect(own?.["acceptance"]).toEqual({ total: 2, pass: 1 });
    expect(own?.["blocker"]).toBeNull();
    expect(own?.["decision_needed"]).toBeNull();
    const child = summary.find((row) => row["key"] === "T-002");
    expect((child?.["parents"] as string[] | undefined)?.toSorted()).toEqual(["T-001", "T-004"]);
    const waiter = summary.find((row) => row["key"] === "T-003");
    expect(waiter?.["needs"]).toEqual(["T-001"]);

    const full = (await p.nf(["task", "list", "--json", "--full"])).json() as Record<
      string,
      unknown
    >[];
    expect(full[0]).toHaveProperty("goal");
    expect(full[0]).toHaveProperty("acceptance");

    const allFull = (
      await p.nf(["task", "list", "--json", "--full", "--all-projects"])
    ).json() as Record<string, unknown>[];
    expect(allFull[0]).toHaveProperty("project");
    const allSummary = (await p.nf(["task", "list", "--json", "--all-projects"])).json() as Record<
      string,
      unknown
    >[];
    expect(allSummary[0]).toHaveProperty("project");
    expect(allSummary[0]).not.toHaveProperty("goal");
    expect((await p.nf(["task", "list"])).out).toContain("T-001  todo");

    await p.nf([
      "task",
      "add",
      "--title",
      "Carried fields",
      "--goal",
      "g",
      "--acceptance",
      "a",
      "--source",
      "legacy",
      "--design-ref",
      "docs/invented.md",
    ]);
    const shown = (await p.nf(["task", "show", "T-005", "--json"])).json() as Record<
      string,
      unknown
    >;
    expect(shown["source"]).toBe("legacy");
    expect(shown["design_ref"]).toBe("docs/invented.md");
  });

  test("the summary carries a blocker and an open decision, null once cleared", async () => {
    const p = await project();
    await addBrief(p);
    await p.nf(["task", "add", "--title", "Second", "--goal", "g", "--acceptance", "a"]);
    await p.nf(["task", "set", "T-001", "--blocker", '{"cause":"environment","needs":"a key"}']);
    await p.nf(["task", "set", "T-002", "--decision-needed", "pick a palette"]);

    const rowOf = async (key: string) =>
      ((await p.nf(["task", "list", "--json"])).json() as Record<string, unknown>[]).find(
        (row) => row["key"] === key,
      );
    expect((await rowOf("T-001"))?.["blocker"]).toEqual({
      cause: "environment",
      needs: "a key",
    });
    expect((await rowOf("T-001"))?.["decision_needed"]).toBeNull();
    expect((await rowOf("T-002"))?.["decision_needed"]).toBe("pick a palette");
    expect((await rowOf("T-002"))?.["blocker"]).toBeNull();

    await p.nf(["task", "set", "T-001", "--blocker", ""]);
    await p.nf(["task", "set", "T-002", "--decision-needed", ""]);
    expect((await rowOf("T-001"))?.["blocker"]).toBeNull();
    expect((await rowOf("T-002"))?.["decision_needed"]).toBeNull();
  });
});

describe("task decisions", () => {
  test("task approve still accepts --approved-by-user", async () => {
    const p = await project();
    await p.nf([
      "task",
      "add",
      "--title",
      "Proposed",
      "--goal",
      "g",
      "--acceptance",
      "a",
      "--status",
      "proposed",
    ]);
    const approved = await p.nf(["task", "approve", "T-001", "--approved-by-user", "--json"]);
    expect(approved.code).toBe(0);
    expect((approved.json() as { status: string }).status).toBe("todo");
  });

  test("reject writes the repair comment and task next skips the task", async () => {
    const p = await project();
    await p.nf(["task", "add", "--title", "Reviewed", "--goal", "g", "--acceptance", "a"]);
    await p.nf(["task", "check", "T-001", "--item", "1", "--result", "pass"]);
    await p.nf(["task", "set", "T-001", "--status", "working"]);
    await p.nf(["task", "set", "T-001", "--status", "review"]);
    const rejected = await p.nf(["task", "reject", "T-001", "--comment", "redo the empty state"]);
    expect(rejected.code).toBe(0);
    expect((await briefOf(p)).decision_needed).toBe("redo the empty state");

    await p.nf([
      "task",
      "add",
      "--title",
      "Waiting on a decision",
      "--goal",
      "g",
      "--acceptance",
      "a",
      "--decision-needed",
      "pick a schema",
    ]);
    expect((await p.nf(["task", "next"])).out.trim()).toBe("no ready tasks");
  });
});
