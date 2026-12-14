"use client"

import { renderElement, type PartProps } from "@ui-sdk/react/primitive"

import { defaultIntervalMs, useNow, type UseNowOptions } from "@/components/ui/use-now"
import { useLocale, useTimeZone } from "@/lib/locale"
import { formatInstant, formatRelative, toISO, toTime, type Instant } from "@/lib/time"
import { cn } from "@/lib/utils"

type RelativeTimeProps = Omit<PartProps<"time">, "children" | "dateTime"> & {
  value: Instant
  now?: Instant
  locale?: string
  timeZone?: string
  intervalMs?: number
  /** "short" ("2 min. ago") or "narrow" where space is tight; "long" by default. */
  formatStyle?: Intl.RelativeTimeFormatStyle
}

function nowWithoutTickLag(value: Instant, now: number, intervalMs: number) {
  const ahead = toTime(value) - now
  return ahead > 0 && ahead < intervalMs ? now + ahead : now
}

function RelativeTime({
  value,
  now,
  locale: localeProp,
  timeZone: timeZoneProp,
  intervalMs = defaultIntervalMs,
  formatStyle,
  className,
  render,
  ...props
}: RelativeTimeProps) {
  const current = useNow({ now, intervalMs })
  const locale = useLocale(localeProp)
  const timeZone = useTimeZone(timeZoneProp)
  return renderElement(
    "time",
    {
      "data-slot": "relative-time",
      dateTime: toISO(value),
      title: formatInstant(value, { locale, timeZone }),
      className: cn("tabular-nums", className),
      // Spec: server and browser differ in clock and time zone; the effect in useNow resyncs the text.
      suppressHydrationWarning: true,
      ...props,
      children: formatRelative(value, {
        now: nowWithoutTickLag(value, current, intervalMs),
        locale,
        style: formatStyle,
      }),
    },
    render,
  )
}

export { RelativeTime, useNow }
export type { RelativeTimeProps, UseNowOptions }
