import { addDays, validDate } from './dates.js'

// The due date is the inclusive upper bound. Only flexible routines open earlier.
export function opensOn(task) {
  return task.repeatWeeks ? addDays(task.due, 7 * (task.repeatWeeks - task.maxWeeks)) : task.due
}

export function validRoutine(t) {
  return (
    Number.isInteger(t.repeatWeeks) &&
    Number.isInteger(t.maxWeeks) &&
    t.repeatWeeks >= 1 &&
    t.maxWeeks >= t.repeatWeeks &&
    t.maxWeeks <= 104 &&
    validDate(t.due) &&
    validDate(opensOn(t)) &&
    !t.doneAt &&
    !t.monthlySourceId &&
    !t.repeatThrough &&
    !t.routineId
  )
}

export function latestCompletions(tasks) {
  const latest = new Map()
  for (const t of tasks) {
    if (t.routineId && t.doneAt > (latest.get(t.routineId)?.doneAt || '')) latest.set(t.routineId, t)
  }
  return latest
}

// New entries must follow the latest record. Corrections can move only that
// record, and must stay after the preceding one.
export function completionBounds(tasks, task, recordId = '') {
  if (!task?.repeatWeeks) throw Error('This routine is no longer active.')
  let latest,
    previous = ''
  for (const t of tasks) {
    if (t.routineId !== task.id) continue
    if (!latest || t.doneAt > latest.doneAt) latest = t
    if (t.id !== recordId && t.doneAt > previous) previous = t.doneAt
  }
  if (recordId && latest?.id !== recordId) throw Error('Only the latest completion date can be changed.')
  return { min: previous ? addDays(previous, 1) : '', record: recordId ? latest : null }
}

export function nextRoutineDue(task, day) {
  const due = addDays(day, 7 * task.maxWeeks)
  if (!validDate(due)) throw Error('The next date is outside the calendar.')
  return due
}

export function finishRoutine(tasks, task, day, { today, makeId, recordId }) {
  const { min, record } = completionBounds(tasks, task, recordId)
  if (!validDate(day) || !validDate(today) || day > today)
    throw Error('Choose a completion date up to today.')
  if (day < min) throw Error('Already recorded. Choose a later completion date.')
  const due = nextRoutineDue(task, day)
  if (record) {
    record.doneAt = day
  } else {
    const { repeatWeeks, maxWeeks, ...old } = task
    tasks.push({ ...old, id: makeId(), routineId: task.id, doneAt: day })
    task.remindAt = ''
  }
  task.due = due
}

export function canUndo(current, last) {
  return Boolean(
    current?.repeatWeeks &&
    last?.due &&
    current.due === addDays(last.doneAt, 7 * current.maxWeeks) &&
    !current.remindAt
  )
}

export function undoRoutine(tasks, record) {
  const current = tasks.find((t) => t.id === record.routineId)
  if (latestCompletions(tasks).get(record.routineId) !== record || !canUndo(current, record))
    throw Error('Only the latest completion of an unchanged routine can be reopened.')
  current.due = record.due
  current.remindAt = record.remindAt
  tasks.splice(tasks.indexOf(record), 1)
}
