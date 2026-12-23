import { STRIDE, QUAD, QUAD_KIND } from './abi.js'
import { decodeHalf } from './render.js'

const MARK = 12, HAIRLINE = 2, BUTTON = 48

const probe = document.createElement('i')
probe.hidden = true
document.documentElement.append(probe)
const system = name => {
  probe.style.color = name
  return getComputedStyle(probe).color.match(/[\d.]+/g).slice(0, 3).map(Number)
}

const toHalf = value => {
  if (!(value > 0)) return 0
  const exponent = Math.max(-14, Math.min(15, Math.floor(Math.log2(value))))
  const fraction = Math.round((value / 2 ** exponent - 1) * 1024)
  return ((exponent + 15) << 10) + fraction
}
const linear = c => (c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4

const write = (d, p, rgb, alpha) => {
  rgb.forEach((c, i) => d.setUint16(p + 2 * i, toHalf(linear(c) * alpha), true))
  d.setUint16(p + 6, toHalf(alpha), true)
}
const css = (rgb, alpha = 1) => `rgba(${rgb.join(',')},${alpha})`

const lightness = ink => {
  const [r, g, b] = ink.match(/[\d.]+/g).map(Number)
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
}

/** Text that is almost the colour of the page: the one over a primary button. */
const isInverse = (run, dark) => dark ? lightness(run.ink) < 0.05 : lightness(run.ink) > 0.6

const forced = (frame, dark) => {
  const ink = system('CanvasText'), paper = system('Canvas'), mark = system('Highlight')
  for (let i = 0; i < frame.count; i++) {
    const d = new DataView(frame.quads.buffer, frame.quads.byteOffset + i * STRIDE.quad, STRIDE.quad)
    const kind = d.getUint32(QUAD.kind, true)
    if (kind === QUAD_KIND.gradient) for (const p of [QUAD.fill, QUAD.secondInk]) write(d, p, paper, 0)
    if (kind !== QUAD_KIND.rect) continue
    const w = d.getFloat32(8, true), h = d.getFloat32(12, true)
    const [r, g, b, alpha] = [0, 2, 4, 6].map(p => decodeHalf(d.getUint16(QUAD.fill + p, true)))
    const border = decodeHalf(d.getUint16(QUAD.border, true)), light = 0.2126 * r + 0.7152 * g + 0.0722 * b
    const isLine = w <= HAIRLINE || h <= HAIRLINE, isDot = w <= MARK && h <= MARK
    const isBar = !isLine && !isDot && h <= MARK && !(border > 0) && alpha > 0
    const isColoured = Math.max(r, g, b) - Math.min(r, g, b) > 0.05
    const isPrimary = alpha > 0.9 && h <= BUTTON && (dark ? light > 0.6 : light < 0.05)
    const isFull = isLine || isPrimary || (isBar ? isColoured : isDot && (isColoured || h < MARK - 4 && w === h))
    if (alpha > 0) write(d, QUAD.fill, isFull ? ink : paper, alpha > 0.9 ? 1 : alpha)
    if (border > 0) write(d, QUAD.secondInk, alpha > 0 ? ink : mark, 1)
    else if ((isBar || isDot) && !isFull) {
      d.setUint16(QUAD.border, toHalf(1), true)
      write(d, QUAD.secondInk, ink, 1)
    }
    d.setUint16(QUAD.shadow + 6, 0, true)
  }
  for (const run of frame.runs) if (!run.ink.endsWith(',0)')) run.ink = css(isInverse(run, dark) ? paper : ink)
}

const more = (frame, dark) => {
  const edge = dark ? [190, 190, 190] : [80, 80, 80]
  for (let i = 0; i < frame.count; i++) {
    const d = new DataView(frame.quads.buffer, frame.quads.byteOffset + i * STRIDE.quad, STRIDE.quad)
    if (d.getUint32(QUAD.kind, true) !== QUAD_KIND.rect) continue
    const hairline = d.getFloat32(8, true) <= HAIRLINE || d.getFloat32(12, true) <= HAIRLINE
    const alpha = decodeHalf(d.getUint16(QUAD.fill + 6, true))
    if (hairline && alpha > 0) write(d, QUAD.fill, edge, 1)
    if (alpha > 0 && decodeHalf(d.getUint16(QUAD.border, true)) > 0) write(d, QUAD.secondInk, edge, 1)
  }
  for (const run of frame.runs) if (!run.ink.endsWith(',0)')) run.ink = isInverse(run, dark) === dark ? '#000' : '#fff'
}

const forcedColors = matchMedia('(forced-colors: active)'), moreContrast = matchMedia('(prefers-contrast: more)')

/** Repaints a frame's colours for the contrast the system asks for. A canvas gets none by itself. */
export const contrasted = (frame, dark) => {
  if (forcedColors.matches) forced(frame, dark)
  else if (moreContrast.matches) more(frame, dark)
}
export const onContrast = heard => { for (const query of [forcedColors, moreContrast]) query.addEventListener('change', heard) }
