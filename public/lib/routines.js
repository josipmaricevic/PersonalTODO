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

// A routine keeps the same task ID for editing and project links. Completed
// occurrences are independent, immutable records for history and reports.
export function finishRoutine(tasks, task, day, makeId) {
  const last = latestCompletions(tasks).get(task.id)
  if (last && last.doneAt >= day) throw Error('Already recorded. Choose a later completion date.')
  const due = addDays(day, 7 * task.maxWeeks)
  if (!validDate(due)) throw Error('The next date is outside the calendar.')
  const { repeatWeeks, maxWeeks, ...old } = task
  tasks.push({ ...old, id: makeId(), routineId: task.id, doneAt: day })
  task.due = due
  task.remindAt = ''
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
