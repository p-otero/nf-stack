// Runs before the first paint, so that a chosen scheme does not flash the system's.
try {
  const scheme = localStorage.getItem('nf-board.color-scheme')
  if (scheme === 'light' || scheme === 'dark') document.documentElement.dataset.scheme = scheme
} catch {}

// The board travels while the browser still reads the program that shows it.
{
  const text = document.getElementById('board-source')?.textContent
  const source = text ? JSON.parse(text) : null
  if (source?.kind === 'live') {
    const project = new URLSearchParams(location.search).get('project')
    const href = project ? `${source.api}?project=${encodeURIComponent(project)}` : source.api
    window.earlyBoard = { href, answer: fetch(href, { headers: { Accept: 'application/json' }, cache: 'no-store' }) }
    window.earlyBoard.answer.catch(() => {})
  }
}
