import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Store } from '../server/store.js'
import { emptyWorkspace, validate } from '../server/model.js'
test('income accepts legacy workspaces and rejects invalid amounts or duplicate source periods', () => {
  const w = emptyWorkspace()
  delete w.monthlyIncome
  validate(w)
  const row = { id: 'i', title: 'Salary', startMonth: '2025-01', endMonth: '2025-12', cents: 10000 }
  w.monthlyIncome = [
    { ...row, id: 'other', title: ' SALARY ', startMonth: '2026-01', endMonth: '' },
    row
  ]
  validate(w)
  for (const patch of [
    { cents: 0 },
    { cents: 1.5 },
    { endMonth: '2024-12' },
    { endMonth: '2026-01' },
    { endMonth: '' },
    { startMonth: '2025-13' },
    { id: 'other' }
  ]) {
    w.monthlyIncome[1] = { ...row, ...patch }
    assert.throws(() => validate(w))
  }
})
test('store saves, rejects stale revision and opens its backup', () => {
  const dir = mkdtempSync(join(tmpdir(), 'switchboard-'))
  const f = join(dir, 'a.db')
  let db = new Store(f)
  try {
    const before = db.read()
    assert.deepEqual(before.data, emptyWorkspace())
    const changed = structuredClone(before.data)
    changed.tasks.push({
      id: 'mine',
      title: 'Call Dad',
      area: 'Family',
      context: 'calls',
      minutes: 5,
      due: '2026-12-05',
      remindAt: '',
      doneAt: '',
      projectId: ''
    })
    assert.equal(db.write(before.revision, changed).revision, before.revision + 1)
    assert.equal(db.write(before.revision, emptyWorkspace()), null)
    db.backup(join(dir, 'copy.db'))
    assert.throws(() => db.backup(join(dir, 'copy.db')))
    db.close()
    db = new Store(f)
    assert.deepEqual(db.read().data, changed)
    const copy = new Store(join(dir, 'copy.db'))
    assert.deepEqual(copy.read(), db.read())
    copy.close()
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
test('rejects invalid and duplicate records and broken bill links', () => {
  const w = emptyWorkspace()
  assert.doesNotThrow(() => validate(w))
  assert.throws(() => validate({}))
  w.bills = [{ id: 'b', title: 'Rent', area: 'Family', cents: 10000, day: 31, startMonth: '2026-11' }]
  validate(w)
  w.payments = [{ id: 'p', billId: 'missing', month: '2026-12', paidAt: '2026-12-05', cents: 100 }]
  assert.throws(() => validate(w))
  w.payments[0].billId = 'b'
  w.payments.push({ ...w.payments[0], id: 'p2' })
  assert.throws(() => validate(w))
  w.payments = []
  w.bills[0].day = 32
  assert.throws(() => validate(w))
})

test('expenses are optional for older workspaces and have valid amounts, dates and estimates', () => {
  const w = emptyWorkspace()
  delete w.expenses
  validate(w)
  const e = {
    id: 'a',
    date: '2026-01-01',
    title: 'Lunch',
    area: 'Family',
    note: '',
    usual: 0,
    high: 0,
    cents: 100
  }
  w.expenses = [e]
  validate(w)
  for (const patch of [
    { date: 'not a date' },
    { cents: 1.55 },
    { cents: 0 },
    { usual: 2, high: 1 },
    { usual: 0, high: 1 },
    { note: 3 }
  ]) {
    assert.throws(() => validate({ ...w, expenses: [{ ...e, ...patch }] }))
  }
  assert.throws(() => validate({ ...w, expenses: [e, e] }))
})

test('manual estimates are optional and unique by name and area', () => {
  const w = emptyWorkspace()
  delete w.monthlyEstimates
  validate(w)
  const e = { id: 'a', area: 'Family', title: 'Leisure', startMonth: '2025-01', cents: 7025 }
  w.monthlyEstimates = [e, { ...e, id: 'b', area: 'Work' }]
  validate(w)
  for (const patch of [
    { cents: 0 },
    { cents: 0.1 },
    { startMonth: '2025-14' },
    { title: ' ' },
    { area: '' }
  ])
    assert.throws(() => validate({ ...w, monthlyEstimates: [{ ...e, ...patch }] }))
  w.monthlyEstimates.push({ ...e, id: 'c', title: '  LEISURE ' })
  assert.throws(() => validate(w), /Duplicate monthly estimate/)
})
