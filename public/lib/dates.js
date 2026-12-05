const civilDate = /^\d{4}-\d{2}-\d{2}$/
export function validDate(value) {
  if (typeof value !== 'string' || !civilDate.test(value)) return false
  const date = new Date(value + 'T12:00:00Z')
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}
export function today(zone = 'Europe/Zagreb', now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    })
      .formatToParts(now)
      .map((x) => [x.type, x.value])
  )
  return parts.year + '-' + parts.month + '-' + parts.day
}
export function addDays(iso, n) {
  const d = new Date(iso + 'T12:00:00Z')
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
export function weekday(iso) {
  return ((new Date(iso + 'T12:00:00Z').getUTCDay() + 6) % 7) + 1
}
export function fmt(iso, options = { day: 'numeric', month: 'short', year: 'numeric' }) {
  return new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' }).format(
    new Date(iso + 'T12:00:00Z')
  )
}
