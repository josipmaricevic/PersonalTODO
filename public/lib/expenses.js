import { today } from './dates.js'
import { instalmentForMonth } from './loans.js'

export const estimateKey = (entry) => JSON.stringify([entry.area, entry.title.trim().toLowerCase()])

// Estimates never create transactions. A manual amount replaces a matching
// purchase-based forecast from its first month, even if purchases continue.
export function spendingForMonth(data, month, asOf = today()) {
  const manualEstimates = (data.monthlyEstimates || []).filter((e) => e.startMonth <= month)
  const manualKeys = new Set(manualEstimates.map(estimateKey))
  const purchases = [],
    groups = new Map()
  const first = String(Number(month.slice(0, 4)) - 1).padStart(4, '0') + month.slice(4)
  for (const entry of data.expenses || []) {
    const when = entry.date.slice(0, 7)
    if (when > month) continue
    if (when === month) purchases.push(entry)
    const key = estimateKey(entry)
    if (manualKeys.has(key)) continue
    const group = groups.get(key) || { latest: entry, count: 0, cents: 0 }
    if (entry.date >= group.latest.date) group.latest = entry
    if (when > first) {
      group.count++
      group.cents += entry.cents
    }
    groups.set(key, group)
  }
  purchases.sort((a, b) => b.date.localeCompare(a.date))
  const estimates = []
  for (const { latest, count, cents } of groups.values()) {
    if (!latest.usual || !count) continue
    estimates.push({
      latest,
      count,
      low: Math.round((cents * latest.usual) / count),
      high: Math.round((cents * latest.high) / count)
    })
  }
  const actual = new Set(purchases.map(estimateKey))
  const bills = new Map((data.bills || []).map((b) => [b.id, b]))
  let billsPaid = 0
  for (const p of data.payments) {
    if (p.paidAt.slice(0, 7) === month) billsPaid += p.cents
    const bill = bills.get(p.billId)
    if (bill && p.month === month) actual.add(estimateKey(bill))
  }
  const spent = purchases.reduce((n, p) => n + p.cents, 0)
  const recorded = spent + billsPaid
  let loanExpenses = 0,
    planned = 0
  const instalments = new Map()
  for (const plan of manualEstimates) {
    if (!plan.loan) {
      planned += plan.cents
      continue
    }
    const row = instalmentForMonth(data, plan, month)
    if (!row) continue
    const matched = actual.has(estimateKey(plan))
    instalments.set(plan.id, { ...row, matched })
    planned += row.payment
    if (!matched && row.due <= asOf) loanExpenses += row.payment
  }
  const low = estimates.reduce((n, e) => n + e.low, planned)
  const high = estimates.reduce((n, e) => n + e.high, planned)
  return {
    purchases,
    estimates,
    manualEstimates,
    instalments,
    spent,
    billsPaid,
    recorded,
    loanExpenses,
    total: recorded + loanExpenses,
    low,
    high
  }
}
