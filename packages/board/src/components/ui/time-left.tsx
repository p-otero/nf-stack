"use client"

import { renderElement, type PartProps } from "@ui-sdk/react/primitive"
import { useState, useSyncExternalStore } from "react"

import { useNow } from "@/components/ui/use-now"
import { useLocale, useTimeZone } from "@/lib/locale"
import type { Tone } from "@/lib/tone"
import {
  formatInstant,
  formatTimeSpan,
  toISO,
  toTime,
  type FormatTimeSpanOptions,
  type Instant,
  type TimeSpanUnit,
} from "@/lib/time"
import { cn } from "@/lib/utils"

type TimeLeftLabels = {
  /** Before the deadline: "1h 29m left". `text` is the formatted time left. */
  left: (text: string, remainingMs: number) => string
  /** Past it: "Overdue by 5m". `text` is how long ago it passed. */
  overdue: (text: string, overdueMs: number) => string
}

const timeLeftLabels: TimeLeftLabels = {
  left: (text) => `${text} left`,
  overdue: (text) => `Overdue by ${text}`,
}

type TimeLeftProps = Omit<PartProps<"time">, "children" | "dateTime"> & {
  /** When it's due. */
  deadline: Instant
  /** A fixed clock, for tests and a server that knows the request's time. */
  now?: Instant
  locale?: string
  timeZone?: string
  /** "1h 29m" (default), "1 hr, 29 min" or "1 hour, 29 minutes". */
  formatStyle?: FormatTimeSpanOptions["style"]
  /** How many units it shows at most. Default 2. */
  maxUnits?: number
  /**
   * The smallest unit it shows, rounded down. By default minutes, then seconds in the last minute; `"minute"` keeps
   * whole minutes to the end ("0m left") and never ticks each second.
   */
  smallestUnit?: TimeSpanUnit
  /** The largest unit it shows, so more counts in it: `"hour"` keeps "49h 30m left" past a day. Default `"day"`. */
  largestUnit?: TimeSpanUnit
  /** The colour of an overdue deadline. Default `destructive`. */
  overdueTone?: Tone
  /** The words around the time, in the page's language. */
  labels?: Partial<TimeLeftLabels>
  /** How often it updates, in ms, while more than two minutes are left or gone; each second closer than that. */
  intervalMs?: number
}

const toneText = {
  neutral: "text-muted-foreground",
  info: "text-info",
  success: "text-success",
  warning: "text-warning",
  destructive: "text-destructive",
  violet: "text-violet",
} satisfies Record<Tone, string>

const MINUTE = 60_000
const noSubscription = () => () => {}
const inBrowser = () => true
const onServer = () => false

/**
 * The time left until a deadline, counting down on a shared, visibility-aware clock: "1h 29m left", then "Overdue by
 * 5m" in the overdue tone, with `data-overdue`. Minutes until the last one, then seconds. Until the page hydrates it
 * shows the deadline itself, so the server and the browser render the same, unless `now` is given.
 */
function TimeLeft({
  deadline,
  now,
  locale: localeProp,
  timeZone: timeZoneProp,
  formatStyle,
  maxUnits,
  smallestUnit,
  largestUnit,
  overdueTone = "destructive",
  labels: labelOverrides,
  intervalMs = 30_000,
  className,
  render,
  ...props
}: TimeLeftProps) {
  const hydrated = useSyncExternalStore(noSubscription, inBrowser, onServer)
  const locale = useLocale(localeProp)
  const timeZone = useTimeZone(timeZoneProp)
  const [eachSecond, setEachSecond] = useState(false)
  const current = useNow({ now, intervalMs: eachSecond ? 1000 : intervalMs })
  const remaining = toTime(deadline) - toTime(current)
  const close = smallestUnit === undefined && Math.abs(remaining) < 2 * MINUTE
  if (close !== eachSecond) setEachSecond(close)
  const known = hydrated || now !== undefined
  const overdue = known && remaining < 0
  const labels = { ...timeLeftLabels, ...labelOverrides }
  const span = formatTimeSpan(remaining, {
    locale,
    style: formatStyle,
    maxUnits,
    smallestUnit: smallestUnit ?? (Math.abs(remaining) < MINUTE ? "second" : "minute"),
    largestUnit,
  })
  const instant = formatInstant(deadline, { locale, timeZone })
  const text = !known ? instant : overdue ? labels.overdue(span, -remaining) : labels.left(span, remaining)
  return renderElement(
    "time",
    {
      "data-slot": "time-left",
      "data-overdue": overdue ? "" : undefined,
      dateTime: toISO(deadline),
      title: instant,
      className: cn("tabular-nums", overdue && cn("font-medium", toneText[overdueTone]), className),
      // Spec: the title's time zone is the browser's once hydrated.
      suppressHydrationWarning: true,
      ...props,
      children: text,
    },
    render,
  )
}

export { TimeLeft, timeLeftLabels }
export type { TimeLeftLabels, TimeLeftProps }
