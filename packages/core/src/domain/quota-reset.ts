import { ATTEMPT_FAILURE } from "@nf/contracts";

/** Z.ai's out-of-quota code; the body names its own vendor, whatever model route carried it. */
const ZAI_CODE = /["']?code["']?\s*[:=]\s*["']?1308\b/i;

const QUOTA_DETAIL_PATTERNS: readonly RegExp[] = [
  /quota/i,
  /usage.?limit/i,
  /limit will reset/i,
  /insufficient quota/i,
  /billing hard limit/i,
  ZAI_CODE,
];

/** Whether a failed attempt says the provider is out of quota, not merely throttling. */
export function isQuotaFailure(failureClass: string | null, detail: string | null): boolean {
  if (failureClass === ATTEMPT_FAILURE.QUOTA) return true;
  if (detail === null) return false;
  return QUOTA_DETAIL_PATTERNS.some((pattern) => pattern.test(detail));
}

/** The vendor a route belongs to: the model's prefix, or the provider instance of a bare id. */
export function routeVendor(providerInstanceId: string, model: string): string {
  const slash = model.indexOf("/");
  return (slash > 0 ? model.slice(0, slash) : providerInstanceId).toLowerCase();
}

export interface QuotaReset {
  reset_at: string;
  /** The table entry that understood the message. */
  provider: string;
}

/** zai reports the reset in UTC+8 without an offset, e.g. code 1308's "will reset at". */
const ZAI_OFFSET_MINUTES = 8 * 60;
const ZAI_RESET =
  /(?:limit\s+will\s+reset|limit\s+resets?|resets?|reset)\s*(?:at|on)?\s*(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?\s*(Z|[+-]\d{2}:?\d{2})?/i;

function utcMsFromParts(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
): number | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;
  const ms = Date.UTC(year, month - 1, day, hour, minute, second);
  const utc = new Date(ms);
  return utc.getUTCFullYear() === year &&
    utc.getUTCMonth() === month - 1 &&
    utc.getUTCDate() === day
    ? ms
    : null;
}

function zaiReset(text: string): string | null {
  const match = ZAI_RESET.exec(text);
  if (match === null) return null;
  const [year = 0, month = 0, day = 0, hour = 0, minute = 0, second = 0] = match
    .slice(1, 7)
    .map((part) => Number(part ?? 0));
  const localMs = utcMsFromParts(year, month, day, hour, minute, second);
  if (localMs === null) return null;
  const zone = match[7];
  if (zone === undefined) return new Date(localMs - ZAI_OFFSET_MINUTES * 60_000).toISOString();
  const offset = zone.toUpperCase() === "Z" ? "Z" : zone.replace(/^([+-]\d{2})(\d{2})$/, "$1:$2");
  const wall = `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6] ?? "00"}`;
  const ms = Date.parse(`${wall}${offset}`);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

/** An ISO instant the message spells out, which needs no timezone table. */
const ISO_RESET =
  /(?:resets?|try again)\s+at\s+(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2}))/i;
const DURATION_RESET = /(?:try again|resets?|reset|available)\s+in\s+(.+?)(?:\.(?=\s|$)|[;\n]|$)/i;
const DURATION_PART =
  /(\d+(?:\.\d+)?)\s*(milliseconds?|ms|seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|days?|d)\b/gi;

const DURATION_UNIT_MS: Record<string, number> = {
  millisecond: 1,
  milliseconds: 1,
  ms: 1,
  s: 1000,
  sec: 1000,
  secs: 1000,
  second: 1000,
  seconds: 1000,
  m: 60_000,
  min: 60_000,
  mins: 60_000,
  minute: 60_000,
  minutes: 60_000,
  h: 3_600_000,
  hr: 3_600_000,
  hrs: 3_600_000,
  hour: 3_600_000,
  hours: 3_600_000,
  d: 86_400_000,
  day: 86_400_000,
  days: 86_400_000,
};

function durationMs(text: string): number | null {
  let total = 0;
  let found = false;
  for (const match of text.matchAll(DURATION_PART)) {
    const unit = DURATION_UNIT_MS[(match[2] ?? "").toLowerCase()];
    if (unit === undefined) continue;
    found = true;
    total += Number(match[1]) * unit;
  }
  return found ? total : null;
}

/** OpenAI and Codex state either an absolute instant or the time left ("try again in 1h 2m"). */
function openaiReset(text: string, nowMs: number): string | null {
  const iso = ISO_RESET.exec(text);
  if (iso !== null) {
    const ms = Date.parse(iso[1] ?? "");
    if (!Number.isNaN(ms)) return new Date(ms).toISOString();
  }
  const phrase = DURATION_RESET.exec(text);
  if (phrase === null) return null;
  const ms = durationMs(phrase[1] ?? "");
  return ms === null ? null : new Date(nowMs + ms).toISOString();
}

interface ResetRule {
  provider: string;
  claims: (vendor: string, detail: string) => boolean;
  parse: (text: string, nowMs: number) => string | null;
}

/** Provider messages NF understands; anything else is unparseable and takes the policy fallback. */
const RESET_RULES: readonly ResetRule[] = [
  {
    provider: "zai",
    claims: (vendor, detail) => ["zai", "z-ai", "zhipu"].includes(vendor) || ZAI_CODE.test(detail),
    parse: zaiReset,
  },
  {
    provider: "openai",
    claims: (vendor) => ["openai", "openai-codex", "codex"].includes(vendor),
    parse: openaiReset,
  },
];

/** The provider reset named by a failure message, normalised to UTC; null when unknown. */
export function parseQuotaReset(input: {
  providerInstanceId: string;
  model: string;
  detail: string | null;
  now: Date;
}): QuotaReset | null {
  const detail = input.detail;
  if (detail === null) return null;
  const vendor = routeVendor(input.providerInstanceId, input.model);
  const rule = RESET_RULES.find((candidate) => candidate.claims(vendor, detail));
  if (rule === undefined) return null;
  const resetAt = rule.parse(detail, input.now.getTime());
  return resetAt === null ? null : { reset_at: resetAt, provider: rule.provider };
}
