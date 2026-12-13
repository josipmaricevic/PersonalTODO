import { test } from 'node:test'
import assert from 'node:assert/strict'
import { finishRoutine, opensOn } from '../public/lib/routines.js'
import { emptyWorkspace, validate } from '../server/model.js'
import { createWork, deskModel, saveTask, setTaskComplete } from '../public/features/work.js'
import { activityRows } from '../public/features/reports.js'

function example(fields = {}) {
  const d = emptyWorkspace()
  saveTask(
    d,
    {
      id: 'item',
      title: 'Water plants',
      area: 'Property',
      context: 'desk',
      repeat: 'weeks',
      repeatWeeks: 4,
      maxWeeks: 6,
      due: '2027-01-19',
      ...fields
    },
    d.profile.areas
  )
  return d
}
function work(data, day) {
  return createWork({
    data,
    view: 'desk',
    areas: data.profile.areas,
    area: 'All',
    today: () => day,
    icon: () => '',
    esc: String,
    eur: String
  })
}
test('flexible routines enter attention at the start and are only late after the inclusive deadline', () => {
  const d = example()
  assert.equal(validate(d), d)
  const early = deskModel(d, '2027-01-04')
  assert.equal(early.attention.length, 0)
  assert.equal(early.queue.length, 0)
  assert.equal(early.routines.length, 1)
  assert.equal(early.week[0].due, '2027-01-05')
  assert.match(work(d, '2027-01-04').render('desk'), /5 Jan.*19 Jan/)
  for (const day of ['2027-01-05', '2027-01-15', '2027-01-18']) {
    const model = deskModel(d, day)
    assert.equal(model.attention.length, 1)
    assert.equal(model.routines.length, 0)
    const w = work(d, day)
    assert.match(w.brief('desk'), /19 Jan/)
    assert.doesNotMatch(w.brief('desk'), /Due today|Overdue since/)
    assert.match(w.intro('desk'), /1 ready/)
  }
  assert.match(work(d, '2027-01-19').brief('desk'), /Due today/)
  assert.match(work(d, '2027-01-20').brief('desk'), /Overdue since 19 Jan/)
})
test('a late completion schedules exactly one successor, shows in reports once, and supports undo', () => {
  const d = example({
    repeatWeeks: 1,
    maxWeeks: 1,
    due: '2027-03-02',
    remindAt: '2027-03-02T08:00:00.000Z'
  })
  const before = structuredClone(d)
  const complete = () => setTaskComplete(d, 'item', '2027-03-25', () => 'logged')
  complete()
  assert.equal(validate(d), d)
  const active = d.tasks.filter((t) => !t.doneAt)
  assert.equal(active.length, 1)
  assert.equal(active[0].id, 'item')
  assert.equal(active[0].due, '2027-04-01')
  assert.equal(active[0].remindAt, '')
  assert.equal(activityRows(d, { start: '2027-03-01', through: '2027-04-01' }).length, 1)
  assert.throws(complete, /already|later/)
  setTaskComplete(d, 'logged', '')
  assert.deepEqual(d, before)
})
test('multiple cycles preserve history, work across leap days and DST, and can be stopped', () => {
  const d = example({ due: '2028-03-12', maxWeeks: 4 })
  setTaskComplete(d, 'item', '2028-02-01', () => 'one')
  assert.equal(d.tasks.find((t) => !t.doneAt).due, '2028-02-29')
  setTaskComplete(d, 'item', '2028-03-03', () => 'two')
  const active = d.tasks.find((t) => !t.doneAt)
  assert.equal(active.due, '2028-03-31')
  assert.throws(() => setTaskComplete(d, 'one', ''), /latest/)
  saveTask(d, { ...active, repeat: '' }, d.profile.areas)
  setTaskComplete(d, 'item', '2028-03-30')
  assert.equal(d.tasks.filter((t) => !t.doneAt).length, 0)
  assert.equal(d.tasks.length, 3)
  assert.equal(validate(d), d)
})
test('weekly schedules require valid integer weeks, a deadline, and no competing monthly schedule', () => {
  for (const fields of [
    { repeatWeeks: 0 },
    { repeatWeeks: 1.5 },
    { maxWeeks: 3 },
    { maxWeeks: 106 },
    { due: '' }
  ])
    assert.throws(() => example(fields))
  for (const fields of [
    { repeatWeeks: 0 },
    { maxWeeks: 2 },
    { maxWeeks: 7.2 },
    { due: '' },
    { repeatThrough: '2027-01' },
    { doneAt: '2027-01-10' }
  ]) {
    const d = example()
    Object.assign(d.tasks[0], fields)
    assert.throws(() => validate(d))
  }
  const d = example({ repeatWeeks: 1, maxWeeks: '' })
  assert.equal(d.tasks[0].maxWeeks, 1)
  setTaskComplete(d, 'item', '2026-12-29', () => 'last')
  assert.equal(d.tasks.find((t) => !t.doneAt).due, '2027-01-05')
})

test('logging a missed day uses the actual date for both ends of a window and report periods', () => {
  const d = example()
  const t = d.tasks[0]
  finishRoutine(d.tasks, t, '2026-12-31', { today: '2027-01-03', makeId: () => 'first' })
  assert.equal(t.due, '2027-02-11')
  assert.equal(opensOn(t), '2027-01-28')
  assert.equal(activityRows(d, { start: '2026-12-01', through: '2026-12-31' }).length, 1)
  assert.equal(activityRows(d, { start: '2027-01-01', through: '2027-01-03' }).length, 0)
  assert.equal(validate(d), d)
})

test('correcting the latest completion moves the next date without adding another record', () => {
  const d = example({ repeatWeeks: 1, maxWeeks: 1 })
  const t = d.tasks[0]
  setTaskComplete(d, t.id, '2027-03-16', () => 'first')
  setTaskComplete(d, t.id, '2027-03-31', () => 'second')
  const correct = (date, recordId = 'second') =>
    finishRoutine(d.tasks, t, date, { today: '2027-03-31', recordId })
  const before = structuredClone(d)
  for (const date of ['2027-04-01', '2027-03-16', '2027-03-15', '2027-02-30', ''])
    assert.throws(() => correct(date))
  assert.throws(() => correct('2027-03-17', 'first'), /latest/)
  assert.throws(() => finishRoutine(d.tasks, t, '2027-04-01', { today: '2027-03-31' }))
  assert.deepEqual(d, before)
  correct('2027-03-25')
  assert.equal(d.tasks.length, 3)
  assert.equal(d.tasks[2].doneAt, '2027-03-25')
  assert.equal(d.tasks[2].id, 'second')
  assert.equal(t.due, '2027-04-01')
  assert.equal(validate(d), d)
  setTaskComplete(d, 'second', '')
  assert.equal(t.due, '2027-03-23')
  assert.equal(d.tasks.length, 2)
})

test('an imported starting date can be corrected without creating a completion or changing a timed reminder', () => {
  const d = example()
  const t = d.tasks[0]
  setTaskComplete(d, t.id, '2026-12-08', () => 'start')
  d.tasks[1].due = ''
  t.remindAt = '2027-01-04T10:00:00.000Z'
  finishRoutine(d.tasks, t, '2026-12-06', { today: '2026-12-13', recordId: 'start' })
  assert.equal(t.due, '2027-01-17')
  assert.equal(opensOn(t), '2027-01-03')
  assert.equal(t.remindAt, '2027-01-04T10:00:00.000Z')
  assert.equal(d.tasks.length, 2)
})
