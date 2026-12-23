const SILENT = 'The board\'s server does not answer.'
const STILL = 'This page is a picture of the board: it has no server.'
const BOARD = '/api/board'

const embedded = (id, from = document) => {
  const text = from.getElementById(id)?.textContent
  return text ? JSON.parse(text) : null
}

const call = async (href, init) => {
  try {
    const response = await fetch(href, init)
    return { status: response.status, text: await response.text() }
  } catch {
    return { status: 0, text: SILENT }
  }
}

/** The board's server as the page was served by it, or the picture of a board that a saved page carries. */
export const boardServer = () => {
  const source = embedded('board-source')
  if (source?.kind !== 'live') {
    const picture = document.getElementById('board-data')?.textContent
    return {
      live: false,
      ask: async (method, path) => {
        if (method !== 'GET' || path.split('?')[0] !== BOARD) return { status: 0, text: STILL }
        return picture ? { status: 200, text: picture } : call('board.json')
      },
    }
  }
  const base = source.api.endsWith(BOARD) ? source.api.slice(0, -BOARD.length) : ''
  let { token } = source
  /** A server that started again made a new token, and its page says which. */
  const renew = async () => {
    const { status, text } = await call(new URL('.', location.href), { headers: { Accept: 'text/html' }, cache: 'no-store' })
    const now = status === 200 ? embedded('board-source', new DOMParser().parseFromString(text, 'text/html'))?.token : null
    if (!now || now === token) return false
    token = now
    return true
  }
  const write = (method, path, body) => call(base + path, {
    method,
    headers: { Accept: 'application/json', 'X-NF-Board-Token': token, ...(body && { 'Content-Type': 'application/json' }) },
    ...(body && { body }),
  })
  return {
    live: true,
    ask: async (method, path, body) => {
      if (method === 'GET') return call(base + path, { headers: { Accept: 'application/json' }, cache: 'no-store' })
      const first = await write(method, path, body)
      return first.status === 403 && await renew() ? write(method, path, body) : first
    },
  }
}
