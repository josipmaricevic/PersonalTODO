import { test } from 'node:test'
import assert from 'node:assert/strict'
import { emptyWorkspace, validate } from '../server/model.js'
import { Store } from '../server/store.js'
import { readWorkspace } from '../server/monthly-tasks.js'
import { saveTask, setTaskComplete } from '../public/features/work.js'

function fixture(due) {
  const data = emptyWorkspace()
  saveTask(
    data,
    {
      id: 'template',
      title: 'Review statements',
      area: 'Property',
      context: 'desk',
      due,
      repeat: 'monthly'
    },
    data.profile.areas
  )
  return data
}

test('monthly tasks appear on the due day, independently of prior completion and concurrent reads', async () => {
  const db = new Store(':memory:', () => fixture('2026-12-14'))
  try {
    assert.equal((await readWorkspace(db, '2027-01-13')).revision, 1)
    const [a, b] = await Promise.all([readWorkspace(db, '2027-01-14'), readWorkspace(db, '2027-01-14')])
    assert.deepEqual(a, b)
    assert.deepEqual(
      a.data.tasks.map((t) => [t.due, t.doneAt]),
      [
        ['2026-12-14', ''],
        ['2027-01-14', '']
      ]
    )
    setTaskComplete(a.data, 'template', '2027-01-15')
    db.write(a.revision, a.data)
    const { data } = await readWorkspace(db, '2027-03-16')
    assert.deepEqual(
      data.tasks.map((t) => t.due),
      ['2026-12-14', '2027-01-14', '2027-02-14', '2027-03-14']
    )
    assert.equal(data.tasks.filter((t) => t.doneAt).length, 1)
    assert.equal(data.payments.length, 0)
    assert.equal(validate(data), data)
  } finally {
    db.close()
  }
})

test('month end recovers the original day and disabling the series preserves past tasks', async () => {
  const db = new Store(':memory:', () => fixture('2028-01-31'))
  try {
    const { data, revision } = await readWorkspace(db, '2028-03-31')
    assert.deepEqual(
      data.tasks.map((t) => t.due),
      ['2028-01-31', '2028-02-29', '2028-03-31']
    )
    saveTask(data, { ...data.tasks[0], repeat: '' }, data.profile.areas)
    db.write(revision, data)
    assert.equal((await readWorkspace(db, '2028-05-31')).data.tasks.length, 3)
    assert.throws(() => fixture(''), /due date/)
  } finally {
    db.close()
  }
})
