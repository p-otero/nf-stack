/** The decoded files of the pictures the page draws, each kept while the task it was drawn in is in view. */
export const pictureShelf = () => {
  const kept = new Map()
  let drawn = new Set(), task = ''
  return {
    has: id => kept.has(id),
    /** Keeps the place of a picture that is on its way, and says where to put it. */
    wait(id) {
      const own = { task: null, bitmap: null }
      kept.set(id, own)
      return bitmap => {
        if (kept.get(id) !== own) return bitmap.close()
        own.bitmap = bitmap
      }
    },
    /** The picture of a frame that is being painted. */
    get(id) {
      drawn.add(id)
      return kept.get(id)?.bitmap
    },
    /** The task in view now. */
    look(now) { task = now },
    /** After a frame: lets go of what it does not show and the task in view does not need. A new one belongs to that task even when it is out of view. */
    release() {
      for (const [id, own] of kept) {
        if (drawn.has(id) || own.task === null) own.task = task
        else if (own.task !== task) {
          own.bitmap?.close()
          kept.delete(id)
        }
      }
      drawn = new Set()
    },
  }
}
