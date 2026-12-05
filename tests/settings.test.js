import test from 'node:test'
import assert from 'node:assert/strict'
import { emptyWorkspace, validate } from '../server/model.js'
test('workspace settings preserve distinct, safe area names and a default capture area', () => {
  const w = emptyWorkspace()
  assert(w.profile.areas.includes('Unsorted'))
  w.profile.areas.push('Unsorted')
  assert.throws(() => validate(w))
  w.profile.areas = ['Family']
  assert.throws(() => validate(w))
  w.profile.areas = ['All', 'Unsorted']
  assert.throws(() => validate(w))
})
test('bill reminders belong to one monthly occurrence and require a scheduled instant', () => {
  const w = emptyWorkspace()
  w.billReminders = [{ id: 'r', billId: 'no-bill', month: '2026-12', remindAt: '2026-12-05T12:00:00Z' }]
  assert.throws(() => validate(w))
  w.bills = [{ id: 'no-bill', title: 'Rent', area: 'Home', startMonth: '2026-01', day: 2, cents: 10000 }]
  validate(w)
  w.billReminders.push({ ...w.billReminders[0], id: 'r2' })
  assert.throws(() => validate(w))
})
