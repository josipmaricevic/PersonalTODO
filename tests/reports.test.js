import test from 'node:test'
import assert from 'node:assert/strict'
import {
  reportPeriod,
  activityRows,
  earlierReflections,
  createReports
} from '../public/features/reports.js'

const empty = () => ({
  schemaVersion: 1,
  tasks: [],
  projects: [],
  bills: [],
  payments: [],
  snapshots: [],
  reports: []
})
const task = (id, title, doneAt) => ({
  id,
  title,
  doneAt,
  area: 'Family',
  context: 'desk',
  minutes: 0,
  due: '',
  remindAt: '',
  projectId: ''
})
const project = (id, title, replyAt) => ({
  id,
  title,
  replyAt,
  area: 'Property',
  stage: '',
  nextTaskId: '',
  waitingOn: '',
  followUp: ''
})
function workspace(date) {
  let day = date,
    sequence = 0
  const app = {
    data: empty(),
    today: () => day,
    setDay(d) {
      day = d
    },
    id: () => 'id-' + ++sequence,
    esc: (s) =>
      String(s ?? '')
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;'),
    icon: () => '',
    render() {},
    notice() {},
    async mutate(fn) {
      const draft = structuredClone(app.data)
      fn(draft)
      app.data = draft
      app.render()
      return true
    }
  }
  return app
}
const click = (reports, action, attrs = {}) =>
  reports.click({ dataset: { do: 'report-' + action, ...attrs } })
const note = (reports, key, value) => reports.input({ dataset: { do: 'report-note', note: key }, value })

test('weeks start Monday across New Year and capture only through today', () => {
  const { start, end, through } = reportPeriod('week', '2027-01-03', '2027-01-03')
  assert.deepEqual(
    { start, end, through },
    { start: '2026-12-28', end: '2027-01-03', through: '2027-01-03' }
  )
  assert.equal(reportPeriod('week', '2026-12-30', '2026-12-30').through, '2026-12-30')
  assert.equal(reportPeriod('week', '2026-12-28', '2027-01-05').start, '2026-12-28')
})
test('month and year ends use the actual calendar including leap years', () => {
  assert.equal(reportPeriod('month', '2024-02-04', '2026-01-01').end, '2024-02-29')
  assert.equal(reportPeriod('month', '2026-02-04', '2026-12-01').end, '2026-02-28')
  const annual = reportPeriod('year', '2026-12-05', '2026-12-05')
  assert.deepEqual(
    [annual.start, annual.end, annual.through],
    ['2026-01-01', '2026-12-31', '2026-12-05']
  )
})

test('receipts are counted once by occurrence and activity is dated by the actual event', () => {
  const data = empty()
  data.tasks.push(
    task('t1', 'Finished <task>', '2027-01-02'),
    { ...task('t2', 'Open task', ''), due: '2026-12-31' },
    task('t3', 'After cutoff', '2027-01-03'),
    task('t4', 'Before start', '2026-12-27')
  )
  data.projects.push(project('p1', 'Roof repair', '2026-12-28'), project('p2', 'No reply', ''))
  data.bills.push({
    id: 'b1',
    title: 'Water',
    area: 'Property',
    cents: 700,
    day: 2,
    startMonth: '2026-11'
  })
  data.payments.push(
    ...[
      ['receipt1', '2026-11'],
      ['duplicate', '2026-11'],
      ['receipt2', '2026-12']
    ].map(([id, month]) => ({ id, month, billId: 'b1', cents: 700, paidAt: '2027-01-01' }))
  )
  const result = activityRows(data, reportPeriod('week', '2026-12-30', '2027-01-02'))
  assert.deepEqual(
    result.map((r) => [r.date, r.kind, r.title]),
    [
      ['2027-01-02', 'task', 'Finished <task>'],
      ['2027-01-01', 'bill', 'Water'],
      ['2027-01-01', 'bill', 'Water'],
      ['2026-12-28', 'reply', 'Roof repair']
    ]
  )
})

test('saving, reopening, editing notes and refreshing preserve the archived dates and activity', async () => {
  const app = workspace('2026-12-05')
  const reports = createReports(app)
  app.data.tasks.push(task('t1', 'First <task>', '2026-12-04'))
  await click(reports, 'period', { type: 'week' })
  note(reports, 'feeling', 'Calm </textarea><script>')
  await click(reports, 'period', { type: 'month' })
  await click(reports, 'period', { type: 'week' })
  assert.match(reports.render('reports'), /Calm &lt;\/textarea&gt;&lt;script&gt;/)
  await click(reports, 'save')
  const original = structuredClone(app.data.reports[0])
  assert.deepEqual(
    [original.start, original.end, original.through],
    ['2026-11-30', '2026-12-06', '2026-12-05']
  )
  assert.deepEqual(original.rows, [
    { date: '2026-12-04', kind: 'task', area: 'Family', title: 'First <task>' }
  ])
  assert.equal(original.notes.feeling, 'Calm </textarea><script>')
  app.data.tasks[0].doneAt = ''
  app.setDay('2026-12-06')
  app.data.tasks.push(task('t2', 'Sunday activity', '2026-12-06'))
  const reopened = createReports(app)
  await click(reopened, 'open', { id: original.id })
  assert.match(reopened.render('reports'), /First &lt;task&gt;/)
  assert.doesNotMatch(reopened.render('reports'), /Sunday activity|<script>/)
  note(reopened, 'lesson', 'Take breaks')
  await click(reopened, 'save')
  assert.equal(app.data.reports.length, 1)
  assert.equal(app.data.reports[0].through, '2026-12-05')
  assert.deepEqual(app.data.reports[0].rows, original.rows)
  await click(reopened, 'refresh')
  assert.match(reopened.render('reports'), /Sunday activity/)
  assert.equal(app.data.reports[0].through, '2026-12-05')
  await click(reopened, 'save')
  assert.equal(app.data.reports[0].through, '2026-12-06')
  assert.equal(app.data.reports[0].rows.length, 1)
  assert.equal(app.data.reports[0].rows[0].title, 'Sunday activity')
  assert.equal(app.data.reports[0].notes.lesson, 'Take breaks')
})

test('larger reports include only shorter saved reflections within the covered dates', () => {
  const child = (type, start, through, id) => ({
    ...reportPeriod(type, start, through),
    id,
    notes: { feeling: 'steady', important: '', lesson: '' },
    rows: [],
    savedAt: through + 'T09:00:00Z'
  })
  const archive = [
    child('week', '2026-11-30', '2026-12-06', 'cross-boundary'),
    child('week', '2026-12-07', '2026-12-11', 'partial'),
    child('week', '2026-12-14', '2026-12-20', 'later'),
    child('month', '2026-12-01', '2026-12-11', 'same')
  ]
  const report = reportPeriod('month', '2026-12-08', '2026-12-11')
  assert.deepEqual(
    earlierReflections(archive, report).map((r) => r.id),
    ['partial']
  )
})
test('stale saves keep edited text and leave the visible report unsaved', async () => {
  const app = workspace('2026-12-05')
  app.mutate = async () => false
  const reports = createReports(app)
  note(reports, 'important', 'Keep my draft')
  await click(reports, 'save')
  assert.equal(app.data.reports.length, 0)
  assert.match(reports.render('reports'), /Keep my draft/)
  assert.match(reports.render('reports'), /unsaved/i)
})

test('replaced follow-ups retain their dated reply once beside subsequent live replies', () => {
  const data = empty()
  data.projects.push(project('roof', 'Roof inspection', '2027-01-02'))
  data.activityHistory = [
    { id: 'h1', date: '2026-12-29', kind: 'reply', area: 'Property', title: 'Roofer’s first quote' },
    { id: 'h2', date: '2026-12-01', kind: 'reply', area: 'Property', title: 'Earlier estimate' }
  ]
  const rows = activityRows(data, reportPeriod('week', '2027-01-02', '2027-01-02'))
  assert.deepEqual(rows, [
    { date: '2027-01-02', kind: 'reply', area: 'Property', title: 'Roof inspection' },
    { date: '2026-12-29', kind: 'reply', area: 'Property', title: 'Roofer’s first quote' }
  ])
})
