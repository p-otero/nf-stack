// node --no-warnings compare-sources.mjs <probe> [T3 database] [Pi sessions] [rate file] [nf home]
// With a T3 database it compares only that one, and prints counts instead of text.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import * as Effect from "../../../packages/core/node_modules/effect/dist/Effect.js";

const [probe, realT3, realPi, realRates, realHome] = process.argv.slice(2);
if (realT3 !== undefined) process.env.HIDE = "1";
const { compare, core, shown } = await import("./compare.mjs");
const { oddSessions, oddState, random } = await import("./odd-t3.mjs");

const root = resolve(import.meta.dirname, "../../..");
const base = mkdtempSync(join(tmpdir(), "nf-sources-"));
const write = (file, text) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
};
const sorted = (value) => {
  if (Array.isArray(value)) return value.map(sorted);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).toSorted().map((key) => [key, sorted(value[key])]));
};
/** Neither YAML parsers share their wording, nor SQLite versions theirs for a file that is no database. */
const unworded = (text) => text.replaceAll(/(yaml: )(?:(?!\\n {2}).)*?("\}$)/g, "$1...$2");
const normal = (text) => {
  if (text === "") return text;
  const value = sorted(JSON.parse(text));
  if (value !== null && typeof value === "object" && !("code" in value && "message" in value)) return JSON.stringify(value);
  return unworded(JSON.stringify(value));
};

const object = (map) => Object.fromEntries(map);
const book = (a) =>
  core.loadModelTraits(a[2]).pipe(
    Effect.flatMap((traits) =>
      core.loadPrices({
        home: a[0], litellmFile: a[1], traits, now: new Date(Number(a[3])), offline: a[4] === "offline", manual: JSON.parse(a[5]),
        fetchCatalog: () => Effect.fail(new core.NfError({ code: "price_catalog_unavailable", message: "OpenRouter catalog: HTTP 503" })),
      }),
    ),
  );
const answers = {
  roots: (file) => core.t3WorkspaceRoots(file),
  titles: (file, ...ids) => core.readThreadTitles(file, ids).pipe(Effect.map(object)),
  landed: (file, threadId, since, text) => core.findLandedMessage(file, { threadId, since, text: JSON.parse(text) }),
  delegations: (file, ...words) => {
    const at = words.indexOf("|");
    return core.readDelegations(file, { clientRequestIds: words.slice(0, at), parentThreadIds: words.slice(at + 1) }).pipe(Effect.map((read) => ({ ...read, threads: object(read.threads) })));
  },
  sent: (file, ...ids) => core.readSentRuns(file, ids).pipe(Effect.map((read) => object(read.runs))),
  activity: (file, ...ids) => core.readThreadActivity(file, ids).pipe(Effect.map((read) => ({ ...read, threads: object(read.threads) }))),
  t3: (file, turns, ...rest) =>
    book(rest).pipe(
      Effect.flatMap((prices) => core.readT3(file, turns === "turns", prices)),
      Effect.map((read) => ({ ...read, threads: object(read.threads), piFiles: object(read.piFiles), subagentThreads: [...read.subagentThreads].toSorted() })),
    ),
  pi: (folder, file, ...rest) =>
    Effect.gen(function* () {
      const prices = yield* book(rest);
      const files = file === "-" ? new Map() : (yield* core.readT3(file, false, prices)).piFiles;
      return yield* core.readPi(folder, prices, files);
    }),
  prices: (...a) => book(a).pipe(Effect.map((prices) => ({ date: prices.date, warnings: prices.warnings, sources: prices.sources, rates: a.slice(6).map((model) => prices.rates(model)) }))),
  traits: (text) => {
    const file = write(join(base, "given", "traits.yaml"), JSON.parse(text));
    return core.loadModelTraits(file);
  },
  capabilities: (text) => core.decodeCapabilities(JSON.parse(text), "stdin"),
};
/** A SQLite failure has a text and no nf code. */
const uncoded = (effect) => effect.pipe(Effect.catchIf((e) => e._tag === "SqlError", (e) => Effect.fail(new core.NfError({ code: "store_failed", message: core.errorText(e) }))));
const answer = async ([ask, ...rest]) => {
  const text = await shown(uncoded(answers[ask](...rest)));
  return text.replaceAll(JSON.stringify(join(base, "given", "traits.yaml")).slice(1, -1), "traits.yaml");
};

const TRAITS = join(root, "packages/core/src/policy/model-traits.yaml");
const NOW = String(Date.UTC(2026, 10, 16, 10));
const MANUAL = JSON.stringify({ "acme/model-b": { input_per_m: 3, output_per_m: 4.5 }, "x/Unknown": { input_per_m: 0.1, output_per_m: 0.7 } });

function invented() {
  const next = random(7);
  const home = join(base, "home");
  const catalog = readFileSync(join(root, "packages/core/test/fixtures/openrouter-models.json"), "utf8");
  const cache = Effect.runSync(core.parseOpenRouterModels(catalog, new Date(Date.UTC(2026, 10, 15))));
  write(join(home, "openrouter-models.json"), `${JSON.stringify(cache)}\n`);
  const old = { ...cache, fetched_at: "2026-01-01T00:00:00.000Z" };
  write(join(base, "home-old", "openrouter-models.json"), JSON.stringify(old));
  for (const [at, text] of ["{", "[]", '{"fetched_at":"x","models":{}}', '{"fetched_at":"2026-11-15","models":{"a":{"input":"1","output":2}}}', '{"fetched_at":"2026-11-15","models":{"a":{"input":1,"output":2}},"more":1}'].entries()) write(join(base, `home-${at}`, "openrouter-models.json"), text);
  const document = {
    "model-a": { input_cost_per_token: 1e-6, output_cost_per_token: 2e-6, cache_read_input_token_cost: 1e-7, cache_creation_input_token_cost: 1.25e-6 },
    "model-b": { input_cost_per_token: 3e-6 }, "acme/model-b": { input_cost_per_token: "3", output_cost_per_token: 1 }, "model-c": { input_cost_per_token: 0, output_cost_per_token: 0 }, text: "x", list: [1],
  };
  const rates = [{ fetchedAtMs: 1_767_225_600_000, document }, { fetchedAtMs: "x", document }, document, [1], 5, null, { document: [] }].map((value, at) => write(join(base, `rates-${at}.json`), JSON.stringify(value)));
  rates.push(write(join(base, "rates-bad.json"), "{"), join(base, "none.json"), base);
  const models = ["model-a", "ACME/Model-A", "model-b", "acme/model-b", "model-c[1m]", "opencode-go/glm-5.3-flash", "zai/glm-5.3", "x/unknown", "", "  ", "a/b/model-a", "pi/openai-codex/gpt-6.1-sol", "text"];
  const usual = [home, rates[0], TRAITS, NOW, "offline", MANUAL];
  const homes = [home, join(base, "home-old"), join(base, "none"), ...[0, 1, 2, 3, 4].map((at) => join(base, `home-${at}`))];

  const states = [
    ...[1, 2, 3, 4, 5, 6].map((seed) => oddState(join(base, `odd-${seed}.sqlite`), { seed })),
    oddState(join(base, "clean.sqlite"), { seed: 9, strange: 0, rows: 500 }),
    ...[["threads"], ["runs"], ["nodes"], ["turn_items"], ["provider_turns"], ["messages"], ["runtime_requests"], ["subagents"], ["provider_threads"], ["run_attempts"], ["projects"], ["nodes", "turn_items", "messages", "runtime_requests", "run_attempts", "subagents"]].map((without) => oddState(join(base, `without-${without.join("-")}.sqlite`), { seed: 5, rows: 120, without })),
  ];
  const locked = oddState(join(base, "wal.sqlite"), { seed: 11, rows: 100 });
  const writer = new DatabaseSync(locked);
  writer.exec("PRAGMA journal_mode = WAL; BEGIN IMMEDIATE; DELETE FROM orchestration_v2_projection_threads");
  states.push(locked, join(base, "absent.sqlite"), write(join(base, "text.sqlite"), "this is not a database at all, only a line of text that is long enough".repeat(20)), write(join(base, "empty.sqlite"), ""), base);

  const exact = states.slice(0, 7).flatMap((file) => {
    const db = new DatabaseSync(file, { readOnly: true });
    const rows = db.prepare("SELECT thread_id, created_at, payload_json FROM orchestration_v2_projection_messages WHERE role = 'user' AND json_valid(payload_json) AND json_extract(payload_json, '$.text') = 'hello' AND typeof(thread_id) = 'text' AND thread_id LIKE 'thread-%' AND created_at LIKE '20%Z' LIMIT 4").all();
    db.close();
    return rows.map((row) => ["landed", file, row.thread_id, row.created_at, JSON.stringify("hello")]);
  });
  const threads = Array.from({ length: 45 }, (_, n) => `thread-${n}`);
  const keys = ["key-1", "key-2", "key 3/ñ", "key-%", ...Array.from({ length: 9 }, (_, n) => `key-${n}`)];
  const some = (list, count) => Array.from({ length: count }, () => list[next(list.length)]);
  const sessions = join(base, "sessions");
  oddSessions(sessions, write);
  oddSessions(join(base, "more"), write, 5);
  const traits = readFileSync(TRAITS, "utf8");
  const tables = [
    traits, "", "{}", "[", "version: 2\n", traits.replace("limit: 6", "limit: 0"), traits.replace("limit: 6", "limit: 1.5"), traits.replace("[bounded, reasoning", "[bounded, bounded"), traits.replace("rank: 1,", "rank: 0,"), traits.replace("rank: 1,", "rank: x,"),
    traits.replace("reasoning_options: [thinking]", "reasoning_options: []"), traits.replace("deepseek/deepseek-v4.1-flash", "a:batch"), traits.replace('"opencode-go/deepseek-v4.1-flash"', '" "'), traits.replace("160000", "null"), traits.replace("160000", "'1'"), traits.replace("thinking: max", "thinking: [1]"),
  ];
  const payloads = [
    "{", "[]", "{}", '{"providers":{}}', '{"providers":[]}', '{"providers":[{}]}', '{"providers":[{"providerInstanceId":3}]}', '{"providers":[{"providerInstanceId":"a"}],"features":{}}',
    '{"providers":[{"providerInstanceId":"a","displayName":null,"canRunChildTask":true,"constraints":["Runs slowly","Instance is DISABLED here"],"models":[{"id":"m","label":"M","options":[{"id":"o","values":["a",true,2.50],"default":"a"},{"id":"p"}],"more":1},{"id":"n","label":null}]}]}',
    '{"providers":[{"providerInstanceId":"a","models":[{"id":"m","options":[{"id":"o","values":[null]}]}]}]}', '{"providers":[{"providerInstanceId":"a","models":[{"id":"m","options":[{"id":"o","default":{}}]}]}]}', '{"providers":[{"providerInstanceId":"a","canRunChildTask":"yes"}]}', '{"providers":[{"providerInstanceId":"a","constraints":[1]}]}', '{"providers":[{"providerInstanceId":"a","displayName":4}]}',
  ];
  return [
    ...exact,
    ...states.flatMap((file) => [
      ["roots", file], ["titles", file, ...threads, "thread-1"], ["titles", file], ["activity", file, ...threads], ["activity", file], ["activity", file, "absent"], ["activity", file, ...some(threads, 6)],
      ["delegations", file, ...keys, "|", ...threads], ["delegations", file, "|", "thread-3"], ["delegations", file, "key-1", "|"], ["delegations", file, "|"], ["sent", file, ...keys], ["sent", file],
      ...threads.slice(0, 12).flatMap((id) => [["landed", file, id, "2026-01-05T00:00:00.000Z", JSON.stringify("hello")], ["landed", file, id, "", JSON.stringify("a\nb ñ")]]),
      ["t3", file, "turns", ...usual], ["t3", file, "threads", ...usual],
    ]),
    ...states.slice(0, 3).flatMap((file) => [["pi", sessions, file, ...usual], ["pi", join(base, "more"), file, ...usual]]),
    ["pi", sessions, "-", ...usual], ["pi", join(base, "none"), "-", ...usual], ["pi", rates[0], "-", ...usual],
    ...homes.flatMap((folder) => ["offline", "online"].map((net) => ["prices", folder, rates[0], TRAITS, NOW, net, MANUAL, ...models])),
    ...rates.map((file) => ["prices", home, file, TRAITS, NOW, "offline", "{}", ...models]),
    ...tables.map((text) => ["traits", JSON.stringify(text)]),
    ...payloads.map((text) => ["capabilities", JSON.stringify(text)]),
  ];
}

function real() {
  const db = new DatabaseSync(realT3, { readOnly: true });
  const ids = (sql) => db.prepare(sql).all().map((row) => row.id);
  const threads = ids("SELECT thread_id AS id FROM orchestration_v2_projection_threads ORDER BY thread_id");
  const sends = ids("SELECT message_id AS id FROM orchestration_v2_projection_messages WHERE message_id LIKE '%:thread-send:%'").map((id) => decodeURIComponent(id.slice(id.lastIndexOf(":thread-send:") + 13)));
  const requests = threads.map((id) => decodeURIComponent(id).split(":delegate-task:")[1]).filter((id) => id !== undefined && !/[\t\n|]/.test(id));
  const messages = db.prepare("SELECT thread_id, created_at, payload_json FROM orchestration_v2_projection_messages WHERE role = 'user' ORDER BY message_id").all();
  const landed = messages.filter((_, at) => at % Math.ceil(messages.length / 250) === 0).map((row) => ["landed", realT3, row.thread_id, row.created_at, JSON.stringify(JSON.parse(row.payload_json).text ?? "")]);
  db.close();
  const home = join(base, "home");
  mkdirSync(home, { recursive: true });
  if (realHome !== undefined && existsSync(join(realHome, "openrouter-models.json"))) cpSync(join(realHome, "openrouter-models.json"), join(home, "openrouter-models.json"));
  const usual = [home, realRates ?? join(base, "none.json"), TRAITS, NOW, "offline", MANUAL];
  const groups = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, at) => list.slice(at * size, (at + 1) * size));
  console.log(`${threads.length} threads, ${sends.length} sends, ${requests.length} delegations, ${landed.length} of ${messages.length} user messages`);
  return [
    ["roots", realT3], ["titles", realT3, ...threads], ...groups(threads, 150).map((ids) => ["activity", realT3, ...ids]), ["delegations", realT3, ...requests, "|", ...threads], ["sent", realT3, ...sends.filter((id) => !/[\t\n]/.test(id))], ...landed,
    ["t3", realT3, "turns", ...usual],
    ...(realPi === undefined || realPi === "-" ? [] : [["pi", realPi, realT3, ...usual]]),
  ];
}

const good = await compare(probe, "sources", realT3 === undefined ? invented() : real(), answer, {}, normal);
console.log(`files kept in ${base}`);
process.exit(good ? 0 : 1);
