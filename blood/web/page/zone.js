const MINUTE = 60_000, DAY = 1440 * MINUTE
const FROM = Date.UTC(2020, 0, 1), YEARS_AHEAD = 2

const offset = at => -new Date(at).getTimezoneOffset()

/** The browser's zone as its changes of offset, which is how `nf.view.Zone` reads a date. */
export const localZone = () => {
  const short = new Intl.DateTimeFormat('en', { timeZoneName: 'short' })
  const label = at => {
    const own = short.formatToParts(at).find(part => part.type === 'timeZoneName').value
    return own.startsWith('GMT') ? null : own
  }
  const span = at => ({ from_ms: at, offset_minutes: offset(at), label: label(at) })
  const spans = [span(FROM)], end = Date.now() + YEARS_AHEAD * 366 * DAY
  for (let day = FROM; day < end; day += DAY) {
    if (offset(day) === offset(day + DAY)) continue
    let low = day, high = day + DAY
    while (high - low > MINUTE) {
      const middle = low + Math.floor((high - low) / 2 / MINUTE) * MINUTE
      if (offset(middle) === offset(low)) low = middle
      else high = middle
    }
    spans.push(span(high))
  }
  return { name: short.resolvedOptions().timeZone, spans }
}
