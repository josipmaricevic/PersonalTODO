import { test } from 'node:test'
import assert from 'node:assert/strict'
import { currentSnapshot, projectLoan, monthlyInterest, dueDate } from '../public/lib/loans.js'
import { spendingForMonth } from '../public/lib/expenses.js'
import { validate, emptyWorkspace } from '../server/model.js'

const debt = { id: 'debt', title: 'Loan', kind: 'liability', cents: 1200000, valuedAt: '2023-12-20' }
const plan = {
  id: 'cost',
  area: 'Property',
  title: 'Home loan',
  cents: 30000,
  startMonth: '2024-01',
  loan: { holdingId: debt.id, rateBps: 600, day: 20 }
}
const workspace = () => ({
  ...emptyWorkspace(),
  snapshots: [{ id: 'first', date: '2023-12-21', holdings: [{ ...debt }] }],
  monthlyEstimates: [structuredClone(plan)]
})

test('balance rolls on the due day, catches up without writes and uses a declining interest share', () => {
  const data = workspace()
  const original = structuredClone(data)
  const before = currentSnapshot(data, '2024-01-19')
  assert.equal(before.holdings[0].cents, 1200000)
  assert.equal(before.projected, false)
  const due = currentSnapshot(data, '2024-01-20')
  assert.equal(due.projected, true)
  assert.equal(due.holdings[0].cents, 1176000)
  assert.deepEqual(due.holdings[0].loanInfo.last, {
    due: '2024-01-20',
    interest: 6000,
    principal: 24000,
    payment: 30000,
    balance: 1176000
  })
  assert.deepEqual(due.holdings[0].loanInfo.next, {
    due: '2024-02-20',
    interest: 5880,
    principal: 24120,
    payment: 30000,
    balance: 1151880
  })
  assert.equal(currentSnapshot(data, '2024-02-19').holdings[0].cents, 1176000)
  assert.equal(currentSnapshot(data, '2024-02-20').holdings[0].cents, 1151880)
  assert.deepEqual(currentSnapshot(data, '2024-01-20'), due)
  assert.deepEqual(data, original)
})

test('a later bank balance supersedes projections without paying twice on its valuation day', () => {
  const data = workspace()
  data.snapshots.push({ id: 'copy', date: '2024-01-20', holdings: [{ ...debt }] })
  data.snapshots.push({
    id: 'bank',
    date: '2024-01-20',
    holdings: [{ ...debt, cents: 1000000, valuedAt: '2024-01-20' }]
  })
  assert.equal(currentSnapshot(data, '2024-01-20').holdings[0].cents, 1000000)
  assert.equal(currentSnapshot(data, '2024-02-20').holdings[0].cents, 975000)
  assert.equal(spendingForMonth(data, '2024-01', '2024-02-20').total, 30000)
  data.snapshots.push({
    id: 'paid',
    date: '2024-02-21',
    holdings: [{ ...debt, cents: 0, valuedAt: '2024-02-21' }]
  })
  assert.equal(spendingForMonth(data, '2024-03', '2024-03-20').total, 0)
})

test('round to cents, clamp short months, cap payoff and never project negative debt', () => {
  assert.equal(monthlyInterest(100, 600), 1)
  assert.equal(dueDate('2024-02', 31), '2024-02-29')
  assert.equal(dueDate('2025-02', 31), '2025-02-28')
  const data = workspace()
  data.snapshots[0].holdings[0].cents = 35001
  data.monthlyEstimates[0].loan = { holdingId: debt.id, day: 31, rateBps: 0 }
  const final = spendingForMonth(data, '2024-02', '2024-02-29')
  assert.equal(final.total, 5001)
  assert.equal(final.low, 5001)
  assert.equal(spendingForMonth(data, '2024-03', '2024-03-31').high, 0)
  const h = currentSnapshot(data, '2026-03-01').holdings[0]
  assert.equal(h.valuedAt, '2024-02-29')
  assert.equal(h.cents, 0)
  assert.equal(h.loanInfo.next, null)
  assert.equal(projectLoan(debt, { ...plan, cents: 6000 }, '2027-01-01').stalled, true)
})

test('include the full instalment once on its day and once in the plan, with no synthetic transactions', () => {
  const data = workspace()
  data.monthlyEstimates.push({
    id: 'manual',
    title: 'Other cost',
    cents: 1000,
    area: 'Family',
    startMonth: '2023-01'
  })
  data.expenses.push({
    id: 'gas',
    area: 'Property',
    title: 'Gas',
    cents: 700,
    date: '2024-01-03',
    usual: 1,
    high: 2,
    note: ''
  })
  const early = spendingForMonth(data, '2024-01', '2024-01-19')
  assert.equal(early.total, 700)
  assert.equal(early.low, 31700)
  assert.equal(early.high, 32400)
  const due = spendingForMonth(data, '2024-01', '2024-01-20')
  assert.equal(due.total, 30700)
  assert.equal(due.recorded, 700)
  assert.equal(due.loanExpenses, 30000)
  assert.equal(due.low, early.low)
  assert.equal(data.expenses.length, 1)
  assert.equal(data.payments.length, 0)
  assert.equal(data.tasks.length, 0)
  data.expenses.push({
    id: 'payment',
    area: plan.area,
    title: ' HOME LOAN ',
    cents: 30001,
    date: '2024-01-20',
    usual: 0,
    high: 0,
    note: ''
  })
  assert.equal(spendingForMonth(data, '2024-01', '2024-01-20').total, 30701)
  data.expenses.pop()
  data.bills.push({
    id: 'bill',
    area: plan.area,
    title: plan.title,
    cents: 30000,
    startMonth: '2024-01',
    day: 20
  })
  const unpaid = spendingForMonth(data, '2024-01', '2024-01-20')
  assert.deepEqual([unpaid.low, unpaid.high], [31700, 32400])
  data.payments.push({ id: 'p', billId: 'bill', month: '2024-01', paidAt: '2024-01-21', cents: 29999 })
  const paid = spendingForMonth(data, '2024-01', '2024-01-21')
  assert.deepEqual([paid.low, paid.high, paid.total], [31699, 32399, 30699])
})

test('workspace validates linked liabilities, payment days, interest rates and uniqueness', () => {
  const data = workspace()
  validate(data)
  for (const patch of [
    { day: 32 },
    { day: 0 },
    { day: 1.5 },
    { rateBps: -1 },
    { rateBps: 1.2 },
    { rateBps: 10001 },
    { holdingId: 'missing' }
  ]) {
    const invalid = workspace()
    Object.assign(invalid.monthlyEstimates[0].loan, patch)
    assert.throws(() => validate(invalid))
  }
  data.monthlyEstimates.push({ ...plan, id: 'duplicate', title: 'Another plan' })
  assert.throws(() => validate(data), /Duplicate loan link/)
  const invalid = workspace()
  invalid.snapshots[0].holdings[0].kind = 'asset'
  assert.throws(() => validate(invalid))
})
