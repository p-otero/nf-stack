import { renderElement, type PartProps } from "@ui-sdk/react/primitive"

import { cn } from "@/lib/utils"

// Spec: reduced motion stops the pulse outright; the theme's shortened durations would turn an infinite loop into
// flicker.
const pulse = "animate-pulse rounded-control bg-skeleton motion-reduce:animate-none"

function Skeleton({ className, render, ...props }: PartProps<"div">) {
  return renderElement(
    "div",
    {
      "data-slot": "skeleton",
      "aria-hidden": true,
      className: cn(pulse, className),
      ...props,
    },
    render,
  )
}

/**
 * A line of text that hasn't arrived: one line box high at the text size it inherits (or a `text-*` class), so the text
 * that replaces it takes the same height. Give it the width of a typical line.
 */
function SkeletonLine({ className, render, ...props }: PartProps<"div">) {
  return renderElement(
    "div",
    {
      "data-slot": "skeleton-line",
      "aria-hidden": true,
      className: cn("flex h-lh w-full items-center", className),
      ...props,
      children: <div data-slot="skeleton" className={cn(pulse, "h-4/5 w-full")} />,
    },
    render,
  )
}

export { Skeleton, SkeletonLine }
