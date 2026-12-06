import { describe, expect, test } from "bun:test";
import { lintBrief } from "../src/index.ts";

const DEFINER = `# Worker brief

Do not name a UI library or SDK in the brief.

Never patch installed library versions.
`;

describe("lintBrief", () => {
  test("flags the round-1 line the coordinator added after misreading its brief", () => {
    const worker = `${DEFINER}
Do not add, name or pin any UI library or SDK beyond what the scaffold installs
`;
    const result = lintBrief(DEFINER, worker);
    expect(result.checked).toBe(3);
    expect(result.added).toEqual([
      {
        line: 7,
        text: "Do not add, name or pin any UI library or SDK beyond what the scaffold installs",
      },
    ]);
  });

  test("ignores the same constraint written with another case, punctuation or bullet", () => {
    const source = "  -   NEVER  name a UI library.\n";
    const worker = "* **Never name a UI library**\n";
    expect(lintBrief(source, worker)).toEqual({ checked: 1, added: [] });
  });

  test("ignores a worker line the source brief contains", () => {
    const source = "Do not name a UI library or SDK in the brief.\n";
    expect(lintBrief(source, "Do not name a UI library.\n")).toEqual({ checked: 1, added: [] });
  });

  test("reports a prohibition the source does not carry", () => {
    const worker = "- Do not name a UI library or SDK in the brief.\n- Never edit the lockfile\n";
    expect(lintBrief(DEFINER, worker)).toEqual({
      checked: 2,
      added: [{ line: 2, text: "- Never edit the lockfile" }],
    });
  });

  test("detects every prohibition wording, case-insensitively and behind markdown prefixes", () => {
    const worker = [
      "Never add a dependency",
      "### FORBIDDEN: change the lockfile",
      "> 1. Do not run the formatter",
      "It's wrong, don't do it",
      "You must not edit generated files",
      "You may not bump versions",
      "No extra SDK beyond the scaffold",
      "Editing the lockfile is prohibited",
      "- [ ] May not skip tests",
    ].join("\n");
    expect(lintBrief("", worker).added.map((item) => item.line)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9,
    ]);
  });

  test("a line without prohibition wording is not a constraint", () => {
    const worker = [
      "Add the tests.",
      "This is not required.",
      "Whenever the build fails, retry once.",
      "A notable change.",
    ].join("\n");
    expect(lintBrief("", worker)).toEqual({ checked: 0, added: [] });
  });

  test("reports the line numbers of a CRLF brief", () => {
    const worker = "Do not name a UI library.\r\n\r\nMust not pin versions.\r\n";
    expect(lintBrief("Do not name a UI library.\r\n", worker)).toEqual({
      checked: 2,
      added: [{ line: 3, text: "Must not pin versions." }],
    });
  });
});
