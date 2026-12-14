import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "../src/main.ts";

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
  const dir = tmp("nf-brief-lint-repo-");
  execFileSync("git", ["init", "-q"], { cwd: dir });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: dir });
  execFileSync("git", ["config", "user.email", "test@example.test"], { cwd: dir });
  execFileSync("git", ["remote", "add", "origin", "https://example.test/brief-lint.git"], {
    cwd: dir,
  });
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

const DEFINER = `# Worker brief

Do not name a UI library or SDK in the brief.

Never patch installed library versions.
`;

const ADDED = "Do not add, name or pin any UI library or SDK beyond what the scaffold installs";

const ROUND_ONE_WORKER = `${DEFINER}
${ADDED}
`;

/** Source and worker brief files in a fresh directory that is not a registered project. */
function briefs(worker = DEFINER): { dir: string; home: string } {
  const dir = tmp("nf-brief-lint-files-");
  writeFileSync(join(dir, "definer.md"), DEFINER);
  writeFileSync(join(dir, "worker.md"), worker);
  return { dir, home: tmp("nf-brief-lint-home-") };
}

async function project() {
  const home = tmp("nf-brief-lint-home-");
  const cwd = repo();
  const run = nf(home, cwd);
  expect((await run(["init", "--prefix", "T"])).code).toBe(0);
  expect(
    (
      await run([
        "task",
        "add",
        "--title",
        "Widget flow",
        "--goal",
        "ship",
        "--acceptance",
        "it works",
      ])
    ).code,
  ).toBe(0);
  return { home, cwd, run };
}

describe("nf brief lint", () => {
  test("a worker brief quoting its source is clean and exits 0", async () => {
    const { dir, home } = briefs();
    const run = nf(home, dir);
    const clean = await run(["brief", "lint", "--source", "definer.md", "worker.md"]);
    expect(clean.code).toBe(0);
    expect(clean.err).toBe("");
    expect(clean.out).toBe(
      "worker.md: no added constraints (2 prohibition lines, all quoted from definer.md)\n",
    );

    const json = await run(["brief", "lint", "--source", "definer.md", "worker.md", "--json"]);
    expect(json.code).toBe(0);
    expect(json.json()).toEqual({
      source: "definer.md",
      worker: "worker.md",
      attempt: null,
      event_id: null,
      checked: 2,
      added: [],
    });
  });

  test("flags the round-1 constraint with its line number and exits 4", async () => {
    const { dir, home } = briefs(ROUND_ONE_WORKER);
    const run = nf(home, dir);
    const found = await run(["brief", "lint", "--source", "definer.md", "worker.md"]);
    expect(found.code).toBe(4);
    expect(found.out).toBe(
      `worker.md: 1 added constraint not in definer.md:\n  line 7: ${ADDED}\n`,
    );

    const json = await run(["brief", "lint", "--source", "definer.md", "worker.md", "--json"]);
    expect(json.code).toBe(4);
    expect(json.json()).toMatchObject({ checked: 3, added: [{ line: 7, text: ADDED }] });
  });

  test("--attempt records a brief_lint event on the attempt's task", async () => {
    const { cwd, run } = await project();
    expect(
      (
        await run([
          "attempt",
          "start",
          "T-001",
          "--kind",
          "implementation",
          "--mechanism",
          "delegate_task",
          "--provider",
          "pi",
          "--model",
          "gpt-x",
        ])
      ).code,
    ).toBe(0);
    writeFileSync(join(cwd, "definer.md"), DEFINER);
    writeFileSync(join(cwd, "quoted.md"), DEFINER);
    writeFileSync(join(cwd, "worker.md"), ROUND_ONE_WORKER);

    const clean = await run([
      "brief",
      "lint",
      "--source",
      "definer.md",
      "quoted.md",
      "--attempt",
      "T-001-A1",
    ]);
    expect(clean.out).toContain("recorded brief_lint on T-001-A1");

    const found = await run([
      "brief",
      "lint",
      "--source",
      "definer.md",
      "worker.md",
      "--attempt",
      "T-001-A1",
      "--json",
    ]);
    expect(found.code).toBe(4);
    expect(found.json().attempt).toBe("T-001-A1");
    expect(typeof found.json().event_id).toBe("string");

    const shown = await run(["task", "show", "T-001", "--events", "--json"]);
    const attempt = (await run(["attempt", "show", "T-001-A1", "--json"])).json();
    const events = shown
      .json()
      .events.filter((event: { kind: string }) => event.kind === "brief_lint");
    expect(events.map((event: { note: string }) => event.note)).toEqual([
      "no added constraints in quoted.md",
      `1 added constraint in worker.md: line 7: ${ADDED}`,
    ]);
    expect(events.map((event: { attempt_id: string | null }) => event.attempt_id)).toEqual([
      attempt.id,
      attempt.id,
    ]);
  });

  test("a missing source, an unreadable file and an extra brief are errors", async () => {
    const { dir, home } = briefs();
    const run = nf(home, dir);
    expect((await run(["brief", "lint", "worker.md"])).code).toBe(2);
    expect(
      (await run(["brief", "lint", "--source", "definer.md", "worker.md", "extra.md"])).code,
    ).toBe(2);
    const missing = await run(["brief", "lint", "--source", "definer.md", "nope.md"]);
    expect(missing.code).toBe(1);
    expect(missing.err).toBe("nf: nope.md cannot be read\n");
  });

  test("nf help documents the command", async () => {
    const run = nf(tmp("nf-brief-lint-home-"), tmp("nf-brief-lint-cwd-"));
    expect((await run(["help", "brief", "lint"])).out).toContain("nf brief lint - ");
  });
});
