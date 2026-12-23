"use client"

import { useEffect, useEffectEvent } from "react"

const navs = new Set<HTMLElement>()
const listeners = new Set<() => void>()

function changed() {
  for (const listener of listeners) listener()
}

/** A ref that tells the page's bottom bars about a bottom navigation, so they sit above it. */
function trackMobileNav(nav: HTMLElement | null) {
  if (!nav) return undefined
  navs.add(nav)
  changed()
  return () => {
    navs.delete(nav)
    changed()
  }
}

/** Runs with the height a pinned bottom navigation takes, 0 without one or while it's hidden, and whenever it changes. */
function useMobileNavHeight(onHeight: (height: number) => void) {
  const report = useEffectEvent(onHeight)

  useEffect(() => {
    // Perf: a ResizeObserver reads the height after layout, so nothing here forces one.
    const observer = new ResizeObserver((entries) => {
      const shown = entries.filter(({ target }) => /fixed|sticky/.test(getComputedStyle(target).position))
      const heights = shown.map((entry) => entry.borderBoxSize[0]?.blockSize ?? entry.contentRect.height)
      report(Math.max(0, ...heights))
    })
    const observe = () => {
      observer.disconnect()
      if (navs.size === 0) report(0)
      for (const nav of navs) observer.observe(nav, { box: "border-box" })
    }
    observe()
    listeners.add(observe)
    return () => {
      listeners.delete(observe)
      observer.disconnect()
    }
  }, [])
}

export { trackMobileNav, useMobileNavHeight }
