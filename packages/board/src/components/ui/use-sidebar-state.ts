"use client"

import { createLocalStorage, type ChangeDetails, type ValueStorage } from "@ui-sdk/core"
import { useMemo, useState, useSyncExternalStore } from "react"

import {
  createSidebarController,
  type SidebarCollapsedChangeReason,
  type SidebarController,
} from "@/components/ui/sidebar-primitive"

type SidebarStateOptions = {
  /** Remembers the collapsed state in localStorage under this key, across reloads and tabs. */
  storageKey?: string
  /**
   * Where the collapsed state is kept, from `createLocalStorage`, `createSessionStorage` or `createCookieStorage`.
   * A cookie made with the request's `Cookie` header renders the saved state on the server, so a server-rendered
   * page doesn't change width after hydration. Wins over `storageKey`.
   */
  storage?: ValueStorage
  defaultCollapsed?: boolean
}

type SidebarState = {
  controller: SidebarController
  collapsed: boolean
  setCollapsed: (collapsed: boolean) => void
  /** Spread on the Sidebar. */
  sidebarProps: {
    controller: SidebarController
    collapsed: boolean
    onCollapsedChange: (collapsed: boolean, details: ChangeDetails<SidebarCollapsedChangeReason>) => void
  }
  /** Spread on the SidebarTrigger that toggles it, like one in a Topbar's `leading`. */
  triggerProps: { controller: SidebarController; collapsed: boolean }
}

function collapsedIn(storage: ValueStorage | undefined): boolean | undefined {
  const value = storage?.get()
  return value === "collapsed" ? true : value === "expanded" ? false : undefined
}

const noStorage = () => () => {}

/**
 * A sidebar's controller and collapsed state for a Sidebar and the SidebarTrigger that toggles it, remembered under
 * `storage` or `storageKey`. The server and the first client render use `defaultCollapsed`, or a cookie's saved state, so
 * hydration matches.
 */
function useSidebarState({
  storageKey,
  storage: givenStorage,
  defaultCollapsed = false,
}: SidebarStateOptions = {}): SidebarState {
  const [controller] = useState(createSidebarController)
  const [own, setOwn] = useState(defaultCollapsed)
  const storage = useMemo(
    () => givenStorage ?? (storageKey === undefined ? undefined : createLocalStorage(storageKey)),
    [givenStorage, storageKey],
  )
  const subscribe = useMemo(
    () => (storage === undefined ? noStorage : (notify: () => void) => storage.subscribe(notify)),
    [storage],
  )
  const stored = useSyncExternalStore(
    subscribe,
    () => collapsedIn(storage),
    () => (storage?.readsOnServer ? collapsedIn(storage) : undefined),
  )
  const collapsed = storage === undefined ? own : (stored ?? defaultCollapsed)
  const setCollapsed = (next: boolean) => {
    if (storage === undefined) setOwn(next)
    else storage.set(next ? "collapsed" : "expanded")
  }
  return {
    controller,
    collapsed,
    setCollapsed,
    sidebarProps: {
      controller,
      collapsed,
      onCollapsedChange: (next, details) => {
        if (!details.canceled) setCollapsed(next)
      },
    },
    triggerProps: { controller, collapsed },
  }
}

export { useSidebarState }
export type { SidebarState, SidebarStateOptions }
