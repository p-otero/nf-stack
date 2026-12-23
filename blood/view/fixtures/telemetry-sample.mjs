import { read } from "./blood-test.mjs";
import { zone } from "./zones.mjs";

const q = (value, quality = "measured") => ({ value, quality: value === null ? "unknown" : quality });
const cost = (base, repair, median = null, quality = "estimated") => ({
  ...q(base === null ? null : base + repair, quality), base: q(base, quality), repair: q(repair, quality), median: q(median, quality),
});
const metrics = (over = {}) => ({
  tasks: 3, n: 3, firstPass: { accepted: 2, total: 3 }, costToAcceptance: cost(1.2, 0.3, 0.45), costPerAcceptedTask: q(0.5, "estimated"),
  tokens: q(1_234_567), cacheRead: q(900_000), cacheShare: 0.734, repairs: 1, spawns: 4, ...over,
});
const row = (id, kind, color, over = {}, share = { cost: 0.4, tokens: 0.3 }) => ({ entity: { id, label: id, kind, color }, ...metrics(over), share });
const daily = (days, from = "2026-11-28") => Array.from({ length: days }, (_, i) => ({
  date: new Date(Date.parse(from) + i * 86_400_000).toISOString().slice(0, 10), workers: q(i % 7 === 3 ? null : ((i * 37) % 11) / 4), coordination: q(((i * 13) % 5) / 10),
}));
const context = (mode, over) => ({ mode, ...metrics(over), attempts: { newWork: 2, repair: 1 } });
const model = (id, share) => ({ id, tokens: q(1000), cacheRead: q(share === null ? null : share * 1000), cacheShare: share, unpriced: 0 });
const full = {
  range: { from: "2026-11-28T00:00:00.000Z", to: "2026-12-23T23:30:00.000Z" }, groupBy: "strategy",
  rows: [
    row("build by glm review by sol", "strategy", 1), row("T-10 solo", "strategy", 2, { tasks: 12, n: 12, costToAcceptance: cost(7.31, 0), costPerAcceptedTask: q(3.4), firstPass: { accepted: 5, total: 12 }, cacheShare: 0.004 }, { cost: 0.004, tokens: null }),
    row("T-9 solo", "strategy", 3, { tasks: 40, n: 40, costToAcceptance: cost(null, null), costPerAcceptedTask: q(null), firstPass: { accepted: 40, total: 40 }, cacheShare: null, cacheRead: q(null), tokens: q(null) }, { cost: null, tokens: null }),
    row("Éclair", "strategy", 4, { tasks: 1, n: 0, costToAcceptance: cost(0.0006, 0.03), costPerAcceptedTask: q(0.0306), firstPass: { accepted: 0, total: 0 } }, { cost: 0.996, tokens: 0.2 }),
    row("coordination", "coordination", null, { tasks: 0, n: 0, costToAcceptance: cost(9, 0), firstPass: { accepted: 0, total: 0 } }),
    row("eclair two", "strategy", 5, { tasks: 7, n: 7, costToAcceptance: cost(0.5, 2.5), costPerAcceptedTask: q(0.25), firstPass: { accepted: 0, total: 7 } }, { cost: 1.4, tokens: 1 }),
  ],
  totals: { ...metrics({ tasks: 1063, n: 62, firstPass: { accepted: 47, total: 62 } }), coordination: { cost: q(9, "estimated"), tokens: q(10), spawns: 2 } },
  unpriced: { events: 0, tokens: null },
  cache: {
    contexts: [context("fresh", {}), context("reuse", { n: 40, tasks: 1, costPerAcceptedTask: q(2), costToAcceptance: cost(0.4, 0.9), cacheShare: 0.98 }), context("fork", { n: 0, costPerAcceptedTask: q(null), costToAcceptance: cost(null, null), cacheShare: null, firstPass: { accepted: 0, total: 0 } })],
    models: ["harbor-sonnet-long-name-here", "gpt", "glm-5", "a", "b", "c", "d"].map((id, i) => model(id, i === 3 ? null : i / 7)),
    totals: { tokens: q(10), cacheRead: q(5), cacheShare: 0.5, savings: q(3.456, "estimated"), unpriced: 12_345 },
  },
  daily: daily(26), price_sources: [],
};
const empty = { ...full, rows: [], cache: { ...full.cache, contexts: [], models: [], totals: { ...full.cache.totals, savings: q(null), unpriced: null } }, daily: [], unpriced: { events: 1, tokens: 5 },
  totals: { ...metrics({ tasks: 0, n: 0, firstPass: { accepted: 0, total: 0 }, costToAcceptance: cost(null, null), tokens: q(null) }), coordination: { cost: q(null), tokens: q(null), spawns: 0 } } };
const zeroes = { ...full, rows: [row("free", "model", 2, { costToAcceptance: cost(0, 0), costPerAcceptedTask: q(0) })], daily: daily(1).map((x) => ({ ...x, workers: q(0), coordination: q(0) })) };
export const views = { full, empty, zeroes };
export const setup = [...Object.entries(views).map(([name, view]) => `let ${name} = ${read("nf.contracts.TelemetryView", view)}`), `let madrid = ${read("Zone", zone("Europe/Madrid"))}`];
