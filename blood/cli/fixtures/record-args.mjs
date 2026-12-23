// Writes `args_tests.blood` from what the TS parser answers.
// Run from the repository root: node --no-warnings blood/cli/fixtures/record-args.mjs
import { cliImport, coreImport, list, lit, opt, suite } from "./blood-test.mjs";

const Effect = await coreImport("effect/Effect");
const Result = await coreImport("effect/Result");
const { parse, portValue, readArgv } = await cliImport("args.ts");
const { COMMAND_SPECS } = await cliImport("command-specs.ts");
const { scanGlobals } = await cliImport("context.ts");
const settle = (effect, print) => {
  const result = Effect.runSync(Effect.result(effect));
  return Result.isSuccess(result) ? print(result.success) : `usage: ${result.failure.message}`;
};
const shown = (a) => `${JSON.stringify(Object.entries(a.values).map(([name, value]) => [name, ...(value === true ? [] : [value].flat())]))} ${JSON.stringify(a.positionals)}`;

const s = suite("args");
const parsed = (path, argv, max = 1) => [`parsed(${lit(path)}, ${list(argv)}, ${max})`, settle(parse(argv, COMMAND_SPECS[path], max), shown)];
const task = (...argv) => parsed("task add", argv, 0);
const set = (...argv) => parsed("task set", argv);

s.test("options and positionals mix, the last value wins and repeatable ones add up", [
  task(),
  task("--title", "A", "--goal=B", "--ui"),
  task("--title", "A", "--title", "B", "--acceptance", "one", "--acceptance=two", "--acceptance", ""),
  set("NF-001", "--reopen", "--reason", "why not"),
  set("--reopen", "NF-001"),
  set("--reason=a=b=c", "NF-001"),
  set("--reason=", "--evidence", ""),
  set("--json", "--json", "--project", "x", "--actor=user", "--help"),
  set("", "--ui"),
  set("-", "--ui"),
  set("--title", "ñandú 😀", "--goal=日本\nline"),
  parsed("attempt detach", ["NF-001-A1", "shot", "--delete-file"], 2),
]);
s.test("a double dash ends the options", [
  set("--", "--title"),
  set("--ui", "--", "-x", "--ui"),
  set("--", "--", "x"),
  set("--title", "--", "x"),
  set("x", "--"),
]);
s.test("a word with one dash is the value of a string option, a word with two is not", [
  set("--reason", "-x"),
  set("--reason", "-"),
  set("--reason", "-h", "NF-001"),
  set("--reason", "--title", "x"),
  set("--reason", "--"),
  set("--reason", "---"),
  set("--reason=--title"),
  set("--reason"),
  set("NF-001", "--project"),
  set("--project", "-1"),
]);
s.test("Node's words for what it refuses", [
  set("--nope"),
  set("--nope=1"),
  set("--nope", "value"),
  set("--=x"),
  set("--=x=y"),
  set("---title"),
  set("--Title", "x"),
  set("--no-reopen"),
  set("--reopen=yes"),
  set("--reopen="),
  set("--ui=false"),
  set("-x"),
  set("-xyz"),
  set("-t=1"),
  set("-ñu"),
  set("-😀"),
  set("-h"),
  set('-"'),
  set("--constructor"),
  set("--__proto__"),
  set("--toString", "x"),
  set("--año"),
  set('--q"uo\\te\u0001/'),
  set("--tab\there"),
  set("--two\nlines"),
  set("--title", "a", "--nope", "--reopen=1"),
  set("--title", "a", "--reopen=1", "--nope"),
]);
s.test("loose words past the limit are refused after the options are read", [
  task("extra"),
  task("--title", "a", "extra", "more"),
  set("NF-001", "NF-002"),
  set("NF-001", "", "x"),
  set("a", "b", "--nope"),
  parsed("attempt detach", ["a", "b", "c"], 2),
]);
s.test("the words help may stand in", [
  ["--title", "--help"],
  ["--title", "-h", "--help"],
  ["--reopen", "-h"],
  ["--title=x", "-h", "--", "--help"],
  ["--nope", "--help"],
  ["--title"],
  ["--project", "-h"],
].map((argv) => {
  const { args, optionWords } = readArgv(argv, COMMAND_SPECS["task set"]);
  return [`words(${list(argv)})`, `${JSON.stringify(args)} ${JSON.stringify(optionWords)}`];
}));

const from = (argv, name, extra = {}) => Effect.map(parse(argv, { ...COMMAND_SPECS["task set"], ...COMMAND_SPECS.clean, ...COMMAND_SPECS["task set"], ...extra }, 5), (a) => a);
const value = (call, argv, run) => [`value(${list(argv)}, ${lit(call)})`, settle(Effect.flatMap(from(argv), run), (x) => JSON.stringify(x ?? null))];
const number = (text) => [`counted(${lit(text)})`, settle(Effect.flatMap(parse(["--older-than", text], COMMAND_SPECS.clean, 0), (a) => a.int("older-than")), String)];
s.test("values are read or refused", [
  value("need title", ["--title", ""], (a) => a.need("title")),
  value("need title", [], (a) => a.need("title")),
  value("json blocker", ["--blocker", '{"b":1.0,"a":[null,true,"é"],"2":0,"1":1e21}'], (a) => a.json("blocker")),
  value("json blocker", ["--blocker", "{nope"], (a) => a.json("blocker")),
  value("json blocker", ["--blocker", ""], (a) => a.json("blocker")),
  value("json blocker", [], (a) => a.json("blocker")),
  value("pos 0", [], (a) => a.pos(0, "task")),
  value("pos 0", ["NF-1"], (a) => a.pos(0, "task")),
  value("pos 1", ["NF-1"], (a) => a.pos(1, "attachment")),
  value("override", [], (a) => a.overrideReason()),
  value("override", ["--reason", "x"], (a) => a.overrideReason()),
  value("override", ["--override"], (a) => a.overrideReason()),
  value("override", ["--override", "--reason", " \u00a0\n"], (a) => a.overrideReason()),
  value("override", ["--override", "--reason", "  because "], (a) => a.overrideReason()),
  value("actor", [], (a) => a.actor("worker")),
  value("actor", ["--actor", "user"], (a) => a.actor("worker")),
  value("actor", ["--actor", "User"], (a) => a.actor("worker")),
  value("actor", ["--actor", ""], (a) => a.actor("worker")),
  ...["0", "007", "12", "-1", "+1", "1.5", " 1", "1 ", "", "1e3", "٣", "9007199254740991"].map(number),
]);
const port = (text, least) => [`port(${opt(text)}, ${least})`, settle(portValue(text, 4646, least), String)];
s.test("a port is what Number makes of the text", [
  port(undefined, 1),
  ...["80", "0", "", " ", " 80 ", "1e3", "0x50", "0X5f", "0b101", "0o17", "+80", "-1", "-0", "80.0", "80.5", ".5e1", "5.", ".", "e1", "1e", "1_0", "0x", "0xg", "-0x5", "65535", "65536", "Infinity", "NaN", "abc", "8 0", "1e400", "\u00a08\ufeff"].flatMap((text) => [port(text, 0), port(text, 1)]),
]);
s.test("--json and --project are found before the command is known", [
  [],
  ["--json"],
  ["--", "--json", "--project", "x"],
  ["--project", "a", "--project=b"],
  ["--project=b", "--project", "a"],
  ["--project", "--json"],
  ["--project", "a", "--project"],
  ["--project", "-x"],
  ["--project="],
  ["--title", "--project", "x"],
  ["--json=1", "--projects", "x"],
].map((argv) => {
  const found = scanGlobals(argv);
  return [`globals(${list(argv)})`, `${found.json} ${JSON.stringify(found.project ?? null)}`];
}));
s.write([
  `priv fn shown_args(a: Args) -> str {
    let rows: Vec<Vec<str>> = []
    for given in a.given {
        let at: Option<u64> = .None
        for i in 0..rows.len() {
            if rows[i][0] == given.name { at = .Some(i) }
        }
        let repeats = option_named(command_options("task add") ?? [], given.name) is .Some(.Texts)
        if at is .Some(i) {
            if !repeats { rows[i].truncate(1) }
            if given.value is .Some(value) { rows[i].push(value.clone()) }
        } else {
            let row: Vec<str> = [given.name.clone()]
            if given.value is .Some(value) { row.push(value.clone()) }
            rows.push(row)
        }
    }
    "\${nf.contracts.encode(rows)} \${nf.contracts.encode(a.positionals)}"
}`,
  `priv fn parsed(path: str, argv: Vec<str>, most: u64) -> str {
    try { shown_args(parse(argv, path, most)?) } catch { UsageError { message } => "usage: $message" }
}`,
  `priv fn words(argv: Vec<str>) -> str {
    let found = read_argv(argv, command_options("task set") ?? [])
    "\${nf.contracts.encode(found.args)} \${nf.contracts.encode(found.option_words)}"
}`,
  `priv fn json_text(value: Option<std.json.Value>) -> str { if value is .Some(it) { nf.contracts.encode(it) } else { "null" } }`,
  `priv fn value_of(argv: Vec<str>, call: str) -> str fails { UsageError } {
    let a = parse(argv, "task set", 5)?
    match call {
        "need title" => nf.contracts.encode(a.need("title")?),
        "json blocker" => json_text(a.json("blocker")?),
        "pos 0" => nf.contracts.encode(a.pos(0, "task")?),
        "pos 1" => nf.contracts.encode(a.pos(1, "attachment")?),
        "override" => nf.contracts.encode(a.override_reason()?),
        _ => nf.contracts.encode(a.actor(.Worker)?),
    }
}`,
  `priv fn value(argv: Vec<str>, call: str) -> str {
    try { value_of(argv, call)? } catch { UsageError { message } => "usage: $message" }
}`,
  `priv fn counted(text: str) -> str {
    try { "\${parse(["--older-than", text.clone()], "clean", 0)?.int("older-than")? ?? -1}" } catch { UsageError { message } => "usage: $message" }
}`,
  `priv fn port(text: Option<str>, least: i64) -> str {
    try { "\${port_value(text, 4646, least)?}" } catch { UsageError { message } => "usage: $message" }
}`,
  `priv fn globals(argv: Vec<str>) -> str {
    let found = scan_globals(argv)
    "\${found.json} \${nf.contracts.encode(found.project)}"
}`,
]);
