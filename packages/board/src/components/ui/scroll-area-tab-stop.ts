const focusables =
  'a[href],button,input:not([type="hidden"]),select,textarea,iframe,summary,[contenteditable]:not([contenteditable="false"]),[tabindex]'

const ownTabStops = /* @__PURE__ */ new WeakSet<Element>()

// Workaround: UI SDK (0.1.0-beta.25) keeps the elements a modal made inert in this registry, shared by every copy of
// core on the page, and exports no way to ask it. Its own tab stop counts content a modal made inert as focusable.
const modalRegistry = Symbol.for("ui-sdk.modal@2")

function inertByModal(el: Element) {
  const shared: unknown = Reflect.get(globalThis, modalRegistry)
  if (typeof shared !== "object" || shared === null || !("inert" in shared)) return false
  return shared.inert instanceof WeakMap && shared.inert.has(el)
}

function behindModal(el: Element) {
  for (const inert of el.querySelectorAll("[inert]")) if (inertByModal(inert)) return true
  return false
}

function isFocusable(node: Node, root: Element): node is HTMLElement {
  if (!(node instanceof HTMLElement) || node === root || node.tabIndex < 0) return false
  if (!node.matches(focusables) || node.matches(":disabled")) return false
  let inert = node.closest("[inert]")
  while (inert && inertByModal(inert)) inert = inert.parentElement?.closest("[inert]") ?? null
  return inert === null || inert === root || !root.contains(inert)
}

function focusableIn(node: Node, root: Element) {
  if (isFocusable(node, root)) return node
  if (!(node instanceof Element)) return undefined
  for (const candidate of node.querySelectorAll(focusables)) {
    if (isFocusable(candidate, root)) return candidate
  }
  return undefined
}

/**
 * A tab stop (`0`) while `wanted()` and nothing focusable is below, out of the tab order (`-1`) while unwanted or
 * behind a modal. One focusable descendant, the witness, proves no stop is needed, so a roving tabindex never
 * rescans the content. A `tabindex` anyone else writes, before or after binding, wins.
 */
function bindTabStop(el: HTMLElement, wanted: () => boolean) {
  if (el.hasAttribute("tabindex") && !ownTabStops.has(el)) return { check: () => {}, stop: () => {} }
  let witness = focusableIn(el, el)
  let behind = behindModal(el)
  let written = el.getAttribute("tabindex")
  let unseenWrites = 0
  let handedOver = false

  const check = () => {
    if (handedOver) return
    const want = wanted()
    const stop = want && !witness ? "0" : behind || !want ? "-1" : null
    if (el.getAttribute("tabindex") === stop) return
    if (stop === null) {
      el.removeAttribute("tabindex")
      ownTabStops.delete(el)
    } else {
      el.setAttribute("tabindex", stop)
      ownTabStops.add(el)
    }
    written = stop
    unseenWrites++
  }
  check()
  if (typeof MutationObserver === "undefined") return { check, stop: () => {} }
  unseenWrites = 0

  const observer = new MutationObserver((records) => {
    let writes = 0
    for (const record of records) if (record.target === el && record.attributeName === "tabindex") writes++
    const theirs = writes > unseenWrites
    unseenWrites = 0
    if (theirs || el.getAttribute("tabindex") !== written) {
      handedOver = true
      ownTabStops.delete(el)
      observer.disconnect()
      return
    }
    const before = witness
    const touched: Node[] = []
    let inertChanged = false
    for (const record of records) {
      if (record.type === "attributes") {
        if (record.target === el) continue
        inertChanged ||= record.attributeName === "inert"
        touched.push(record.target)
        if (witness && record.target.contains(witness) && !isFocusable(witness, el)) witness = undefined
      } else {
        touched.push(...record.addedNodes)
        if (witness && record.removedNodes.length && !el.contains(witness)) witness = undefined
      }
    }
    for (const node of witness ? [] : touched) {
      if (node.isConnected && el.contains(node)) witness ??= focusableIn(node, el)
    }
    // Perf: only a witness that left with no newcomer to replace it costs a look at the whole content.
    if (before && !witness) witness = focusableIn(el, el)
    if (inertChanged) behind = behindModal(el)
    check()
  })
  observer.observe(el, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["tabindex", "disabled", "href", "contenteditable", "inert"],
  })
  return {
    check,
    stop: () => {
      observer.disconnect()
    },
  }
}

export { bindTabStop }
