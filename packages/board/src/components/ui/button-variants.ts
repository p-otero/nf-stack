import { cva } from "class-variance-authority"

/** The Button's classes, in a module without `"use client"` so a server component can call it (`ButtonLink`). */
const buttonVariants = cva(
  "touch-target inline-flex shrink-0 not-data-pending:[&>[data-show=pending]]:hidden cursor-pointer items-center justify-center gap-inline rounded-control text-sm font-medium whitespace-nowrap transition-colors outline-none select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background data-disabled:not-data-pending:cursor-not-allowed data-disabled:not-data-pending:opacity-50 active:not-data-disabled:translate-y-px data-pending:relative data-pending:cursor-progress data-pending:[&>[data-slot=spinner]:not([data-overlay])+*]:hidden data-pending:has-[>[data-slot=spinner][data-overlay]]:text-transparent! [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/90",
        secondary:
          "bg-secondary/(--control-glass-opacity) text-secondary-foreground glass-control glass-control-edge hover:bg-secondary/80",
        outline:
          "border border-control-edge bg-background/(--glass-opacity) glass-control hover:bg-accent hover:text-accent-foreground",
        ghost: "hover:bg-accent hover:text-accent-foreground hover:glass-control",
        destructive: "bg-destructive text-destructive-foreground hover:bg-destructive/90",
        link: "text-link underline-offset-4 hover:underline",
      },
      size: {
        sm: "h-control-sm px-control-x",
        default: "h-control px-control-x",
        lg: "h-control-lg px-control-x text-base",
        icon: "size-control",
      },
      wrap: {
        true: "h-auto shrink whitespace-normal py-inset-chip text-center",
        false: "",
      },
    },
    compoundVariants: [
      { wrap: true, size: "sm", class: "min-h-control-sm" },
      { wrap: true, size: "default", class: "min-h-control" },
      { wrap: true, size: "lg", class: "min-h-control-lg" },
    ],
    defaultVariants: { variant: "default", size: "default", wrap: false },
  },
)

export { buttonVariants }
