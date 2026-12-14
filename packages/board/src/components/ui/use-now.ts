"use client"

import { useEffect, useState } from "react"

import { toTime, type Instant } from "@/lib/time"

interface UseNowOptions {
  now?: Instant
  intervalMs?: number
}

const defaultIntervalMs = 30_000

function useNow({ now, intervalMs = defaultIntervalMs }: UseNowOptions = {}) {
  const fixed = now === undefined ? undefined : toTime(now)
  const [tick, setTick] = useState(() => fixed ?? Date.now())

  useEffect(() => {
    if (fixed !== undefined) return
    let timer: ReturnType<typeof setInterval> | undefined
    const update = () => {
      setTick(Date.now())
    }
    const stop = () => {
      clearInterval(timer)
      timer = undefined
    }
    const start = () => {
      stop()
      if (!document.hidden) timer = setInterval(update, intervalMs)
    }
    const onVisibilityChange = () => {
      if (document.hidden) {
        stop()
        return
      }
      update()
      start()
    }
    update()
    start()
    document.addEventListener("visibilitychange", onVisibilityChange)
    return () => {
      stop()
      document.removeEventListener("visibilitychange", onVisibilityChange)
    }
  }, [fixed, intervalMs])

  return fixed ?? tick
}

export { defaultIntervalMs, useNow }
export type { UseNowOptions }
