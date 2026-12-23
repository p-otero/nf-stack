"use client"

import { useState, type ReactNode } from "react"

import { ScrollArea, ScrollAreaScrollbar, ScrollAreaViewport } from "@/components/ui/scroll-area"
import type { ShellMain } from "@/components/ui/shell-routes"
import { cn } from "@/lib/utils"

type ShellMainColumnProps = {
  id: string
  as: "main" | "div"
  layout: ShellMain
  /** Whether any route of the shell fills the column. */
  fills: boolean
  hasMobileNav: boolean
  children?: ReactNode
}

function ShellMainColumn({ id, as: Main, layout, fills, hasMobileNav, children }: ShellMainColumnProps) {
  // Perf: a shell whose pages all flow has no scroll area to keep in step with every page.
  const [scrolls, setScrolls] = useState(fills)
  if (fills && !scrolls) setScrolls(true)

  const fill = layout === "fill"
  const mainClassName = cn(
    "flex min-w-0 flex-1 flex-col self-stretch focus:outline-none **:scroll-mt-(--shell-scroll-margin)",
    hasMobileNav &&
      // oxlint-disable-next-line shadcn/no-arbitrary-values -- the room a MobileActionBar leaves, from the first paint
      "narrow:[--mobile-nav-inset:var(--mobile-nav-offset)] narrow:**:scroll-mb-(--mobile-nav-offset)",
  )
  if (!scrolls) {
    return (
      <Main id={id} tabIndex={-1} data-slot="shell-main" data-main={layout} className={mainClassName}>
        {children}
      </Main>
    )
  }
  return (
    <ScrollArea
      className={cn(
        "flex min-w-0 flex-1 self-stretch",
        fill ? "h-(--shell-column-height) min-h-0 in-data-[slot=shell-column]:flex-none" : "overflow-visible",
        fill && hasMobileNav && "narrow:h-(--shell-column-height-above-bar)",
      )}
    >
      <ScrollAreaViewport
        id={id}
        tabIndex={-1}
        className={cn(mainClassName, "h-auto focus-visible:ring-0", !fill && "overflow-visible!")}
        render={(part) => <Main {...part} data-slot="shell-main" data-main={layout} />}
      >
        {children}
      </ScrollAreaViewport>
      <ScrollAreaScrollbar data-agent-hidden="" className={fill ? "z-sticky" : "hidden"} />
      <ScrollAreaScrollbar data-agent-hidden="" orientation="horizontal" className={fill ? "z-sticky" : "hidden"} />
    </ScrollArea>
  )
}

export { ShellMainColumn }
