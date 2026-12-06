import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// `nf` runs under *node*, the same way it ships, so the flags, messages and exit codes are the real ones.
const NODE = process.env["NF_TEST_NODE"] ?? "node";
const BIN = join(import.meta.dir, "..", "bin", "nf.js");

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

function run(home: string, cwd: string, args: string[]) {
  const result = spawnSync(NODE, [BIN, ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, NF_HOME: home },
  });
  return { code: result.status, out: result.stdout.trim(), err: result.stderr };
}

function nf(home: string, cwd: string, args: string[]): string {
  const result = run(home, cwd, args);
  expect(result.err).toBe("");
  expect(result.code).toBe(0);
  return result.out;
}

function project(): { home: string; cwd: string } {
  const home = tmp("nf-design-home-");
  const cwd = tmp("nf-design-repo-");
  spawnSync("git", ["init", "-q", "-b", "main"], { cwd });
  spawnSync("git", ["remote", "add", "origin", "https://example.test/design.git"], { cwd });
  nf(home, cwd, ["init", "--json", "--prefix", "T"]);
  return { home, cwd };
}

function addDesign(home: string, cwd: string, acceptance: string[] = ["A mockup"]): void {
  const added = run(home, cwd, [
    "task",
    "add",
    "--title",
    "Design the checkout flow",
    "--goal",
    "A flow a person can approve",
    ...acceptance.flatMap((text) => ["--acceptance", text]),
    "--kind",
    "design",
  ]);
  expect(added.code).toBe(0);
}

function inReview(home: string, cwd: string): void {
  nf(home, cwd, ["task", "set", "T-001", "--status", "working"]);
  nf(home, cwd, [
    "task",
    "set",
    "T-001",
    "--status",
    "review",
    "--override",
    "--reason",
    "a design review carries unchecked items to the person",
  ]);
}

describe("design task kind", () => {
  test("is created, shown and changed", () => {
    const { home, cwd } = project();
    const created = JSON.parse(
      nf(home, cwd, [
        "task",
        "add",
        "--title",
        "Design the onboarding",
        "--goal",
        "g",
        "--acceptance",
        "Wireframes cover the error state",
        "--kind",
        "design",
        "--json",
      ]),
    ) as { kind: string; status: string };
    expect(created).toMatchObject({ kind: "design", status: "todo" });
    expect(nf(home, cwd, ["task", "list"])).toContain("[design]");
    expect(nf(home, cwd, ["task", "show", "T-001"])).toContain("kind: design");
    expect(
      JSON.parse(nf(home, cwd, ["task", "show", "T-001", "--json"])) as { kind: string },
    ).toMatchObject({ kind: "design" });

    const plain = JSON.parse(
      nf(home, cwd, [
        "task",
        "add",
        "--title",
        "Implement the onboarding",
        "--goal",
        "g",
        "--acceptance",
        "a",
        "--json",
      ]),
    ) as { kind: string };
    expect(plain.kind).toBe("implementation");
    expect(nf(home, cwd, ["task", "list"])).not.toContain("[design]  ");

    expect(
      JSON.parse(nf(home, cwd, ["task", "set", "T-002", "--kind", "design", "--json"])) as {
        kind: string;
      },
    ).toMatchObject({ kind: "design" });
    expect(
      JSON.parse(nf(home, cwd, ["task", "set", "T-002", "--kind", "implementation", "--json"])) as {
        kind: string;
      },
    ).toMatchObject({ kind: "implementation" });
    const refused = run(home, cwd, [
      "task",
      "add",
      "--title",
      "x",
      "--goal",
      "g",
      "--acceptance",
      "a",
      "--kind",
      "sketch",
    ]);
    expect(refused.code).toBe(1);
    expect(refused.err).toContain("kind");
  });
});

describe("approval criteria warn", () => {
  test("task add warns and still creates the task", () => {
    const { home, cwd } = project();
    const added = run(home, cwd, [
      "task",
      "add",
      "--title",
      "Design the empty state",
      "--goal",
      "g",
      "--acceptance",
      "The empty state is drawn",
      "--acceptance",
      "Explicit human approval",
      "--json",
    ]);
    expect(added.code).toBe(0);
    expect(added.err).toContain("warning:");
    expect(added.err).toContain("Explicit human approval");
    expect(added.err).toContain("--kind design");
    expect(JSON.parse(added.out)).toMatchObject({ kind: "implementation" });
  });

  test("task set warns for replaced and added criteria", () => {
    const { home, cwd } = project();
    nf(home, cwd, ["task", "add", "--title", "x", "--goal", "g", "--acceptance", "a"]);
    const replaced = run(home, cwd, [
      "task",
      "set",
      "T-001",
      "--acceptance",
      "Approved by the user",
      "--json",
    ]);
    expect(replaced.code).toBe(0);
    expect(replaced.err).toContain("warning:");
    expect(replaced.err).toContain("Approved by the user");

    const added = run(home, cwd, [
      "task",
      "set",
      "T-001",
      "--add-acceptance",
      "The user's sign-off",
      "--json",
    ]);
    expect(added.code).toBe(0);
    expect(added.err).toContain("warning:");
    expect(added.err).toContain("The user's sign-off");
  });

  test("deliverable criteria print no warning", () => {
    const { home, cwd } = project();
    const added = run(home, cwd, [
      "task",
      "add",
      "--title",
      "Design the list",
      "--goal",
      "g",
      "--acceptance",
      "The list covers empty, loading and error states",
    ]);
    expect(added.code).toBe(0);
    expect(added.err).toBe("");
  });
});

describe("accepting a design task", () => {
  test("an agent is refused until a person approves", () => {
    const { home, cwd } = project();
    addDesign(home, cwd, ["A mockup with the error state", "Approved by the user"]);
    inReview(home, cwd);
    nf(home, cwd, ["task", "check", "T-001", "--item", "1", "--result", "pass"]);

    const refused = run(home, cwd, ["task", "accept", "T-001"]);
    expect(refused.code).toBe(1);
    expect(refused.err).toContain("design task");
    expect(refused.err).toContain("--approved-by-user");
    expect(
      JSON.parse(nf(home, cwd, ["task", "show", "T-001", "--json"])) as { status: string },
    ).toMatchObject({ status: "review" });

    const accepted = JSON.parse(
      nf(home, cwd, ["task", "accept", "T-001", "--approved-by-user", "--json"]),
    ) as {
      status: string;
      acceptance: { result: string; evidence: string | null }[];
    };
    expect(accepted.status).toBe("done");
    expect(accepted.acceptance.map((item) => item.result)).toEqual(["pass", "pass"]);
    expect(accepted.acceptance[1]?.evidence).toBe("approved by the user");
  });

  test("an unchecked deliverable leaves the approval blocked", () => {
    const { home, cwd } = project();
    addDesign(home, cwd, ["A mockup with the error state", "Explicit human approval"]);
    inReview(home, cwd);

    const refused = run(home, cwd, ["task", "accept", "T-001", "--approved-by-user"]);
    expect(refused.code).toBe(1);
    expect(refused.err).toContain("acceptance not passing: #1 unverified");
    expect(refused.err).not.toContain("#2");
  });
});
