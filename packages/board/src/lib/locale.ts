import { useSyncExternalStore } from "react"

/** The page's language: `<html lang>`, or undefined when it has none or there is no document. */
function pageLocale(): string | undefined {
  if (typeof document === "undefined") return undefined
  return document.documentElement.lang || undefined
}

const langListeners = new Set<() => void>()
let langObserver: MutationObserver | undefined

// Perf: one observer for every component that follows the page's language, not one each: a board of 200 cards
// created about 300 of them on mount. It stays once made, idle without listeners.
function subscribe(notify: () => void) {
  if (typeof MutationObserver === "undefined") return () => {}
  if (!langObserver) {
    langObserver = new MutationObserver(() => {
      for (const listener of langListeners) listener()
    })
    langObserver.observe(document.documentElement, { attributeFilter: ["lang"] })
  }
  langListeners.add(notify)
  return () => {
    langListeners.delete(notify)
  }
}

const onServer = () => undefined

/**
 * The locale to format numbers and dates in: `locale` when given, else the page's `<html lang>`, followed as it
 * changes. Without either, undefined, which `Intl` reads as the runtime's default. The server and the first client
 * render skip the page's language, so hydration matches, as UI SDK's Meter and Progress do.
 */
function useLocale(locale?: string): string | undefined {
  const page = useSyncExternalStore(subscribe, pageLocale, onServer)
  return locale ?? page
}

const neverChanges = () => () => {}
const browserLocale = () => navigator.language
const typedOnServer = () => "en"

/**
 * The locale to read typed numbers in: `locale` when given, else the page's `<html lang>`, else the browser's. English
 * until hydrated, so the server's markup matches, as UI SDK's NumberInput does.
 */
function useTypingLocale(locale?: string): string {
  const page = useLocale(locale)
  const browser = useSyncExternalStore(neverChanges, browserLocale, typedOnServer)
  return page ?? browser
}

const browserTimeZone = () => undefined
const hydrationTimeZone = () => "UTC"

/**
 * The time zone to format instants in: `timeZone` when given, else the browser's, as undefined, which `Intl` reads as
 * the runtime's own. The server and the first client render use UTC, so hydration matches whatever the server's zone.
 */
function useTimeZone(timeZone?: string): string | undefined {
  const page = useSyncExternalStore(neverChanges, browserTimeZone, hydrationTimeZone)
  return timeZone ?? page
}

export { pageLocale, useLocale, useTimeZone, useTypingLocale }
