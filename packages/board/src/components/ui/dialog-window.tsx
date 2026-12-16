"use client"

import type { ChangeDetails } from "@ui-sdk/core"
import { DialogClose } from "@ui-sdk/react/dialog"
import { createParts } from "@ui-sdk/react/primitive"
import { createContext, use, useMemo, useState, type ReactNode } from "react"
import { Maximize2Icon, Minimize2Icon, XIcon } from "lucide-react"

import { buttonVariants } from "@/components/ui/button"
import {
  dialogWindow,
  type DialogMaximizedChangeReason,
  type DialogWindowController,
} from "@/components/ui/dialog-window-primitive"
import { ControlTooltip } from "@/components/ui/tooltip"
import { narrowQuery, useMediaQuery } from "@/components/ui/use-media-query"
import { cn } from "@/lib/utils"

const { Root: DialogWindowRoot, Toggle: DialogWindowToggle } = createParts(dialogWindow, {
  root: "div",
  toggle: "button",
})

type DialogLabels = {
  /** The close button's name and tooltip. */
  close: string
  maximize: string
  restore: string
  /** Names the group of the maximize button, the entry agents call `maximize` and `restore` on. */
  window: string
}

const dialogLabels: DialogLabels = {
  close: "Close",
  maximize: "Maximize",
  restore: "Restore",
  window: "Dialog size",
}

const DialogLabelsContext = createContext<Partial<DialogLabels>>({})

/**
 * The close and maximize buttons' names for every dialog inside, like a whole app's language: Dialog, FormDialog,
 * StepDialog, CommandDialog and the dialogs other items render (the Shell's palette, DocumentQuickOpen). A dialog's
 * own `labels` (`dialogLabels`) win, and a provider inside another overrides only the names it gives.
 */
function DialogLabelsProvider({ labels, children }: { labels: Partial<DialogLabels>; children?: ReactNode }) {
  const outer = use(DialogLabelsContext)
  const value = useMemo(() => ({ ...outer, ...labels }), [outer, labels])
  return <DialogLabelsContext value={value}>{children}</DialogLabelsContext>
}

/** The close and maximize buttons' names here: the defaults, then a `DialogLabelsProvider`'s, then `overrides`. */
function useDialogLabels(overrides?: Partial<DialogLabels>): DialogLabels {
  return { ...dialogLabels, ...use(DialogLabelsContext), ...overrides }
}

type DialogWindowProps = {
  /** A close button (X) at the top end. On by default; `false` when the dialog has its own. */
  closeButton?: boolean
  /** A button that fills the viewport and restores it, on wide screens. On by default. */
  maximizable?: boolean
  maximized?: boolean
  defaultMaximized?: boolean
  onMaximizedChange?: (maximized: boolean, details: ChangeDetails<DialogMaximizedChangeReason>) => void
  /** Calls `maximize`, `restore` and `toggle` from outside the dialog. */
  windowController?: DialogWindowController
  /** The buttons' names; they win over a `DialogLabelsProvider`'s. */
  labels?: Partial<DialogLabels>
}

/**
 * What a dialog built on Dialog (FormDialog, StepDialog, TaskDetailDialog) or rendered by another item (the Shell's
 * palette, DocumentQuickOpen, NavCommand, ShortcutsDialog) passes on to its content's buttons.
 */
type DialogFrameProps = Pick<
  DialogWindowProps,
  "closeButton" | "maximizable" | "maximized" | "defaultMaximized" | "onMaximizedChange"
> & {
  /** The close and maximize buttons' names; they win over a `DialogLabelsProvider`'s. */
  dialogLabels?: Partial<DialogLabels>
}

/** The close and maximize buttons of a dialog another item renders, like the Shell's palette or DocumentQuickOpen. */
type DialogButtonsProps = Pick<DialogFrameProps, "closeButton" | "maximizable" | "dialogLabels">

function frameProps({ dialogLabels: labels, ...props }: DialogFrameProps): DialogWindowProps {
  return { ...props, labels }
}

/** Keeps a dialog's first row, like its header, clear of the close and maximize buttons. */
const dialogControlsClearance =
  "in-data-[dialog-controls=1]:pe-control-sm in-data-[dialog-controls=2]:pe-[calc(var(--spacing-control-sm)*2)] narrow:in-data-[dialog-controls=2]:pe-control-sm"

const iconButtonClassName = cn(
  buttonVariants({ variant: "ghost", size: "icon" }),
  "size-control-sm text-muted-foreground hover:text-foreground",
)

/** The maximized state of a dialog's content, and the buttons that change it, for its top end. */
function useDialogWindow({
  closeButton = true,
  maximizable = true,
  maximized: maximizedProp,
  defaultMaximized = false,
  onMaximizedChange,
  windowController,
  labels: overrides,
}: DialogWindowProps) {
  const labels = useDialogLabels(overrides)
  const narrow = useMediaQuery(narrowQuery)
  const [own, setOwn] = useState(defaultMaximized)
  const maximized = maximizable && (maximizedProp ?? own)
  const count = Number(closeButton) + Number(maximizable)

  const controls =
    count === 0 ? null : (
      <div
        data-slot="dialog-controls"
        className="absolute end-(--dialog-controls-inset) top-(--dialog-controls-inset) flex items-center gap-px"
      >
        {maximizable && (
          <DialogWindowRoot
            aria-label={labels.window}
            maximized={maximized}
            available={!narrow}
            controller={windowController}
            onMaximizedChange={(next, details) => {
              onMaximizedChange?.(next, details)
              if (!details.canceled) setOwn(next)
            }}
            className="flex narrow:hidden"
          >
            <ControlTooltip label={maximized ? labels.restore : labels.maximize}>
              <DialogWindowToggle
                aria-label={maximized ? labels.restore : labels.maximize}
                className={cn(iconButtonClassName, "rtl:[&_svg]:-scale-x-100")}
              >
                {maximized ? <Minimize2Icon /> : <Maximize2Icon />}
              </DialogWindowToggle>
            </ControlTooltip>
          </DialogWindowRoot>
        )}
        {closeButton && (
          <ControlTooltip label={labels.close}>
            <DialogClose
              aria-label={labels.close}
              className={iconButtonClassName}
              render={(part) => <button {...part} data-slot="dialog-close-button" />}
            >
              <XIcon />
            </DialogClose>
          </ControlTooltip>
        )}
      </div>
    )

  return {
    controls,
    attributes: {
      "data-maximized": maximized ? "" : undefined,
      "data-dialog-controls": count === 0 ? undefined : String(count),
    },
  }
}

export { DialogLabelsProvider, dialogControlsClearance, dialogLabels, frameProps, useDialogLabels, useDialogWindow }
export type { DialogButtonsProps, DialogFrameProps, DialogLabels, DialogWindowProps }
