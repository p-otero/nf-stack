const REACH = 44

const holds = (box, x, y, more = 0) => {
  const across = Math.max(0, more - (box.right - box.left)) / 2, down = Math.max(0, more - (box.bottom - box.top)) / 2
  return x >= box.left - across && x < box.right + across && y >= box.top - down && y < box.bottom + down
}
const isSmall = box => box.right - box.left < REACH || box.bottom - box.top < REACH
const inside = (at, low, high) => Math.min(Math.max(at, low + 1), high - 1)
const away = (box, x, y) => Math.hypot(inside(x, box.left, box.right) - x, inside(y, box.top, box.bottom) - y)

/** The point a finger at `x`, `y` means: in the nearest control whose 44 px reach it, unless it is on a small one already. */
export const meant = (boxes, x, y) => {
  const under = boxes.filter(box => holds(box, x, y))
  if (under.some(isSmall)) return [x, y]
  const near = boxes.filter(box => isSmall(box) && holds(box, x, y, REACH)
    && under.every(own => holds(own, (box.left + box.right) / 2, (box.top + box.bottom) / 2)))
  if (!near.length) return [x, y]
  const box = near.reduce((best, own) => away(own, x, y) < away(best, x, y) ? own : best)
  return [inside(x, box.left, box.right), inside(y, box.top, box.bottom)]
}

/** Every press of a finger goes to what it means. */
export const touches = (surface, controls) => {
  let press = null
  const hear = e => {
    if (!e.isTrusted || e.pointerType !== 'touch' || !e.isPrimary) return
    if (e.type === 'pointerdown') {
      press = null
      if (!surface.contains(e.target) || /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return
      const [x, y] = meant(controls(), e.clientX, e.clientY)
      if (x !== e.clientX || y !== e.clientY) press = { id: e.pointerId, dx: x - e.clientX, dy: y - e.clientY }
    }
    if (press?.id !== e.pointerId) return
    e.stopImmediatePropagation()
    const { pointerId, pointerType, isPrimary, button, buttons, shiftKey, ctrlKey, altKey, metaKey } = e
    e.target.dispatchEvent(new PointerEvent(e.type, {
      pointerId, pointerType, isPrimary, button, buttons, shiftKey, ctrlKey, altKey, metaKey,
      bubbles: true, cancelable: true, clientX: e.clientX + press.dx, clientY: e.clientY + press.dy,
    }))
    if (e.type === 'pointerup') press = null
  }
  for (const type of ['pointerdown', 'pointermove', 'pointerup']) window.addEventListener(type, hear, { capture: true })
}
