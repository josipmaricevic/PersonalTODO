import { validDate } from './dates.js'

const reportFields = new Set(['id', 'revision', 'date', 'title', 'lab', 'notes', 'results'])
const resultFields = new Set(['name', 'value', 'unit', 'low', 'high'])

function checkFields(record, fields, label) {
  if (!record || typeof record !== 'object' || Array.isArray(record))
    throw new Error(`Invalid ${label}.`)
  if (Object.keys(record).some((key) => !fields.has(key)))
    throw new Error(`Unexpected field in ${label}.`)
}

function text(value, label, max, required = false) {
  if (typeof value !== 'string') throw new Error(`${label} must be text.`)
  if (required && !value.trim()) throw new Error(`${label} is required.`)
  if (value.length > max) throw new Error(`${label} must be at most ${max} characters.`)
  if (!value.isWellFormed()) throw new Error(`${label} contains invalid Unicode text.`)
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value))
    throw new Error(`${label} contains an unsupported control character.`)
}

export function validateReport(report) {
  checkFields(report, reportFields, 'report')
  if (
    typeof report.id !== 'string' ||
    report.id.length > 64 ||
    !/^[a-zA-Z0-9]/.test(report.id) ||
    /[^a-zA-Z0-9_-]/.test(report.id) ||
    Object.hasOwn(Object.prototype, report.id)
  )
    throw new Error('Invalid report ID.')
  if (!Number.isSafeInteger(report.revision) || report.revision < 0)
    throw new Error('Invalid report revision.')
  if (!validDate(report.date) || report.date.startsWith('0000'))
    throw new Error('Enter a real report date in YYYY-MM-DD format.')
  text(report.title, 'Title', 240, true)
  text(report.lab, 'Lab', 160, true)
  text(report.notes, 'Notes', 8000)
  if (!Array.isArray(report.results) || report.results.length > 200)
    throw new Error('Results must be a list of up to 200 rows.')
  for (const [index, result] of report.results.entries()) {
    const label = `Result ${index + 1}`
    checkFields(result, resultFields, label)
    text(result.name, `${label} name`, 160, true)
    text(result.value, `${label} value`, 240, true)
    text(result.unit, `${label} unit`, 64)
    text(result.low, `${label} low`, 120)
    text(result.high, `${label} high`, 120)
  }
  return report
}

// Keep the original text. A lone separator followed by three digits can indicate
// thousands (1,234 or 12.345). A leading zero or omitted integer, e.g. 0,025,
// makes a fraction explicit. Never infer a locale or strip grouping or qualifiers.
function plainNumber(raw) {
  if (typeof raw !== 'string') return null
  const s = raw.trim()
  if (!/^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(s) || /^[+-]?[1-9]\d{0,2}[.,]\d{3}$/.test(s))
    return null
  const digits = s.replace(/^[+-]/, '').replace(/[.,]/, '').replace(/^0+/, '')
  if (digits.length > 15) return null
  const value = Number(s.replace(',', '.'))
  return Number.isFinite(value) ? value || 0 : null
}

export function rangeFlag(result) {
  const { value, low, high } = result
  const n = plainNumber(value),
    lo = plainNumber(low),
    hi = plainNumber(high)
  if (
    n === null ||
    (lo === null && hi === null) ||
    (lo === null && low?.trim()) ||
    (hi === null && high?.trim()) ||
    (lo !== null && hi !== null && lo > hi)
  )
    return ''
  if (lo !== null && n < lo) return 'low'
  if (hi !== null && n > hi) return 'high'
  return 'within'
}

const clean = (s) => (typeof s === 'string' ? s.trim().replace(/\s+/gu, ' ') : '')
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

export const measurementKey = (result, lab) =>
  JSON.stringify([clean(result.name).toLowerCase(), result.unit, clean(lab).toLowerCase()])

export function seriesFor(reports) {
  const series = new Map()
  // Chronological processing also selects the first printed marker and lab spelling.
  const sorted = [...reports].sort((a, b) => compare(a.date, b.date) || compare(a.id, b.id))
  for (const report of sorted) {
    const lab = clean(report.lab)
    if (!lab) continue
    const unique = new Map()
    for (const result of report.results) {
      const name = clean(result.name),
        unit = result.unit
      if (!name || !clean(unit)) continue
      const key = measurementKey(result, lab)
      // Include qualified values when detecting repeated tests in the same report.
      unique.set(key, unique.has(key) ? null : { name, unit, result })
    }
    for (const [key, entry] of unique) {
      if (!entry) continue
      const { name, unit, result } = entry
      const value = plainNumber(result.value)
      if (value === null) continue
      if (!series.has(key)) series.set(key, { key, name, unit, lab, points: [] })
      series.get(key).points.push({
        id: report.id,
        date: report.date,
        value,
        raw: result.value,
        low: result.low,
        high: result.high,
        title: report.title
      })
    }
  }
  return [...series.values()].sort((a, b) => compare(a.key, b.key))
}
