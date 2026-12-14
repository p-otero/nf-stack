import { describe, expect, test } from "bun:test";
import { COMMON } from "../src/args.ts";
import type { Spec } from "../src/args.ts";
import { COMMAND_SPECS, HIDDEN_FLAGS } from "../src/command-specs.ts";
import { dispatchedPaths } from "../src/dispatch.ts";
import { HELP, HELP_COMMANDS, HELP_ENTRIES, helpText } from "../src/help.ts";
import { main } from "../src/main.ts";

const SPECS: Record<string, Spec> = COMMAND_SPECS;

const flagsIn = (text: string): Set<string> =>
  new Set([...text.matchAll(/--([a-z][a-z0-9-]*)/g)].map((match) => match[1] ?? ""));

const page = (path: string): string => {
  const text = helpText(path.split(" "));
  if (text === undefined) throw new Error(`no help for '${path}'`);
  return text;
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
  });

  test("nf help <command> <sub> and nf <command> <sub> --help agree", async () => {
    const viaHelp = await run(["help", "task", "set"]);
    expect(viaHelp.code).toBe(0);
    expect(viaHelp.out).toBe(`${page("task set")}\n`);
    expect((await run(["task", "set", "--help"])).out).toBe(viaHelp.out);
    expect((await run(["task", "set", "NF-001", "--help"])).out).toBe(viaHelp.out);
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
});
