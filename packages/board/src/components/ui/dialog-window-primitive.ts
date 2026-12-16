import { createChange, createController, definePrimitive, type ChangeDetails, type ChangeOptions } from "@ui-sdk/core"

import { settled, unavailable } from "@/lib/action-refusal"

type DialogMaximizedChangeReason = "trigger-press" | "imperative"

type DialogWindowOptions = {
  maximized?: boolean
  defaultMaximized?: boolean
  onMaximizedChange?: (maximized: boolean, details: ChangeDetails<DialogMaximizedChangeReason>) => void
  /** `false` while the dialog already fills a narrow screen: `maximize` is then refused. */
  available?: boolean
  controller?: DialogWindowController
}

interface DialogWindowController {
  setMaximized: (maximized: boolean, options?: ChangeOptions<DialogMaximizedChangeReason>) => boolean | undefined
  maximize: (options?: ChangeOptions<DialogMaximizedChangeReason>) => boolean | undefined
  restore: (options?: ChangeOptions<DialogMaximizedChangeReason>) => boolean | undefined
  toggle: (options?: ChangeOptions<DialogMaximizedChangeReason>) => boolean | undefined
}

function callOf(options: unknown): { reason: DialogMaximizedChangeReason; event?: Event } {
  if (typeof options !== "object" || options === null) return { reason: "imperative" }
  const { reason = "imperative", event } = options as ChangeOptions<DialogMaximizedChangeReason>
  return { reason, event: event instanceof Event ? event : undefined }
}

const dialogWindow = definePrimitive({
  name: "dialog-window",
  options: {
    maximized: "boolean",
    defaultMaximized: "boolean",
    onMaximizedChange: "callback",
    available: "boolean",
    controller: "value",
  },
  state: (options: DialogWindowOptions) => ({
    maximized: options.maximized ?? options.defaultMaximized ?? false,
    available: options.available ?? true,
  }),
  sync: (options) => ({
    available: options.available ?? true,
    ...(options.maximized === undefined ? {} : { maximized: options.maximized }),
  }),
  controlled: ["maximized"],
  api: (context) => {
    const change = createChange(context)
    const set = (maximized: unknown, action: string, options?: ChangeOptions<DialogMaximizedChangeReason>) => {
      if (typeof maximized !== "boolean") throw new TypeError("setMaximized takes true or false.")
      const call = callOf(options)
      if (maximized === context.store.get().maximized) return true
      if (maximized && !context.store.get().available)
        return unavailable(action, "isn't available while the dialog fills the screen", call)
      return settled(change("maximized", maximized, call), action, call)
    }
    return {
      setMaximized: (maximized: unknown, options?: ChangeOptions<DialogMaximizedChangeReason>) =>
        set(maximized, "setMaximized", options),
      maximize: (options?: ChangeOptions<DialogMaximizedChangeReason>) => set(true, "maximize", options),
      restore: (options?: ChangeOptions<DialogMaximizedChangeReason>) => set(false, "restore", options),
      toggle: (options?: ChangeOptions<DialogMaximizedChangeReason>) =>
        set(!context.store.get().maximized, "toggle", options),
    }
  },
  slots: (slot) => ({
    root: slot({
      role: "group",
      attrs: (state) => ({ "data-maximized": state.maximized ? "" : undefined }),
    }),
    toggle: slot({
      attrs: (state) => ({ type: "button", "data-maximized": state.maximized ? "" : undefined }),
      press: ({ api }, event) => api.toggle({ reason: "trigger-press", event }),
    }),
  }),
  agent: { actions: ["maximize", "restore", "toggle", "setMaximized"] },
})

function createDialogWindowController() {
  return createController<DialogWindowController>()
}

export { createDialogWindowController, dialogWindow }
export type { DialogMaximizedChangeReason, DialogWindowController, DialogWindowOptions }
