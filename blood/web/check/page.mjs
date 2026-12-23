// node blood/web/check/page.mjs FOLDER [--browser chrome|edge] [--only WORD] [--shots FOLDER] : tries the built page as a person would.
import { boardServer } from "./board-server.mjs"
import { serve, sleep } from "./browser.mjs"
import { assert, box, option, press, runCases, same, seen } from "./person.mjs"

const CTRL = 2, SHIFT = 8
const top = (page) => page.evaluate("mainArea().scrollTop")
let clipboard = Promise.resolve()
/** One page at a time: they share the browser's clipboard. */
const inTurn = (work) => {
  const done = clipboard.then(work)
  clipboard = done.catch(() => {})
  return done
}
const copy = (page) => inTurn(async () => {
  await page.key("c", { code: "KeyC", vk: 67, modifiers: CTRL, commands: ["copy"] })
  return page.evaluate("navigator.clipboard.readText()")
})
const paste = (page, text) => inTurn(async () => {
  await page.evaluate(`navigator.clipboard.writeText(${JSON.stringify(text)})`)
  await page.key("v", { code: "KeyV", vk: 86, modifiers: CTRL, commands: ["paste"] })
  await page.settle()
})
const select = async (page, from, to) => {
  const a = await box(page, from), b = await box(page, to)
  await page.drag([a.left + 1, a.y], [b.right - 1, b.y])
  await page.settle()
}

const CASES = {
  "select over cards and copy": async (open, shot) => {
    const page = await open()
    await select(page, "TDW-010", "bounded")
    const text = "TDW-010\nMessage templates in three languages\nimplementation 0/2\nUpdated some time ago\nTDW-011\nExport bookings as CSV\nbounded"
    const copied = async () => (await copy(page)).replace(/Updated .*/, "Updated some time ago")
    same(await copied(), text, "copied text")
    await shot(page, "selected-cards")
    await page.settle(300)
    same(await copied(), text, "the selection stays")
    const at = await box(page, "Export bookings")
    await page.mouse("mousePressed", at.x, at.y, { button: "right" })
    assert(await page.evaluate("getSelection().toString().length > 0"), "a right click keeps the selection")
    await page.mouse("mouseReleased", at.x, at.y, { button: "right" })
    await page.click(700, 20)
    assert(await page.evaluate("getSelection().isCollapsed"), "a press elsewhere ends the selection")
  },
  "select words, lines and with shift": async (open) => {
    const page = await open()
    const at = await box(page, "Awaiting a decision")
    await page.click(at.left + 5, at.y)
    await page.click(at.left + 5, at.y, { clickCount: 2 })
    same((await copy(page)).trim(), "Awaiting", "a double click takes a word")
    await page.click(at.left + 5, at.y, { clickCount: 3 })
    same((await copy(page)).trim(), "Awaiting a decision", "a triple click takes a line")
    const from = await box(page, "Estimated cost"), to = await box(page, "Awaiting a decision")
    await page.click(from.left + 1, from.y)
    await page.click(to.right - 1, to.y, { modifiers: SHIFT })
    const far = await copy(page)
    assert(far.startsWith("Estimated cost") && far.trimEnd().endsWith("Awaiting a decision"), "shift extends", far)
  },
  // The find bar itself is out of reach here: it moves to a match as this does, and only through areas a person can scroll.
  "go to a text that is out of view": async (open, shot) => {
    const page = await open({ height: 600 })
    same(await page.evaluate("[...new Set([...document.querySelectorAll('.area')].map(a => getComputedStyle(a).overflowY + a.tabIndex))]"), ["auto-1"], "areas")
    await page.evaluate("wordsOf().find(node => node.textContent.startsWith('Invoice as')).scrollIntoView({ block: 'center', inline: 'center' })")
    await page.settle(400)
    const at = await box(page, "Invoice as")
    assert(at.top > 0 && at.bottom < 600 && at.right <= 1440, "the page scrolls to it", at)
    assert((await top(page)) > 0 && (await page.evaluate("[...document.querySelectorAll('.area')].some(a => a.scrollLeft > 64)")), "the app scrolled both ways")
    await shot(page, "scrolled-to")
  },
  "find a card that is not drawn": async (open) => {
    const page = await open({ height: 480 })
    const [ids, away] = await page.evaluate(`(() => {
      const ids = wordsOf().map(node => node.textContent).filter(text => /^[A-Z]+-\\d+$/.test(text))
      return [ids, ids.filter(id => !document.querySelector('[aria-label^="Open ' + id + ' "]'))]
    })()`)
    same(new Set(ids).size, ids.length, "each card is found once")
    assert(away.length > 0, "some cards are not drawn", ids)
    const wanted = away.at(-1)
    await page.evaluate(`wordsOf().find(node => node.textContent === '${wanted}').scrollIntoView({ block: 'center', inline: 'center' })`)
    await page.settle(400)
    const card = await page.evaluate(`document.querySelector('[aria-label^="Open ${wanted} "]')?.getBoundingClientRect().toJSON()`)
    assert(card && card.top < 480 && card.bottom > 0 && card.left < 1440, "it is drawn where the browser goes", { wanted, card })
  },
  "an empty field says the same on paper": async (open) => {
    const page = await open()
    await page.evaluate(`window.paperOf = () => {
      const field = document.querySelector('#access input:placeholder-shown'), paper = document.getElementById('labels')
      const box = field.getBoundingClientRect(), scale = paper.width / paper.getBoundingClientRect().width
      return paper.getContext('2d').getImageData(box.left * scale, box.top * scale, box.width * scale, box.height * scale).data
    }; window.blank = paperOf()`)
    const changed = () => page.evaluate("(() => { const now = paperOf(); return blank.filter((own, i) => Math.abs(own - now[i]) > 40).length })()")
    await page.evaluate("dispatchEvent(new Event('beforeprint'))")
    const inked = await changed()
    assert(inked > 100, "the words of the field are on the canvas", inked)
    await page.evaluate("dispatchEvent(new Event('afterprint'))")
    await page.settle(300)
    same(await changed(), 0, "and leave it afterwards")
  },
  "press, drag and scroll the app": async (open) => {
    const page = await open()
    await press(page, "Table")
    assert(!(await seen(page, "Awaiting a decision")) || (await seen(page, "Table")), "the view changed")
    await press(page, "Board")
    const before = await box(page, "TDW-010")
    await page.wheel(700, 600, 0, 40)
    await page.settle(200)
    const after = await box(page, "TDW-010")
    assert(Math.abs(before.top - after.top - 40) < 1.5, "the text follows the wheel", before.top - after.top)
    const side = await box(page, "TDW-009")
    await page.wheel(700, 600, 60, 0)
    await page.settle(200)
    assert(Math.abs(side.left - (await box(page, "TDW-009")).left - 60) < 1.5, "the text follows a sideways wheel")
    await press(page, "Any profile")
    assert(await page.evaluate("document.querySelectorAll('#words-overlay span').length > 2"), "a menu opens and its text is over the page")
    await page.key("Escape", { vk: 27 })
  },
  "keys": async (open) => {
    const page = await open({ height: 600 })
    const most = await page.evaluate("mainArea().scrollHeight - mainArea().clientHeight")
    await page.click(1150, 20)
    const step = async (key, vk, want, what) => {
      await page.key(key, { vk })
      await page.settle(250)
      const at = await top(page)
      assert(want(at), `${key}: ${what}`, at)
      return at
    }
    await step("End", 35, (at) => Math.abs(at - most) < 2, "goes to the end")
    await step("Home", 36, (at) => at === 0, "goes to the start")
    const down = await step("PageDown", 34, (at) => at > 200, "goes a page down")
    await step("PageUp", 33, (at) => at < down, "goes back")
    await step("ArrowDown", 40, (at) => at > 0, "goes a little down")
    await step("ArrowUp", 38, (at) => at === 0, "goes back")
    const kept = await page.evaluate(`(() => {
      const free = (key, more) => { const e = new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true, cancelable: true, ...more }); document.getElementById('surface').dispatchEvent(e); return !e.defaultPrevented }
      return ['f', 'p', 'r', 't', 'w', 'l', 'a', 'c', '+', '-', '0', 'Tab'].filter(key => !free(key)).concat(['F5', 'F12', 'F11'].filter(key => !free(key, { ctrlKey: false })))
    })()`)
    same(kept, [], "shortcuts the page takes from the browser")
    await page.key("k", { code: "KeyK", vk: 75, modifiers: CTRL })
    await page.settle(300)
    assert(await page.evaluate("document.activeElement.tagName === 'INPUT'"), "Ctrl+K opens the search")
    await page.call("Input.insertText", { text: "git" })
    await page.settle(100)
    await page.key("Home", { vk: 36, commands: ["moveToBeginningOfLine"] })
    same(await page.evaluate("document.activeElement.selectionStart"), 0, "Home in a field")
    await page.key("End", { vk: 35, commands: ["moveToEndOfLine"] })
    same(await page.evaluate("document.activeElement.selectionStart"), 3, "End in a field")
    await page.key("a", { code: "KeyA", vk: 65, modifiers: CTRL, commands: ["selectAll"] })
    same(await page.evaluate("[document.activeElement.selectionStart, document.activeElement.selectionEnd]"), [0, 3], "Ctrl+A in a field")
    await page.key("Enter", { vk: 13, text: "\r" })
    await page.settle(300)
    same(await page.evaluate("document.title.includes('Git') || boxOf('Git') !== null"), true, "Enter runs the choice")
    assert(await page.evaluate("document.activeElement.tagName !== 'INPUT'"), "and closes the search")
  },
  "the ring follows the keyboard, and not the pointer": async (open, shot) => {
    const page = await open()
    const ringed = () => page.evaluate("document.getElementById('access').classList.contains('blood-focus')")
    const tab = async () => { await page.key("Tab", { vk: 9 }); await page.settle() }
    await tab()
    assert(await ringed(), "after the first Tab")
    await shot(page, "ring")
    await tab()
    assert(await ringed(), "after the second")
    await press(page, "Table")
    assert(!(await ringed()), "none after a press")
    await tab()
    assert(await ringed(), "and again with the keyboard")
    await page.key("k", { code: "KeyK", vk: 75, modifiers: CTRL })
    await page.settle(300)
    assert(!(await ringed()), "none in the palette, whose field always has the keyboard")
  },
  "a comment of several lines": async (open, shot) => {
    const page = await open()
    await press(page, "Reject")
    const held = () => page.evaluate("Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').get.call(document.activeElement)")
    const key = (name, vk, more) => page.key(name, { vk, ...more }).then(() => page.settle())
    await paste(page, "The pier is missing\r\n\r\nand the lights")
    same(await held(), "The pier is missing\n\nand the lights", "what is pasted")
    const first = await box(page, "The pier"), last = await box(page, "and the lights")
    assert(Math.abs(last.top - first.top - 40) < 1 && Math.abs(last.left - first.left) < 1, "each line in its place", [first, last])
    await key("Enter", 13)
    await page.call("Input.insertText", { text: "at night" })
    await key("Enter", 13, { modifiers: SHIFT, text: "\r" })
    await page.call("Input.imeSetComposition", { text: "e\u0301", selectionStart: 2, selectionEnd: 2 })
    await page.call("Input.insertText", { text: "\u00e9" })
    await page.settle()
    const all = "The pier is missing\n\nand the lights\nat night\n\u00e9"
    same(await held(), all, "and what is written")
    await shot(page, "several-lines")
    await key("ArrowUp", 38)
    await key("Home", 36)
    await page.call("Input.insertText", { text: "all " })
    same(await held(), all.replace("at night", "all at night"), "a line up, at its start")
    await key("z", 90, { code: "KeyZ", modifiers: CTRL })
    await key("a", 65, { code: "KeyA", modifiers: CTRL, commands: ["selectAll"] })
    same((await copy(page)).replaceAll("\r\n", "\n"), all, "what is copied")
    await paste(page, "One\ntwo")
    same(await held(), "One\ntwo", "pasted over it all")
    await page.key("Escape", { vk: 27 })
    await page.key("k", { code: "KeyK", vk: 75, modifiers: CTRL })
    await page.settle(300)
    await paste(page, "git\nlog")
    same(await page.evaluate("document.activeElement.value"), "git log", "a field of one line makes them spaces")
  },
  "a field that a press or a key opens has the keyboard": async (open) => {
    const page = await open()
    const field = () => page.evaluate("document.activeElement.placeholder")
    const at = await box(page, "Reject")
    for (const [what, x, y] of [["words", at.x, at.y], ["the edge of the button", at.left - 6, at.top - 2]]) {
      await page.click(x, y)
      await page.settle(300)
      same(await field(), "Comment", `the field after a press on ${what}`)
      await page.call("Input.insertText", { text: "Late" })
      await page.settle()
      same(await page.evaluate("document.activeElement.value"), "Late", "what is written")
      await page.key("Escape", { vk: 27 })
      await page.settle(300)
    }
    await page.settle(300)
    await select(page, "TDW-010", "bounded")
    await page.key("k", { code: "KeyK", vk: 75, modifiers: CTRL })
    await page.settle(300)
    assert(await page.evaluate("document.activeElement.tagName === 'INPUT'"), "and after Ctrl+K with words selected")
  },
  "touch": async (open, shot) => {
    const page = await open({ width: 390, height: 844, scale: 3, touch: true })
    await page.evaluate("window.path = []; mainArea().addEventListener('scroll', () => path.push([performance.now(), mainArea().scrollTop]))")
    await page.evaluate("window.ends = 0; window.addEventListener('touchend', () => { ends = performance.now() }, { capture: true })")
    const fling = async () => {
      await page.evaluate("path = []; mainArea().scrollTop = 0")
      await page.settle(200)
      const x = 200
      await page.touch("touchStart", [[x, 600]])
      for (let i = 1; i <= 8; i++) {
        await page.touch("touchMove", [[x, 600 - i * 30]])
        await sleep(12)
      }
      await page.touch("touchEnd", [])
      await page.settle(900)
      return page.evaluate("path.length ? [path.findLast(([at]) => at <= ends)?.[1] ?? 0, path.at(-1)[1]] : null")
    }
    let glide = await fling()
    // On a busy machine the moves arrive late and the finger leaves at rest.
    for (let i = 0; i < 3 && !(glide?.[1] > glide?.[0] + 40); i++) glide = await fling()
    assert(glide && glide[0] > 100, "a finger scrolls", glide)
    assert(glide[1] > glide[0] + 40, "and it goes on after the finger leaves", glide)
    const at = await box(page, "TDW-01")
    assert(at.top < 844, "the text goes along", at)
    await page.call("Input.synthesizePinchGesture", { x: 200, y: 400, scaleFactor: 2, relativeSpeed: 800 })
    assert((await page.evaluate("visualViewport.scale")) > 1.5, "a pinch zooms")
    await shot(page, "pinch")
  },
  "the picture of a board only shows and copies": async (open, shot) => {
    const files = await serve(process.argv[2])
    const page = await open({ at: files.url, query: "" })
    assert(await seen(page, "Snapshot"), "it says when it was made")
    const names = await page.evaluate("[...document.querySelectorAll('#access button')].map(own => own.ariaLabel)")
    same(names.filter((name) => /^(Git|Project|Approve|Reject)/.test(name)), [], "what needs a server")
    assert(names.some((name) => name.startsWith("Copy nf task accept TDW-005")), "the commands to copy", names)
    await shot(page, "picture")
    files.close()
  },
  "a finger beside a small control presses it": async (open) => {
    const page = await open({ width: 390, height: 844, scale: 2, touch: true })
    const tap = async (x, y) => {
      await page.touch("touchStart", [[x, y]])
      await page.touch("touchEnd", [])
      await page.settle(300)
    }
    const control = (name) => page.evaluate(`(() => { const own = document.querySelector('[aria-label=${JSON.stringify(name)}]')?.getBoundingClientRect(); return own && { left: own.left, top: own.top, right: own.right, bottom: own.bottom, x: (own.left + own.right) / 2, y: (own.top + own.bottom) / 2 } })()`)
    const menu = await control("Appearance")
    assert(menu.bottom - menu.top < 44, "the button is small for a finger", menu)
    await tap(menu.x, menu.bottom + 3)
    assert(await seen(page, "Dark"), "a tap under the button opens its menu")
    await page.key("Escape", { vk: 27 })
    await page.settle(300)
    await tap(menu.x, menu.bottom + 30)
    assert(!(await seen(page, "Dark")), "and one far from it does not")
    const drawer = await control("Open navigation")
    await tap(drawer.x, drawer.y)
    const [row] = await page.evaluate("[...document.querySelectorAll('#access-overlay [aria-label^=Tasks]')].map(own => own.getBoundingClientRect().height)")
    same(row, 44, "the height of a row of the drawer")
  },
  "nothing stops a long press": async (open) => {
    const page = await open({ width: 390, height: 844, scale: 2, touch: true })
    await page.evaluate("window.stopped = []; for (const type of ['pointerdown', 'touchstart', 'selectstart', 'contextmenu']) window.addEventListener(type, e => { if (e.defaultPrevented) stopped.push(type) })")
    const at = await box(page, "Awaiting a decision")
    await page.touch("touchStart", [[at.left + 12, at.y]])
    await sleep(900)
    await page.touch("touchEnd", [])
    same(await page.evaluate("[...stopped, getComputedStyle(document.elementFromPoint(" + (at.left + 12) + "," + at.y + ")).userSelect]"), ["text"], "stopped events and user-select")
  },
  "read aloud in order": async (open) => {
    const page = await open()
    await sleep(200)
    const { nodes } = await page.call("Accessibility.getFullAXTree")
    const byId = new Map(nodes.map((node) => [node.nodeId, node]))
    const said = []
    const walk = (node, inside) => {
      if (!node) return
      const role = node.role?.value, name = node.name?.value ?? ""
      const spoken = !node.ignored && name && ["button", "StaticText", "textbox", "heading", "image", "searchbox", "combobox"].includes(role) && !inside
      if (spoken) said.push(`${role === "StaticText" ? "" : `${role} `}${name}`)
      for (const id of node.childIds ?? []) walk(byId.get(id), inside || (spoken && role === "button"))
    }
    walk(nodes[0], false)
    if (option("--print")) console.log(said.join("\n"))
    const order = ["Work", "button Tasks", "button Inbox", "Insights", "button Board", "button Table", "Accepted first pass", "3 of 4", "To do", "TDW-010"]
    let from = -1
    for (const word of order) {
      const at = said.findIndex((text, i) => i > from && text.startsWith(word))
      assert(at > from, `"${word}" is not read after what goes before it`, said.slice(0, 60))
      from = at
    }
    const twice = said.filter((text, i) => text.startsWith("button TDW") && said.indexOf(text) !== i)
    same(twice, [], "said twice")
  },
  "sharp at every scale": async (open, shot) => {
    await Promise.all([[1, 1440, 900], [1.25, 1153, 721], [2, 720, 450], [3, 390, 844]].map(async ([scale, width, height]) => {
      const page = await open({ scale, width, height })
      const off = await page.evaluate(`[...document.querySelectorAll('canvas')].map(c => { const r = c.getBoundingClientRect(); return [c.width - r.width * devicePixelRatio, c.height - r.height * devicePixelRatio] }).flat()`)
      assert(off.every((by) => Math.abs(by) < 0.01), `a pixel of the canvas is one of the screen at ${scale}`, off)
      await shot(page, `scale-${scale}`)
    }))
  },
  "less motion, also when it changes": async (open) => {
    const moved = async (page, reduce) => {
      await page.media({ "prefers-reduced-motion": reduce ? "reduce" : "no-preference" })
      await page.settle(300)
      return page.evaluate(`(async () => {
        const place = () => Math.round(boxOf('Accepted first pass').left)
        const seen = new Set(), start = performance.now()
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', code: 'KeyB', keyCode: 66, ctrlKey: true, bubbles: true, cancelable: true }))
        while (performance.now() - start < 300) { seen.add(place()); await new Promise(requestAnimationFrame) }
        return seen.size
      })()`)
    }
    const page = await open()
    const still = await moved(page, true)
    await moved(page, false)
    const again = await moved(page, true)
    assert(still <= 2 && again <= 2, "nothing slides with less motion", [still, again])
  },
  "themes and contrast": async (open, shot) => {
    const looks = {
      dark: { "prefers-color-scheme": "dark" },
      "contrast-light": { "prefers-contrast": "more" },
      "contrast-dark": { "prefers-contrast": "more", "prefers-color-scheme": "dark" },
      "forced-dark": { "forced-colors": "active", "prefers-color-scheme": "dark" },
      "forced-light": { "forced-colors": "active" },
    }
    await Promise.all(Object.entries(looks).map(async ([name, media]) => {
      const page = await open({ media })
      await select(page, "TDW-010", "bounded")
      await shot(page, name)
    }))
  },
}

await runCases(CASES, async () => {
  const server = await boardServer(process.argv[2])
  return { url: server.url, close: () => server.stop() }
})
