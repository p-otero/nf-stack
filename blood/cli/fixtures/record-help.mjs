// Writes `help_tests.blood` from the TS help.
// Run from the repository root: node --no-warnings blood/cli/fixtures/record-help.mjs
import { cliImport, list, lit, suite } from "./blood-test.mjs";

const { HELP_COMMANDS, helpIndex, resolveHelp } = await cliImport("help.ts");
const { renderPage } = await cliImport("help/model.ts");
const shown = (words) => {
  const found = resolveHelp(words);
  if (found === undefined) return "unknown";
  if ("page" in found) return found.page;
  const { command, name, valid } = found.unknownSubcommand;
  return `${command} '${name}' ${valid.join("|")}`;
};
const s = suite("help");
s.test("the pages stand in the same order", [["paths()", HELP_COMMANDS.join("\n")]]);
s.test("the index", [["help_index()", helpIndex()]]);
s.test("pages and what has none", [
  ["task"], ["task", "set"], ["task", "set", "NF-001"], ["task", "--ui"], ["task", ""], ["task", "foo"],
  ["attempt", "start"], ["policy"], ["stats", "task"], ["backup", "x"], ["serve", "now"], ["version"],
  ["nope"], [""], ["constructor"], ["task", "constructor"],
].map((words) => [`shown(${list(words)})`, shown(words)]));
const entry = {
  path: "ñu two", summary: "a  summary\twith   spaces", usage: "nf ñu two",
  flags: [
    ["--short", "x"],
    ["--a-very-long-flag-name <with-value>", `${"word ".repeat(30)}${"long".repeat(30)} end`],
    ["--emoji 😀", "日本 ".repeat(40)],
    ["--none", ""],
  ],
  notes: ["one", "", `${"palabra ñandú ".repeat(12)}`, "z".repeat(120)],
};
s.test("long rows wrap by UTF-16 length", [[
  `render_page(HelpEntry { path: ${lit(entry.path)}, summary: ${lit(entry.summary)}, usage: ${lit(entry.usage)}, flags: [${entry.flags.map(([a, b]) => `(${lit(a)}, ${lit(b)})`).join(", ")}], notes: ${list(entry.notes)} }, [])`,
  renderPage({ entry, children: [] }),
]]);
s.write([
  `priv fn paths() -> str { std.text.join([entry.path.clone() for entry in help_entries()], "\\n") }`,
  `priv fn shown(words: Vec<str>) -> str {
    match resolve_help(words) {
        .Page(page) => page,
        .UnknownSubcommand { command, name, valid } => "$command '$name' \${std.text.join(valid, "|")}",
        .UnknownCommand => "unknown",
    }
}`,
]);
