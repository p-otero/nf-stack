/** Repeatable numbers, so that a difference can be asked again. */
export const dice = (seed) => {
  let state = seed;
  const next = () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
  return {
    chance: (p) => next() < p,
    below: (n) => Math.floor(next() * n),
    pick: (list) => list[Math.floor(next() * list.length)],
  };
};

const PROVIDERS = ["pi", "codex", "claudeAgent", "ghost"];
const MODELS = ["opencode-go/deepseek-v4.1-flash", "openai/gpt-6.1-sol", "openai-codex/gpt-6.1-terra", "zai/glm-5.3", "gpt-6.1-sol", "claude-sonnet-5-5", "retired/model-x", "odd:one", "7", "true", "a b", "x [1m]", "it's", 'say "hi"', "1e5", "-dash", "#hash", "ends:", "ñandú/😀", "0x1F", "null", "a, b", "@at", "- x", "a #b", "a: b"];
const NAMES = ["bounded", "reasoning", "lookup", "review", "house", "7", "two words", "with:colon", "a, b", "true"];

const quoted = (d, text) => (d.chance(0.5) ? JSON.stringify(text) : `'${text.replaceAll("'", "''")}'`);
const plainEnough = (text, flow) =>
  /^[a-zñ][\w./ñú-]*$/i.test(text) && !/^(true|null)$/.test(text) && !(flow && /[[\]{},]/.test(text));
const word = (d, text, flow) => (plainEnough(text, flow) && d.chance(0.8) ? text : quoted(d, text));

const candidate = (d) => {
  const out = { provider: d.pick(PROVIDERS), model: d.pick(MODELS) };
  if (d.chance(0.5)) out.options = d.chance(0.1) ? {} : { thinking: d.pick(["max", "high", "7", "on # off"]), ...(d.chance(0.2) ? { fast: true, budget: d.pick([0.5, 1e21, 12]) } : {}) };
  if (d.chance(0.2)) out.max_options = { thinking: "high" };
  if (d.chance(0.12)) out.pinned = true;
  return out;
};

/** Candidates without a repeated route. */
export const candidates = (d, most) => {
  const list = new Map();
  for (let n = 1 + d.below(most); n > 0; n -= 1) {
    const one = candidate(d);
    list.set(`${one.provider}:${one.model}`, one);
  }
  return [...list.values()];
};

const flowMap = (d, entries, wide) => {
  if (entries.length === 0) return "{}";
  const parts = entries.map(([key, value]) => `${d.chance(0.1) ? JSON.stringify(key) : key}: ${value}`);
  const pad = wide ? " " : "";
  return `{${pad}${parts.join(", ")}${d.chance(0.05) ? "," : ""}${pad}}`;
};

const flowValue = (d, value) => {
  if (typeof value === "string") return word(d, value, true);
  if (Array.isArray(value)) return `[${value.map((one) => flowValue(d, one)).join(", ")}]`;
  if (typeof value === "object") return flowMap(d, Object.entries(value).map(([key, one]) => [key, flowValue(d, one)]), d.chance(0.8));
  return String(value);
};

const comment = (d, p) => (d.chance(p) ? `${" ".repeat(1 + d.below(12))}# note ${d.below(100)}` : "");

const blockCandidate = (d, one, at) => {
  const pad = " ".repeat(at);
  if (d.chance(0.7)) return [`${pad}- ${flowValue(d, one)}${comment(d, 0.2)}`];
  const lines = Object.entries(one).map(([key, value], index) => `${index === 0 ? `${pad}- ` : `${pad}  `}${key}: ${flowValue(d, value)}${comment(d, 0.15)}`);
  if (d.chance(0.1)) lines.push(`${pad}  # inside the item`);
  return lines;
};

const gap = (d, at) => {
  const lines = [];
  while (d.chance(0.12)) lines.push("");
  while (d.chance(0.14)) lines.push(`${" ".repeat(at)}# line ${d.below(100)}`);
  while (d.chance(0.06)) lines.push("");
  return lines;
};

const list = (d, key, items, at, step) => {
  const pad = " ".repeat(at);
  if (d.chance(0.12)) return [`${pad}${key}: ${flowValue(d, items)}${comment(d, 0.4)}`];
  const lines = [`${pad}${key}:${comment(d, 0.35)}`];
  const inner = at + (d.chance(0.15) ? 0 : step);
  for (const one of items) lines.push(...gap(d, inner), ...blockCandidate(d, one, inner));
  if (d.chance(0.12)) lines.push(`${" ".repeat(inner + 3)}# hanging`);
  if (d.chance(0.12)) lines.push(`${" ".repeat(inner)}# after the list`);
  return lines;
};

/** A valid policy written the way a person might: aligned comments, blank lines, mixed styles. */
export const policyText = (d) => {
  const step = d.pick([2, 2, 2, 3, 4]);
  const names = [...new Set(Array.from({ length: 1 + d.below(4) }, () => d.pick(NAMES)))];
  const profiles = [`profiles:${comment(d, 0.2)}`];
  for (const name of names) {
    const items = candidates(d, 4);
    const key = plainEnough(name, false) ? name : JSON.stringify(name);
    profiles.push(...gap(d, d.pick([0, step, step, step * 2])));
    if (d.chance(0.55)) {
      profiles.push(...list(d, key, items, step, step));
      continue;
    }
    profiles.push(`${" ".repeat(step)}${key}:${comment(d, 0.3)}`);
    const rules = [];
    if (d.chance(0.5)) rules.push(`max_output_per_m: ${d.pick([5, 15, 0.5])}`);
    if (d.chance(0.3)) rules.push("models: [ zai/glm-5.3, claude-sonnet-5-5 ]");
    const own = list(d, "candidates", items, step * 2, step);
    const written = rules.map((rule) => `${" ".repeat(step * 2)}${rule}${comment(d, 0.3)}`);
    profiles.push(...(d.chance(0.7) ? [...written, ...gap(d, step * 2), ...own] : [...own, ...gap(d, step * 2), ...written]));
  }
  const disabled = d.pick([
    ["disabled: []"],
    ["disabled: []   # none yet"],
    ['disabled: [ "pi:old/one" ]'],
    ["disabled:   # why", "  - pi:old/one   # tired", "  # below"],
    ["disabled:", "- pi:old/one"],
  ]);
  const sections = [
    ["version: 1"],
    ["analysis_mode: review    # review | autonomous"],
    profiles,
    disabled,
    ["context_transfer: { default: fresh, never_reuse_for: [ review ] }"],
    ["recovery:", "  pi_usage_limit_with_reset: schedule_task", "  max_repair_cycles: 2   # two", "  reasoning_escalations: 1"],
    ...(d.chance(0.4) ? [["notes: |", "  # not a comment", "  profiles: no", "", "  end"]] : []),
    ...(d.chance(0.2) ? [["about: 'it''s # fine", "  still text'"]] : []),
  ];
  if (d.chance(0.3)) sections.sort(() => (d.chance(0.5) ? 1 : -1));
  const lines = d.chance(0.6) ? ["# head", "", ...(d.chance(0.2) ? ["---"] : [])] : [];
  for (const section of sections) lines.push(...section, ...gap(d, 0));
  return `${lines.join(d.chance(0.15) ? "\r\n" : "\n")}${d.chance(0.9) ? "\n" : ""}`;
};

/** A proposal for `policy`, not always one that nf would make. */
export const proposalFor = (d, policy, file, hash) => {
  const profiles = Object.entries(policy.profiles).map(([name, profile]) => {
    const kept = profile.candidates.map((one) => ({ ...one, action: one.pinned !== true && d.chance(0.2) ? "remove" : "keep", reason: "r" }));
    if (d.chance(0.25)) return { name, action: "unchanged", candidates: kept };
    const known = new Set(kept.map((one) => `${one.provider}:${one.model}`));
    const added = candidates(d, 3).filter((one) => !known.has(`${one.provider}:${one.model}`));
    return { name, action: "update", candidates: [...kept, ...added.map((one) => ({ ...one, action: "add", reason: "r" }))] };
  });
  const fresh = d.pick(NAMES);
  if (d.chance(0.3) && policy.profiles[fresh] === undefined)
    profiles.push({ name: fresh, action: "create", candidates: candidates(d, 3).map((one) => ({ ...one, action: "add", reason: "r" })) });
  return {
    version: 2, environment: "local", policy_file: file, policy_hash: hash, profiles,
    disabled_add: d.chance(0.35) ? [d.pick(["pi:retired/model-x", "ghost:a b", "pi:x [1m]", "codex:odd:one"]), ...(d.chance(0.3) ? ["pi:old/one"] : [])] : [],
    unclassified: [], over_cap: [],
    summary: { add: 0, reorder: 0, remove: 0, unavailable: 0, over_cap: 0, disabled: 0, changed_profiles: 0 },
  };
};
