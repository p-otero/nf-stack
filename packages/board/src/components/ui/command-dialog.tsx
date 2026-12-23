"use client"

import { DialogShortcut as DialogShortcutPrimitive, type DialogController } from "@ui-sdk/react/dialog"
import { createContext, use, useMemo, useState, type ComponentProps, type ReactNode } from "react"

import { Button } from "@/components/ui/button"
import { CommandHostContext } from "@/components/ui/command"
import {
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogTitle,
  DialogTrigger,
  createDialogController as createCommandDialogController,
} from "@/components/ui/dialog"
import { Kbd } from "@/components/ui/kbd"
import { cnState } from "@/lib/utils"

type CommandDialogController = DialogController

type CommandDialogProps = ComponentProps<typeof Dialog> & {
  /**
   * What Escape does while focus is in the search field. `close` closes the dialog whatever the field holds, and
   * focus returns to the trigger. `clear` keeps UI SDK's Command order: the first Escape clears the search, the next
   * goes back a page, and only an empty first page lets Escape close the dialog.
   */
  escapeKey?: "close" | "clear"
}

const CloseOnEscapeContext = createContext<((event: Event | undefined) => void) | undefined>(undefined)

/** A Command in its CommandDialogContent starts each open with an empty search on the first page. */
function CommandDialog({ controller, escapeKey = "close", dismissible, ...props }: CommandDialogProps) {
  // Workaround: UI SDK's Command calls preventDefault on Escape whenever the search holds text, even when the query
  // change is canceled, so the dialog closes on Escape through a controller.
  const [ownController] = useState(() => createCommandDialogController())
  const dialog = controller ?? ownController
  const closes = escapeKey === "close" && dismissible !== false
  const closeOnEscape = useMemo(
    () =>
      closes
        ? (event: Event | undefined) => {
            dialog.close({ reason: "escape-key", event })
          }
        : undefined,
    [closes, dialog],
  )
  return (
    <CloseOnEscapeContext value={closeOnEscape}>
      <Dialog controller={dialog} dismissible={dismissible} {...props} />
    </CloseOnEscapeContext>
  )
}

/** `shortcut="mod+k"` is opt-in, and listens only while the trigger is mounted. */
function CommandDialogTrigger({ className, ...props }: ComponentProps<typeof DialogTrigger>) {
  return <DialogTrigger className={cnState("justify-between gap-group text-muted-foreground", className)} {...props} />
}

type CommandDialogOpenButtonProps = ComponentProps<typeof Button> & {
  /** The CommandDialog's controller, from `createCommandDialogController()`. */
  controller: { open: () => unknown }
}

// Workaround: a second CommandDialogTrigger on the same controller makes UI SDK (0.1.0-beta.25) drop the dialog's agent
// label (docs/research/08-command-dialog-second-trigger.md), so this button opens through the controller, hidden from
// agents.
/** For people only, like a Topbar's `centerCompact` icon. Name it with `aria-label`. */
function CommandDialogOpenButton({ controller, ...props }: CommandDialogOpenButtonProps) {
  return <Button aria-haspopup="dialog" data-agent-hidden="" onClick={() => controller.open()} {...props} />
}

function CommandDialogShortcut({ className, ...props }: ComponentProps<typeof DialogShortcutPrimitive>) {
  return <DialogShortcutPrimitive render={<Kbd />} className={cnState("empty:hidden", className)} {...props} />
}

type CommandDialogContentProps = ComponentProps<typeof DialogContent> & {
  title?: ReactNode
}

function CommandDialogContent({
  className,
  children,
  title = "Command palette",
  maximizable = false,
  ...props
}: CommandDialogContentProps) {
  const closeOnEscape = use(CloseOnEscapeContext)
  return (
    <>
      <DialogBackdrop />
      <DialogContent
        data-dialog-flush=""
        maximizable={maximizable}
        className={cnState(
          "max-w-xl gap-0 overflow-hidden p-0 data-[dialog-controls]:**:data-[slot=command-input-wrapper]:pe-control-lg",
          className,
        )}
        {...props}
      >
        {(state) => (
          <CommandHostContext value={{ open: state.open, closeOnEscape }}>
            <DialogTitle className="sr-only">{title}</DialogTitle>
            {typeof children === "function" ? children(state) : children}
          </CommandHostContext>
        )}
      </DialogContent>
    </>
  )
}

export {
  CommandDialog,
  CommandDialogContent,
  CommandDialogOpenButton,
  CommandDialogShortcut,
  CommandDialogTrigger,
  createCommandDialogController,
}
export type { CommandDialogContentProps, CommandDialogController, CommandDialogOpenButtonProps, CommandDialogProps }
