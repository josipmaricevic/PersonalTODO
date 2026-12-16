import { addDays, fmt, validDate } from '../lib/dates.js'
import {
  canUndo,
  completionBounds,
  finishRoutine,
  latestCompletions,
  nextRoutineDue,
  opensOn,
  undoRoutine,
  validRoutine
} from '../lib/routines.js'
import { openOccurrences, recordPayment } from './finance.js'
import { currentSnapshot } from '../lib/loans.js'

const contexts = {
  desk: ['At my desk', 'monitor'],
  town: ['In town', 'map-pin'],
  calls: ['On calls', 'phone']
}
const colors = { Family: '#f6c880', Property: '#b5cc85', Vehicles: '#91c3e9', Land: '#b1cc9b' }
const shortDate = (d) => fmt(d, { day: 'numeric', month: 'short' })
const dateOrder = (a, b) => a.localeCompare(b)
const dueOrder = (a, b) => dateOrder(a.due || '~', b.due || '~') || a.title.localeCompare(b.title)
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`
const closed = (p) => p.stage === 'Completed'
const clean = (v) => String(v ?? '').trim()
function title(value, label = 'task') {
  const text = clean(value)
  if (!text || text.length > 120) throw Error(`Enter a ${label} name of 1–120 characters.`)
  return text
}
function area(value, areas) {
  if (!areas.includes(value)) throw Error('Choose a workspace area.')
  return value
}
function dateField(value, label) {
  const d = clean(value)
  if (d && !validDate(d)) throw Error(`Enter a valid ${label}.`)
  return d
}
function put(list, value) {
  const i = list.findIndex((x) => x.id === value.id)
  if (i === -1) list.unshift(value)
  else list[i] = value
}
function find(list, id, label) {
  const value = list.find((x) => x.id === id)
  if (!value) throw Error(`This ${label} is no longer available.`)
  return value
}

const zagrebClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Zagreb',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23'
})
export function reminderWallTime(instant) {
  if (!instant) return ''
  const parts = Object.fromEntries(
    zagrebClock.formatToParts(new Date(instant)).map((p) => [p.type, p.value])
  )
  return `${parts.year.padStart(4, '0')}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`
}
export function reminderInstant(wall) {
  if (!wall) return ''
  const m = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d)$/.exec(wall)
  if (!m || !validDate(m[1])) throw Error('Enter a valid reminder date and time.')
  const nominal = Date.parse(wall + ':00Z')
  // Discover both offsets around a DST change. At the autumn overlap the earlier occurrence wins.
  const candidates = [-86400000, 86400000]
    .map((delta) => {
      const sample = nominal + delta
      return nominal - (Date.parse(reminderWallTime(sample) + ':00Z') - sample)
    })
    .sort((a, b) => a - b)
  for (const ms of candidates) if (reminderWallTime(ms) === wall) return new Date(ms).toISOString()
  throw Error('This time falls in Zagreb’s daylight-saving clock change. Choose another time.')
}

export function saveTask(draft, values, areas) {
  const previous = draft.tasks.find((x) => x.id === values.id)
  if (previous?.routineId) throw Error('Edit the current routine instead of its history.')
  const minutes = Number(values.minutes ?? 0),
    projectId = clean(values.projectId),
    remindAt = clean(values.remindAt)
  if (!Object.hasOwn(contexts, values.context)) throw Error('Choose an action context.')
  if (!Number.isSafeInteger(minutes) || minutes < 0 || minutes > 10080)
    throw Error('Use a whole-minute estimate between 0 and 10,080.')
  if (
    remindAt &&
    (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(remindAt) || !Number.isFinite(Date.parse(remindAt)))
  )
    throw Error('Enter a valid reminder.')
  const project = projectId ? find(draft.projects, projectId, 'project') : null
  const task = {
    id: values.id,
    title: title(values.title),
    area: area(values.area, areas),
    context: values.context,
    due: dateField(values.due, 'due date'),
    minutes,
    doneAt: previous?.doneAt || '',
    remindAt,
    projectId
  }
  if (values.repeat === 'weeks' || (values.repeat === undefined && previous?.repeatWeeks)) {
    task.repeatWeeks = Number(values.repeatWeeks ?? previous?.repeatWeeks)
    const maximum = values.maxWeeks ?? previous?.maxWeeks
    task.maxWeeks = maximum === '' || maximum === undefined ? task.repeatWeeks : Number(maximum)
    if (!task.due) throw Error('Choose a due date for the first occurrence.')
    if (previous?.monthlySourceId || !validRoutine(task))
      throw Error(
        'Use an open task and 1–104 whole weeks. The maximum cannot be shorter than the interval.'
      )
  }
  if (previous?.monthlySourceId) task.monthlySourceId = previous.monthlySourceId
  else if (values.repeat === 'monthly' || (values.repeat === undefined && previous?.repeatThrough)) {
    if (!task.due) throw Error('Choose a due date for the monthly task.')
    const first = task.due.slice(0, 7)
    const last = previous?.repeatThrough || previous?.pausedThrough || ''
    task.repeatThrough = last > first ? last : first
  } else if (previous?.repeatThrough || previous?.pausedThrough)
    task.pausedThrough = previous.repeatThrough || previous.pausedThrough
  if (previous?.projectId && previous.projectId !== projectId) {
    const old = draft.projects.find((p) => p.id === previous.projectId)
    if (old?.nextTaskId === task.id) old.nextTaskId = ''
  }
  put(draft.tasks, task)
  if (
    project &&
    !task.doneAt &&
    !closed(project) &&
    !draft.tasks.some((t) => t.id === project.nextTaskId && !t.doneAt)
  )
    project.nextTaskId = task.id
  return task
}
export function saveProject(draft, values, areas, newTask, makeId = () => crypto.randomUUID()) {
  const previous = draft.projects.find((p) => p.id === values.id),
    nextTaskId = clean(values.nextTaskId),
    waitingOn = clean(values.waitingOn),
    followUp = dateField(values.followUp, 'follow-up date')
  if (Boolean(waitingOn) !== Boolean(followUp))
    throw Error('Enter both the person you are waiting on and a follow-up date, or leave both blank.')
  if (waitingOn.length > 120) throw Error('Keep the name of the person under 121 characters.')
  const stage = clean(values.stage) || 'Active'
  if (stage.length > 80) throw Error('Keep the project stage under 81 characters.')
  if (nextTaskId && !newTask) {
    const task = find(draft.tasks, nextTaskId, 'next action')
    if (task.projectId && task.projectId !== values.id)
      throw Error('Choose an action from this project or an unassigned task.')
  }
  const sameWait = previous?.waitingOn === waitingOn && previous?.followUp === followUp
  const p = {
    id: values.id,
    title: title(values.title, 'project'),
    area: area(values.area, areas),
    stage,
    nextTaskId,
    waitingOn,
    followUp,
    replyAt: sameWait ? previous.replyAt : ''
  }
  put(draft.projects, p)
  if (newTask) {
    const t = saveTask(draft, { ...newTask, projectId: p.id }, areas)
    p.nextTaskId = t.id
  } else if (nextTaskId) find(draft.tasks, nextTaskId, 'next action').projectId = p.id
  if (previous?.replyAt && !sameWait) {
    ;(draft.activityHistory ??= []).push({
      id: makeId(),
      kind: 'reply',
      date: previous.replyAt,
      title: previous.title,
      area: previous.area
    })
  }
  return p
}
export function setTaskComplete(draft, id, date, makeId = () => crypto.randomUUID()) {
  const task = find(draft.tasks, id, 'task')
  const day = dateField(date, 'completion date')
  if (task.routineId) {
    if (day) throw Error('This occurrence is already complete.')
    return undoRoutine(draft.tasks, task)
  }
  if (task.repeatWeeks) {
    if (day) finishRoutine(draft.tasks, task, day, { today: day, makeId })
    return
  }
  task.doneAt = day
}
export function setReply(draft, id, date) {
  const p = find(draft.projects, id, 'project')
  if (!p.waitingOn) throw Error('Set a follow-up first.')
  p.replyAt = dateField(date, 'reply date')
}
export function setProjectComplete(draft, id, done) {
  const p = find(draft.projects, id, 'project')
  p.stage = done ? 'Completed' : 'Active'
}

export function setBillReminder(draft, billId, month, instant, makeId = () => crypto.randomUUID()) {
  const bill = find(draft.bills, billId, 'bill')
  if (!validDate(month + '-01') || month < bill.startMonth || (bill.endMonth && month > bill.endMonth))
    throw Error('This occurrence is outside the bill schedule.')
  if (draft.payments.some((p) => p.billId === billId && p.month === month))
    throw Error('This occurrence is already paid.')
  if (
    instant &&
    (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(instant) ||
      !validDate(instant.slice(0, 10)) ||
      !Number.isFinite(Date.parse(instant)))
  )
    throw Error('Enter a valid reminder date and time.')
  const reminders = (draft.billReminders ??= []),
    index = reminders.findIndex((r) => r.billId === billId && r.month === month)
  if (!instant) {
    if (index >= 0) reminders.splice(index, 1)
    return
  }
  if (index >= 0) reminders[index].remindAt = instant
  else reminders.push({ id: makeId(), billId, month, remindAt: instant })
}

export function deskModel(data, today, selectedArea = 'All', context = 'desk') {
  const alarms = new Map((data.billReminders || []).map((r) => [r.billId + '|' + r.month, r.remindAt]))
  const end = addDays(today, 6),
    upcomingBills = openOccurrences(data, end).map((b) => ({
      ...b,
      remindAt: alarms.get(b.billId + '|' + b.month) || ''
    }))
  const bills = upcomingBills.filter((b) => b.month <= today.slice(0, 7)).sort(dueOrder)
  const waiting = data.projects
    .filter((p) => !closed(p) && p.waitingOn && !p.replyAt)
    .sort((a, b) => dateOrder(a.followUp || '~', b.followUp || '~') || a.title.localeCompare(b.title))
  const openTasks = data.tasks.filter((t) => !t.doneAt)
  const events = [
    ...openTasks.filter((t) => t.due).map((t) => ({ ...t, kind: 'task' })),
    ...upcomingBills.map((b) => ({ ...b, kind: 'bill' })),
    ...waiting.filter((p) => p.followUp).map((p) => ({ ...p, kind: 'reply', due: p.followUp }))
  ].sort(dueOrder)
  const week = events.map((e) => {
    const opens = e.kind === 'bill' && e.flexible ? addDays(e.due, -1) : opensOn(e)
    return opens >= today && opens < e.due ? { ...e, due: opens, deadline: e.due } : e
  })
  return {
    attention: events.filter((e) => !(e.kind === 'bill' && e.flexible) && opensOn(e) <= today),
    flexibleBills: upcomingBills
      .filter((b) => b.flexible && addDays(b.due, -1) <= today)
      .map((b) => ({ ...b, kind: 'bill' })),
    week: week.filter((e) => e.due >= today && e.due <= end).sort(dueOrder),
    routines: openTasks
      .filter((t) => t.repeatWeeks && opensOn(t) > today)
      .sort((a, b) => dateOrder(opensOn(a), opensOn(b)) || dueOrder(a, b)),
    latest: latestCompletions(data.tasks),
    waiting,
    bills,
    queue: openTasks
      .filter(
        (t) =>
          !t.repeatWeeks &&
          (!t.due || t.due > today) &&
          (selectedArea === 'All' || t.area === selectedArea) &&
          t.context === context
      )
      .sort(dueOrder),
    completed: data.tasks
      .filter((t) => t.doneAt)
      .sort((a, b) => dateOrder(b.doneAt, a.doneAt) || a.title.localeCompare(b.title))
  }
}

export function createWork(app) {
  const { esc, icon } = app
  let context = 'desk',
    selectedDay = '',
    fullWeek = false,
    showCompleted = false,
    showClosed = false,
    reveal = false,
    captureDraft = null,
    edit = null,
    billDraft = null,
    dateDraft = null,
    busy = false
  const model = () => deskModel(app.data, app.today(), app.area || 'All', context)
  const empty = (msg) => `<p class="sd-empty">${esc(msg)}</p>`
  const attrs = (name, id = '') => `data-do="work-${name}"${id ? ` data-id="${esc(id)}"` : ''}`
  const button = (name, label, id = '', cls = 'sd-rowact') =>
    `<button type="button" class="${cls}" ${attrs(name, id)}>${esc(label)}</button>`
  const options = (pairs, selected) =>
    pairs
      .map(
        ([value, label]) =>
          `<option value="${esc(value)}"${value === selected ? ' selected' : ''}>${esc(label)}</option>`
      )
      .join('')
  const areaOpts = (value, all = false) =>
    options(
      (all ? ['All', ...app.areas] : app.areas).map((a) => [a, a === 'All' ? 'All areas' : a]),
      value
    )
  const ctxOpts = (value) =>
    options(
      Object.entries(contexts).map(([v, [s]]) => [v, s]),
      value
    )
  const tag = (a) =>
    `<span class="sd-tag"><i class="sd-areadot" style="--dot:${colors[a] || '#b9c9d1'}" aria-hidden="true"></i>${esc(a)}</span>`
  const input = (key, label, type, value, extra = '') =>
    `<label class="sd-field">${label}<input data-do="work-field" type="${type}" name="${key}" value="${esc(value ?? '')}" ${extra}></label>`
  const select = (key, label, opts) =>
    `<label class="sd-field">${label}<select data-do="work-field" name="${key}">${opts}</select></label>`
  const inputTask = (t = {}) => ({
    title: t.title || '',
    area: t.area || (app.area && app.area !== 'All' ? app.area : 'Unsorted'),
    context: t.context || context,
    due: t.due || '',
    repeat: t.repeatWeeks ? 'weeks' : t.repeatThrough ? 'monthly' : '',
    repeatWeeks: t.repeatWeeks || '1',
    maxWeeks: t.maxWeeks && t.maxWeeks !== t.repeatWeeks ? t.maxWeeks : '',
    minutes: t.minutes || '',
    reminder: reminderWallTime(t.remindAt),
    projectId: t.projectId || ''
  })
  const inputProject = (p = {}) => ({
    title: p.title || '',
    area: p.area || (app.area && app.area !== 'All' ? app.area : 'Unsorted'),
    stage: p.stage || 'Active',
    nextTaskId: p.nextTaskId || '',
    nextTitle: '',
    nextDue: '',
    nextContext: context,
    waitingOn: p.waitingOn || '',
    followUp: p.followUp || ''
  })
  const getProject = (id) => app.data.projects.find((p) => p.id === id)
  const getTask = (id) => app.data.tasks.find((t) => t.id === id)
  function capture() {
    return taskForm('capture', captureDraft || inputTask())
  }
  function taskForm(mode, v) {
    const capture = mode === 'capture'
    const sourceId = !capture && getTask(edit?.id)?.monthlySourceId
    const repeatControl = sourceId
      ? button('edit-task', 'Edit monthly schedule', sourceId, 'sd-inline')
      : select(
          'repeat',
          'Repeat',
          options(
            [
              ['', 'Does not repeat'],
              ['monthly', 'Monthly on the due day'],
              ...(!capture && getTask(edit?.id)?.doneAt ? [] : [['weeks', 'Weeks after completion']])
            ],
            v.repeat
          )
        )
    const interval = 'min="1" max="104" step="1" inputmode="numeric"'
    const routine = !sourceId
      ? `<fieldset class="work-routine-fields" ${v.repeat === 'weeks' ? '' : 'hidden disabled'}>
      <legend>Routine</legend>
      <div class="work-fields two">${input('repeatWeeks', 'Every (weeks)', 'number', v.repeatWeeks, interval + ' required')}${input('maxWeeks', 'Maximum (weeks)', 'number', v.maxWeeks, interval + ' placeholder="Optional"')}</div>
      <p class="sf-footnote">The due date is the deadline. For a 4–6 week routine, enter 4 and 6. It appears two weeks before the deadline. Marking it done starts the next cycle.</p>
    </fieldset>`
      : ''
    const projects = app.data.projects
      .filter((p) => !closed(p) || p.id === v.projectId)
      .map((p) => [p.id, p.title])
    return `<form class="work-form" data-work-form="${mode}"><div class="sd-sectionhead"><h2>${capture ? 'Capture a task' : 'Edit task'}</h2><button type="button" class="sd-iconbtn" ${capture ? 'data-global="capture"' : attrs('cancel')} aria-label="${capture ? 'Close capture' : 'Close task editor'}">${icon('x')}</button></div>
      ${input('title', 'What needs doing?', 'text', v.title, `id="${capture ? 'sd-new' : 'work-title'}" maxlength="120" required autocomplete="off" placeholder="e.g. Book the inspection before the trip"`)}
      <div class="work-fields work-task-fields">${select('area', 'Area', areaOpts(v.area))}${select('context', 'Context', ctxOpts(v.context))}${input('due', 'Due date', 'date', v.due)}${repeatControl}</div>${routine}
      <details class="work-options" ${!capture || v.more ? 'open' : ''}><summary>Estimate, reminder and project</summary><div class="work-fields">${input('minutes', 'Estimate (minutes)', 'number', v.minutes, 'min="0" max="10080" step="1" placeholder="Optional"')}${input('reminder', 'Remind me (Zagreb time)', 'datetime-local', v.reminder)}${select('projectId', 'Project', options([['', 'No project'], ...projects], v.projectId))}</div><p class="sf-footnote">Reminders appear while Dretva is open.</p></details>
      <p class="sd-err" data-work-error role="alert"></p><div class="work-actions"><button class="sd-primary" type="submit" ${attrs('save-task')}>${capture ? 'Add task' : 'Save task'}</button>${capture ? '' : button('cancel', 'Cancel', '', 'sd-inline')}</div></form>`
  }
  function projectForm(v) {
    const current = edit?.id || ''
    const available = app.data.tasks
      .filter((t) => (!t.projectId || t.projectId === current) && (!t.doneAt || t.id === v.nextTaskId))
      .map((t) => [t.id, (t.doneAt ? 'Completed · ' : '') + t.title])
    return `<form class="work-form" data-work-form="project"><div class="sd-sectionhead"><h2>${current ? 'Edit project' : 'New project'}</h2><button type="button" class="sd-iconbtn" ${attrs('cancel')} aria-label="Close project editor">${icon('x')}</button></div>
      ${input('title', 'Project name', 'text', v.title, 'id="work-title" maxlength="120" required autocomplete="off" placeholder="e.g. Build a garden workshop"')}
      <div class="work-fields two">${select('area', 'Area', areaOpts(v.area))}${input('stage', 'Current stage', 'text', v.stage, 'maxlength="80" placeholder="e.g. Gathering quotes"')}</div>
      <fieldset><legend>Next action</legend>${select('nextTaskId', 'Choose a task', options([['', 'No next action'], ['__new__', 'Create a new task…'], ...available], v.nextTaskId))}
        <div class="work-next-fields" ${v.nextTaskId === '__new__' ? '' : 'hidden'}>${input('nextTitle', 'New task', 'text', v.nextTitle, 'maxlength="120" placeholder="One concrete step"')}<div class="work-fields two">${select('nextContext', 'Context', ctxOpts(v.nextContext))}${input('nextDue', 'Due date', 'date', v.nextDue)}</div></div></fieldset>
      <fieldset><legend>Expected reply</legend><div class="work-fields two">${input('waitingOn', 'Waiting on', 'text', v.waitingOn, 'maxlength="120" placeholder="Person or organization"')}${input('followUp', 'Follow up on', 'date', v.followUp)}</div></fieldset>
      <p class="sd-err" data-work-error role="alert"></p><div class="work-actions"><button type="submit" class="sd-primary" ${attrs('save-project')}>${current ? 'Save project' : 'Create project'}</button>${button('cancel', 'Cancel', '', 'sd-inline')}</div></form>`
  }
  function editor() {
    return edit
      ? `<section class="sd-capture work-editor" aria-label="${edit.kind === 'task' ? 'Task' : 'Project'} editor">${edit.kind === 'task' ? taskForm('task', edit.values) : projectForm(edit.values)}</section>`
      : ''
  }
  const editTaskTitle = (t) =>
    `<button type="button" class="sd-row-title work-title" ${attrs('edit-task', t.id)} aria-label="Edit ${esc(t.title)}">${esc(t.title)}</button>`
  const reminderText = (t) => {
    let repeat = t.repeatThrough || t.monthlySourceId ? ' · Monthly' : ''
    if (t.repeatWeeks) {
      repeat =
        t.maxWeeks !== t.repeatWeeks
          ? ` · Every ${t.repeatWeeks}–${t.maxWeeks} weeks`
          : t.repeatWeeks === 1
            ? ' · Weekly'
            : ` · Every ${t.repeatWeeks} weeks`
    }
    if (!t.remindAt) return repeat
    const wall = reminderWallTime(t.remindAt)
    return repeat + ` · Reminder ${esc(shortDate(wall.slice(0, 10)))} ${esc(wall.slice(11))}`
  }
  const displayDate = (d) =>
    d.slice(0, 4) === app.today().slice(0, 4)
      ? shortDate(d)
      : fmt(d, { day: 'numeric', month: 'short', year: 'numeric' })
  const billAttrs = (action, b) => `${attrs('bill-' + action, b.billId)} data-month="${esc(b.month)}"`
  const billOpen = (b) => billDraft?.billId === b.billId && billDraft?.month === b.month
  function billToggle(b) {
    const wall = reminderWallTime(b.remindAt),
      time = wall ? `${displayDate(wall.slice(0, 10))} ${wall.slice(11)}` : ''
    return `<button type="button" class="sd-inline-reminder" ${billAttrs('toggle', b)} aria-expanded="${billOpen(b)}" aria-label="${esc((time ? 'Edit reminder for ' : 'Remind me about ') + b.title + ' due ' + displayDate(b.due))}">${time ? 'Reminder ' + esc(time) : 'Remind me'}</button>`
  }
  function billForm(b) {
    return `<form class="sd-review work-bill-reminder" data-work-form="bill-reminder" aria-label="${esc('Reminder for ' + b.title + ' due ' + displayDate(b.due))}">
    ${input('billTime', 'Remind me (Zagreb time)', 'datetime-local', billDraft.wall, 'required id="work-bill-time"')}
    <div class="work-actions"><button type="submit" class="sd-rowact" ${billAttrs('save', b)}>Save reminder</button><button type="button" class="sd-rowact" ${billAttrs('snooze', b)}>${b.remindAt ? 'Snooze 1 hour' : 'In 1 hour'}</button>${b.remindAt ? `<button type="button" class="sd-inline" ${billAttrs('clear', b)}>Clear reminder</button>` : ''}<button type="button" class="sd-inline" ${billAttrs('toggle', b)}>Cancel</button></div>
    <small>Only this bill occurrence. Due ${esc(displayDate(b.due))}.</small><p class="sd-err" data-work-error role="alert"></p></form>`
  }
  function routineDates(t) {
    return t.repeatWeeks === t.maxWeeks
      ? 'Due ' + shortDate(t.due)
      : shortDate(opensOn(t)) + ' – ' + shortDate(t.due)
  }
  function dateToggle(t, last) {
    const recordId = t.routineId ? t.id : last?.doneAt === app.today() ? last.id : ''
    const label = recordId ? 'Change date' : 'Done on…'
    return `<button type="button" class="sd-inline-reminder" ${attrs('routine-date', t.id)} data-record="${esc(recordId)}" aria-expanded="${dateDraft?.id === t.id}" aria-label="${esc(label + ' · ' + t.title)}">${label}</button>`
  }
  function previewDate() {
    const { task, day, min } = dateDraft
    if (!validDate(day) || day < min || day > app.today()) return ''
    const next = { ...task, due: nextRoutineDue(task, day) }
    const start = opensOn(next)
    return start === next.due
      ? 'Next due ' + displayDate(next.due)
      : 'Next window · ' + displayDate(start) + ' – ' + displayDate(next.due)
  }
  function dateEditor(t) {
    if (dateDraft?.id !== t.id) return ''
    const { day, min, task, recordId } = dateDraft
    return `<form class="sd-review work-completion" data-work-form="routine-date" aria-label="Completion date for ${esc(task.title)}">
      ${input('completedOn', 'Completed on', 'date', day, `id="work-completed-on" required max="${app.today()}" ${min ? 'min="' + min + '"' : ''}`)}
      <div class="work-actions">
        <button type="submit" class="sd-rowact" ${attrs('save-date', t.id)}>Save date</button>
        ${button('cancel-date', 'Cancel', t.id, 'sd-inline')}
      </div>
      <output for="work-completed-on">${esc(previewDate())}</output>
      ${recordId && task.remindAt ? '<small>The timed reminder will stay at its current date and time.</small>' : ''}
    </form>`
  }
  function toggleDate(el) {
    const { id, record } = el.dataset
    if (dateDraft?.id === id || el.dataset.do === 'work-cancel-date') {
      dateDraft = null
      refresh()
      refocus('routine-date', id)
      return
    }
    const row = getTask(id)
    const task = row.routineId ? getTask(row.routineId) : row
    const { min, record: prior } = completionBounds(app.data.tasks, task, record)
    const yesterday = addDays(app.today(), -1)
    dateDraft = {
      id,
      task,
      recordId: record,
      min,
      day: prior?.doneAt || (yesterday < min ? app.today() : yesterday)
    }
    refresh('#work-completed-on')
  }
  async function saveCompletion(form) {
    if (!dateDraft || !form.reportValidity()) return
    const { task, recordId } = dateDraft
    const day = form.elements.completedOn.value
    let message
    const saved = await app.mutate((draft) => {
      const current = find(draft.tasks, task.id, 'routine')
      finishRoutine(draft.tasks, current, day, { today: app.today(), makeId: app.id, recordId })
      message = 'Completed ' + displayDate(day) + '. Next · ' + routineDates(current)
    })
    if (saved) {
      refocus('edit-task', task.id)
      app.notice(message)
    }
  }
  function routines(d) {
    if (!d.routines.length) return ''
    return `<section class="sd-panel work-routines" aria-label="Upcoming routines">
      <div class="sd-sectionhead"><h2>Upcoming routines</h2><span class="sd-aside-note">Next dates</span></div>
      ${d.routines
        .map((t) => {
          const last = d.latest.get(t.id)
          return `<div class="sd-task">
          <button type="button" class="sd-check" ${attrs('done', t.id)} aria-label="Complete ${esc(t.title)}" ${last?.doneAt === app.today() || dateDraft?.task.id === t.id ? 'disabled' : ''}></button>
          <div>${editTaskTitle(t)}<span class="sd-sub">${tag(t.area)}${reminderText(t)}${last ? ' · Last done ' + esc(shortDate(last.doneAt)) : ''} ${dateToggle(t, last)}</span></div>
          <span class="work-next-date">${esc(routineDates(t))}</span>
        </div>${dateEditor(t)}`
        })
        .join('')}
    </section>`
  }
  function attention(d) {
    return `<section class="sd-panel sd-attention" aria-label="Needs attention"><div class="sd-sectionhead"><h2>${icon('bell-ring')}Needs attention</h2><span class="sd-aside-note">Across all areas</span></div>${
      [...d.attention, ...d.flexibleBills]
        .map((item) => {
          const bill = item.kind === 'bill',
            flexible = bill && item.flexible,
            late = !flexible && item.due < app.today(),
            ready = flexible || item.due > app.today(),
            reply = item.kind === 'reply',
            last = item.repeatWeeks && d.latest.get(item.id)
          const sub = [
            item.area,
            bill
              ? app.eur(item.cents / 100)
              : reply
                ? 'Waiting on ' + item.waitingOn
                : last
                  ? 'Last done ' + shortDate(last.doneAt)
                  : contexts[item.context][0],
            bill
              ? displayDate(item.due)
              : ready
                ? 'By ' + shortDate(item.due)
                : item.repeatWeeks
                  ? 'Due ' + shortDate(item.due)
                  : shortDate(item.due)
          ]
            .map(esc)
            .join(' · ')
          const act = bill
            ? `<button type="button" class="sd-rowact" ${attrs('pay', item.billId)} data-month="${esc(item.month)}">Record paid</button>`
            : reply
              ? button('reply', 'Record reply', item.id)
              : dateDraft?.task.id === item.id
                ? ''
                : button('done', 'Done', item.id)
          return `<div class="sd-urgent-row"><span class="sd-flag${late ? ' late' : ready ? ' work-ready' : ''}">${flexible ? 'Flexible' : late ? 'Overdue' : ready ? 'Ready' : 'Due today'}</span><div class="sd-contents">${item.kind === 'task' ? editTaskTitle(item) : `<strong class="sd-row-title">${esc(item.title)}</strong>`}<span class="sd-sub">${sub}${bill ? ' ' + billToggle(item) : item.kind === 'task' ? reminderText(item) : ''}${item.repeatWeeks ? ' ' + dateToggle(item, last) : ''}</span></div>${act}</div>${bill && billOpen(item) ? billForm(item) : item.repeatWeeks ? dateEditor(item) : ''}`
        })
        .join('') || empty('Nothing overdue or due today. Your next actions are below.')
    }</section>`
  }
  function taskRow(t) {
    const p = getProject(t.projectId)
    return `<div class="sd-task"><button type="button" class="sd-check" ${attrs('done', t.id)} aria-label="Complete ${esc(t.title)}"></button><div>${editTaskTitle(t)}<span class="sd-sub">${tag(t.area)}${p ? ' · ' + esc(p.title) : ''}${t.due ? ' · Due ' + esc(shortDate(t.due)) : ''}${reminderText(t)}</span></div><span class="sd-effort">${t.minutes ? esc(t.minutes) + ' min' : '—'}</span></div>`
  }
  function historyRows(d) {
    const active = new Map(app.data.tasks.filter((t) => t.repeatWeeks).map((t) => [t.id, t]))
    return d.completed
      .map((t) => {
        const latest = d.latest.get(t.routineId) === t && active.has(t.routineId)
        const undo = !t.routineId || (latest && canUndo(active.get(t.routineId), t))
        return `<div class="sd-history"><div>${t.routineId ? esc(t.title) : editTaskTitle(t)}<span class="sd-sub">${tag(t.area)} · Completed ${esc(shortDate(t.doneAt))}${latest ? ' ' + dateToggle(t) : ''}</span></div>${undo ? button('reopen', 'Reopen', t.id, 'sd-inline') : ''}</div>${latest ? dateEditor(t) : ''}`
      })
      .join('')
  }
  function queue(d) {
    const sum = d.queue.reduce((n, t) => n + t.minutes, 0)
    return `<section class="sd-queue"><div class="sd-queuehead"><div class="sd-queuetop"><h2>Action queue</h2><span>${d.queue.length} open${sum ? ' / ' + sum + ' min' : ''}</span></div><div class="sd-contexts" role="group" aria-label="Choose an action context">${Object.entries(
      contexts
    )
      .map(
        ([c, [name, ic]]) =>
          `<button type="button" ${attrs('context', c)} aria-pressed="${c === context}">${icon(ic)}${name}</button>`
      )
      .join('')}</div></div>
    <div class="sd-queuebody">${d.queue.map(taskRow).join('') || empty('No open tasks in this queue. Switch context or capture a task.')}
    <div class="sd-queuefoot"><span class="sd-widearea">${esc(app.area === 'All' ? 'All areas' : app.area)}</span><label class="sd-mobilearea">Area <select aria-label="Filter next actions by area" class="sd-pick" data-do="work-area">${areaOpts(app.area, true)}</select></label>
    <button class="sd-inline" type="button" ${attrs('history')} aria-expanded="${showCompleted}">Completed (${d.completed.length})</button></div>${showCompleted ? `<div class="sd-completed">${historyRows(d) || empty('Completed tasks will appear here.')}</div>` : ''}</div></section>`
  }
  function week(d) {
    const start = app.today(),
      end = addDays(start, 6),
      dates = Array.from({ length: 7 }, (_, i) => addDays(start, i))
    if (!dates.includes(selectedDay)) selectedDay = ''
    const chosen = selectedDay
      ? d.week.filter((e) => e.due === selectedDay)
      : d.week.filter((e) => e.due > start)
    const rows = fullWeek || selectedDay ? chosen : chosen.slice(0, 3)
    return `<section class="sd-sideblock"><div class="sd-sidehead"><h2>Week ahead</h2><span>${esc(shortDate(start))}–${esc(shortDate(end))}</span></div><div class="sd-week" role="group" aria-label="Show a day’s agenda">${dates
      .map((day, i) => {
        const n = d.week.filter((e) => e.due === day).length
        return `<button type="button" ${attrs('day', day)} ${i === 0 ? 'aria-current="date"' : ''} aria-label="${esc(fmt(day, { weekday: 'long', day: 'numeric', month: 'long' }))}, ${n} scheduled" aria-pressed="${day === selectedDay}"><span class="sd-weekday">${esc(fmt(day, { weekday: 'short' }))}</span>${esc(day.slice(8))}<span class="sd-pips" aria-hidden="true">${'<i></i>'.repeat(Math.min(n, 3))}</span></button>`
      })
      .join(
        ''
      )}</div><div class="sd-weeklist">${rows.map((e) => `<div class="sd-weekrow"><time datetime="${esc(e.due)}">${esc(fmt(e.due, { weekday: 'short' }))} ${esc(e.due.slice(8))}</time><span>${esc(e.title)}${e.deadline ? ' · By ' + esc(shortDate(e.deadline)) : ''}${e.kind === 'bill' ? ' · ' + esc(app.eur(e.cents / 100)) : e.kind === 'reply' ? ' · Follow up' : ''}</span></div>`).join('') || empty(selectedDay ? 'Nothing scheduled for this day.' : 'Nothing scheduled for the rest of the week.')}</div>${selectedDay || chosen.length > 3 ? button('week-all', selectedDay ? 'Show upcoming week' : fullWeek ? 'Show fewer' : `Show all ${chosen.length} upcoming`, '', 'sd-link') : ''}</section>`
  }
  function waiting(d) {
    return `<section class="sd-sideblock"><div class="sd-sidehead"><h2>Waiting on</h2><span>${d.waiting.length} OPEN</span></div>${d.waiting.map((p) => `<div class="sd-follow"><button class="sd-followbtn" type="button" ${attrs('open-project', p.id)}><strong>${esc(p.waitingOn)}</strong><time datetime="${esc(p.followUp)}">${p.followUp ? esc(shortDate(p.followUp)) : 'Undated'}</time></button><p>${esc(p.title)}</p></div>`).join('') || empty('No outstanding replies.')}</section>`
  }
  function money(d) {
    const latest = currentSnapshot(app.data, app.today())
    const total = d.bills.reduce((n, b) => n + b.cents, 0),
      month = fmt(app.today(), { month: 'long' }),
      balance = latest
        ? latest.holdings.reduce((n, h) => n + (h.kind === 'liability' ? -1 : 1) * h.cents, 0)
        : null
    return `<section class="sd-sideblock"><div class="sd-sidehead"><h2>Money</h2><button type="button" class="sd-link" data-nav="bills">Open bills ${icon('arrow-up-right')}</button></div>
      <div class="sd-finrow"><span>Unpaid through ${esc(month)}</span><strong>${esc(app.eur(total / 100))}</strong></div><div class="sd-finrow"><span>Earliest unpaid</span><strong>${d.bills[0] ? esc(shortDate(d.bills[0].due)) : 'None this month'}</strong></div>
      <div class="sd-finrow"><span>Net worth${latest?.projected ? ' (est.)' : ''}${latest ? ' · ' + esc(shortDate(latest.date)) : ''}</span>${latest ? `<button type="button" class="sd-link" ${attrs('reveal')} aria-pressed="${reveal}" aria-label="${reveal ? 'Hide' : 'Reveal'} net worth">${reveal ? esc(app.eur(balance / 100)) + ' · Hide' : 'Reveal balance'}</button>` : '<button type="button" class="sd-link" data-nav="worth">Add a snapshot</button>'}</div></section>`
  }
  function projects() {
    const active = app.data.projects.filter((p) => !closed(p)),
      archived = app.data.projects.filter(closed),
      replies = active
        .filter((p) => p.waitingOn)
        .sort(
          (a, b) =>
            Number(Boolean(a.replyAt)) - Number(Boolean(b.replyAt)) || dateOrder(a.followUp, b.followUp)
        )
    const projectRow = (p) => {
      const t = getTask(p.nextTaskId)
      const remaining = app.data.tasks.filter(
        (item) => item.projectId === p.id && !item.doneAt && item.id !== p.nextTaskId
      )
      return `<article class="sd-detailunit" id="work-p-${esc(p.id)}" tabindex="-1"><div class="work-unit-head"><h3>${esc(p.title)}</h3>${button('edit-project', 'Edit', p.id, 'sd-inline')}</div><div class="sd-sub">${tag(p.area)} · ${esc(p.stage || 'Active')}</div>
        <p>${t ? `${t.doneAt ? 'Completed' : 'Next move'} · ${editTaskTitle(t)}${t.due ? ` <small class="work-muted">(${esc(shortDate(t.due))})</small>` : ''}` : 'No next action set.'}</p>
        ${remaining.length ? `<details class="work-linked"><summary>${plural(remaining.length, 'other open task')}</summary>${remaining.map((a) => `<div>${editTaskTitle(a)}</div>`).join('')}</details>` : ''}
        <div class="work-actions">${closed(p) ? button('reopen-project', 'Reopen project', p.id) : `${t ? button(t.doneAt ? 'reopen' : 'done', t.doneAt ? 'Reopen action' : 'Mark action done', t.id) : button('edit-project', 'Set next action', p.id)}${button('finish-project', 'Complete project', p.id, 'sd-inline')}`}</div></article>`
    }
    return `<div class="sd-detailgrid"><section class="sd-panel sd-detailpanel"><div class="work-project-head"><h2>Active projects</h2>${button('new-project', 'New project', '', 'sd-rowact')}</div>${active.map(projectRow).join('') || empty('Create a project to give a longer commitment a next action and follow-up date.')}
      ${archived.length ? `<div class="sd-queuefoot"><button type="button" class="sd-inline" ${attrs('closed-projects')} aria-expanded="${showClosed}">Completed projects (${archived.length})</button></div>${showClosed ? archived.map(projectRow).join('') : ''}` : ''}</section>
      <section class="sd-panel sd-detailpanel"><h2>Expected replies</h2>${replies.map((p) => `<article class="sd-detailunit"><h3>${esc(p.waitingOn)}</h3><span class="sd-sub">${esc(p.title)}</span><p>${p.replyAt ? 'Reply received ' + esc(shortDate(p.replyAt)) : p.followUp ? 'Follow up ' + esc(shortDate(p.followUp)) : 'Follow-up date not set'}</p>${button(p.replyAt ? 'restore-reply' : 'reply', p.replyAt ? 'Reopen follow-up' : 'Record reply', p.id)}</article>`).join('') || empty('Add a person and follow-up date to a project to track an expected reply.')}</section></div>`
  }
  function intro(view) {
    if (view === 'projects') return 'Next actions and dated follow-ups across your active projects.'
    if (view !== 'desk') return ''
    const d = model(),
      day = app.today(),
      overdue = d.attention.filter((e) => e.due < day).length,
      ready = d.attention.filter((e) => e.due > day).length,
      due = d.attention.length - overdue - ready
    return `${overdue ? `<strong>${overdue} overdue</strong>` : 'Nothing overdue'} · ${due ? `<strong>${due} due today</strong>` : 'Nothing due today'}${ready ? ' · <strong>' + ready + ' ready</strong>' : ''} · ${plural(d.week.filter((e) => e.kind === 'reply').length, 'follow-up')} this week`
  }
  function brief(view) {
    if (!['desk', 'projects'].includes(view)) return ''
    const d = model(),
      first = d.attention[0],
      queue = d.queue[0],
      reply = d.waiting[0],
      lines = []
    if (view === 'desk') {
      lines.push(
        first
          ? [
              'First commitment',
              `${first.title} · ${first.due < app.today() ? 'Overdue since ' + shortDate(first.due) : first.due > app.today() ? 'Ready now, due by ' + shortDate(first.due) : 'Due today'}.`
            ]
          : ['Today', 'Nothing overdue or due today.']
      )
      if (queue)
        lines.push([
          'Next in your queue',
          `${queue.title}${queue.minutes ? ' · ' + queue.minutes + ' min' : ''}.`
        ])
      const bill = d.bills[0]
      if (bill)
        lines.push([
          'Earliest unpaid bill',
          `${bill.title} · ${app.eur(bill.cents / 100)} due ${shortDate(bill.due)}.`
        ])
    } else {
      const active = app.data.projects.filter((p) => !closed(p)),
        without = active.filter((p) => !p.nextTaskId || getTask(p.nextTaskId)?.doneAt).length
      lines.push([
        'Projects',
        `${plural(active.length, 'active project')}. ${without ? plural(without, 'project') + ' need' + (without === 1 ? 's' : '') + ' a next action.' : 'Every active project has a next action.'}`
      ])
    }
    if (reply)
      lines.push([
        'Follow-up',
        `${reply.waitingOn} · ${reply.title}${reply.followUp ? ' on ' + shortDate(reply.followUp) : ''}.`
      ])
    else if (view === 'projects') lines.push(['Expected replies', 'No outstanding replies.'])
    return lines
      .map(([label, body]) => `<div><strong>${esc(label)}</strong><span>${esc(body)}</span></div>`)
      .join('')
  }
  function render(view) {
    if (!['desk', 'projects'].includes(view)) return ''
    // A save, refresh or revision conflict replaces the task objects. Never
    // submit a date opened against an earlier version of this routine.
    if (dateDraft && getTask(dateDraft.task.id) !== dateDraft.task) dateDraft = null
    const editHtml = edit?.view === view ? editor() : ''
    if (view === 'projects') return editHtml + projects()
    const d = model()
    return `${editHtml}<div class="sd-grid"><div class="sd-center">${attention(d)}${queue(d)}${routines(d)}</div><aside class="sd-side" aria-label="Week, projects and money">${week(d)}${waiting(d)}${money(d)}</aside></div>`
  }
  function readForm(form) {
    return { ...Object.fromEntries(new FormData(form)), more: !!form.querySelector('details')?.open }
  }
  function stash(target) {
    const form = target.closest?.('[data-work-form]')
    if (!form) return false
    const values = readForm(form)
    if (form.dataset.workForm === 'capture') captureDraft = values
    else if (form.dataset.workForm === 'routine-date') {
      if (dateDraft) {
        dateDraft.day = values.completedOn
        form.querySelector('output').textContent = previewDate()
      }
    } else if (form.dataset.workForm === 'bill-reminder') {
      if (billDraft) billDraft.wall = values.billTime
    } else if (edit) edit.values = values
    const errorEl = form.querySelector('[data-work-error]')
    if (errorEl) errorEl.textContent = ''
    return true
  }
  function change(target) {
    if (target.dataset.do === 'work-area') {
      app.setArea(target.value)
      return true
    }
    const handled = stash(target)
    if (handled && target.name === 'repeat') {
      const box = target.form.querySelector('.work-routine-fields')
      box.disabled = box.hidden = target.value !== 'weeks'
    }
    if (handled && target.name === 'nextTaskId') {
      const box = target.form.querySelector('.work-next-fields')
      box.hidden = target.value !== '__new__'
      if (!box.hidden) box.querySelector('input')?.focus()
    }
    return handled
  }
  function focus(selector) {
    globalThis.document?.querySelector(selector)?.focus()
  }
  const refresh = (selector) => {
    app.render()
    if (selector) focus(selector)
  }
  const refocus = (action, id = '') => {
    if (typeof CSS !== 'undefined')
      focus(`[data-do="work-${action}"]${id ? `[data-id="${CSS.escape(id)}"]` : ''}`)
  }
  function cancel() {
    const old = edit
    edit = null
    refresh()
    if (old) refocus(old.kind === 'task' ? 'edit-task' : old.id ? 'edit-project' : 'new-project', old.id)
  }
  function editRecord(kind, id) {
    const record = id ? (kind === 'task' ? getTask(id) : getProject(id)) : null
    if (id && !record) {
      app.notice('This item is no longer available.')
      return
    }
    edit = {
      kind,
      id,
      view: app.view,
      values: kind === 'task' ? inputTask(record || {}) : inputProject(record || {})
    }
    refresh('#work-title')
  }
  function err(form, e) {
    const message = form.querySelector('[data-work-error]')
    if (message) {
      message.textContent = e.message
      message.scrollIntoView?.({ block: 'nearest' })
    } else app.notice(e.message)
  }
  async function save(form, isProject) {
    if (!form.reportValidity()) return
    const v = readForm(form),
      creating = form.dataset.workForm === 'capture',
      id = creating || !edit?.id ? app.id() : edit.id
    try {
      let apply
      if (isProject) {
        const next = v.nextTaskId === '__new__'
        const nextId = next ? app.id() : v.nextTaskId
        if (next && !clean(v.nextTitle)) throw Error('Give the new next action a name.')
        apply = (draft) =>
          saveProject(
            draft,
            { ...v, id, nextTaskId: nextId },
            app.areas,
            next
              ? {
                  id: nextId,
                  title: v.nextTitle,
                  area: v.area,
                  context: v.nextContext,
                  due: v.nextDue,
                  minutes: 0,
                  remindAt: ''
                }
              : null,
            app.id
          )
      } else {
        const remindAt = reminderInstant(v.reminder)
        apply = (draft) => saveTask(draft, { ...v, id, remindAt }, app.areas)
      }
      // Validate locally so paired fields and relationship errors stay beside the form.
      apply(structuredClone(app.data))
      if (!(await app.mutate(apply))) return
      if (creating) {
        captureDraft = null
        edit = null
        context = v.context
        app.closeCapture?.()
        if (app.area !== 'All' && app.area !== v.area) app.setArea(v.area)
        app.go('desk')
      } else {
        edit = null
        app.render()
      }
      app.notice(creating ? 'Task captured.' : isProject ? 'Project saved.' : 'Task saved.')
    } catch (e) {
      err(form, e)
    }
  }
  function focusBillToggle(id, month) {
    if (typeof CSS !== 'undefined')
      focus(
        `[data-do="work-bill-toggle"][data-id="${CSS.escape(id)}"][data-month="${CSS.escape(month)}"]`
      )
  }
  function findDeskBill(id, month) {
    const { bills, flexibleBills } = model()
    // A flexible bill due on the first can be paid from the previous month's desk.
    return bills.concat(flexibleBills).find((b) => b.billId === id && b.month === month)
  }
  function toggleBill(id, month) {
    const b = findDeskBill(id, month)
    if (!b) return
    if (billOpen(b)) {
      billDraft = null
      refresh()
      focusBillToggle(id, month)
    } else {
      billDraft = { billId: id, month, wall: reminderWallTime(b.remindAt || Date.now() + 3600000) }
      refresh('#work-bill-time')
    }
  }
  async function changeBillReminder(action, el) {
    const id = el.dataset.id,
      month = el.dataset.month,
      form = el.form
    try {
      let instant = ''
      if (action === 'bill-save') {
        if (!form.reportValidity()) return
        instant = reminderInstant(form.elements.billTime.value)
      }
      if (action === 'bill-snooze') {
        const existing = app.data.billReminders?.find((r) => r.billId === id && r.month === month)
        instant = new Date(
          Math.max(Date.now(), existing ? Date.parse(existing.remindAt) : 0) + 3600000
        ).toISOString()
      }
      if (!(await app.mutate((d) => setBillReminder(d, id, month, instant, app.id)))) return
      billDraft = null
      refresh()
      focusBillToggle(id, month)
      app.notice(
        instant
          ? 'Bill reminder set for ' +
              displayDate(reminderWallTime(instant).slice(0, 10)) +
              ' at ' +
              reminderWallTime(instant).slice(11) +
              ' Zagreb time.'
          : 'Bill reminder cleared.'
      )
    } catch (error) {
      if (form) err(form, error)
      else app.notice(error.message)
    }
  }
  async function click(el, event) {
    const action = el.dataset.do || ''
    if (!action.startsWith('work-') || action === 'work-field' || action === 'work-area') return false
    event?.preventDefault()
    const a = action.slice(5),
      id = el.dataset.id || ''
    if (busy) return true
    if (a === 'routine-date' || a === 'cancel-date') {
      toggleDate(el)
      return true
    }
    if (a === 'bill-toggle') {
      toggleBill(id, el.dataset.month)
      return true
    }
    if (a === 'context') {
      if (Object.hasOwn(contexts, id)) context = id
      refresh()
      refocus(a, id)
      return true
    }
    if (a === 'history') {
      showCompleted = !showCompleted
      refresh()
      refocus(a)
      return true
    }
    if (a === 'reveal') {
      reveal = !reveal
      refresh()
      refocus(a)
      return true
    }
    if (a === 'day') {
      selectedDay = selectedDay === id ? '' : id
      fullWeek = false
      refresh()
      refocus(a, id)
      return true
    }
    if (a === 'week-all') {
      if (selectedDay) {
        selectedDay = ''
        fullWeek = false
      } else fullWeek = !fullWeek
      refresh()
      refocus(a)
      return true
    }
    if (a === 'closed-projects') {
      showClosed = !showClosed
      refresh()
      refocus(a)
      return true
    }
    if (a === 'cancel') {
      cancel()
      return true
    }
    if (a === 'new-project' || a === 'edit-project' || a === 'edit-task') {
      editRecord(a === 'edit-task' ? 'task' : 'project', id)
      return true
    }
    if (a === 'open-project') {
      edit = null
      app.go('projects')
      globalThis.document?.getElementById('work-p-' + id)?.focus()
      return true
    }
    busy = true
    el.disabled = true
    try {
      if (a === 'save-date') {
        await saveCompletion(el.form)
        return true
      }
      if (['bill-save', 'bill-clear', 'bill-snooze'].includes(a)) {
        await changeBillReminder(a, el)
        return true
      }
      if (a === 'save-task' || a === 'save-project') {
        await save(el.form, a === 'save-project')
        return true
      }
      const today = app.today()
      let apply, message
      if (a === 'done' || a === 'reopen') {
        apply = (d) => {
          setTaskComplete(d, id, a === 'done' ? today : '', app.id)
          const next = d.tasks.find((t) => t.id === id)
          message =
            a === 'reopen'
              ? 'Task reopened.'
              : next?.repeatWeeks
                ? 'Routine completed. Next · ' + routineDates(next)
                : 'Task marked done.'
        }
      } else if (a === 'reply' || a === 'restore-reply') {
        apply = (d) => setReply(d, id, a === 'reply' ? today : '')
        message = a === 'reply' ? 'Reply recorded. Follow-up cleared.' : 'Follow-up reopened.'
      } else if (a === 'finish-project' || a === 'reopen-project') {
        apply = (d) => setProjectComplete(d, id, a === 'finish-project')
        message =
          a === 'finish-project'
            ? 'Project completed. Its open tasks stay in the queue.'
            : 'Project reopened.'
      } else if (a === 'pay') {
        const bill = findDeskBill(id, el.dataset.month)
        if (!bill) {
          app.notice('This occurrence is already paid or no longer available.')
          return true
        }
        apply = (d) => recordPayment(d, bill, today)
        message = 'Payment recorded.'
      } else return false
      if (await app.mutate(apply)) {
        if (a === 'pay' && billDraft?.billId === id && billDraft?.month === el.dataset.month)
          billDraft = null
        app.notice(message)
      }
    } finally {
      busy = false
      el.disabled = false
    }
    return true
  }
  return {
    render,
    click,
    change,
    input: stash,
    brief,
    intro,
    capture,
    leave: () => {
      dateDraft = null
    }
  }
}
