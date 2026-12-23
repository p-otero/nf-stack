import { openWindow as openSurface } from './surface.js'
import { EV } from './abi.js'

const RELAY = '\uE800'
const COMMAND = 1, SHIFT = 2
const KEYS = { ArrowUp: 63232, ArrowDown: 63233, ArrowLeft: 63234, ArrowRight: 63235, Home: 63273, End: 63275 }
const ENTER = 13
const SHORTCUTS = new Set(['k', 'b'])
const PAGE_BYTES = 65536
const isMac = /Mac|iPhone|iPad/.test(navigator.platform)
const encoder = new TextEncoder(), decoder = new TextDecoder()

const isTyping = node => node?.tagName === 'INPUT' || node?.tagName === 'TEXTAREA'

const relayed = e => {
  const command = isMac ? e.metaKey : e.ctrlKey
  if (e.altKey || (isMac ? e.ctrlKey : e.metaKey)) return null
  const key = e.key.toLowerCase()
  if (command && SHORTCUTS.has(key)) return { mods: COMMAND, code: key.codePointAt(0) }
  if (e.key === 'Enter' && !command && !e.shiftKey && !e.repeat && isTyping(e.target)) return { mods: 0, code: ENTER }
  const code = KEYS[e.key]
  if (!code) return null
  if (isTyping(e.target) && !(e.key === 'ArrowUp' || e.key === 'ArrowDown')) return null
  return { mods: (command ? COMMAND : 0) | (e.shiftKey ? SHIFT : 0), code }
}

const SLOP = 8

const panByTouch = surface => {
  let touch = null
  const listen = (type, heard) => window.addEventListener(type, heard, { capture: true })
  listen('pointerdown', e => {
    if (e.pointerType === 'touch' && e.isPrimary && surface.contains(e.target)) touch = { id: e.pointerId, x: e.clientX, y: e.clientY, axis: null }
  })
  listen('pointermove', e => {
    if (!touch || e.pointerId !== touch.id) return
    const dx = touch.x - e.clientX, dy = touch.y - e.clientY
    if (!touch.axis) {
      if (Math.hypot(dx, dy) < SLOP) return
      touch.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
      surface.dispatchEvent(new PointerEvent('pointercancel', { pointerId: e.pointerId, pointerType: 'touch', isPrimary: true }))
    }
    e.stopImmediatePropagation()
    touch.x = e.clientX
    touch.y = e.clientY
    surface.dispatchEvent(new WheelEvent('wheel', {
      deltaX: touch.axis === 'x' ? dx : 0, deltaY: touch.axis === 'y' ? dy : 0,
      clientX: e.clientX, clientY: e.clientY, bubbles: true, cancelable: true,
    }))
  })
  listen('pointerup', e => {
    if (!touch || e.pointerId !== touch.id) return
    if (touch.axis) e.stopImmediatePropagation()
    touch = null
  })
  listen('pointercancel', e => { if (e.isTrusted && touch?.id === e.pointerId) touch = null })
}

export async function openWindow(bytes, width, height, reduced) {
  await Promise.all([...document.fonts].map(face => face.load()))
  const ui = await openSurface(bytes, width, height, reduced)
  const { exports: blood, handle } = ui
  const surface = document.getElementById('surface')
  const pending = []
  const dark = matchMedia('(prefers-color-scheme: dark)')
  const page = blood.blood_alloc(PAGE_BYTES, 16) >>> 0
  let shown = ''

  const relay = item => {
    if (item) {
      pending.push(item)
      if (!surface.contains(document.activeElement)) surface.focus({ preventScroll: true })
    }
    surface.dispatchEvent(new KeyboardEvent('keydown', { key: RELAY, bubbles: true, cancelable: true }))
  }
  const withText = (text, call) => {
    const data = encoder.encode(text)
    const size = Math.max(data.length, 1)
    const ptr = blood.blood_alloc(size, 16) >>> 0
    new Uint8Array(blood.memory.buffer, ptr, data.length).set(data)
    try { return call(ptr, data.length) } finally { blood.blood_free(ptr, size) }
  }
  const load = async () => {
    try {
      const response = await fetch('board.json')
      if (!response.ok) throw Error(`HTTP ${response.status}`)
      const text = await response.text()
      withText(text, (ptr, len) => blood.load_board(handle, ptr, len))
    } catch (error) {
      withText(error instanceof Error ? error.message : String(error), (ptr, len) => blood.fail_board(handle, ptr, len))
    }
    relay()
  }
  const carryOut = effect => {
    const at = effect.indexOf(' ')
    const name = at < 0 ? effect : effect.slice(0, at)
    const value = at < 0 ? '' : effect.slice(at + 1)
    if (name === 'reload') load()
    else if (name === 'link' && /^https?:/.test(value)) window.open(value, '_blank', 'noopener,noreferrer')
    else surface.dispatchEvent(new CustomEvent('nf', { detail: { name, value } }))
  }
  const settle = () => {
    const length = blood.read_page(handle, page, PAGE_BYTES)
    const text = decoder.decode(new Uint8Array(blood.memory.buffer, page, length))
    if (text === '' || text === shown) return
    const [scheme, title, ...effects] = text.split('\n')
    shown = `${scheme}\n${title}`
    document.documentElement.dataset.scheme = scheme
    document.title = title
    for (const effect of effects) carryOut(effect)
  }
  const step = (...args) => {
    const frame = ui.step(...args)
    settle()
    return frame
  }
  const follow = () => {
    blood.system_dark(handle, dark.matches)
    relay()
  }

  window.addEventListener('keydown', e => {
    if (e.key === RELAY || e.isComposing || e.defaultPrevented) return
    const item = relayed(e)
    if (!item) return
    e.preventDefault()
    e.stopImmediatePropagation()
    relay(item)
  }, { capture: true })
  dark.addEventListener('change', follow)
  panByTouch(surface)
  blood.system_dark(handle, dark.matches)
  load()

  return {
    get dead() { return ui.dead },
    edit(...args) {
      const done = ui.edit(...args)
      settle()
      return done
    },
    close: () => ui.close(),
    step(now, kind = 0, mods = 0, a = 0, b = 0) {
      if (kind !== EV.key || a !== RELAY.codePointAt(0)) return step(now, kind, mods, a, b)
      const item = pending.shift()
      return item ? step(now, EV.key, item.mods, item.code, 0) : step(now)
    },
  }
}
