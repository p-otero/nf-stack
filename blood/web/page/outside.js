/** How long a new window gets to take the keyboard before the link is taken for one that nobody opened. */
const OPENING_MS = 800

/** Copies as a person would. A page without HTTPS has no other clipboard, and some browsers inside a program refuse theirs. */
const copyByHand = text => {
  const active = document.activeElement, field = document.createElement('textarea')
  field.value = text
  field.readOnly = true
  field.setAttribute('aria-hidden', 'true')
  field.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;font-size:16px'
  document.body.append(field)
  field.focus({ preventScroll: true })
  field.setSelectionRange(0, text.length)
  // The page's own rule for copying looks at the words on the screen, which are not these.
  const give = e => {
    e.clipboardData.setData('text/plain', text)
    e.preventDefault()
    e.stopImmediatePropagation()
  }
  window.addEventListener('copy', give, { capture: true })
  try {
    return document.execCommand('copy')
  } finally {
    window.removeEventListener('copy', give, { capture: true })
    field.remove()
    active?.focus?.({ preventScroll: true })
  }
}

export const copy = text => {
  if (!navigator.clipboard?.writeText) return copyByHand(text)
  navigator.clipboard.writeText(text).catch(() => copyByHand(text))
}

/** Opens a link beside the board, or in its place where there are no new windows: Back returns. */
export const openLink = href => {
  const opened = window.open(href, '_blank')
  if (opened) {
    opened.opener = null
    return
  }
  // A program may refuse the window and open the link by itself, which takes the keyboard away from here.
  setTimeout(() => { if (document.hasFocus() && !document.hidden) location.assign(href) }, OPENING_MS)
}
