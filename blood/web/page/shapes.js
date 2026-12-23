import { STRIDE, CLIP } from './abi.js'
import { decodeHalf } from './render.js'

const NO_CLIP = 0xffffffff
const OVERLAY = 4, INDEXED_CLIP = 32
const ROUND = 1, DASHED = 16
const ARC = 2
const BAND = flags => (flags >>> 8) & 0xff

const toSrgb = c => Math.round(255 * (c <= 0 ? 0 : c >= 1 ? 1 : c < 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055))

const inkAt = (d, p) => {
  const a = Math.min(1, decodeHalf(d.getUint16(p + 6, true)))
  if (!(a > 0)) return [0, 0, 0, 0]
  return [0, 2, 4].map(o => toSrgb(decodeHalf(d.getUint16(p + o, true)) / a)).concat(a)
}
const css = ([r, g, b, a]) => `rgba(${r},${g},${b},${a})`

const view = (bytes, stride, at) => new DataView(bytes.buffer, bytes.byteOffset + at * stride, stride)

const clipSlot = (frame, slot) => {
  if (slot === NO_CLIP) return { bounds: [0, 0, 0, 0], radii: null }
  if (slot >= frame.clipCount) return { bounds: [-1, -1, 0, 0], radii: null }
  const f = new Float32Array(frame.clips.buffer, frame.clips.byteOffset + slot * STRIDE.clip, 8)
  const radii = [...f.subarray(CLIP.radii / 4, 8)]
  return { bounds: [...f.subarray(0, 4)], radii: radii.some(r => r > 0) ? radii : null }
}

const shape = (frame, slot, flags, paint) => ({
  x: 0, y: 0, w: 1, h: 1, ...clipSlot(frame, slot), band: BAND(flags), overlay: (flags & OVERLAY) !== 0, text: '', paint,
})

/** The straight run of colour across a triangle whose corners share two colours, or its flat colour. */
const washOf = (points, inks) => {
  const keys = inks.map(css)
  if (keys[0] === keys[1] && keys[1] === keys[2]) return { key: keys[0], fill: () => keys[0] }
  let from = 0, to = 1, far = -1
  const apart = (a, b) => a.reduce((sum, v, i) => sum + (i === 3 ? 255 : 1) ** 2 * (v - b[i]) ** 2, 0)
  for (const [i, j] of [[0, 1], [1, 2], [0, 2]]) {
    const d = apart(inks[i], inks[j])
    if (d > far) [from, to, far] = [i, j, d]
  }
  const share = ink => ink.reduce((sum, v, i) => sum + (i === 3 ? 255 : 1) ** 2 * (v - inks[from][i]) * (inks[to][i] - inks[from][i]), 0) / far
  const [a, b, c] = points, [ta, tb, tc] = inks.map(share)
  const det = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])
  if (Math.abs(det) < 1e-6) return { key: keys[from], fill: () => keys[from] }
  const gx = ((tb - ta) * (c[1] - a[1]) - (tc - ta) * (b[1] - a[1])) / det
  const gy = ((tc - ta) * (b[0] - a[0]) - (tb - ta) * (c[0] - a[0])) / det
  const slope = gx * gx + gy * gy
  const start = [points[from][0], points[from][1]]
  const end = [start[0] + gx / slope, start[1] + gy / slope]
  const level = (start[0] * gx + start[1] * gy) / Math.sqrt(slope)
  return {
    key: `${keys[from]} ${keys[to]} ${gx.toFixed(4)} ${gy.toFixed(4)} ${level.toFixed(1)}`,
    fill: ink => {
      const wash = ink.createLinearGradient(...start, ...end)
      wash.addColorStop(0, keys[from])
      wash.addColorStop(1, keys[to])
      return wash
    },
  }
}

/** Neighbours of one colour become one path, or the browser would leave a seam between them. */
const triangles = frame => {
  const out = []
  let last = null
  for (let i = 0; i < frame.triCount; i++) {
    const d = view(frame.tris, STRIDE.tri, i)
    const points = [0, 8, 16].map(p => [d.getFloat32(p, true), d.getFloat32(p + 4, true)])
    const wash = washOf(points, [24, 32, 40].map(p => inkAt(d, p)))
    const slot = d.getUint32(48, true), flags = d.getUint32(52, true)
    const key = `${wash.key} ${slot} ${flags & 0xff04}`
    if (last?.key === key) {
      last.points.push(points)
      continue
    }
    const group = last = { key, points: [points] }
    out.push(shape(frame, slot, flags, ink => {
      ink.beginPath()
      for (const [a, b, c] of group.points) {
        const turned = (b[0] - a[0]) * (c[1] - a[1]) < (c[0] - a[0]) * (b[1] - a[1])
        ink.moveTo(...a)
        ink.lineTo(...(turned ? c : b))
        ink.lineTo(...(turned ? b : c))
        ink.closePath()
      }
      ink.fillStyle = wash.fill(ink)
      ink.fill()
    }))
  }
  return out
}

const images = (frame, pictures) => {
  const out = []
  for (let i = 0; i < frame.imageCount; i++) {
    const d = view(frame.images, STRIDE.image, i)
    const [x, y, w, h, cx, cy, cw, ch, u0, v0, u1, v1] = Array.from({ length: 12 }, (_, at) => d.getFloat32(at * 4, true))
    const picture = pictures.get(d.getUint32(56, true)), flags = d.getUint32(60, true)
    if (!picture) continue
    const drawn = shape(frame, flags & INDEXED_CLIP ? flags >>> 16 : NO_CLIP, flags, ink => {
      ink.globalAlpha = Math.min(1, Math.max(0, decodeHalf(d.getUint16(54, true))))
      ink.imageSmoothingQuality = 'high'
      ink.drawImage(picture, u0 * picture.width, v0 * picture.height, (u1 - u0) * picture.width, (v1 - v0) * picture.height, x, y, w, h)
    })
    if (!(flags & INDEXED_CLIP)) drawn.bounds = [cx, cy, cw, ch]
    out.push(drawn)
  }
  return out
}

const stroke = (ink, d) => {
  const [x0, y0, x1, y1, x2, y2, half, length] = Array.from({ length: 8 }, (_, at) => d.getFloat32(at * 4, true))
  const [from, to, , period] = [32, 34, 36, 38].map(p => decodeHalf(d.getUint16(p, true)))
  const duty = d.getUint32(52, true) / 255, caps = d.getUint32(56, true)
  ink.beginPath()
  if (d.getUint32(60, true) === ARC) {
    const sweep = y1 - x1
    ink.arc(x0, y0, x2, x1 + sweep * from, x1 + sweep * to, sweep < 0)
  } else {
    ink.moveTo(x0, y0)
    ink.quadraticCurveTo(x1, y1, x2, y2)
    if (from > 0 || to < 1) ink.setLineDash([0, from * length, (to - from) * length, 2 * length])
  }
  if (caps & DASHED && period > 0.01) ink.setLineDash([period * duty, period * (1 - duty)])
  ink.lineCap = caps & ROUND ? 'round' : 'butt'
  ink.lineWidth = 2 * half
  ink.strokeStyle = css(inkAt(d, 40))
  ink.stroke()
}

const strokes = frame => Array.from({ length: frame.strokeCount }, (_, i) => {
  const d = view(frame.strokes, STRIDE.stroke, i)
  return shape(frame, d.getUint32(48, true), d.getUint32(56, true), ink => stroke(ink, d))
})

/** Triangles, pictures and strokes as runs the label painter draws before the texts of their band. */
export const shapes = (frame, pictures) => [...triangles(frame), ...images(frame, pictures), ...strokes(frame)]
