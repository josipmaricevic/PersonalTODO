// A loan links one monthly estimate to the same liability across copied snapshots.
// Only bank figures are stored. Derive projections from those figures on every read.
export function latestSnapshot(data, through) {
  let latest
  for (const snapshot of data.snapshots || []) {
    if (snapshot.date <= through && (!latest || snapshot.date >= latest.date)) latest = snapshot
  }
  return latest
}

export function dueDate(month, day) {
  const end = new Date(month + '-01T12:00:00Z')
  end.setUTCMonth(end.getUTCMonth() + 1, 0)
  return month + '-' + String(Math.min(day, end.getUTCDate())).padStart(2, '0')
}

function nextMonth(month) {
  if (month === '9999-12') return null
  const d = new Date(month + '-01T12:00:00Z')
  d.setUTCMonth(d.getUTCMonth() + 1)
  return d.toISOString().slice(0, 7)
}

// Nominal annual rate in basis points. Round each month's interest half up to cents.
export const monthlyInterest = (cents, rateBps) =>
  Number((BigInt(cents) * BigInt(rateBps) + 60000n) / 120000n)

export function projectLoan(holding, plan, through) {
  const { day, rateBps } = plan.loan
  let month = holding.valuedAt.slice(0, 7)
  if (month < plan.startMonth) month = plan.startMonth
  if (dueDate(month, day) <= holding.valuedAt) month = nextMonth(month)
  let cents = holding.cents,
    last = null,
    next = null
  while (month && cents > 0) {
    const due = dueDate(month, day)
    const interest = monthlyInterest(cents, rateBps)
    const principal = Math.min(plan.cents - interest, cents)
    if (principal <= 0) return { cents, last, next, stalled: true }
    const row = { due, interest, principal, payment: principal + interest, balance: cents - principal }
    if (due > through) {
      next = row
      break
    }
    last = row
    cents = row.balance
    month = nextMonth(month)
  }
  return { cents, last, next }
}

export function currentSnapshot(data, through) {
  const source = latestSnapshot(data, through)
  if (!source) return null
  const plans = new Map(
    (data.monthlyEstimates || []).filter((e) => e.loan).map((e) => [e.loan.holdingId, e])
  )
  if (!plans.size) return source
  let linked = false,
    projected = false
  const holdings = source.holdings.map((h) => {
    const plan = plans.get(h.id)
    if (h.kind !== 'liability' || !plan) return h
    linked = true
    const projection = projectLoan(h, plan, through)
    if (projection.last) projected = true
    return {
      ...h,
      cents: projection.cents,
      valuedAt: projection.last?.due || h.valuedAt,
      loanInfo: { ...projection, baseDate: h.valuedAt, baseCents: h.cents, rateBps: plan.loan.rateBps }
    }
  })
  return linked
    ? { ...source, holdings, linked, projected, date: through, sourceDate: source.date }
    : source
}

// Use the balance immediately before the due day. A new snapshot containing
// only other holdings isn't evidence that this loan has been paid off.
export function instalmentForMonth(data, plan, month) {
  if (month < plan.startMonth) return null
  const due = dueDate(month, plan.loan.day)
  let source, holding
  for (const snapshot of data.snapshots || []) {
    if (snapshot.date > due || (source && snapshot.date < source.date)) continue
    const match = snapshot.holdings.find((h) => h.id === plan.loan.holdingId && h.kind === 'liability')
    if (!match || match.valuedAt >= due) continue
    source = snapshot
    holding = match
  }
  if (!holding) return null
  const { last } = projectLoan(holding, plan, due)
  return last?.due === due ? last : null
}
