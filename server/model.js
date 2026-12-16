import { validDate } from '../public/lib/dates.js'
import { estimateKey, overlappingIncome } from '../public/lib/expenses.js'
import { validRoutine } from '../public/lib/routines.js'
export const MAX_TASKS = 30000
export function emptyWorkspace() {
  return {
    schemaVersion: 1,
    profile: {
      name: 'Personal workspace',
      areas: ['Work', 'Family', 'Property', 'Vehicles', 'Unsorted']
    },
    billReminders: [],
    tasks: [],
    projects: [],
    bills: [],
    payments: [],
    expenses: [],
    monthlyEstimates: [],
    monthlyIncome: [],
    snapshots: [],
    reports: [],
    activityHistory: []
  }
}
const text =
  (max = 300, empty = false) =>
  (x) =>
    typeof x === 'string' && x.length <= max && (empty || x.trim().length > 0)
const id = (x) => typeof x === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9:_@.-]{0,159}$/.test(x)
const date = (x) => validDate(x),
  maybe = (fn) => (x) => x === '' || fn(x)
const timestamp = (x) =>
  typeof x === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(x) && Number.isFinite(Date.parse(x))
const month = (x) => typeof x === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(x)
const integer =
  (min, max = Number.MAX_SAFE_INTEGER) =>
  (v) =>
    Number.isSafeInteger(v) && v >= min && v <= max
const one =
  (...values) =>
  (x) =>
    values.includes(x)
function check(ok, message) {
  if (!ok) throw new Error(message)
}
function object(x, fields, prefix) {
  check(x && typeof x === 'object' && !Array.isArray(x), 'Invalid ' + prefix)
  for (const [k, fn] of Object.entries(fields)) check(fn(x[k]), 'Invalid ' + prefix + '.' + k)
}
function array(x, max, label) {
  check(Array.isArray(x) && x.length <= max, 'Invalid ' + label)
}
function unique(rows, key, label) {
  check(new Set(rows.map(key)).size === rows.length, 'Duplicate ' + label)
}
function records(list, fields, label, cap = 30000) {
  array(list, cap, label)
  for (const r of list) object(r, { id, ...fields }, label)
  unique(list, (r) => r.id, label + ' ID')
}
export function validate(w) {
  check(w && w.schemaVersion === 1, 'Unsupported workspace version')
  if (w.profile !== undefined) {
    object(w.profile, { name: text(60), areas: Array.isArray }, 'profile')
    array(w.profile.areas, 60, 'areas')
    check(
      w.profile.areas.every((a) => text(60)(a) && a === a.trim() && a.toLowerCase() !== 'all') &&
        w.profile.areas.includes('Unsorted'),
      'Invalid area names'
    )
    unique(w.profile.areas, (a) => a.toLowerCase(), 'area')
  }
  records(
    w.tasks,
    {
      title: text(500),
      area: text(100),
      context: one('desk', 'town', 'calls'),
      due: maybe(date),
      minutes: integer(0, 100000),
      doneAt: maybe(date),
      remindAt: maybe(timestamp),
      projectId: maybe(id)
    },
    'task',
    MAX_TASKS
  )
  records(
    w.projects,
    {
      title: text(500),
      area: text(100),
      stage: text(200, true),
      nextTaskId: maybe(id),
      waitingOn: text(500, true),
      followUp: maybe(date),
      replyAt: maybe(date)
    },
    'project'
  )
  const tasksById = new Map(w.tasks.map((t) => [t.id, t]))
  for (const task of w.tasks) {
    if (task.repeatWeeks !== undefined || task.maxWeeks !== undefined)
      check(validRoutine(task), 'Invalid routine schedule')
    if (task.routineId !== undefined) {
      const current = tasksById.get(task.routineId)
      check(
        current &&
          current !== task &&
          !current.routineId &&
          task.doneAt &&
          !task.repeatThrough &&
          !task.monthlySourceId,
        'Invalid routine history'
      )
    }
    if (task.pausedThrough !== undefined)
      check(month(task.pausedThrough) && !task.repeatThrough, 'Invalid paused monthly task')
    if (task.repeatThrough !== undefined)
      check(
        month(task.repeatThrough) &&
          date(task.due) &&
          task.repeatThrough >= task.due.slice(0, 7) &&
          !task.monthlySourceId,
        'Invalid monthly task schedule'
      )
    if (task.monthlySourceId !== undefined)
      check(id(task.monthlySourceId), 'Invalid monthly task source')
  }
  records(
    w.bills,
    {
      title: text(500),
      area: text(100),
      cents: integer(1),
      day: integer(1, 31),
      flexible: one(undefined, true, false),
      startMonth: month,
      endMonth: (x) => x === undefined || maybe(month)(x)
    },
    'bill'
  )
  records(w.payments, { billId: id, month, paidAt: date, cents: integer(1) }, 'payment')
  // Older version-one workspaces acquire this collection on their first purchase.
  if (w.expenses !== undefined) {
    records(
      w.expenses,
      {
        title: text(120),
        area: text(100),
        date,
        cents: integer(1, 1_000_000_000),
        note: text(500, true),
        usual: integer(0, 1000),
        high: integer(0, 1000)
      },
      'expense'
    )
    for (const e of w.expenses)
      check(e.usual ? e.high >= e.usual : e.high === 0, 'Invalid monthly expense estimate')
  }
  if (w.monthlyIncome !== undefined) {
    records(
      w.monthlyIncome,
      { title: text(120), cents: integer(1, 1_000_000_000), startMonth: month, endMonth: maybe(month) },
      'monthly income'
    )
    for (const e of w.monthlyIncome)
      check(!e.endMonth || e.endMonth >= e.startMonth, 'Invalid income period')
    check(!overlappingIncome(w.monthlyIncome), 'Overlapping monthly income for the same source')
  }
  if (w.monthlyEstimates !== undefined) {
    records(
      w.monthlyEstimates,
      { title: text(120), area: text(100), startMonth: month, cents: integer(1, 1_000_000_000) },
      'monthly estimate'
    )
    unique(w.monthlyEstimates, estimateKey, 'monthly estimate')
    const linked = w.monthlyEstimates.filter((e) => e.loan !== undefined)
    for (const e of linked)
      object(e.loan, { holdingId: id, rateBps: integer(0, 10000), day: integer(1, 31) }, 'loan')
    unique(linked, (e) => e.loan.holdingId, 'loan link')
  }
  records(w.snapshots, { date, holdings: Array.isArray }, 'snapshot', 10000)
  for (const s of w.snapshots)
    records(
      s.holdings,
      { title: text(500), kind: one('asset', 'liability'), cents: integer(0), valuedAt: date },
      'holding',
      2000
    )
  if (w.monthlyEstimates?.some((e) => e.loan)) {
    const debts = new Set(
      w.snapshots.flatMap((s) => s.holdings.filter((h) => h.kind === 'liability').map((h) => h.id))
    )
    for (const e of w.monthlyEstimates)
      if (e.loan)
        check(debts.has(e.loan.holdingId), 'Unlink the loan estimate before removing its liability.')
  }
  records(
    w.reports,
    {
      type: one('week', 'month', 'year'),
      start: date,
      end: date,
      through: date,
      title: text(500),
      rows: Array.isArray,
      notes: (x) => x && typeof x === 'object',
      savedAt: timestamp
    },
    'report',
    10000
  )
  for (const r of w.reports) {
    check(r.start <= r.through && r.through <= r.end, 'Invalid report dates')
    object(
      r.notes,
      { feeling: text(20000, true), important: text(20000, true), lesson: text(20000, true) },
      'report notes'
    )
    array(r.rows, 100000, 'report rows')
    for (const row of r.rows)
      object(
        row,
        { date, kind: one('task', 'bill', 'reply'), area: text(100), title: text(1000) },
        'activity'
      )
  }
  if (w.activityHistory !== undefined)
    records(
      w.activityHistory,
      { date, kind: one('reply', 'task', 'bill'), title: text(1000), area: text(100) },
      'earlier activity',
      100000
    )
  const bills = new Set(w.bills.map((b) => b.id))
  for (const p of w.payments) check(bills.has(p.billId), 'Unknown bill')
  if (w.billReminders !== undefined) {
    records(w.billReminders, { billId: id, month, remindAt: timestamp }, 'bill reminder')
    unique(w.billReminders, (r) => r.billId + '|' + r.month, 'bill reminder')
    for (const r of w.billReminders) check(bills.has(r.billId), 'Unknown reminder bill')
  }
  unique(w.payments, (p) => p.billId + '|' + p.month, 'bill occurrence')
  unique(w.reports, (r) => r.type + '|' + r.start, 'report period')
  return w
}
