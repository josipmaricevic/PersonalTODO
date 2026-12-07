import { randomUUID } from 'node:crypto'
import { today } from '../public/lib/dates.js'
import { MAX_TASKS } from './model.js'

// Keep the first task as the editable schedule, even after it has been completed.
// The cursor and new tasks are saved in the same revision.
function addDueTasks(data, through) {
  const additions = []
  for (const source of data.tasks) {
    if (!source.repeatThrough || source.repeatThrough >= through.slice(0, 7)) continue
    const month = new Date(source.repeatThrough + '-01T12:00:00Z')
    const day = Number(source.due.slice(-2))
    while (data.tasks.length + additions.length < MAX_TASKS) {
      month.setUTCMonth(month.getUTCMonth() + 1, 1)
      const period = month.toISOString().slice(0, 7)
      if (period > through.slice(0, 7)) break
      const last = new Date(month)
      last.setUTCMonth(last.getUTCMonth() + 1, 0)
      const due = period + '-' + String(Math.min(day, last.getUTCDate())).padStart(2, '0')
      if (due > through) break
      const { title, area, context, minutes, projectId } = source
      additions.push({
        id: randomUUID(),
        title,
        area,
        context,
        minutes,
        projectId,
        monthlySourceId: source.id,
        due,
        doneAt: '',
        remindAt: ''
      })
      source.repeatThrough = period
    }
  }
  for (const task of additions) data.tasks.push(task)
  return additions.length
}

export async function readWorkspace(store, through = today()) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = await store.read()
    if (!addDueTasks(current.data, through)) return current
    const saved = await store.write(current.revision, current.data)
    if (saved) return { revision: saved.revision, data: current.data }
  }
  return store.read()
}
