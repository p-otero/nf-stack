import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ACCEPTANCE_RESULTS,
  ACTOR_ROLES,
  ANALYSIS_MODES,
  ATTACHMENT_KINDS,
  ATTACHMENT_THEMES,
  ATTEMPT_FAILURE,
  ATTEMPT_KINDS,
  CONTEXT_MODES,
  DEPENDENCY_KINDS,
  FINAL_ATTEMPT_STATUSES,
  LIVE_ATTEMPT_STATUSES,
  MECHANISMS,
  REPORT_KINDS,
  ROUTE_BLOCK_REASONS,
  ROUTE_PROBE_RESULTS,
  STATS_GROUPS,
  STRATEGIES,
  TASK_KINDS,
  TASK_STATUS,
  TASK_STATUSES,
  USAGE_SOURCES,
} from "@nf/core";
import { COMMON } from "../src/args.ts";
import type { Spec } from "../src/args.ts";
import { TASK_COMMANDS } from "../src/commands/task.ts";
import { COMMAND_SPECS, HIDDEN_FLAGS } from "../src/command-specs.ts";
import { dispatchedPaths } from "../src/dispatch.ts";
import { HELP, HELP_COMMANDS, HELP_ENTRIES, resolveHelp } from "../src/help.ts";
import { main } from "../src/main.ts";

const SPECS: Record<string, Spec> = COMMAND_SPECS;

const flagsIn = (text: string): Set<string> =>
  new Set([...text.matchAll(/--([a-z][a-z0-9-]*)/g)].map((match) => match[1] ?? ""));

const page = (path: string): string => {
  const resolved = resolveHelp(path.split(" "));
  if (resolved === undefined || !("page" in resolved)) throw new Error(`no help for '${path}'`);
  return resolved.page;
};

/** One flag row of a page, with its wrapped continuation lines. */
const flagRow = (text: string, flag: string): string => {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => line.startsWith(`  ${flag} `));
  if (start < 0) throw new Error(`no ${flag} row`);
  const row = [lines[start] ?? ""];
  for (const line of lines.slice(start + 1)) {
    if (!line.startsWith("  ") || line.trim().length === 0) break;
    if (line.trimStart().startsWith("--")) break;
    row.push(line);
  }
  return row.join(" ");
};

const run = async (args: string[]): Promise<{ code: number; out: string; err: string }> => {
  let out = "";
  let err = "";
  const code = await main(
    args,
    { out: (text) => (out += text), err: (text) => (err += text), readStdin: async () => null },
    {},
    process.cwd(),
  );
  return { code, out, err };
};

describe("help per command", () => {
  test("every dispatched command and subcommand has a page, and nothing else does", () => {
    expect([...dispatchedPaths(), "stats task", "help"].toSorted()).toEqual(
      [...HELP_COMMANDS].toSorted(),
    );
  });

  test("every flag a command accepts is documented or explicitly hidden", () => {
    const undocumented: string[] = [];
    for (const entry of HELP_ENTRIES) {
      const spec = SPECS[entry.spec ?? entry.path];
      if (spec === undefined) continue;
      const shown = flagsIn(page(entry.path));
      const hidden = new Set(HIDDEN_FLAGS[entry.path] ?? []);
      for (const flag of [...Object.keys(COMMON), ...Object.keys(spec)]) {
        if (!shown.has(flag) && !hidden.has(flag)) undocumented.push(`${entry.path}: --${flag}`);
      }
    }
    expect(undocumented).toEqual([]);
  });

  test("hidden flags stay out of the help", () => {
    const shown: string[] = [];
    for (const [path, flags] of Object.entries(HIDDEN_FLAGS)) {
      const text = page(path);
      for (const flag of flags) if (text.includes(`--${flag}`)) shown.push(`${path}: --${flag}`);
    }
    expect(shown).toEqual([]);
  });

  test("a command page documents only that command", () => {
    const text = page("task set");
    expect(text).toContain("nf task set - ");
    expect(text).not.toContain("--mechanism");
    expect(text).not.toContain("nf task add - ");
  });

  test("a group page lists its subcommands with one line each", () => {
    const text = page("task");
    for (const subcommand of Object.keys(COMMAND_SPECS).filter((path) =>
      path.startsWith("task "),
    )) {
      expect(text).toContain(subcommand.slice("task ".length));
    }
  });

  test("HELP carries every page and each command path", () => {
    for (const command of HELP_COMMANDS) expect(HELP).toContain(`nf ${command}`);
  });

  test("flags with a fixed set of values list every value from the contracts", () => {
    const row = (path: string, flag: string) => flagRow(page(path), flag);
    expect(row("task add", "--status")).toContain(
      [TASK_STATUS.PROPOSED, TASK_STATUS.TODO].join("|"),
    );
    expect(row("task add", "--analysis-mode")).toContain(ANALYSIS_MODES.join("|"));
    expect(row("task add", "--strategy")).toContain(STRATEGIES.join("|"));
    expect(row("task add", "--kind")).toContain(TASK_KINDS.join("|"));
    expect(row("task list", "--status")).toContain(TASK_STATUSES.join("|"));
    expect(row("task set", "--status")).toContain(TASK_STATUSES.join("|"));
    expect(row("task set", "--analysis-mode")).toContain(ANALYSIS_MODES.join("|"));
    expect(row("task set", "--strategy")).toContain(STRATEGIES.join("|"));
    expect(row("task set", "--kind")).toContain(TASK_KINDS.join("|"));
    expect(row("task check", "--result")).toContain(ACCEPTANCE_RESULTS.join("|"));
    expect(row("task depend", "--kind")).toContain(DEPENDENCY_KINDS.join("|"));
    expect(row("attempt start", "--kind")).toContain(ATTEMPT_KINDS.join("|"));
    expect(row("attempt start", "--mechanism")).toContain(MECHANISMS.join("|"));
    expect(row("attempt start", "--strategy")).toContain(STRATEGIES.join("|"));
    expect(row("attempt start", "--context-mode")).toContain(CONTEXT_MODES.join("|"));
    expect(row("attempt update", "--status")).toContain(LIVE_ATTEMPT_STATUSES.join("|"));
    expect(row("attempt finish", "--status")).toContain(FINAL_ATTEMPT_STATUSES.join("|"));
    expect(row("attempt finish", "--failure-class")).toContain(
      Object.values(ATTEMPT_FAILURE).join("|"),
    );
    expect(row("attempt report", "--kind")).toContain(REPORT_KINDS.join("|"));
    expect(row("attempt attach", "--kind")).toContain(ATTACHMENT_KINDS.join("|"));
    expect(row("attempt attach", "--theme")).toContain(ATTACHMENT_THEMES.join("|"));
    expect(row("sync", "--source")).toContain([...USAGE_SOURCES, "all"].join("|"));
    expect(row("stats", "--by")).toContain(STATS_GROUPS.join("|"));
    expect(row("route block", "--reason")).toContain(ROUTE_BLOCK_REASONS.join("|"));
    expect(page("route probe-result")).toContain(ROUTE_PROBE_RESULTS.join("|"));
    expect(page("status")).toContain(`--actor ${ACTOR_ROLES.join("|")}`);
  });

  test("--decision-needed says what reject writes there and what next skips", () => {
    for (const path of ["task add", "task set"]) {
      const row = flagRow(page(path), "--decision-needed");
      expect(row).toContain("nf task reject");
      expect(row).toContain("nf task next skips");
    }
  });

  test("task approve hides the --approved-by-user it still accepts", () => {
    expect(page("task approve")).not.toContain("--approved-by-user");
    expect(Object.hasOwn(SPECS["task approve"] ?? {}, "approved-by-user")).toBe(true);
  });
});

describe("help commands", () => {
  test("nf help, nf --help and nf print the index", async () => {
    const index = await run(["help"]);
    expect(index.code).toBe(0);
    expect(index.out).toContain("usage: nf <command> [options]");
    expect(index.out).toContain("global options:");
    expect(index.out).toContain("nf help --all");
    expect(index.out.length).toBeLessThan(3000);
    expect(await run([])).toEqual({ code: 2, out: index.out, err: "" });
    expect(await run(["--help"])).toEqual({ code: 0, out: index.out, err: "" });
    expect(await run(["help", "--json"])).toEqual({ code: 0, out: index.out, err: "" });
    expect(await run(["help", "--actor", "user"])).toEqual({ code: 0, out: index.out, err: "" });
  });

  test("nf help <command> <sub> and nf <command> <sub> --help agree", async () => {
    const viaHelp = await run(["help", "task", "set"]);
    expect(viaHelp.code).toBe(0);
    expect(viaHelp.out).toBe(`${page("task set")}\n`);
    expect((await run(["task", "set", "--help"])).out).toBe(viaHelp.out);
    expect((await run(["task", "set", "NF-001", "--help"])).out).toBe(viaHelp.out);
    expect((await run(["help", "--json", "task", "set"])).out).toBe(viaHelp.out);
    expect((await run(["help", "task", "set", "--project", "demo"])).out).toBe(viaHelp.out);
  });

  test("nf help --all prints every page", async () => {
    const all = await run(["help", "--all"]);
    expect(all.code).toBe(0);
    expect(all.out).toBe(`${HELP}\n`);
    expect(all.out.length).toBeGreaterThan(20_000);
  });

  test("help for an unknown command fails", async () => {
    const unknown = await run(["help", "frobnicate"]);
    expect(unknown.code).toBe(2);
    expect(unknown.err).toBe("nf: unknown command 'frobnicate' (see 'nf help')\n");
    expect((await run(["frobnicate", "--help"])).code).toBe(2);
  });

  test("help for an unknown subcommand names it and lists the valid ones", async () => {
    const valid = Object.keys(TASK_COMMANDS).join("|");
    const expected = `nf: unknown task subcommand 'foo' (${valid}) (see 'nf help')\n`;
    expect(await run(["task", "foo", "--help"])).toEqual({ code: 2, out: "", err: expected });
    expect(await run(["help", "task", "foo"])).toEqual({ code: 2, out: "", err: expected });
    expect((await run(["task", "set", "NF-001", "--help"])).out).toBe(`${page("task set")}\n`);
  });

  test("inherited object properties are not commands", async () => {
    const args = [
      ["constructor"],
      ["toString"],
      ["__proto__"],
      ["task", "constructor"],
      ["task", "toString"],
      ["task", "__proto__"],
      ["help", "constructor"],
      ["task", "constructor", "--help"],
    ];
    for (const argv of args) {
      const result = await run(argv);
      expect({ argv, code: result.code }).toEqual({ argv, code: 2 });
      expect(result.err).toMatch(/^nf: unknown /);
    }
  });
});

describe("-h as the value of an option", () => {
  test("is recorded as the value, and asks for help only where an option name stands", async () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), "nf-help-home-")));
    const cwd = realpathSync(mkdtempSync(join(tmpdir(), "nf-help-repo-")));
    const nf = async (args: string[]) => {
      let out = "";
      let err = "";
      const code = await main(
        args,
        { out: (text) => (out += text), err: (text) => (err += text), readStdin: async () => null },
        { NF_HOME: home, NF_OFFLINE: "1" },
        cwd,
      );
      return { code, out, err };
    };
    try {
      execFileSync("git", ["init", "-q", "-b", "main"], { cwd });
      expect((await nf(["init", "--prefix", "HV"])).code).toBe(0);
      const add = await nf(["task", "add", "--title", "-h", "--goal", "-g", "--acceptance", "-h"]);
      expect(add).toEqual({ code: 0, out: "HV-001  todo      -h\n", err: "" });

      expect(await nf(["task", "intervene", "HV-001", "--note", "-h"])).toEqual({
        code: 0,
        out: "HV-001  interventions 1\n",
        err: "",
      });
      const shown = await nf(["task", "show", "HV-001", "--events"]);
      expect(shown.out).toContain("goal: -g\n");
      expect(shown.out).toContain("  1. [unverified] -h\n");
      expect(shown.out).toMatch(/ user intervention {2}-h\n/);

      const intervenePage = { code: 0, out: `${page("task intervene")}\n`, err: "" };
      expect(await nf(["task", "intervene", "HV-001", "-h"])).toEqual(intervenePage);
      expect(await nf(["task", "intervene", "HV-001", "--note", "-h", "-h"])).toEqual(
        intervenePage,
      );
      expect(await nf(["task", "intervene", "HV-001", "--note=-h", "--help"])).toEqual(
        intervenePage,
      );
      expect(await nf(["task", "show", "HV-001", "--events", "-h"])).toEqual({
        code: 0,
        out: `${page("task show")}\n`,
        err: "",
      });
      expect(await nf(["task", "set", "HV-001", "--status", "-h"])).toEqual({
        code: 1,
        out: "",
        err: "nf: invalid status '-h' (one of proposed|todo|working|review|blocked|done|cancelled)\n",
      });
      expect(await nf(["question", "list", "--search", "-h"])).toEqual({
        code: 0,
        out: "no questions\n",
        err: "",
      });
    } finally {
      rmSync(home, { recursive: true, force: true });
      rmSync(cwd, { recursive: true, force: true });
    }
  }, 30_000);
});
