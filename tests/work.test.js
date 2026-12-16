import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  createWork,
  deskModel,
  saveTask,
  saveProject,
  setProjectComplete,
  setReply,
  setTaskComplete,
  reminderInstant,
  reminderWallTime
} from '../public/features/work.js'

const areas = ['Family', 'Property', 'Unsorted']
const empty = () => ({
  schemaVersion: 1,
  tasks: [],
  projects: [],
  payments: [],
  bills: [],
  snapshots: [],
  reports: []
})
const task = (id, fields = {}) => ({
  id,
  title: id,
  area: 'Family',
  context: 'desk',
  due: '',
  minutes: 0,
  doneAt: '',
  remindAt: '',
  projectId: '',
  ...fields
})
const project = (id, fields = {}) => ({
  id,
  title: id,
  area: 'Property',
  stage: 'Active',
  nextTaskId: '',
  waitingOn: '',
  followUp: '',
  replyAt: '',
  ...fields
})
const date = '2027-01-02'

test('a flexible bill appears a day early even across New Year, stays quiet and clears on payment', async () => {
  const data = empty()
  data.bills.push({
    id: 'heat',
    title: 'Heating',
    area: 'Property',
    day: 1,
    cents: 1234,
    startMonth: '2027-01',
    endMonth: '2027-01',
    flexible: true
  })
  const before = deskModel(data, '2026-12-30')
  assert.equal(before.flexibleBills.length, 0)
  assert.equal(before.week[0].due, '2026-12-31')
  assert.equal(before.week[0].deadline, '2027-01-01')
  for (const day of ['2026-12-31', '2027-01-01', '2027-01-02']) {
    const desk = deskModel(data, day)
    assert.equal(desk.attention.length, 0)
    assert.deepEqual(
      desk.flexibleBills.map((b) => b.due),
      ['2027-01-01']
    )
  }
  const work = createWork({
    data,
    areas,
    area: 'All',
    view: 'desk',
    today: () => '2026-12-31',
    icon: () => '',
    esc: String,
    eur: String,
    render() {},
    notice() {},
    mutate: async (fn) => {
      fn(data)
      return true
    }
  })
  assert.match(work.render('desk'), /Flexible/)
  await work.click({ dataset: { do: 'work-pay', id: 'heat', month: '2027-01' } })
  assert.equal(data.payments[0].paidAt, '2026-12-31')
  assert.equal(deskModel(data, date).flexibleBills.length, 0)
  assert.equal(deskModel(data, '2027-02-01').bills.length, 0)
})

test('attention includes past-due tasks, recurring bills and follow-ups outside the action queue filters', () => {
  const data = empty()
  data.tasks.push(
    task('urgent', { area: 'Property', context: 'town', due: '2026-12-30' }),
    task('family'),
    task('in-town', { context: 'town' }),
    task('previous', { due: '2026-12-28', doneAt: '2026-12-30' })
  )
  data.projects.push(project('Permit', { waitingOn: 'City office', followUp: date }))
  data.bills.push({
    id: 'rent',
    title: 'Rent',
    area: 'Property',
    day: 31,
    cents: 15000,
    startMonth: '2026-12'
  })
  const desk = deskModel(data, date, 'Family', 'desk')
  assert.deepEqual(
    desk.attention.map((x) => [x.kind, x.title, x.due]),
    [
      ['task', 'urgent', '2026-12-30'],
      ['bill', 'Rent', '2026-12-31'],
      ['reply', 'Permit', date]
    ]
  )
  assert.deepEqual(
    desk.queue.map((x) => x.title),
    ['family']
  )
})

test('the next seven dates span a year boundary and omit paid and finished commitments', () => {
  const data = empty()
  data.tasks.push(
    task('last day', { due: '2026-12-31' }),
    task('done', { due: '2027-01-01', doneAt: '2026-12-29' }),
    task('too late', { due: '2027-01-05' })
  )
  data.bills.push({
    id: 'net',
    title: 'Internet',
    area: 'Family',
    day: 1,
    cents: 3900,
    startMonth: '2026-12'
  })
  data.payments.push({ id: 'p', billId: 'net', month: '2026-12', paidAt: '2026-12-01', cents: 3900 })
  data.projects.push(project('Visit', { followUp: '2027-01-04', waitingOn: 'Builder' }))
  const d = deskModel(data, '2026-12-29', 'All', 'desk')
  assert.deepEqual(
    d.week.map((x) => [x.title, x.due]),
    [
      ['last day', '2026-12-31'],
      ['Internet', '2027-01-01'],
      ['Visit', '2027-01-04']
    ]
  )
  assert.deepEqual(d.bills, [])
})

test('creating a project can link a new dated task, and the next pending action replaces a completed one', () => {
  const data = empty()
  saveProject(
    data,
    project('Estate', { nextTaskId: 'plan' }),
    areas,
    task('plan', { due: '2027-02-01' })
  )
  assert.equal(data.tasks[0].projectId, 'Estate')
  assert.equal(data.projects[0].nextTaskId, 'plan')
  setTaskComplete(data, 'plan', date)
  saveTask(data, task('call', { projectId: 'Estate', context: 'calls' }), areas)
  assert.equal(data.projects[0].nextTaskId, 'call')
  setTaskComplete(data, 'plan', '')
  assert.equal(data.projects[0].nextTaskId, 'call')
  assert.equal(data.tasks.find((t) => t.id === 'plan').doneAt, '')
  saveTask(
    data,
    { ...data.tasks.find((t) => t.id === 'call'), projectId: '', title: ' Call office ' },
    areas
  )
  assert.equal(data.projects[0].nextTaskId, '')
  assert.equal(data.tasks.find((t) => t.id === 'call').title, 'Call office')
})

test('editing a project preserves the next action of another project and rejects undated follow-ups', () => {
  const data = empty()
  saveProject(data, project('original', { nextTaskId: 'first' }), areas, task('first'))
  assert.throws(() => saveProject(data, project('other', { nextTaskId: 'first' }), areas))
  assert.throws(() => saveProject(data, project('other', { waitingOn: 'Surveyor' }), areas))
  assert.throws(() => saveProject(data, project('other', { followUp: '2027-01-01' }), areas))
  assert.equal(data.tasks[0].projectId, 'original')
  assert.equal(data.projects.length, 1)
})

test('recording a reply clears the live follow-up and reopening restores the original date', () => {
  const data = empty()
  data.projects.push(project('Sale', { waitingOn: 'Solicitor', followUp: '2027-01-01' }))
  setReply(data, 'Sale', date)
  assert.equal(data.projects[0].replyAt, date)
  assert.deepEqual(deskModel(data, date, 'All', 'town').waiting, [])
  setReply(data, 'Sale', '')
  assert.equal(deskModel(data, date, 'All', 'town').waiting[0].followUp, '2027-01-01')
  setProjectComplete(data, 'Sale', true)
  assert.deepEqual(deskModel(data, date, 'All', 'town').waiting, [])
  setProjectComplete(data, 'Sale', false)
  assert.equal(deskModel(data, date, 'All', 'town').waiting.length, 1)
})

test('task edits validate dates and estimates without overwriting completion history', () => {
  const data = empty()
  data.tasks.push(task('1', { doneAt: date }))
  for (const field of [
    { due: '2027-02-30' },
    { minutes: -3 },
    { minutes: 1.9 },
    { title: ' ' },
    { context: 'car' },
    { projectId: 'missing' },
    { area: 'unknown' }
  ]) {
    assert.throws(() => saveTask(data, task('1', field), areas))
  }
  saveTask(data, task('1', { minutes: 20, remindAt: '2027-01-04T11:00:00.000Z' }), areas)
  assert.equal(data.tasks[0].doneAt, date)
  assert.equal(data.tasks[0].minutes, 20)
  assert.equal(data.tasks[0].remindAt, '2027-01-04T11:00:00.000Z')
})

test('Zagreb reminders convert winter and summer wall times to persisted instants and reject skipped clocks', () => {
  assert.equal(reminderInstant('2026-12-05T14:00'), '2026-12-05T13:00:00.000Z')
  assert.equal(reminderInstant('2026-07-07T14:00'), '2026-07-07T12:00:00.000Z')
  assert.equal(reminderWallTime('2026-07-07T12:00:00.000Z'), '2026-07-07T14:00')
  assert.equal(reminderInstant('2026-10-25T02:30'), '2026-10-25T00:30:00.000Z')
  assert.throws(() => reminderInstant('2026-03-29T02:30'))
})

test('captured text is escaped on the desk and hidden balance stays out of the rendered HTML', () => {
  const data = empty()
  data.tasks.push(task('<img>'))
  data.snapshots.push({
    id: 'snapshot',
    date: '2027-01-01',
    holdings: [{ id: 'cash', title: 'Cash', kind: 'asset', cents: 19283700, valuedAt: date }]
  })
  const app = {
    data,
    areas,
    area: 'All',
    view: 'desk',
    today: () => date,
    icon: () => '',
    esc: (s) =>
      String(s ?? '')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;'),
    eur: (n) => String(n),
    render() {}
  }
  const w = createWork(app)
  assert.match(w.render('desk'), /&lt;img&gt;/)
  assert.doesNotMatch(w.render('desk'), /<img>|192837/)
  assert.match(w.render('projects'), /project/i)
  assert.match(w.capture(), /<form/)
})

test('changing a recorded follow-up preserves its previous reply once with the original project details', () => {
  const data = empty()
  data.projects.push(
    project('house', {
      title: 'Roof work',
      waitingOn: 'Builder',
      followUp: '2027-01-03',
      replyAt: '2027-01-02'
    })
  )
  saveProject(data, { ...data.projects[0], stage: 'Planning' }, areas, null, () => 'receipt')
  assert.deepEqual(data.activityHistory || [], [])
  const update = {
    ...data.projects[0],
    title: 'Roof repair',
    area: 'Family',
    waitingOn: 'Surveyor',
    followUp: '2027-01-07'
  }
  saveProject(data, update, areas, null, () => 'receipt')
  saveProject(data, update, areas, null, () => 'duplicate')
  assert.equal(data.projects[0].replyAt, '')
  assert.deepEqual(data.activityHistory, [
    { id: 'receipt', kind: 'reply', date: '2027-01-02', title: 'Roof work', area: 'Property' }
  ])
  setReply(data, 'house', '2027-01-06')
  setReply(data, 'house', '')
  saveProject(data, { ...data.projects[0], waitingOn: '', followUp: '' }, areas, null, () => 'undone')
  assert.equal(data.activityHistory.length, 1)
})

test('reminders belong to one unpaid bill occurrence and rescheduling or clearing never changes its deadline', async () => {
  const { setBillReminder } = await import('../public/features/work.js')
  const d = empty()
  d.bills.push({
    id: 'rent',
    title: 'Rent',
    area: 'Property',
    day: 1,
    cents: 42000,
    startMonth: '2026-12',
    endMonth: '2027-01'
  })
  const original = structuredClone(d.bills)
  let n = 0
  const id = () => `alarm${++n}`
  setBillReminder(d, 'rent', '2026-12', '2027-01-02T10:00:00.000Z', id)
  setBillReminder(d, 'rent', '2027-01', '2027-01-03T11:00:00.000Z', id)
  setBillReminder(d, 'rent', '2026-12', '2027-01-02T11:00:00.000Z', id)
  assert.deepEqual(d.billReminders, [
    { id: 'alarm1', billId: 'rent', month: '2026-12', remindAt: '2027-01-02T11:00:00.000Z' },
    { id: 'alarm2', billId: 'rent', month: '2027-01', remindAt: '2027-01-03T11:00:00.000Z' }
  ])
  assert.deepEqual(
    deskModel(d, date).attention.map((b) => [b.due, b.remindAt]),
    [
      ['2026-12-01', '2027-01-02T11:00:00.000Z'],
      ['2027-01-01', '2027-01-03T11:00:00.000Z']
    ]
  )
  setBillReminder(d, 'rent', '2026-12', '', id)
  assert.equal(d.billReminders.length, 1)
  assert.equal(d.billReminders[0].month, '2027-01')
  assert.deepEqual(d.bills, original)
  assert.equal(d.payments.length, 0)
  d.payments.push({ id: 'p', billId: 'rent', month: '2027-01', cents: 42000, paidAt: date })
  assert.deepEqual(
    deskModel(d, date).attention.map((b) => b.month),
    ['2026-12']
  )
  assert.throws(() => setBillReminder(d, 'rent', '2027-01', '2027-01-03T11:00:00.000Z', id))
  assert.throws(() => setBillReminder(d, 'rent', '2027-02', '2027-02-01T11:00:00.000Z', id))
  assert.throws(() => setBillReminder(d, 'rent', '2026-12', 'not a date', id))
})

test('bill reminder action snoozes from the later of now or the existing reminder and keeps unrelated occurrences untouched', async () => {
  const data = empty()
  data.bills.push({
    id: 'rent',
    title: 'Rent',
    area: 'Family',
    day: 1,
    cents: 10000,
    startMonth: '2026-12'
  })
  data.billReminders = [
    { id: 'later', billId: 'rent', month: '2027-01', remindAt: '2099-01-05T05:30:00.000Z' }
  ]
  const app = {
    data,
    areas,
    area: 'All',
    view: 'desk',
    today: () => date,
    icon: () => '',
    esc: (s) => String(s ?? ''),
    eur: (n) => String(n),
    id: () => 'first',
    render() {},
    notice() {},
    mutate: async (apply) => {
      apply(data)
      return true
    }
  }
  const work = createWork(app)
  const click = (action, month) =>
    work.click({ dataset: { do: 'work-bill-' + action, id: 'rent', month } })
  assert.match(work.render('desk'), /Remind me/)
  await click('snooze', '2027-01')
  assert.equal(data.billReminders[0].remindAt, '2099-01-05T06:30:00.000Z')
  const before = Date.now()
  await click('snooze', '2026-12')
  const after = Date.now()
  const fire = Date.parse(data.billReminders.find((x) => x.month === '2026-12').remindAt)
  assert.ok(fire >= before + 3600000 && fire <= after + 3600000)
  await click('clear', '2027-01')
  assert.deepEqual(
    data.billReminders.map((r) => r.month),
    ['2026-12']
  )
})
