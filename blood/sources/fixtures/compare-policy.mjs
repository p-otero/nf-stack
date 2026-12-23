import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import * as Effect from "../../../packages/core/node_modules/effect/dist/Effect.js";
import { parseDocument } from "../../../packages/core/node_modules/yaml/dist/index.js";
import { compare, core, shown } from "./compare.mjs";
import { candidates, dice, policyText, proposalFor } from "./odd-policy.mjs";

const [probe, realPolicy, ratesFile, realHome] = process.argv.slice(2);
const root = join(import.meta.dirname, "../../..");
const base = mkdtempSync(join(tmpdir(), "nf-policy-"));
const write = (file, text) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
};
const read = (path) => readFileSync(join(root, path), "utf8");
const hash = (text) => createHash("sha256").update(text).digest("hex");

const AT = Date.parse("2026-11-16T10:00:00.000Z");
const TRAITS = join(root, "packages/core/src/policy/model-traits.yaml");
const TEMPLATE = join(root, "skills/nf-meta/references/policy.example.yaml");
const template = readFileSync(TEMPLATE, "utf8");
const run = (effect) => Effect.runPromise(effect);

/** The text as `yaml` writes it: Blood edits in place, TypeScript writes the whole file again. */
const rewritten = (text) => parseDocument(text).toString({ lineWidth: 0 });
/** Read again, a comment line takes the indentation of the one above it, keeps a carriage return and changes how many blank lines follow it. */
const loose = (text) => text.replaceAll("\r", "").replace(/^ +#/gm, "#").replace(/\n{3,}/g, "\n\n").replace(/\n+$/, "\n");
const normal = (text) => {
  const other = text.replaceAll("blood-home", "home").replaceAll("ts-home", "home").replace(/yaml: .*"\}$/s, 'yaml: *"}');
  if (!/"(raw|text)":/.test(other)) return other;
  const { result, raw, text: written, copy } = JSON.parse(other);
  return JSON.stringify({ result, text: loose(written ?? rewritten(raw)), copy });
};

const book = (words) =>
  core.loadModelTraits(words[3]).pipe(
    Effect.flatMap((traits) =>
      core.loadPrices({ home: words[1], litellmFile: words[2], traits, now: new Date(Number(words[4])), offline: true, manual: JSON.parse(words[6]) }),
    ),
  );

const answers = {
  parse: ([, file]) => shown(core.parsePolicy(readFileSync(file, "utf8"), "p")),
  home: ([, home]) =>
    shown(
      Effect.gen(function* () {
        const prices = yield* core.loadPolicyPrices(home);
        return { file: core.policyFile(home), loaded: yield* core.loadPolicy(home), prices };
      }),
    ),
  ensure: ([, home, from]) => shown(core.ensurePolicyFile(home.replace("blood-home", "ts-home"), from)),
  plan: (words) => {
    const [, , , , now, , , policyPath, catalogPath, blocksPath, environment, order] = words;
    return shown(
      Effect.gen(function* () {
        const prices = yield* book(words);
        const payload = yield* core.decodeCapabilities(readFileSync(catalogPath, "utf8"), "stdin");
        const text = policyPath === "-" ? null : readFileSync(policyPath, "utf8");
        return core.buildProposal({
          policy: text === null ? null : yield* core.parsePolicy(text, "p"),
          environment, policyFile: policyPath, policyHash: text === null ? null : core.contentHash(text),
          catalog: core.mergeCatalog(null, environment, payload, "2026-11-16T10:00:00.000Z"),
          traits: yield* core.loadModelTraits(), blocks: JSON.parse(readFileSync(blocksPath, "utf8")),
          prices, nowMs: Number(now), reorder: order === "reorder",
        });
      }),
    );
  },
  apply: async ([, home, from, proposal, now]) => {
    const own = home.replace("blood-home", "ts-home");
    const result = await shown(
      core.applyPolicy({ home: own, template: from, text: readFileSync(proposal.replace("blood-home", "ts-home"), "utf8"), source: "given", now: new Date(Number(now)) }),
    );
    if (result.startsWith('{"code"')) return result;
    const done = JSON.parse(result);
    return JSON.stringify({ result: done, text: readFileSync(done.file, "utf8"), copy: done.backup === null ? null : readFileSync(done.backup, "utf8") });
  },
};

const questions = [];
const parsed = [];
const addPolicy = (text) => {
  const file = write(join(base, "policies", `${parsed.length}.yaml`), text);
  parsed.push(file);
  questions.push(["parse", file]);
  return file;
};

const count = Number(process.env.COUNT ?? 300);
const real = realPolicy !== undefined && existsSync(realPolicy) ? readFileSync(realPolicy, "utf8") : undefined;
const whole = [template, ...(real === undefined ? [] : [real])].map(addPolicy);
const LINES = ["", "x", "  - 1", "version: 2", "profiles: []", "profiles: {}", "disabled: x", "disabled: [ a ]", "prices: { a: 1 }", "prices: { a: { input_per_m: 1 } }", "limits: { max_writers: 0, per_route: { x: 0 } }", "limits: 3", "review_gate: { default: sample }", "review_gate: { sample_rate: 2, ignore_paths: [ ' ' ], always_when: { diff_lines_over: -1, paths: [ '' ], kinds: [ nope ] } }", "review_gate: { never_when: { diff_lines_under: -3 }, note_paths: [ x, '' ] }", "recovery: { max_repair_cycles: 1.5 }", "context_transfer: { default: hot, never_reuse_for: 1 }", "    max_input_per_m: -1", "    max_output_per_m: 0", "    models: [ '' ]", "    candidates: []", "    requires_approval: 7", "\tprofiles: x"];
const templateLines = template.split("\n").filter((line) => !/^\s*(#|$)/.test(line));
for (const line of LINES)
  for (let at = 0; at < templateLines.length; at += process.env.WIDE === undefined ? 5 : 1) {
    addPolicy([...templateLines.slice(0, at), line, ...templateLines.slice(at)].join("\n"));
    addPolicy([...templateLines.slice(0, at), line, ...templateLines.slice(at + 1)].join("\n"));
  }
for (const line of LINES) addPolicy(`version: 1\nanalysis_mode: review\nprofiles:\n  a:\n    - { provider: x, model: y }\ndisabled: []\ncontext_transfer: { default: fresh, never_reuse_for: [] }\nrecovery: { pi_usage_limit_with_reset: x, max_repair_cycles: 2, reasoning_escalations: 1 }\n${line}\n`);

const homes = [join(base, "h-none"), join(base, "h-bad"), join(base, "h-good"), join(base, "h-prices")];
write(join(homes[1], "policy.yaml"), "version: 3\n");
write(join(homes[2], "policy.yaml"), template);
write(join(homes[3], "policy.yaml"), template.replace("prices: {}", 'prices: { "pi/x": { input_per_m: 3, output_per_m: 4.5 } }'));
for (const home of homes) questions.push(["home", home]);
questions.push(["ensure", join(base, "blood-home-new", "deep"), TEMPLATE], ["ensure", join(base, "blood-home-none"), join(base, "nothing.yaml")], ["ensure", homes[2], TEMPLATE]);

const payloads = ["local", "frontier", "unknown", "vps", "search"].map((name) => join(root, `packages/core/test/fixtures/t3-capabilities-${name}.json`));
const rate = (input, output) => ({ input_cost_per_token: input, output_cost_per_token: output });
const rates = write(join(base, "rates.json"), JSON.stringify({ fetchedAtMs: AT, document: {
  "gpt-6-astra": rate(1e-5, 5e-5), "claude-fable-5-2": rate(8e-6, 4e-5), "claude-opus-5-5": rate(4e-6, 2e-5), "gpt-6.1-sol": rate(2e-6, 1e-5),
  "claude-sonnet-5-5": rate(2e-6, 1e-5), "gpt-6.1-terra": rate(1.00005e-6, 5e-6), "zai/glm-5.3": rate(1.4e-6, 4.4e-6), "gpt-6-luna": rate(1e-7, 5e-7), "claude-haiku-5-5": rate(1e-7, 5e-7),
} }));
const none = write(join(base, "no-rates.json"), "{}");
const block = (model, more) => ({ provider_instance_id: "pi", model, reason: "quota", source: "manual", attempt: null, reset_at: null, ends_at: null, probe_after: "2026-11-16T10:45:00.000Z", evidence: null, blocked_at: "2026-11-16T09:00:00.000Z", ...more });
const blockFiles = [[], [block("openai/gpt-6.1-sol", { ends_at: "2999-01-01T00:00:00Z" }), block("zai/glm-5.3", {})], [block("zai/glm-5.3", { ends_at: "2026-01-01T00:00:00Z" }), block("openai-codex/gpt-6-luna", { reason: "auth", source: "auto" })]].map((list, at) => write(join(base, `blocks-${at}.json`), JSON.stringify(list)));
const cache = join(base, "price-home");
mkdirSync(cache, { recursive: true });
if (realHome !== undefined && existsSync(join(realHome, "openrouter-models.json"))) cpSync(join(realHome, "openrouter-models.json"), join(cache, "openrouter-models.json"));
const d = dice(Number(process.env.SEED ?? 11));
const odd = Array.from({ length: count }, () => policyText(d));
const oddFiles = odd.map(addPolicy);
const plan = (policy, payload, blocks, order, given = rates) =>
  questions.push(["plan", cache, given, TRAITS, String(AT), "offline", d.chance(0.3) ? '{"pi/opencode-go/glm-5.3-flash":{"input_per_m":1,"output_per_m":2}}' : "{}", policy, payload, blocks, "local", order]);
for (const policy of ["-", ...whole])
  for (const payload of payloads)
    for (const blocks of blockFiles)
      for (const order of ["keep", "reorder"]) {
        plan(policy, payload, blocks, order);
        plan(policy, payload, blocks, order, ratesFile ?? none);
      }
for (const policy of oddFiles) plan(policy, d.pick(payloads), d.pick(blockFiles), d.pick(["keep", "reorder"]), d.pick([rates, none]));

let made = 0;
/** One proposal in two equal homes, one for each side. */
const apply = (text, change = (proposal) => JSON.stringify(proposal), policy = null, from = TEMPLATE) => {
  const homesOf = ["blood-home", "ts-home"].map((name) => join(base, "apply", String(made), name));
  made += 1;
  const state = JSON.stringify(d.below(1e9));
  for (const home of homesOf) {
    const file = join(home, "policy.yaml");
    mkdirSync(home, { recursive: true });
    if (text !== null) writeFileSync(file, text);
    if (made % 9 === 0) writeFileSync(`${file}.bak-20261116T100000Z`, "older");
    if (made % 18 === 0) writeFileSync(`${file}.bak-20261116T100000Z-2`, "later");
    const proposal = proposalFor(dice(Number(state)), policy ?? { profiles: {} }, file, text === null ? null : hash(text));
    write(join(home, "given.json"), change(proposal, file));
  }
  questions.push(["apply", homesOf[0], from, join(homesOf[0], "given.json"), String(AT)]);
};
for (const text of [template, ...(real === undefined ? [] : [real]), ...odd]) {
  const policy = await run(core.parsePolicy(text, "p"));
  for (let n = text === template || text === real ? 40 : 2; n > 0; n -= 1) apply(text, undefined, policy);
}
const seeded = { profiles: { bounded: { candidates: candidates(d, 3) } } };
for (let n = 0; n < 40; n += 1) apply(null, undefined, seeded);
const good = await run(core.parsePolicy(template, "p"));
const refusals = [
  () => "{", () => "[]", () => "null",
  (p) => JSON.stringify({ ...p, version: 1 }), (p) => JSON.stringify({ ...p, policy_hash: 3 }), (p) => JSON.stringify({ ...p, summary: {} }),
  (p) => JSON.stringify({ ...p, policy_hash: "x" }), (p) => JSON.stringify({ ...p, policy_file: "other/policy.yaml" }),
  (p, file) => JSON.stringify({ ...p, policy_file: join(dirname(file), "x", "..", "policy.yaml") }),
  (p) => JSON.stringify({ ...p, disabled_add: ["nothing"] }), (p) => JSON.stringify({ ...p, profiles: [{ name: "bounded", action: "update", candidates: [] }] }),
  (p) => JSON.stringify({ ...p, profiles: [{ name: "bounded", action: "other", candidates: [] }] }), (p) => JSON.stringify({ ...p, profiles: [{ name: "b", action: "create", candidates: [{ provider: "x" }] }] }),
  (p) => JSON.stringify({ ...p, extra: 1 }), (p) => JSON.stringify({ ...p, profiles: [] }),
];
for (const change of refusals) apply(template, change, good);
const pinned = template.replace("options: { thinking: max } }", "options: { thinking: max }, pinned: true }");
apply(pinned, (p) => JSON.stringify({ ...p, profiles: p.profiles.map((one) => ({ ...one, action: "update", candidates: one.candidates.toReversed() })) }), good);
apply(pinned, (p) => JSON.stringify({ ...p, profiles: [] }), good);
apply(null, undefined, seeded, join(base, "no-template.yaml"));
for (const text of ["profiles: {}\n", "profiles: { a: [] }   # flow\ndisabled: []\n", "\tx: [\n", "# only a comment\nprofiles:\n  a:\n  - { provider: x, model: y }\n"]) apply(null, undefined, seeded, write(join(base, `template-${text.length}.yaml`), text));

const equal = await compare(probe, "policy", questions, (words) => answers[words[0]](words), {}, normal);
console.log(`files kept in ${base}`);
process.exitCode = equal ? 0 : 1;
