import { openWindow as openSurface } from './surface.js'
import { EV } from './abi.js'
import { contrasted, onContrast } from './contrast.js'
import { boardServer } from './server.js'
import { copy, openLink } from './outside.js'
import { address } from './address.js'
import { pictureShelf } from './pictures.js'
import { onPaper } from './print.js'
import { shapes } from './shapes.js'
import { textLayer } from './text.js'
import { touches } from './touch.js'
import { localZone } from './zone.js'

const RELAY = '\uE800'
const COMMAND = 1, SHIFT = 2
const KEYS = { ArrowUp: 63232, ArrowDown: 63233, ArrowLeft: 63234, ArrowRight: 63235, Home: 63273, End: 63275, Delete: 63272, Enter: 13, Tab: 9, F8: 63243 }
/** What stays with the browser and the fields even if a view asks for it. */
const BROWSER = new Set([...'acfjlnoprtuvwxz0123456789+-='])
const LINE = 40
const PAGE_BYTES = 65536
const CHOICES = 'nf-board.'
const isMac = /Mac|iPhone|iPad/.test(navigator.platform)
const encoder = new TextEncoder(), decoder = new TextDecoder()

const isTyping = node => node?.tagName === 'INPUT' || node?.tagName === 'TEXTAREA'

/** Leaves to a field the keys that move or edit inside it. */
const editsField = (e, command) => isTyping(e.target) && (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End'
  || e.key === 'Delete' || (e.key === 'Enter' && e.shiftKey) || (command && e.key.startsWith('Arrow')))

const relayed = (e, takes) => {
  const command = isMac ? e.metaKey : e.ctrlKey
  if (e.altKey || (isMac ? e.ctrlKey : e.metaKey) || editsField(e, command)) return null
  const mods = (command ? COMMAND : 0) | (e.shiftKey ? SHIFT : 0)
  const key = e.key.toLowerCase()
  if (command && key.length === 1) return !BROWSER.has(key) && takes(key.codePointAt(0), mods) ? { mods, code: key.codePointAt(0) } : null
  const code = KEYS[e.key]
  if (!code) return null
  if (e.key === 'Enter') return !e.repeat && (command ? takes(code, mods) : isTyping(e.target)) ? { mods, code } : null
  if (e.key === 'Tab') return !command && takes(code, mods) ? { mods, code } : null
  return { mods, code }
}

/** A press on words focuses their area, and the app only moves the keyboard while the surface or a control has it. */
const takeKeyboard = surface => {
  const active = document.activeElement
  if (!surface.contains(active) || active.classList.contains('area')) surface.focus({ preventScroll: true })
}

/** What a person chose on an earlier visit, here or in the board made with React; a browser may refuse to say. */
const kept = () => {
  try {
    return Object.fromEntries(Object.entries(localStorage).filter(([key]) => key.startsWith(CHOICES)))
  } catch {
    return {}
  }
}
const keep = (key, value) => { try { localStorage.setItem(key, value) } catch {} }

/** Lets a press become a selection: once text is being selected the app no longer has the pointer. */
const selectByPointer = (surface, ownsDrag) => {
  let press = null, touched = false
  const listen = (type, heard) => window.addEventListener(type, heard, { capture: true })
  listen('pointerdown', e => {
    touched = e.pointerType === 'touch'
    if (!e.isPrimary || e.button !== 0) return
    press = surface.contains(e.target) ? { id: e.pointerId, selecting: false } : null
    if (press && e.pointerType !== 'touch' && !e.shiftKey && !isTyping(e.target)) getSelection().removeAllRanges()
  })
  listen('pointermove', e => {
    if (press?.id !== e.pointerId || isTyping(document.activeElement)) return
    if (ownsDrag()) {
      if (!surface.hasPointerCapture(e.pointerId)) surface.setPointerCapture(e.pointerId)
      return
    }
    if (!press.selecting && !getSelection().isCollapsed) {
      press.selecting = true
      surface.dispatchEvent(new PointerEvent('pointercancel', { pointerId: e.pointerId, pointerType: e.pointerType, isPrimary: true }))
    }
    if (press.selecting) e.stopImmediatePropagation()
  })
  listen('pointerup', e => {
    if (press?.id !== e.pointerId) return
    if (press.selecting) e.stopImmediatePropagation()
    else if (getSelection().isCollapsed) takeKeyboard(surface)
    press = null
  })
  surface.addEventListener('selectstart', e => { if (ownsDrag()) e.preventDefault() })
  surface.addEventListener('mousedown', e => {
    // After a tap it comes when the app has already moved the keyboard, and would take it to the words.
    if (touched ? !isTyping(e.target) : e.detail > 1 && e.target.closest?.('.words [aria-hidden]')) e.preventDefault()
  })
  surface.addEventListener('dragstart', e => e.preventDefault())
  surface.addEventListener('touchmove', e => { if (e.cancelable && ownsDrag()) e.preventDefault() }, { passive: false })
}

/** The page's colour, for what the browser and the system draw around it. */
const paintAround = scheme => {
  document.documentElement.dataset.scheme = scheme
  const { backgroundColor } = getComputedStyle(document.documentElement)
  for (const meta of document.querySelectorAll('meta[name=theme-color]')) meta.content = backgroundColor
}

export async function openWindow(bytes, width, height, reduced) {
  const [ui] = await Promise.all([openSurface(bytes, width, height, reduced), ...[...document.fonts].map(face => face.load())])
  const { exports: blood, handle } = ui
  const surface = document.getElementById('surface'), spoken = document.getElementById('spoken')
  const pending = []
  const dark = matchMedia('(prefers-color-scheme: dark)'), still = matchMedia('(prefers-reduced-motion: reduce)'), finger = matchMedia('(pointer: coarse)')
  const room = size => ({ ptr: blood.blood_alloc(size, 16) >>> 0, size })
  const server = boardServer()
  const pictures = pictureShelf()
  let page = room(PAGE_BYTES), alarm = 0

  const relay = item => {
    if (item) {
      pending.push(item)
      if (item.mods || getSelection().isCollapsed) takeKeyboard(surface)
    }
    surface.dispatchEvent(new KeyboardEvent('keydown', { key: RELAY, bubbles: true, cancelable: true }))
  }
  let pointer = [-16, -16], back = 0
  const putBack = () => surface.dispatchEvent(new PointerEvent('pointermove', { clientX: pointer[0], clientY: pointer[1], isPrimary: true, bubbles: true }))
  /** Scrolls what the app has in a box as a wheel over it would, and then puts the pointer back where it was. */
  const scrollBy = ([left, top, right, bottom], deltaX, deltaY) => {
    const { x, y } = surface.getBoundingClientRect()
    surface.dispatchEvent(new WheelEvent('wheel', {
      deltaX, deltaY, bubbles: true, cancelable: true, clientX: x + (left + Math.min(innerWidth, right)) / 2, clientY: y + (top + Math.min(innerHeight, bottom)) / 2,
    }))
    clearTimeout(back)
    back = setTimeout(putBack, 120)
  }
  const loadPicture = async (id, source) => {
    const put = pictures.wait(id)
    try {
      const response = await fetch(source)
      if (!response.ok) throw Error(`HTTP ${response.status}`)
      const picture = await createImageBitmap(await response.blob())
      if (ui.dead) return picture.close()
      const { width, height } = picture
      put(picture)
      withText(source, (ptr, len) => blood.size_page(handle, width, height, ptr, len))
      relay()
    } catch (error) {
      console.warn(`Picture ${source}:`, error)
    }
  }
  const words = textLayer(surface, blood, handle, scrollBy, (id, source) => { if (!pictures.has(id)) loadPicture(id, source) }, () => relay())
  const withText = (text, call) => {
    const data = encoder.encode(text)
    const size = Math.max(data.length, 1)
    const ptr = blood.blood_alloc(size, 16) >>> 0
    new Uint8Array(blood.memory.buffer, ptr, data.length).set(data)
    try { return call(ptr, data.length) } finally { blood.blood_free(ptr, size) }
  }
  const answer = (id, { status, text, etag = '' }) => {
    if (ui.dead) return
    withText(etag, (tag, size) => withText(text, (ptr, len) => blood.answer_page(handle, id, status, Date.now(), tag, size, ptr, len)))
    relay()
  }
  const choose = choices => withText(JSON.stringify(choices), (ptr, len) => blood.choose_page(handle, ptr, len))
  const place = address(named => withText(named, (ptr, len) => blood.visit_page(handle, ptr, len)))
  const errands = {
    Send: ({ request: { id, method, path, body, etag } }) => server.ask(method, path, body, etag).then(reply => answer(id, reply)),
    Copy: ({ text }) => copy(text),
    Say: ({ text }) => { spoken.textContent = text },
    Keep: ({ key, value }) => keep(key, value),
    Link: ({ href }) => { if (/^https?:/.test(href)) openLink(href) },
  }
  /** Carries out what the page asks for, now and when it says that it has more. */
  const settle = () => {
    if (ui.dead) return
    clearTimeout(alarm)
    const take = () => blood.turn_page(handle, Date.now(), page.ptr, page.size)
    let length = take()
    if (length > page.size) {
      blood.blood_free(page.ptr, page.size)
      page = room(length)
      length = take()
    }
    const [scheme, title, rest, named, ...asked] = decoder.decode(new Uint8Array(blood.memory.buffer, page.ptr, length)).split('\n')
    if (rest === '0') relay()
    else if (rest) alarm = setTimeout(settle, Number(rest))
    if (document.documentElement.dataset.scheme !== scheme) paintAround(scheme)
    if (document.title !== title) document.title = title
    place.follow(named)
    pictures.look(JSON.parse(named).task ?? '')
    for (const line of asked) {
      const [[name, value]] = Object.entries(JSON.parse(line))
      errands[name]?.(value)
    }
  }
  let held = 0n
  /** The page moves the keyboard only where it already is, and a page just open, or one whose control went away, leaves it nowhere. */
  const takeFrom = focus => {
    if (focus !== held && focus && document.activeElement === document.body) surface.focus({ preventScroll: true })
    held = focus
  }
  /** Runs once the frame is painted: what it calls may move the memory the frame is read from. */
  const placed = (at, length) => () => {
    words.sync(() => new Uint8Array(blood.memory.buffer, at, length))
    settle()
    pictures.release()
  }
  const step = (...args) => {
    const frame = ui.step(...args)
    if (frame.quit) return frame
    contrasted(frame, document.documentElement.dataset.scheme === 'dark')
    frame.runs = [...shapes(frame, pictures), ...frame.runs]
    takeFrom(frame.focus)
    frame.placed = placed(frame.text.byteOffset, frame.textBytes)
    return frame
  }
  const follow = () => {
    blood.system_dark(handle, dark.matches)
    relay()
  }

  window.addEventListener('keydown', e => {
    if (e.key === RELAY || e.isComposing || e.defaultPrevented) return
    if (e.shiftKey && !getSelection().isCollapsed && !isTyping(e.target)) return
    const item = relayed(e, (code, mods) => blood.takes_key(handle, code, mods))
    if (!item) return
    e.preventDefault()
    e.stopImmediatePropagation()
    const before = words.state()
    relay(item)
    if (isTyping(e.target) || item.mods || words.state() !== before) return
    const by = { ArrowUp: -LINE, ArrowDown: LINE, Home: -Infinity, End: Infinity }[e.key]
    if (by) words.scrollMain(by)
  }, { capture: true })
  dark.addEventListener('change', follow)
  still.addEventListener('change', () => {
    blood.prefer_reduced(handle, still.matches)
    relay()
  })
  finger.addEventListener('change', () => {
    blood.touch_page(handle, finger.matches)
    relay()
  })
  onContrast(() => relay())
  onPaper(() => relay())
  surface.addEventListener('pointermove', e => { if (e.isTrusted) pointer = e.pointerType === 'touch' ? [-16, -16] : [e.clientX, e.clientY] }, { capture: true })
  surface.addEventListener('pointerleave', () => { pointer = [-16, -16] })
  touches(surface, words.controls)
  selectByPointer(surface, () => blood.owns_drag(handle) !== 0)
  document.addEventListener('visibilitychange', () => {
    blood.see_page(handle, !document.hidden)
    settle()
  })
  window.addEventListener('online', () => {
    blood.see_page(handle, !document.hidden)
    blood.hurry_page(handle)
    settle()
  })
  window.addEventListener('storage', ({ key, newValue }) => {
    if (!key?.startsWith(CHOICES) || newValue === null) return
    choose({ [key]: newValue })
    relay()
  })
  blood.system_dark(handle, dark.matches)
  blood.touch_page(handle, finger.matches)
  withText(JSON.stringify(localZone()), (ptr, len) => blood.zone_page(handle, ptr, len))
  choose(kept())
  place.visit()
  window.addEventListener('popstate', () => {
    place.visit()
    relay()
  })
  blood.see_page(handle, !document.hidden)
  if (!server.live) blood.still_page(handle)
  settle()

  return {
    get dead() { return ui.dead },
    edit: ui.edit,
    close: () => ui.close(),
    step(now, kind = 0, mods = 0, a = 0, b = 0) {
      if (kind !== EV.key || a !== RELAY.codePointAt(0)) return step(now, kind, mods, a, b)
      const item = pending.shift()
      return item ? step(now, EV.key, item.mods, item.code, 0) : step(now)
    },
  }
}
