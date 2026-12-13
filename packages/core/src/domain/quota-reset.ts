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

/**
 * The farthest ahead NF believes a provider reset: a monthly quota states the widest window, and a
 * farther date is a misread that would block the route, with no probe, for as long as it names.
 */
const MAX_RESET_AHEAD_MS = 35 * 86_400_000;

/** zai reports the reset in UTC+8 unless it states a zone, e.g. code 1308's "will reset at". */
const ZAI_OFFSET_MINUTES = 8 * 60;
const ZAI_RESET =
  /(?:limit\s+will\s+reset|limit\s+resets?|resets?|reset)\s*(?:at|on)?\s*(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?\s*(Z(?![A-Za-z])|(?:UTC|GMT)?\s*[+-]\d{1,2}(?::?\d{2})?|UTC|GMT)?/gi;

/** The offset a stated zone carries: `Z`, `UTC`, `GMT`, `UTC +8`, `GMT-05:00` or a bare `+0800`. */
const ZONE_OFFSET = /^(?:UTC|GMT)?\s*([+-])(\d{1,2})(?::?(\d{2}))?$/i;

function zoneOffsetMinutes(zone: string): number | null {
  if (/^(?:Z|UTC|GMT)$/i.test(zone)) return 0;
  const match = ZONE_OFFSET.exec(zone);
  if (match === null) return null;
  const hours = Number(match[2]);
  const minutes = Number(match[3] ?? 0);
  if (hours > 14 || minutes > 59) return null;
  return (match[1] === "-" ? -1 : 1) * (hours * 60 + minutes);
}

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

function zaiInstant(match: RegExpExecArray): number | null {
  const [year = 0, month = 0, day = 0, hour = 0, minute = 0, second = 0] = match
    .slice(1, 7)
    .map((part) => Number(part ?? 0));
  const localMs = utcMsFromParts(year, month, day, hour, minute, second);
  if (localMs === null) return null;
  const zone = match[7];
  const offsetMinutes = zone === undefined ? ZAI_OFFSET_MINUTES : zoneOffsetMinutes(zone);
  return offsetMinutes === null ? null : localMs - offsetMinutes * 60_000;
}

/** Every zai instant a message states; which of them counts is the caller's choice. */
function zaiResets(text: string): number[] {
  return [...text.matchAll(ZAI_RESET)].flatMap((match) => {
    const instant = zaiInstant(match);
    return instant === null ? [] : [instant];
  });
}

/** An ISO instant the message spells out, which needs no timezone table. */
const ISO_RESET =
  /(?:resets?|try again)\s+at\s+(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2}))/gi;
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

/**
 * OpenAI and Codex state absolute instants, or the time left ("try again in 1h 2m") when they
 * state none, so a stated instant is never overridden by a shorter retry hint.
 */
function openaiResets(text: string, nowMs: number): number[] {
  const stated = [...text.matchAll(ISO_RESET)]
    .map((match) => Date.parse(match[1] ?? ""))
    .filter((ms) => !Number.isNaN(ms));
  if (stated.length > 0) return stated;
  const phrase = DURATION_RESET.exec(text);
  if (phrase === null) return [];
  const ms = durationMs(phrase[1] ?? "");
  return ms === null ? [] : [nowMs + ms];
}

interface ResetRule {
  provider: string;
  claims: (vendor: string, detail: string) => boolean;
  /** Every reset instant the message states, in epoch milliseconds. */
  parse: (text: string, nowMs: number) => readonly number[];
}

/** Provider messages NF understands; anything else is unparseable and takes the policy fallback. */
const RESET_RULES: readonly ResetRule[] = [
  {
    provider: "zai",
    claims: (vendor, detail) => ["zai", "z-ai", "zhipu"].includes(vendor) || ZAI_CODE.test(detail),
    parse: zaiResets,
  },
  {
    provider: "openai",
    claims: (vendor) => ["openai", "openai-codex", "codex"].includes(vendor),
    parse: openaiResets,
  },
];

/** The earliest reset ahead of `now` and inside the limit; anything else reads as no reset. */
function nextReset(instants: readonly number[], nowMs: number): number | null {
  let next: number | null = null;
  for (const ms of instants) {
    if (ms <= nowMs || ms - nowMs > MAX_RESET_AHEAD_MS) continue;
    if (next === null || ms < next) next = ms;
  }
  return next;
}

/**
 * The provider reset named by a failure message, normalised to UTC; null when unknown, already past
 * or farther ahead than the limit. A rule that claims the message but reads no reset leaves the
 * next applicable rule its chance, since the body may carry another vendor's code.
 */
export function parseQuotaReset(input: {
  providerInstanceId: string;
  model: string;
  detail: string | null;
  now: Date;
}): QuotaReset | null {
  const detail = input.detail;
  if (detail === null) return null;
  const nowMs = input.now.getTime();
  const vendor = routeVendor(input.providerInstanceId, input.model);
  for (const rule of RESET_RULES) {
    if (!rule.claims(vendor, detail)) continue;
    const resetMs = nextReset(rule.parse(detail, nowMs), nowMs);
    if (resetMs !== null)
      return { reset_at: new Date(resetMs).toISOString(), provider: rule.provider };
  }
  return null;
}
