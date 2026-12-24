const GROUP_BYTES = 48, ITEM_BYTES = 56
const OVERLAY = 1
const STALE = 1, MOVING = 2
const KIND = { text: 0, control: 1, shield: 2, group: 3, picture: 4 }
const SPOKEN = 1, GUTTER = 2, HEADING = 4, UNSEEN = 8
const MONO = 20
const WEIGHT = { 16: 400, 17: 500, 18: 600, 19: 650, 20: 400 }
const ALIGN = ['left', 'center', 'right']
const MONO_ADVANCE = 0.6
/** With this many texts, those of a page that keeps changing wait until it rests or the patience ends. */
const MANY = 600, QUIET = 60, PATIENCE = 400
const decoder = new TextDecoder('utf-8', { ignoreBOM: true })

const layer = id => {
  const root = document.createElement('div')
  root.id = id
  root.className = 'words'
  return root
}

const readGroups = (memory, at, count) => {
  const groups = []
  for (let i = 0; i < count; i++) {
    const p = at + i * GROUP_BYTES
    const d = new DataView(memory, p, GROUP_BYTES)
    const [x, y, w, h, offX, offY, sizeW, sizeH] = new Float32Array(memory, p + 8, 8)
    groups.push({ id: d.getBigUint64(0, true), x, y, w, h, offX, offY, sizeW, sizeH, parent: d.getUint32(40, true) - 1, overlay: (d.getUint32(44, true) & OVERLAY) !== 0 })
  }
  return groups
}

const readItems = (memory, at, count, text) => {
  const items = []
  for (let i = 0; i < count; i++) {
    const p = at + i * ITEM_BYTES
    const d = new DataView(memory, p, ITEM_BYTES)
    const [x, y, w, h, room] = new Float32Array(memory, p + 16, 5)
    const from = d.getUint32(36, true), length = d.getUint32(40, true)
    const kind = d.getUint8(50)
    items.push({
      id: d.getBigUint64(0, true), group: d.getUint32(8, true), box: d.getUint32(12, true), x, y, w, h, room,
      size: d.getFloat32(44, true), face: d.getUint8(48), align: d.getUint8(49), kind, flags: d.getUint8(51), from,
      text: kind === KIND.group ? '' : decoder.decode(text.subarray(from, from + length)),
    })
  }
  return items
}

const sameLine = (a, b) => Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5 * Math.min(a.bottom - a.top, b.bottom - b.top)

const ink = document.createElement('canvas').getContext('2d')
const widthOf = (text, item) => {
  ink.font = item.font
  return ink.measureText(text).width
}

/** The greedy wrap of the views broke this line only if its next word did not fit. */
const isWrapped = (a, b) => a.item.face !== MONO && a.item.box === b.item.box && a.item.font === b.item.font
  && Math.abs(a.left - b.left) < 1 && Math.abs(b.top - a.bottom) < 0.5 * a.item.h
  && a.right - a.left + widthOf(` ${b.item.text.split(' ', 1)[0]}`, a.item) > a.item.room + 0.5

const separator = (a, b) => {
  if (!sameLine(a, b) || b.left < a.left) return isWrapped(a, b) ? ' ' : '\n'
  if (!a.text || !b.text) return ''
  if (/\s$/.test(a.text) || /^\s/.test(b.text)) return ''
  const gap = b.left - a.right
  if (a.item.face === MONO && b.item.face === MONO) return ' '.repeat(Math.max(0, Math.round(gap / (MONO_ADVANCE * a.item.size))))
  return gap < 0.12 * a.item.size ? '' : ' '
}

/** What the selection says, with the spaces and line breaks the page draws between its texts. */
export const selectedText = (selection, itemOf) => {
  const parts = []
  for (let i = 0; i < selection.rangeCount; i++) {
    const range = selection.getRangeAt(i)
    const root = range.commonAncestorContainer
    const texts = root.nodeType === Node.TEXT_NODE ? [root] : []
    if (!texts.length) {
      const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      while (walk.nextNode()) if (range.intersectsNode(walk.currentNode)) texts.push(walk.currentNode)
    }
    for (const node of texts) {
      const item = itemOf(node.parentElement)
      if (!item || item.flags & UNSEEN) continue
      const from = node === range.startContainer ? range.startOffset : 0
      const to = node === range.endContainer ? range.endOffset : node.data.length
      if (to <= from) continue
      const box = node.parentElement.getBoundingClientRect()
      // The number of an empty line is all that says the line is there.
      const text = item.flags & GUTTER ? '' : node.data.slice(from, to)
      parts.push({ item, text, left: box.left, right: box.right - item.reach, top: box.top, bottom: box.bottom })
    }
  }
  return parts.reduce((all, part, at) => all + (at ? separator(parts[at - 1], part) : '') + part.text, '')
}

/**
 * Transparent HTML text exactly over the painted one. It mirrors the app's scroll areas as real ones,
 * so selecting, finding, touch scrolling and reading aloud are the browser's own. They have to be `overflow: auto`:
 * the find bar does not scroll hidden ones.
 */
export const textLayer = (surface, blood, handle, scrollBy, needPicture, redraw) => {
  const head = blood.blood_alloc(16, 16) >>> 0
  const planes = { groups: { at: 0, room: 0, bytes: GROUP_BYTES }, items: { at: 0, room: 0, bytes: ITEM_BYTES }, offsets: { at: 0, room: 0, bytes: 4 } }
  const base = layer('words'), over = layer('words-overlay')
  const nodes = new Map(), itemOf = new WeakMap(), areas = new Map(), areaOf = new WeakMap()
  let signed = '', groups = [], items = [], turn = 0, changes = 0
  document.getElementById('access').before(base)

  const room = (plane, count) => {
    if (count > plane.room) {
      if (plane.at) blood.blood_free(plane.at, plane.room * plane.bytes)
      plane.room = Math.max(count, 2 * plane.room, 64)
      plane.at = blood.blood_alloc(plane.room * plane.bytes, 16) >>> 0
    }
    return plane.at
  }

  const area = group => {
    let found = areas.get(group.id)
    if (!found) {
      const box = document.createElement('div'), content = document.createElement('div')
      box.className = 'area'
      box.tabIndex = -1
      box.append(content)
      found = { box, content, x: 0, y: 0, left: 0, top: 0 }
      areas.set(group.id, found)
      areaOf.set(box, found)
    }
    found.turn = turn
    return found
  }

  const put = (style, key, value) => { if (style[key] !== value) style[key] = value }

  const scrollTo = (own, group) => {
    if (!own) return
    own.x = group.offX
    own.y = group.offY
    if (Math.abs(own.left - group.offX) >= 1) own.box.scrollLeft = own.left = group.offX
    if (Math.abs(own.top - group.offY) >= 1) own.box.scrollTop = own.top = group.offY
  }

  /** Where the app has an area now, which the browser may have scrolled already. */
  const boxOf = own => {
    const { w, h } = own.group
    const [x, y, right, bottom] = own.parent ? boxOf(own.parent) : [0, 0, Infinity, Infinity]
    const left = own.inX + (own.parent ? own.parent.originX - own.parent.x : 0), top = own.inY + (own.parent ? own.parent.originY - own.parent.y : 0)
    own.originX = left
    own.originY = top
    return [Math.max(x, left), Math.max(y, top), Math.min(right, left + w), Math.min(bottom, top + h)]
  }

  const place = () => {
    for (const group of groups) {
      if (group.parent < 0) continue
      const own = areas.get(group.id), parent = groups[group.parent]
      if (!own) continue
      const { box, content } = own
      own.group = group
      own.parent = areas.get(parent.id)
      own.inX = group.x - parent.x + parent.offX
      own.inY = group.y - parent.y + parent.offY
      put(box.style, 'left', `${own.inX}px`)
      put(box.style, 'top', `${own.inY}px`)
      put(box.style, 'width', `${group.w}px`)
      put(box.style, 'height', `${group.h}px`)
      put(content.style, 'width', `${group.sizeW}px`)
      put(content.style, 'height', `${group.sizeH}px`)
      scrollTo(own, group)
    }
  }

  const dress = (node, item, old) => {
    const { style } = node
    if (!old || old.x !== item.x) style.left = `${item.x}px`
    if (!old || old.y !== item.y) style.top = `${item.y}px`
    if (item.kind === KIND.text) {
      item.font = `${WEIGHT[item.face] ?? 400} ${item.size}px ${item.face === MONO ? '"Geist Mono", monospace' : 'Geist, sans-serif'}`
      if (!old || old.font !== item.font || old.h !== item.h) style.font = `${WEIGHT[item.face] ?? 400} ${item.size}px/${item.h}px ${item.face === MONO ? '"Geist Mono", monospace' : 'Geist, sans-serif'}`
      if (item.align && (!old || old.w !== item.w || old.align !== item.align)) {
        style.width = `${item.w}px`
        style.textAlign = ALIGN[item.align]
      }
      if (!old || old.text !== item.text) {
        if (node.firstChild) node.firstChild.data = item.text
        else node.textContent = item.text
      }
      if (!old || old.reach !== item.reach) {
        style.paddingRight = `${item.reach}px`
        node.toggleAttribute('data-touching', item.reach < 1)
      }
      if (!old || old.flags !== item.flags) {
        const { flags } = item
        node.className = flags & UNSEEN ? 'unseen' : flags & GUTTER ? 'gutter' : ''
        if (flags & SPOKEN) node.removeAttribute('aria-hidden')
        else node.setAttribute('aria-hidden', 'true')
        if (flags & HEADING) {
          node.role = 'heading'
          node.ariaLevel = '2'
        } else node.removeAttribute('role')
      }
      return
    }
    if (!old || old.w !== item.w) style.width = `${item.w}px`
    if (!old || old.h !== item.h) style.height = `${item.h}px`
    if (item.kind === KIND.control) node.className = 'control'
    else node.className = 'shield'
  }

  /** A drag that goes past the end of a line still takes that line: its box reaches the next text of the row. */
  const reach = () => {
    const after = []
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i]
      if (item.kind !== KIND.text) continue
      const next = after[item.group]
      const end = next && next.x > item.x + item.w - 1 && next.y < item.y + item.h && next.y + next.h > item.y ? next.x : groups[item.group].sizeW
      item.reach = Math.max(0, end - item.x - item.w)
      after[item.group] = item
    }
  }

  const keyOf = item => item.kind === KIND.text ? item.id : `${item.kind}:${item.id}`

  /** The words of a card that comes into view keep their node, and so the mark of the browser's find on them. */
  const leaving = () => {
    const stay = new Set(items.map(keyOf)), found = new Map()
    for (const [key, node] of nodes) if (!stay.has(key) && itemOf.get(node).kind === KIND.text) found.set(node.textContent, key)
    return found
  }
  const taken = (item, left) => {
    const key = item.kind === KIND.text ? left.get(item.text) : undefined
    if (key === undefined) return null
    const node = nodes.get(key)
    left.delete(item.text)
    nodes.delete(key)
    return node
  }

  const build = () => {
    turn++
    const left = leaving()
    const hosts = groups.map(group => group.parent < 0 && !group.overlay ? base : group.parent < 0 ? over : area(group).content)
    const placed = []
    reach()
    for (const item of items) {
      if (item.kind === KIND.group) {
        const group = groups[item.from]
        placed.push([hosts[item.group], areas.get(group.id).box])
        continue
      }
      if (item.kind === KIND.picture) {
        needPicture(item.box, item.text)
        continue
      }
      const key = keyOf(item)
      let node = nodes.get(key)
      if (!node) {
        node = taken(item, left) ?? document.createElement('span')
        nodes.set(key, node)
      }
      dress(node, item, itemOf.get(node))
      itemOf.set(node, item)
      node.turn = turn
      placed.push([hosts[item.group], node])
    }
    const selection = getSelection()
    const kept = selection.isCollapsed ? null : selection
    for (const [key, node] of nodes) {
      if (node.turn === turn || kept?.containsNode(node, true)) continue
      node.remove()
      nodes.delete(key)
    }
    for (const [id, own] of areas) {
      if (own.turn === turn) continue
      own.box.remove()
      areas.delete(id)
    }
    const next = new Map()
    const live = node => {
      while (node && node.turn !== turn && areaOf.get(node)?.turn !== turn) node = node.nextSibling
      return node
    }
    for (const [host, node] of placed) {
      const at = live(next.has(host) ? next.get(host) : host.firstChild)
      if (at === node) next.set(host, node.nextSibling)
      else {
        host.insertBefore(node, at)
        next.set(host, at)
      }
    }
    if (over.firstChild && !over.isConnected) document.getElementById('access-overlay')?.before(over)
  }

  /** Puts every button and field where it belongs between the texts, for a screen reader. */
  const own = () => {
    const drawn = new Map(Array.from(surface.querySelectorAll('[data-id]'), control => [control.dataset.id, control]))
    for (const item of items) {
      if (item.kind !== KIND.control) continue
      const node = nodes.get(keyOf(item))
      const name = item.id.toString(16).padStart(16, '0')
      const control = drawn.get(name)
      if (control) {
        if (control.id !== `c${name}`) control.id = `c${name}`
        if (node.getAttribute('aria-owns') === control.id) continue
        node.setAttribute('aria-owns', control.id)
        node.removeAttribute('aria-label')
        node.role = 'none'
      } else if (node.ariaLabel !== item.text) {
        node.removeAttribute('aria-owns')
        node.role = 'button'
        node.ariaLabel = item.text
      }
    }
    const dialog = document.getElementById('access-overlay')
    if (dialog?.role === 'dialog') dialog.setAttribute('aria-owns', over.id)
    else dialog?.removeAttribute('aria-owns')
  }

  let owning = false
  const ownSoon = () => {
    if (owning) return
    owning = true
    setTimeout(() => {
      owning = false
      own()
    }, 60)
  }

  const read = text => {
    if (!blood.gather_text(handle, head, 4)) return
    const [groupCount, itemCount, low, high] = new Uint32Array(blood.memory.buffer, head, 4)
    const groupsAt = room(planes.groups, groupCount)
    blood.read_text_groups(handle, groupsAt, planes.groups.room)
    groups = readGroups(blood.memory.buffer, groupsAt, groupCount)
    const sign = `${low}:${high}`
    if (sign !== signed) {
      signed = sign
      const itemsAt = room(planes.items, itemCount)
      blood.read_text_items(handle, itemsAt, planes.items.room)
      items = readItems(blood.memory.buffer, itemsAt, itemCount, text())
      build()
    }
    place()
    const modal = document.getElementById('access').inert
    if (base.inert !== modal) base.inert = modal
    ownSoon()
  }

  let waiting = 0, since = 0, latest = null, wanted = false
  const readNow = () => {
    clearTimeout(waiting)
    waiting = 0
    wanted = blood.want_text(handle) !== 0
    if (wanted) return redraw()
    read(latest)
    since = performance.now()
  }

  /** Follows the scrolling at once, and new texts too unless there are many and the page keeps changing. */
  const sync = text => {
    latest = text
    const offsetsAt = room(planes.offsets, groups.length)
    const news = blood.follow_text(handle, offsetsAt, groups.length)
    const offsets = new Float32Array(blood.memory.buffer, offsetsAt, groups.length)
    groups.forEach((group, i) => {
      if (group.parent < 0 || group.offY === offsets[i]) return
      group.offY = offsets[i]
      scrollTo(areas.get(group.id), group)
      changes++
    })
    if (!(news & STALE)) return
    changes++
    if (news & MOVING) return
    if (wanted || items.length < MANY || performance.now() - since > PATIENCE) readNow()
    else {
      clearTimeout(waiting)
      waiting = setTimeout(readNow, QUIET)
    }
  }

  surface.addEventListener('scroll', e => {
    const moved = areaOf.get(e.target)
    if (!moved) return
    moved.left = moved.box.scrollLeft
    moved.top = moved.box.scrollTop
    const dx = moved.left - moved.x, dy = moved.top - moved.y
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return
    scrollBy(boxOf(moved), Math.abs(dx) < 1 ? 0 : dx, Math.abs(dy) < 1 ? 0 : dy)
    if (Math.abs(moved.left - moved.x) >= 1) moved.box.scrollLeft = moved.left = moved.x
    if (Math.abs(moved.top - moved.y) >= 1) moved.box.scrollTop = moved.top = moved.y
  }, { capture: true, passive: true })

  document.addEventListener('selectionchange', () => base.classList.toggle('selected', !getSelection().isCollapsed))
  document.addEventListener('copy', e => {
    const selection = getSelection()
    if (e.defaultPrevented || selection.isCollapsed || !surface.contains(selection.anchorNode)) return
    e.clipboardData.setData('text/plain', selectedText(selection, node => itemOf.get(node)))
    e.preventDefault()
  })

  /** Moves the largest area that scrolls down, for the keys no view wants. */
  const scrollMain = by => {
    const main = [...areas.values()].filter(({ box }) => box.scrollHeight > box.clientHeight + 1)
      .sort((a, b) => b.box.clientHeight * b.box.clientWidth - a.box.clientHeight * a.box.clientWidth)[0]
    if (!main) return
    const most = main.box.scrollHeight - main.box.clientHeight
    main.box.scrollTop = Math.min(most, Math.max(0, main.y + by))
  }

  /** Where the controls in view are: a finger may fall beside the one it means. */
  const controls = () => {
    const found = []
    for (const item of items) {
      if (item.kind !== KIND.control || (base.inert && !groupOf(item).overlay)) continue
      const node = nodes.get(keyOf(item)), box = node.getBoundingClientRect()
      const x = (box.left + box.right) / 2, y = (box.top + box.bottom) / 2
      let area = node.closest('.area'), shown = true
      for (; area && shown; area = area.parentElement.closest('.area')) {
        const own = area.getBoundingClientRect()
        shown = x >= own.left && x < own.right && y >= own.top && y < own.bottom
      }
      if (shown) found.push(box)
    }
    return found
  }
  const groupOf = item => {
    let group = groups[item.group]
    while (group.parent >= 0) group = groups[group.parent]
    return group
  }

  return { sync, scrollMain, controls, state: () => `${changes} ${document.activeElement?.dataset.id}`, selected: () => selectedText(getSelection(), node => itemOf.get(node)) }
}
