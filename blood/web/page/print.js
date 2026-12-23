/** Paper gets the canvases alone, so what the empty fields say is painted on them while it lasts. */
const paint = (canvas, field) => {
  const box = field.getBoundingClientRect(), page = canvas.getBoundingClientRect()
  const style = getComputedStyle(field), scale = canvas.width / page.width
  const line = field.tagName === 'TEXTAREA' ? parseFloat(style.paddingTop) + parseFloat(style.lineHeight) / 2 : box.height / 2
  const ink = canvas.getContext('2d')
  ink.save()
  ink.setTransform(scale, 0, 0, scale, -page.left * scale, -page.top * scale)
  ink.beginPath()
  ink.rect(box.left, box.top, box.width, box.height)
  ink.clip()
  ink.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
  ink.fillStyle = getComputedStyle(field, '::placeholder').color
  ink.textAlign = 'left'
  ink.textBaseline = 'middle'
  ink.fillText(field.placeholder, box.left + parseFloat(style.paddingLeft), box.top + line)
  ink.restore()
}

export const onPaper = again => {
  window.addEventListener('beforeprint', () => {
    for (const [layer, canvas] of [['access', 'labels'], ['access-overlay', 'overlay-labels']]) {
      const paper = document.getElementById(canvas)
      if (!paper?.width) continue
      for (const field of document.querySelectorAll(`#${layer} :is(input, textarea):placeholder-shown`)) paint(paper, field)
    }
  })
  window.addEventListener('afterprint', again)
}
