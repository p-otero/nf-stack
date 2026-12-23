import { STRIDE, QUAD, QUAD_KIND } from './abi.js'
import { decodeHalf } from './render.js'

const MARK = 12, HAIRLINE = 2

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

const light = ink => {
  const [r, g, b] = ink.match(/[\d.]+/g).map(Number)
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b) > 0.18
}

const forced = frame => {
  const ink = system('CanvasText'), paper = system('Canvas'), mark = system('Highlight')
  for (let i = 0; i < frame.count; i++) {
    const d = new DataView(frame.quads.buffer, frame.quads.byteOffset + i * STRIDE.quad, STRIDE.quad)
    if (d.getUint32(QUAD.kind, true) !== QUAD_KIND.rect) continue
    const w = d.getFloat32(8, true), h = d.getFloat32(12, true)
    const alpha = decodeHalf(d.getUint16(QUAD.fill + 6, true)), border = decodeHalf(d.getUint16(QUAD.border, true))
    const small = (w <= MARK && h <= MARK) || w <= HAIRLINE || h <= HAIRLINE
    if (alpha > 0) write(d, QUAD.fill, small ? ink : paper, alpha > 0.9 ? 1 : alpha)
    if (border > 0) write(d, QUAD.secondInk, alpha > 0 ? ink : mark, 1)
    d.setUint16(QUAD.shadow + 6, 0, true)
  }
  for (const run of frame.runs) if (!run.ink.endsWith(',0)')) run.ink = css(ink)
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
  for (const run of frame.runs) if (!run.ink.endsWith(',0)')) run.ink = light(run.ink) ? '#fff' : '#000'
}

const forcedColors = matchMedia('(forced-colors: active)'), moreContrast = matchMedia('(prefers-contrast: more)')

/** Repaints a frame's colours for the contrast the system asks for. A canvas gets none by itself. */
export const contrasted = (frame, dark) => {
  if (forcedColors.matches) forced(frame)
  else if (moreContrast.matches) more(frame, dark)
}
export const onContrast = heard => { for (const query of [forcedColors, moreContrast]) query.addEventListener('change', heard) }
