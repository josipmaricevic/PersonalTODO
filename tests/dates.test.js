import test from 'node:test'
import assert from 'node:assert/strict'
import { today, validDate, addDays, weekday, fmt } from '../public/lib/dates.js'
test('Zagreb midnight and calendar dates do not use host timezone', () => {
  assert.equal(today('Europe/Zagreb', new Date('2026-03-29T22:30:00Z')), '2026-03-30')
  assert.equal(addDays('2026-10-25', 1), '2026-10-26')
  assert.equal(addDays('2026-01-01', -1), '2025-12-31')
  assert.equal(weekday('2026-12-06'), 7)
  assert.equal(weekday('2026-12-07'), 1)
  assert.equal(validDate('2026-02-30'), false)
  assert.equal(validDate('2024-02-29'), true)
  assert.match(fmt('2026-12-05'), /Dec/)
})
