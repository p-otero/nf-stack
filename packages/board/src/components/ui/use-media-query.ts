"use client"

import { useMemo, useSyncExternalStore } from "react"

/** The theme's `narrow:` breakpoint, as a media query. */
const narrowQuery = "(width <= 47.5rem)"

type MediaQueryStore = {
  subscribe: (notify: () => void) => () => void
  /** Whether it matches now; `false` where there is no window. */
  matches: () => boolean
}

/** A media query as a store, for a `useSyncExternalStore` with a server answer of its own. */
function mediaQueryStore(query: string): MediaQueryStore {
  return {
    subscribe: (notify) => {
      if (typeof matchMedia !== "function") return () => {}
      const list = matchMedia(query)
      list.addEventListener("change", notify)
      return () => {
        list.removeEventListener("change", notify)
      }
    },
    matches: () => typeof matchMedia === "function" && matchMedia(query).matches,
  }
}

const unmatched = () => false

// Spec: the server and the first client render report no match, so hydration matches.
function useMediaQuery(query: string) {
  const store = useMemo(() => mediaQueryStore(query), [query])
  return useSyncExternalStore(store.subscribe, store.matches, unmatched)
}

const reducedMotionQuery = "(prefers-reduced-motion: reduce)"

/** Whether the person asks for less motion, read at the moment a script starts a movement. */
const prefersReducedMotion = mediaQueryStore(reducedMotionQuery).matches

export { mediaQueryStore, narrowQuery, prefersReducedMotion, reducedMotionQuery, useMediaQuery }
