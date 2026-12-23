import { float, lit, opt, read, suite, variant, wire } from "./blood-test.mjs";
import { formatFileSize } from "@/components/ui/attachment-thumb";
import { usageFormatter, usageLabels, usageMetrics } from "@/components/ui/usage";
import { formatQuantity } from "@/lib/quantity";
import { formatElapsed, formatInstant, formatRelative, formatTimeSpan } from "@/lib/time";

const { test, write } = suite("text");
const numbers = [
  0, -0, 1, -1, 0.1, 0.5, 1.005, 1.045, 2.675, 0.045, 0.0005, 0.00049, 0.00000049, 9.995, 99.995, 999, 999.5, 999.95,
  999.949, 1000, 1234.5678, 12345, -12345.678, 99949, 99950, 99999, 999949, 999950, 1e6, 1.25e6, 1.35e6, 123456789,
  999.95e6, 1e9, 1.05e12, 999.95e12, 1e15, 12345e12, 1e16, 1e21, 1.7976931348623157e308, 5e-324, 1e-7, 0.30000000000000004, NaN,
  Infinity, -Infinity,
];
const asNumber = (x) => (x === Infinity ? "std.f64.INFINITY" : x === -Infinity ? "-std.f64.INFINITY" : float(x));
const each = (name, options) =>
  numbers.map((x) => [name(asNumber(x)), new Intl.NumberFormat("en", options).format(x)]);
test("numbers read as Intl writes them", [
  ...each((x) => `format_decimal(${x})`),
  ...each((x) => `format_usd(${x})`, { style: "currency", currency: "USD" }),
  ...[4, 6].flatMap((n) =>
    each((x) => `format_usd(${x}, ${n})`, { style: "currency", currency: "USD", maximumFractionDigits: n }),
  ),
  ...each((x) => `format_percent(${x})`, { style: "percent", maximumFractionDigits: 0 }),
  ...each((x) => `format_significant(${x}, 3)`, { maximumSignificantDigits: 3 }),
  ...each((x) => `format_compact(${x})`, { notation: "compact", maximumFractionDigits: 1 }),
]);

const units = ["second", "minute", "hour", "day", "week", "month", "year", "byte", "kilobyte", "megabyte", "gigabyte", "terabyte", "millisecond"];
test("units read as Intl writes them", [
  ...units.flatMap((unit) =>
    ["long", "short", "narrow"].flatMap((unitDisplay) =>
      (unit === "millisecond" && unitDisplay !== "long" ? [] : [0, 1, 1.04, 1.5, 2, 1234.56]).map((x) => [
        `format_unit(${float(x)}, "${unit}", ${variant(unitDisplay)}, 1)`,
        new Intl.NumberFormat("en", { style: "unit", unit, unitDisplay, maximumFractionDigits: 1 }).format(x),
      ]),
    ),
  ),
]);
test(
  "file sizes",
  [0, 1, 999, 1000, 1049, 1050, 999949, 999950, 2_400_000, 5e9, 7.25e12, 9e15].map((x) => [
    `format_file_size(${x})`,
    formatFileSize(x, "en"),
  ]),
);

const [S, M, H, D] = [1000, 60_000, 3_600_000, 86_400_000];
const gaps = [
  0, 1, 400, 499, 500, 501, 999, S, 1499, 1500, 1501, 29 * S, 59 * S, 59_499, 59_500, 59_999, M, 89_999, 90_000, 90_001, 5 * M,
  59 * M + 29_999, 59 * M + 30_000, H - 1, H, 1.5 * H, 5 * H, 23.5 * H, D - 1, D, 1.5 * D - 1, 1.5 * D, 2 * D, 6.5 * D, 7 * D - 1,
  7 * D, 10 * D, 10.5 * D, 14 * D, 29 * D, 30 * D - 1, 30 * D, 44 * D, 45 * D, 60 * D, 364 * D, 365 * D - 1, 365 * D, 500 * D, 547.5 * D,
  800 * D, 365 * 1200 * D,
];
const now = Date.UTC(2026, 11, 23, 14, 5, 9, 250);
test("relative times", [
  ...["long", "short", "narrow"].flatMap((style) =>
    [...gaps, ...gaps.map((x) => -x)].map((gap) => [
      `format_relative_ms(${now - gap}, ${now}, ${variant(style)})`,
      formatRelative(now - gap, { now, locale: "en", style }),
    ]),
  ),
  ...["2026-12-23T14:00:00Z", "2026-12-22T14:00:00+01:00", "", "yesterday", "2026-13-01"].map((at) => [
    `format_relative(${lit(at)}, ${now})`,
    formatRelative(at, { now, locale: "en" }),
  ]),
]);
test("elapsed times", [
  ...[...gaps, -1, -D].map((gap) => [`format_elapsed_ms(${now - gap}, ${now})`, formatElapsed(now - gap, { now, locale: "en" })]),
  [`format_elapsed("no date", ${now})`, formatElapsed("no date", { now, locale: "en" })],
]);
const spans = [
  {},
  { style: "long" },
  { style: "short" },
  { maxUnits: 1 },
  { maxUnits: 4 },
  { smallestUnit: "minute" },
  { largestUnit: "hour" },
  { largestUnit: "hour", smallestUnit: "minute", maxUnits: 3 },
  { largestUnit: "second", smallestUnit: "hour" },
  { maxUnits: 0 },
];
test("lengths of time", [
  ...spans.flatMap((options) =>
    [0, 999, S, 61 * S, H, H + 5 * S, 89 * M, D, D + 5 * M, 2 * D + 3 * H + 4 * M + 5 * S, 60 * D, -90 * M].map((ms) => [
      `format_time_span(${[ms, variant(options.style ?? "narrow"), options.maxUnits ?? 2, variant(options.smallestUnit ?? "second"), variant(options.largestUnit ?? "day")].join(", ")})`,
      formatTimeSpan(ms, { locale: "en", ...options }),
    ]),
  ),
]);

/** The changes of offset of a zone between two years, as the page's host has to give them. */
const zone = (name, from = 2024, to = 2028) => {
  const format = new Intl.DateTimeFormat("en", { timeZone: name, timeZoneName: "short" });
  const offset = new Intl.DateTimeFormat("en", { timeZone: name, timeZoneName: "longOffset" });
  const part = (f, t) => f.formatToParts(t).find((x) => x.type === "timeZoneName").value;
  const minutes = (t) => {
    const [, sign, h, m] = /GMT(?:([+-])(\d+):(\d+))?/.exec(part(offset, t));
    return sign ? (sign === "-" ? -1 : 1) * (Number(h) * 60 + Number(m)) : 0;
  };
  const spans = [];
  for (let t = Date.UTC(from, 0, 1); t < Date.UTC(to, 0, 1); t += H / 2) {
    const last = spans.at(-1);
    const offset_minutes = minutes(t);
    if (last?.offset_minutes === offset_minutes) continue;
    const label = part(format, t);
    spans.push({ from_ms: t, offset_minutes, label: label.startsWith("GMT") ? null : label });
  }
  return { name: format.resolvedOptions().timeZone, spans };
};
const zones = [
  "Europe/Madrid", "UTC", "Europe/London", "America/New_York", "America/Los_Angeles", "Asia/Kolkata", "Asia/Kathmandu", "Australia/Lord_Howe",
  "America/St_Johns", "Pacific/Kiritimati", "Pacific/Pago_Pago", "Africa/Casablanca",
];
const instants = [
  "2026-12-23T14:05:09Z", "2026-12-31T23:30:00Z", "2027-01-01T00:00:00Z", "2026-03-29T00:59:59Z", "2026-03-29T01:00:00Z",
  "2026-10-25T00:59:59Z", "2026-10-25T01:00:00Z", "2026-03-08T06:59:59Z", "2026-03-08T07:00:00Z", "2026-07-01T11:59:00Z", "2026-07-01T12:00:00Z",
  "2024-02-29T12:00:00+02:00", "2026-02-28T23:59:59.999Z",
];
const setup = ['let madrid = ' + read("Zone", zone("Europe/Madrid"))];
test(
  "instants in every zone, seen from Madrid",
  zones.flatMap((name, i) => instants.map((at) => [`format_instant(${lit(at)}, z${i}, madrid)`, formatInstant(at, { locale: "en", timeZone: name })])),
  [...setup, ...zones.map((name, i) => `let z${i} = ${read("Zone", zone(name))}`)],
);
test("instants that are no date", [[`format_instant("soon", madrid, madrid)`, formatInstant("soon", { locale: "en", timeZone: "UTC" })]], setup);

const quantities = [null, 0, 1234.5, NaN].flatMap((value) =>
  ["measured", "estimated", "derived", "unknown"].flatMap((quality) =>
    [undefined, "", "provider"].map((source) => ({ value, quality, source })),
  ),
);
const text = ({ text, srText, title, quality }) => wire({ text, spoken: srText, title, quality });
const quantity = ({ value, quality, source }) =>
  `nf.contracts.Quantity { value: ${opt(value, asNumber)}, quality: ${variant(quality)}, source: ${opt(source)} }`;
test(
  "quantities",
  quantities.map((q) => [`json(quantity_text(${quantity(q)}, format_decimal(${asNumber(q.value ?? 0)})))`, text(formatQuantity(q, { locale: "en" }))]),
);
const usageCases = [
  [0, "tokens"], [999, "tokens"], [1_234_567, "tokens"], [0, "duration"], [1500, "duration"], [59_999, "duration"], [60_000, "duration"], [5_430_000, "duration"],
  [1e9, "duration"], [0, "cost"], [0.004, "cost"], [12.345, "cost"], [1234.5, "cost"],
];
test(
  "consumption figures",
  usageCases.map(([x, kind]) => [`format_usage(${float(x)}, ${variant(kind)})`, usageFormatter(kind, { locale: "en" })(x)]),
);
const q = (value, quality = "measured", source) => ({ value, quality, ...(source && { source }) });
const usage = {
  inputTokens: q(1234567), outputTokens: q(1000, "estimated", "count"), cacheReadTokens: q(null, "unknown"), cacheWriteTokens: q(0), reasoningTokens: q(12, "derived"),
  costUsd: q(1.5, "estimated", "prices"), durationMs: q(90_500),
};
const exact = { tokens: (x) => new Intl.NumberFormat("en").format(x), duration: (x) => new Intl.NumberFormat("en", { style: "unit", unit: "millisecond", unitDisplay: "long" }).format(x) };
const kindOf = (metric) => (metric === "costUsd" ? "cost" : metric.endsWith("Ms") ? "duration" : "tokens");
test("the rows of a consumption table", [
  [
    `json(usage_rows(${read("nf.contracts.UsageSummary", usage)}))`,
    wire(
      usageMetrics.map((metric) => {
        const value = usage[metric] ?? { value: null, quality: "unknown" };
        const kind = kindOf(metric);
        const found = formatQuantity(value, { locale: "en", format: usageFormatter(kind, { locale: "en" }) });
        const amount = exact[kind] && value.value !== null ? exact[kind](value.value) : undefined;
        return {
          label: usageLabels[metric],
          value: { text: found.text, spoken: found.srText, title: [amount, found.title].filter(Boolean).join(" · ") || undefined, quality: found.quality },
        };
      }),
    ),
  ],
]);
write();
