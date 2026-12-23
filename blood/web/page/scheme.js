// Runs before the first paint, so that a chosen scheme does not flash the system's.
try {
  const scheme = localStorage.getItem('nf-board.color-scheme')
  if (scheme === 'light' || scheme === 'dark') document.documentElement.dataset.scheme = scheme
} catch {}
