import type { Axis } from "@/components/ui/scroll-area-model"

type SizeListener = (entries: readonly ResizeObserverEntry[]) => (() => void) | undefined
type SharedObserver = { observer: ResizeObserver; listeners: WeakMap<Element, Set<SizeListener>> }

const shared = /* @__PURE__ */ new WeakMap<typeof ResizeObserver, SharedObserver>()

function settle(run: () => void) {
  try {
    run()
  } catch (error) {
    queueMicrotask(() => {
      throw error
    })
  }
}

function createSharedObserver(): SharedObserver {
  const listeners = new WeakMap<Element, Set<SizeListener>>()
  const observer = new ResizeObserver((entries) => {
    const batches = new Map<SizeListener, ResizeObserverEntry[]>()
    for (const entry of entries) {
      for (const listener of listeners.get(entry.target) ?? []) {
        const batch = batches.get(listener)
        if (batch) batch.push(entry)
        else batches.set(listener, [entry])
      }
    }
    // Perf: every scroll area reads, then every one writes, so a frame lays out once instead of once per scroll area
    // after the one before it wrote: mounting a board of seven ran seven style recalculations of the whole board.
    const writes: (() => void)[] = []
    for (const [listener, batch] of batches) {
      settle(() => {
        const write = listener(batch)
        if (write) writes.push(write)
      })
    }
    for (const write of writes) settle(write)
  })
  return { observer, listeners }
}

// Perf: Chrome measures every observed element again on every frame, changed or not, and walks every observer to do
// it; every scroll area shares one observer, and a listener hears once a frame with all its entries.
/**
 * Calls `listener` with the entries of `el` when its size changes, and once with its size as it starts, like an
 * observer of its own.
 */
function watchSize(el: Element, listener: SizeListener) {
  let sharedObserver = shared.get(ResizeObserver)
  if (!sharedObserver) {
    sharedObserver = createSharedObserver()
    shared.set(ResizeObserver, sharedObserver)
  }
  const { observer, listeners } = sharedObserver
  let watchers = listeners.get(el)
  if (watchers) observer.unobserve(el)
  else listeners.set(el, (watchers = new Set()))
  watchers.add(listener)
  observer.observe(el)
  return () => {
    if (!watchers.delete(listener) || watchers.size > 0) return
    listeners.delete(el)
    observer.unobserve(el)
  }
}

/**
 * Follows the sizes a scroll area depends on: its viewport and the viewport's children, which set the scroll size,
 * and the tracks of its scrollbars. `resized` hears once a frame, told whether the viewport or its content changed; it
 * reads, and returns what writes, which runs once every scroll area has read.
 */
function createSizeWatch(resized: (viewport: boolean) => (() => void) | undefined) {
  const track = { x: 0, y: 0 }
  const thickness = { x: 0, y: 0 }
  const scrollbars = new Map<Element, { axis: Axis; unwatch?: () => void }>()

  const listener: SizeListener = (entries) => {
    let viewport = false
    for (const entry of entries) {
      const axis = scrollbars.get(entry.target)?.axis
      if (axis === undefined) {
        viewport = true
        continue
      }
      // Workaround: Safari before 15.4 has no `borderBoxSize`, which the DOM types always give.
      const box = (entry.borderBoxSize as readonly ResizeObserverSize[] | undefined)?.[0]
      track[axis] = axis === "y" ? entry.contentRect.height : entry.contentRect.width
      thickness[axis] = (axis === "y" ? box?.inlineSize : box?.blockSize) ?? 0
    }
    return resized(viewport)
  }

  function watchViewport(el: HTMLElement) {
    const watched = new Map<Element, () => void>([[el, watchSize(el, listener)]])
    const watchChildren = () => {
      const children = new Set(el.children)
      for (const [child, unwatch] of watched) {
        if (child === el || children.has(child)) continue
        unwatch()
        watched.delete(child)
      }
      for (const child of children) if (!watched.has(child)) watched.set(child, watchSize(child, listener))
    }
    watchChildren()
    return {
      watchChildren,
      stop: () => {
        for (const unwatch of watched.values()) unwatch()
      },
    }
  }

  function addScrollbar(el: Element, axis: Axis) {
    const scrollbar: { axis: Axis; unwatch?: () => void } = { axis }
    scrollbars.set(el, scrollbar)
    return () => {
      scrollbar.unwatch?.()
      if (scrollbars.get(el) === scrollbar) scrollbars.delete(el)
    }
  }

  // Perf: a scrollbar is `display: none` while its axis doesn't overflow, so it measures 0 until it does; it's only
  // watched from then on, which spares a scroll area that fits on an axis one measure a frame.
  function watchScrollbars(shown: (axis: Axis) => boolean, hidden: (axis: Axis) => void) {
    for (const [el, scrollbar] of scrollbars) {
      const { axis } = scrollbar
      if (shown(axis)) {
        scrollbar.unwatch ??= watchSize(el, listener)
        continue
      }
      if (!scrollbar.unwatch) continue
      scrollbar.unwatch()
      scrollbar.unwatch = undefined
      track[axis] = thickness[axis] = 0
      hidden(axis)
    }
  }

  return { track, thickness, watchViewport, addScrollbar, watchScrollbars }
}

export { createSizeWatch, watchSize }
