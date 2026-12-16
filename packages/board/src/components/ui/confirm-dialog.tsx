"use client"

import { definePrimitive } from "@ui-sdk/core"
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@ui-sdk/react/alert-dialog"
import { usePart, usePrimitive, type PartProps, type PrimitiveHandle } from "@ui-sdk/react/primitive"
import type { VariantProps } from "class-variance-authority"
import type { ComponentProps, ReactNode } from "react"

import { Alert, AlertDescription } from "@/components/ui/alert"
import { buttonVariants, withPendingSpinner } from "@/components/ui/button"
import { DialogBody, backdropClassName, contentClassName, useFocusReturn } from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"
import { ActionRefusedError, unavailable } from "@/lib/action-refusal"
import type { Tone } from "@/lib/tone"
import { cn } from "@/lib/utils"

type AlertDialogRootProps = ComponentProps<typeof AlertDialog>
type ConfirmAction = NonNullable<ComponentProps<typeof AlertDialogClose>["action"]>

type ConfirmTone =
  | { tone?: "default"; agentConfirm?: string }
  | {
      tone: "destructive"
      /** Sentence an agent must show a person before confirming, e.g. "Deletes the project and its files". */
      agentConfirm: string
    }

type ConfirmDialogLabels = {
  /** The button that confirms: the act itself, like "Delete project". */
  confirm: ReactNode
  /** The button that closes without confirming. "Cancel" by default; pass it in the page's language. */
  cancel?: ReactNode
}

type ConfirmDialogProps = ConfirmTone & {
  title: ReactNode
  description?: ReactNode
  /**
   * A callout under the description, like "Three agents are still running on it": an Alert in the dialog's tone
   * (`destructive`, or `info` for the default tone), read as part of the description. Text, or AlertTitle and
   * AlertDescription parts.
   */
  children?: ReactNode
  /** The callout's tone, when the dialog's doesn't fit. */
  calloutTone?: Tone
  /** Controls that shape what confirming does, like a switch, between the description and the buttons. */
  controls?: ReactNode
  labels: ConfirmDialogLabels
  /** Runs before the dialog closes. A returned Promise keeps it open and pending; a rejection keeps it open. */
  onConfirm: ConfirmAction
  /** Content of the button that opens the dialog. Omit it when opening through `open` or `controller`. */
  trigger?: ReactNode
  triggerVariant?: VariantProps<typeof buttonVariants>["variant"]
  /** The trigger's size, to sit beside a `Button` of the same size. */
  triggerSize?: Exclude<VariantProps<typeof buttonVariants>["size"], "icon">
  /** The trigger can't open the dialog, like while the action isn't allowed; nor can an agent or a controller. */
  triggerDisabled?: boolean
  /**
   * Work the trigger stands for is running elsewhere, like a delete already sent: a spinner, `aria-busy`, and presses
   * ignored while the trigger keeps focus, as `Button loading` does. The dialog doesn't open meanwhile.
   */
  pending?: boolean
  renderError?: (error: unknown) => ReactNode
  className?: string
} & Pick<
    AlertDialogRootProps,
    "open" | "defaultOpen" | "onOpenChange" | "onOpenChangeComplete" | "controller" | "pendingAnnouncement"
  >

// Workaround: UI SDK's bridge (0.1.0-beta.25) refuses a `disabled` or `aria-disabled` trigger without the reason, and
// reports a press that opens nothing as done. After a press it reads the error of a component rooted on the pressed
// element, so this root on the trigger, hidden from agents, holds why an agent's press didn't open the dialog.
const confirmTriggerPress = definePrimitive({
  name: "confirm-trigger-press",
  options: {},
  state: (): { pending: boolean; error: unknown } => ({ pending: false, error: null }),
  api: (context) => ({
    refuse(error: unknown) {
      context.store.set({ error })
    },
  }),
  slots: (slot) => ({ root: slot({}) }),
  agent: { actions: [], shown: () => false },
})

type TriggerPressHandle = PrimitiveHandle<typeof confirmTriggerPress>

function TriggerPressRoot({ press, ...props }: { press: TriggerPressHandle } & PartProps<"button">) {
  return usePart(press, "root", {}, props, "button")
}

function defaultRenderError(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

function ConfirmDialog({
  title,
  description,
  children,
  calloutTone,
  controls,
  labels,
  onConfirm,
  tone = "default",
  agentConfirm,
  trigger,
  triggerVariant,
  triggerSize,
  triggerDisabled = false,
  pending,
  renderError = defaultRenderError,
  className,
  ...root
}: ConfirmDialogProps) {
  const destructive = tone === "destructive"
  const variant = triggerVariant ?? (destructive ? "destructive" : "outline")
  const blocked = trigger !== undefined && (triggerDisabled || pending === true)
  const { attach, finalFocus: returnFocus, wrap } = useFocusReturn(undefined)
  const press = usePrimitive(confirmTriggerPress, {})
  const cancel = labels.cancel ?? "Cancel"
  const callout =
    children === undefined || children === null ? null : (
      <Alert data-slot="confirm-dialog-callout" tone={calloutTone ?? (destructive ? "destructive" : "info")}>
        {typeof children === "string" || typeof children === "number" ? (
          <AlertDescription className="text-foreground">{children}</AlertDescription>
        ) : (
          children
        )}
      </Alert>
    )
  return (
    <AlertDialog
      {...root}
      onOpenChange={(open, details) => {
        press.api.refuse(null)
        if (open && blocked) {
          details.cancel()
          const why = pending
            ? "isn't available while the trigger is pending"
            : "isn't available while the trigger is disabled"
          if (details.source === "agent" && details.event)
            press.api.refuse(new ActionRefusedError("setOpen", "unavailable", `setOpen ${why}.`))
          unavailable("setOpen", why, details)
          return
        }
        root.onOpenChange?.(open, details)
      }}
    >
      {trigger === undefined ? null : (
        // Workaround: a pending trigger stays enabled and `aria-busy`, so an agent's press reaches onOpenChange,
        // which refuses it with why (see confirmTriggerPress).
        <AlertDialogTrigger
          disabled={triggerDisabled}
          data-pending={pending ? "" : undefined}
          aria-busy={pending || undefined}
          className={buttonVariants({ variant, size: triggerSize })}
          render={(part) => <TriggerPressRoot press={press} {...part} />}
        >
          {pending === undefined ? trigger : withPendingSpinner(trigger, false, variant, pending)}
        </AlertDialogTrigger>
      )}
      <AlertDialogBackdrop className={backdropClassName} />
      <AlertDialogContent ref={attach} className={cn(contentClassName, "max-w-md", className)} finalFocus={returnFocus}>
        {wrap(
          <>
            <div className="flex min-h-0 flex-1 flex-col gap-inline">
              <AlertDialogTitle className="shrink-0 text-title leading-none">{title}</AlertDialogTitle>
              {description === undefined && callout === null ? null : (
                <DialogBody>
                  <AlertDialogDescription
                    render={<div />}
                    className="flex flex-col gap-items text-sm text-muted-foreground"
                  >
                    {description === undefined ? null : <div>{description}</div>}
                    {callout}
                  </AlertDialogDescription>
                </DialogBody>
              )}
              {controls === undefined || controls === null ? null : (
                <div data-slot="confirm-dialog-controls" className="flex flex-col gap-items pt-items">
                  {controls}
                </div>
              )}
            </div>
            <AlertDialogClose
              value="confirm"
              action={onConfirm}
              data-tone={tone}
              data-agent-confirm={agentConfirm}
              render={(props: { className?: string }, state) => (
                <div className="flex shrink-0 flex-col gap-items">
                  <p role="alert" className="text-sm text-destructive empty:hidden">
                    {state.error === undefined || state.error === null ? null : renderError(state.error)}
                  </p>
                  <div className="flex flex-col-reverse gap-items sm:flex-row sm:justify-end">
                    <AlertDialogClose className={buttonVariants({ variant: "outline" })}>{cancel}</AlertDialogClose>
                    <button
                      {...props}
                      className={cn(
                        buttonVariants({ variant: destructive ? "destructive" : "default" }),
                        props.className,
                      )}
                    >
                      <Spinner data-show="pending" />
                      {labels.confirm}
                    </button>
                  </div>
                </div>
              )}
            />
          </>,
        )}
      </AlertDialogContent>
    </AlertDialog>
  )
}

export { ConfirmDialog }
export type { ConfirmDialogLabels, ConfirmDialogProps }
