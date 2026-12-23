/** How a field of Blood, which has one line, holds a line break: `metrics.BREAK` of the page. */
const BREAK = '\uE00A'
const held = text => text.replace(/\r\n?|\n/g, BREAK)

/** The page's text areas put a field one pixel wide at their caret: see `area.blood`. */
export const isArea = ([, , width]) => width <= 1

/** A real text area for them, so that the browser, its input methods and a screen reader know its lines. */
export const textArea = () => {
  const area = document.createElement('textarea')
  const { get, set } = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')
  Object.defineProperty(area, 'value', {
    get() { return held(get.call(this)) },
    set(text) { set.call(this, text.replaceAll(BREAK, '\n')) },
  })
  area.wrap = 'off'
  area.held = held
  return area
}
