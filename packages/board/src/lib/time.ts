type Instant = string | number | Date

interface FormatRelativeOptions {
  now?: Instant
  locale?: string
  numeric?: Intl.RelativeTimeFormatNumeric
  style?: Intl.RelativeTimeFormatStyle
}

interface FormatInstantOptions {
  locale?: string
  timeZone?: string
  dateStyle?: Intl.DateTimeFormatOptions["dateStyle"]
  timeStyle?: Intl.DateTimeFormatOptions["timeStyle"]
}

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const WEEK = 7 * DAY
const MONTH = 30 * DAY
const YEAR = 365 * DAY

const units: [Intl.RelativeTimeFormatUnit, number, number][] = [
  ["second", SECOND, MINUTE],
  ["minute", MINUTE, HOUR],
  ["hour", HOUR, DAY],
  ["day", DAY, WEEK],
  ["week", WEEK, MONTH],
  ["month", MONTH, YEAR],
]

function unitFor(diff: number): [Intl.RelativeTimeFormatUnit, number] {
  for (const [unit, size, limit] of units) if (Math.abs(diff) < limit) return [unit, size]
  return ["year", YEAR]
}

const INVALID_TEXT = "—"

function toTime(value: Instant) {
  return value instanceof Date ? value.getTime() : new Date(value).getTime()
}

function toISO(value: Instant) {
  const time = toTime(value)
  return Number.isNaN(time) ? undefined : new Date(time).toISOString()
}

// Perf: building an Intl formatter costs far more than formatting with one, and a board formats several instants per
// card. Formatters are kept per locale and options; one in the runtime's own time zone isn't, since that can change.
const relativeFormats = new Map<string, Intl.RelativeTimeFormat>()
const dateFormats = new Map<string, Intl.DateTimeFormat>()

function cached<T>(cache: Map<string, T>, key: string, make: () => T): T {
  let value = cache.get(key)
  if (value === undefined) {
    value = make()
    cache.set(key, value)
  }
  return value
}

function dateFormat(locale: string | undefined, options: Intl.DateTimeFormatOptions) {
  const make = () => new Intl.DateTimeFormat(locale, options)
  return options.timeZone ? cached(dateFormats, `${locale ?? ""}|${JSON.stringify(options)}`, make) : make()
}

function formatRelative(value: Instant, options: FormatRelativeOptions = {}) {
  const time = toTime(value)
  const now = options.now === undefined ? Date.now() : toTime(options.now)
  if (Number.isNaN(time) || Number.isNaN(now)) return INVALID_TEXT
  const diff = time - now
  const [unit, size] = unitFor(diff)
  const numeric = options.numeric ?? "auto"
  const style = options.style ?? "long"
  const formatter = cached(
    relativeFormats,
    `${options.locale ?? ""}|${numeric}|${style}`,
    () => new Intl.RelativeTimeFormat(options.locale, { numeric, style }),
  )
  return formatter.format(Math.round(diff / size), unit)
}

function resolvedTimeZone(timeZone: string) {
  return dateFormat(undefined, { timeZone }).resolvedOptions().timeZone
}

const january = new Date(Date.UTC(2026, 0, 1))
const july = new Date(Date.UTC(2026, 6, 1))
let runtimeZone: { offsets: string; zone: string } | undefined

// Spec: the runtime's zone can change while a page or a process runs (Node reads TZ again when it's set), so it's read
// again whenever its offsets in January or July change.
function runtimeTimeZone() {
  const offsets = `${String(january.getTimezoneOffset())}|${String(july.getTimezoneOffset())}`
  if (runtimeZone?.offsets !== offsets) {
    runtimeZone = { offsets, zone: new Intl.DateTimeFormat().resolvedOptions().timeZone }
  }
  return runtimeZone.zone
}

function zoneName(time: number, locale: string | undefined, timeZone: string) {
  return dateFormat(locale, { timeZone, timeZoneName: "short" })
    .formatToParts(time)
    .find((part) => part.type === "timeZoneName")?.value
}

function formatInstant(value: Instant, options: FormatInstantOptions = {}) {
  const time = toTime(value)
  if (Number.isNaN(time)) return INVALID_TEXT
  const { locale, timeZone } = options
  const text = dateFormat(locale, {
    timeZone,
    dateStyle: options.dateStyle ?? "medium",
    timeStyle: options.timeStyle ?? "short",
  }).format(time)
  if (!timeZone) return text
  const zone = resolvedTimeZone(timeZone)
  if (zone === runtimeTimeZone()) return text
  const name = zoneName(time, locale, zone)
  return name ? `${text} ${name}` : text
}

const elapsedFormats = new Map<string, Intl.NumberFormat>()

/**
 * How long ago, in the largest whole unit and the locale's narrowest form ("26m", "3h", "2d"), for a dense column
 * beside a full date in a tooltip or an accessible name. Future instants read as 0 of the smallest unit.
 */
function formatElapsed(value: Instant, options: Pick<FormatRelativeOptions, "now" | "locale"> = {}) {
  const time = toTime(value)
  const now = options.now === undefined ? Date.now() : toTime(options.now)
  if (Number.isNaN(time) || Number.isNaN(now)) return INVALID_TEXT
  const diff = Math.max(0, now - time)
  const [unit, size] = diff < MINUTE ? (["second", SECOND] as const) : unitFor(diff)
  const key = `${options.locale ?? ""}|${unit}`
  let format = elapsedFormats.get(key)
  if (!format) {
    // Spec: English narrows both minutes and months to "m".
    const unitDisplay = unit === "month" ? "short" : "narrow"
    format = new Intl.NumberFormat(options.locale, { style: "unit", unit, unitDisplay })
    elapsedFormats.set(key, format)
  }
  return format.format(Math.floor(diff / size))
}

type TimeSpanUnit = "day" | "hour" | "minute" | "second"

interface FormatTimeSpanOptions {
  locale?: string
  /** "1 hour, 29 minutes", "1 hr, 29 min" or "1h 29m" (default). */
  style?: "long" | "short" | "narrow"
  /** How many units it shows at most, from the largest that isn't zero. Default 2. */
  maxUnits?: number
  /** The smallest unit it shows; what's below it is dropped, never rounded up. Default `second`. */
  smallestUnit?: TimeSpanUnit
  /** The largest unit it shows; what's above it counts in it: `hour` prints two days as "48h". Default `day`. */
  largestUnit?: TimeSpanUnit
}

type DurationRecord = Partial<Record<"days" | "hours" | "minutes" | "seconds", number>>

type DurationFormatConstructor = new (
  locale: string | undefined,
  options: { style: NonNullable<FormatTimeSpanOptions["style"]> },
) => { format(duration: DurationRecord): string }

const spanUnits: [TimeSpanUnit, number, keyof DurationRecord][] = [
  ["day", DAY, "days"],
  ["hour", HOUR, "hours"],
  ["minute", MINUTE, "minutes"],
  ["second", SECOND, "seconds"],
]

const isDurationFormatConstructor = (value: unknown): value is DurationFormatConstructor => typeof value === "function"

function durationFormatConstructor() {
  const candidate: unknown = Reflect.get(Intl, "DurationFormat")
  return isDurationFormatConstructor(candidate) ? candidate : undefined
}

function spanParts(
  milliseconds: number,
  { maxUnits = 2, smallestUnit = "second", largestUnit = "day" }: FormatTimeSpanOptions,
) {
  const from = spanUnits.findIndex(([unit]) => unit === largestUnit)
  const to = spanUnits.findIndex(([unit]) => unit === smallestUnit)
  const kept = spanUnits.slice(Math.min(from, to), to + 1)
  let rest = Math.abs(milliseconds)
  const parts: [TimeSpanUnit, number, keyof DurationRecord][] = []
  for (const [unit, size, key] of kept) {
    const amount = Math.floor(rest / size)
    rest -= amount * size
    if (amount > 0 || parts.length > 0) parts.push([unit, amount, key])
  }
  return parts.slice(0, Math.max(1, maxUnits)).filter(([, amount]) => amount > 0)
}

/**
 * A length of time, its sign ignored, in its largest units: "1h 29m". Through `Intl.DurationFormat` where the runtime
 * has it, else the same CLDR units joined by `Intl.ListFormat`, which read the same.
 */
function formatTimeSpan(milliseconds: number, options: FormatTimeSpanOptions = {}) {
  if (Number.isNaN(milliseconds)) return INVALID_TEXT
  const style = options.style ?? "narrow"
  const parts = spanParts(milliseconds, options)
  const DurationFormat = durationFormatConstructor()
  if (DurationFormat && parts.length > 0) {
    const record: DurationRecord = {}
    for (const [, amount, key] of parts) record[key] = amount
    return new DurationFormat(options.locale, { style }).format(record)
  }
  const shown = parts.length > 0 ? parts : [[options.smallestUnit ?? "second", 0] as const]
  const written = shown.map(([unit, amount]) =>
    new Intl.NumberFormat(options.locale, { style: "unit", unit, unitDisplay: style }).format(amount),
  )
  return new Intl.ListFormat(options.locale, { type: "unit", style }).format(written)
}

export { formatElapsed, formatInstant, formatRelative, formatTimeSpan, toISO, toTime }
export type { FormatInstantOptions, FormatRelativeOptions, FormatTimeSpanOptions, Instant, TimeSpanUnit }
