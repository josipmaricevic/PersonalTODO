import { today } from './dates.js'
import { monthlyRows } from './bills.js'
import { instalmentForMonth } from './loans.js'

export const estimateKey = (entry) => JSON.stringify([entry.area, entry.title.trim().toLowerCase()])

export function overlappingIncome(rows) {
  const lastEnd = new Map()
  for (const row of [...rows].sort((a, b) => a.startMonth.localeCompare(b.startMonth))) {
    const key = row.title.trim().toLowerCase()
    if (lastEnd.get(key) >= row.startMonth) return true
    lastEnd.set(key, row.endMonth || '9999-12')
  }
  return false
}

// Estimates never create transactions. A manual amount replaces a matching
// purchase-based forecast from its first month, even if purchases continue.
export function spendingForMonth(data, month, asOf = today()) {
  const billRows = monthlyRows(data, month)
  // Never merge distinct bills. Only use the name and area to suppress an
  // overlapping estimate, in line with how loan payments are matched.
  const billKeys = new Set(billRows.map(estimateKey))
  const scheduledBills = billRows.reduce((n, row) => n + row.cents, 0)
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
    if (manualKeys.has(key) || billKeys.has(key)) continue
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
  for (const row of billRows) if (row.paidAt) actual.add(estimateKey(row))
  // Spending follows the cash date. The forecast follows the bill month.
  const billsPaid = data.payments.reduce((n, p) => (p.paidAt.slice(0, 7) === month ? n + p.cents : n), 0)
  const spent = purchases.reduce((n, p) => n + p.cents, 0)
  const recorded = spent + billsPaid
  let loanExpenses = 0,
    scheduledLoans = 0,
    manualCosts = 0
  const instalments = new Map()
  for (const plan of manualEstimates) {
    const key = estimateKey(plan)
    if (!plan.loan) {
      if (!billKeys.has(key)) manualCosts += plan.cents
      continue
    }
    const row = instalmentForMonth(data, plan, month)
    if (!row) continue
    const matched = actual.has(key)
    instalments.set(plan.id, { ...row, matched })
    if (!billKeys.has(key)) scheduledLoans += row.payment
    if (!matched && row.due <= asOf) loanExpenses += row.payment
  }
  const fixed = scheduledBills + scheduledLoans + manualCosts
  const purchaseLow = estimates.reduce((n, e) => n + e.low, 0)
  const purchaseHigh = estimates.reduce((n, e) => n + e.high, 0)
  const incomeRows = (data.monthlyIncome || []).filter(
    (e) => e.startMonth <= month && (!e.endMonth || e.endMonth >= month)
  )
  const income = incomeRows.reduce((n, e) => n + e.cents, 0)
  const low = fixed + purchaseLow,
    high = fixed + purchaseHigh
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
    billRows,
    billKeys,
    scheduledBills,
    scheduledLoans,
    manualCosts,
    purchaseLow,
    purchaseHigh,
    low,
    high,
    incomeRows,
    income,
    balanceLow: income - high,
    balanceHigh: income - low
  }
}
