import { useRef, type MouseEvent, type PointerEvent } from "react"

const controls =
  "a, button, input, select, textarea, label, summary, [role=button], [role=menuitem], [role=option], [contenteditable=true]"

const openOrTyping =
  "[aria-expanded=true], input:not([type=checkbox]):focus, textarea:focus, [contenteditable=true]:focus"

function pressedRow(event: MouseEvent<HTMLElement>): string | undefined {
  const { target, currentTarget } = event
  // Spec: React bubbles a press in a portaled menu or dialog through the row that renders it.
  if (!(target instanceof Element) || !currentTarget.contains(target)) return undefined
  const row = target.closest<HTMLElement>("[data-row-id]")
  if (!row || !currentTarget.contains(row)) return undefined
  const control = target.closest(controls)
  if (control && row.contains(control)) return undefined
  return row.dataset.rowId
}

function isSelectingText() {
  const selection = document.getSelection()
  return selection !== null && !selection.isCollapsed && selection.toString() !== ""
}

/**
 * Opens the row a plain press lands on, from one handler on the table's body. A press on a control in the row, one
 * that selects text, and one that only closes a menu or an editor open in the table don't count.
 */
function useRowPress(onOpen: ((id: string) => void) | undefined) {
  const dismisses = useRef(false)
  if (!onOpen) return {}
  return {
    onPointerDownCapture: (event: PointerEvent<HTMLElement>) => {
      dismisses.current = event.currentTarget.querySelector(openOrTyping) !== null
    },
    onClick: (event: MouseEvent<HTMLElement>) => {
      const modified = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey
      if (event.defaultPrevented || modified || dismisses.current || isSelectingText()) return
      const id = pressedRow(event)
      if (id !== undefined) onOpen(id)
    },
  }
}

export { useRowPress }
