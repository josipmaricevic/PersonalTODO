// Plan from reported frequency and observed prices, without creating any obligations.
export function spendingForMonth(data, month) {
  const purchases = [],
    groups = new Map()
  const first = String(Number(month.slice(0, 4)) - 1).padStart(4, '0') + month.slice(4)
  for (const entry of data.expenses || []) {
    const when = entry.date.slice(0, 7)
    if (when > month) continue
    if (when === month) purchases.push(entry)
    const key = JSON.stringify([entry.area, entry.title.trim().toLowerCase()])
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
  const billsPaid = data.payments.reduce((n, p) => (p.paidAt.slice(0, 7) === month ? n + p.cents : n), 0)
  const spent = purchases.reduce((n, p) => n + p.cents, 0)
  return { purchases, estimates, billsPaid, spent, total: spent + billsPaid }
}
