const NAMES = ['project', 'view', 'task']
/** What the Git screen of the React board adds, which means nothing in another project or screen. */
const OF_GIT = ['repo', 'branch', 'commit', 'worktree']

const read = () => {
  const params = new URLSearchParams(location.search)
  return Object.fromEntries(NAMES.map(name => [name, params.get(name) ?? '']))
}

/** Keeps the address and the page's place the same; `go` takes the page to a place. */
export const address = go => {
  /** The page went where the address said, so what it answers corrects the address and is no step of the person. */
  let arriving = false, last = ''
  return {
    visit() {
      arriving = true
      last = ''
      go(JSON.stringify(read()))
    },
    follow(named) {
      if (named === last) return
      last = named
      const from = read(), to = JSON.parse(named), url = new URL(location.href), step = !arriving
      arriving = false
      if (NAMES.every(name => from[name] === to[name])) return
      for (const name of NAMES) to[name] ? url.searchParams.set(name, to[name]) : url.searchParams.delete(name)
      if (to.view !== 'git' || to.project !== from.project) for (const name of OF_GIT) url.searchParams.delete(name)
      // Closing a task goes back to where it was opened, rather than leaving its address behind.
      if (step && from.task && !to.task && history.state?.from === url.href) history.back()
      else if (step) history.pushState({ from: location.href }, '', url)
      else history.replaceState(history.state, '', url)
    },
  }
}
