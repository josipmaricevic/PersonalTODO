import { addDays, fmt, validDate, weekday } from '../lib/dates.js'

const periods = { week: 'Weekly', month: 'Monthly', year: 'Yearly' }
const ranks = { week: 1, month: 2, year: 3 }
const kinds = [
  ['task', 'Tasks completed'],
  ['bill', 'Bills recorded paid'],
  ['reply', 'Replies received']
]
const prompts = [
  ['feeling', 'How did this period feel?', 'Energy, pressure, satisfaction…'],
  ['important', 'What mattered most?', 'One decision, person or moment worth remembering.'],
  ['lesson', 'What was the most important lesson?', 'Something you want to carry forward.']
]
const blankNotes = () => ({ feeling: '', important: '', lesson: '' })
const fullDate = (day) => fmt(day, { day: 'numeric', month: 'short', year: 'numeric' })
const shortDate = (day) => fmt(day, { day: 'numeric', month: 'short' })

export function reportPeriod(type, anchor, today) {
  let start, end, title
  if (type === 'week') {
    start = addDays(anchor, 1 - weekday(anchor))
    end = addDays(start, 6)
    title = 'Week of ' + fullDate(start)
  } else if (type === 'month') {
    start = anchor.slice(0, 7) + '-01'
    const last = new Date(start + 'T12:00:00Z')
    last.setUTCMonth(last.getUTCMonth() + 1, 0)
    end = last.toISOString().slice(0, 10)
    title = fmt(start, { month: 'long', year: 'numeric' })
  } else if (type === 'year') {
    const year = anchor.slice(0, 4)
    start = year + '-01-01'
    end = year + '-12-31'
    title = year + ' year in review'
  } else {
    throw new RangeError('Unknown report period')
  }
  return { type, start, end, through: end < today ? end : today, title }
}

export function activityRows(data, { start, through }) {
  const rows = []
  function add(date, kind, record) {
    if (date && date >= start && date <= through)
      rows.push({ date, kind, area: record.area, title: record.title })
  }
  for (const row of data.activityHistory || []) add(row.date, row.kind, row)
  for (const t of data.tasks) add(t.doneAt, 'task', t)
  for (const p of data.projects) add(p.replyAt, 'reply', p)
  const bills = new Map(data.bills.map((b) => [b.id, b]))
  const counted = new Set()
  for (const receipt of data.payments) {
    const bill = bills.get(receipt.billId)
    const occurrence = receipt.billId + '/' + receipt.month
    if (bill && !counted.has(occurrence)) {
      counted.add(occurrence)
      add(receipt.paidAt, 'bill', bill)
    }
  }
  return rows.sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title))
}

export function earlierReflections(archive, report) {
  return archive
    .filter(
      (child) =>
        ranks[child.type] < ranks[report.type] &&
        child.start >= report.start &&
        child.through <= report.through &&
        prompts.some(([key]) => child.notes[key]?.trim())
    )
    .sort((a, b) => b.through.localeCompare(a.through) || b.start.localeCompare(a.start))
}

function counts(rows) {
  const n = { task: 0, bill: 0, reply: 0 }
  for (const row of rows) n[row.kind]++
  return n
}

function reportText(report, rows, notes) {
  const n = counts(rows)
  return [
    report.title,
    fullDate(report.start) +
      ' – ' +
      fullDate(report.through) +
      (report.through < report.end ? ' (to date)' : ''),
    'Recorded activity\n' + kinds.map(([kind, label]) => label + ': ' + n[kind]).join('\n'),
    ...prompts.map(([key, label]) => label + '\n' + (notes[key] || '—')),
    'Activity detail\n' +
      (rows.map((r) => [r.date, r.kind, r.area, r.title].join(' · ')).join('\n') ||
        'No activity recorded in this period.')
  ].join('\n\n')
}

export function createReports(app) {
  let type = 'year',
    anchor = app.today(),
    exporting = false,
    savingKey = ''
  const drafts = new Map()
  const e = app.esc
  const byId = (id) => globalThis.document?.getElementById(id)
  const leaveWarning = (event) => {
    event.preventDefault()
    event.returnValue = ''
  }
  function warnIfDirty() {
    if (drafts.size) globalThis.window?.addEventListener('beforeunload', leaveWarning)
    else globalThis.window?.removeEventListener('beforeunload', leaveWarning)
  }
  function current() {
    const period = reportPeriod(type, anchor, app.today())
    const key = type + '/' + period.start
    const saved = app.data.reports.find((r) => r.type === type && r.start === period.start)
    const draft = drafts.get(key)
    const snapshot = draft ? draft.snapshot : saved
    return {
      period,
      key,
      saved,
      draft,
      report: snapshot || period,
      rows: snapshot?.rows ?? activityRows(app.data, period),
      notes: draft?.notes || saved?.notes || blankNotes()
    }
  }
  function editState(c) {
    return (
      c.draft || { notes: { ...c.notes }, snapshot: c.saved || null, base: c.saved?.savedAt, status: '' }
    )
  }
  function changedElsewhere(c) {
    return c.draft && c.draft.base !== c.saved?.savedAt
  }
  function status(c) {
    if (changedElsewhere(c))
      return 'Saved report changed elsewhere. Copy your draft before loading the saved version.'
    return c.draft?.status || (c.draft ? 'Unsaved changes' : c.saved ? 'Saved snapshot' : 'Draft')
  }
  function select(periodType, date) {
    type = periodType
    anchor = date
    exporting = false
    app.render()
  }
  async function save(button) {
    const c = current()
    if (savingKey || changedElsewhere(c)) return true
    savingKey = c.key
    button.disabled = true
    const doc = {
      id: c.saved?.id || app.id(),
      type,
      start: c.report.start,
      end: c.report.end,
      through: c.report.through,
      title: c.report.title,
      rows: c.rows.map((row) => ({ ...row })),
      notes: { ...c.notes },
      savedAt: new Date().toISOString()
    }
    try {
      const ok = await app.mutate((workspace) => {
        const i = workspace.reports.findIndex((r) => r.type === doc.type && r.start === doc.start)
        if (i < 0) workspace.reports.push(doc)
        else workspace.reports[i] = doc
      })
      if (ok) {
        const next = drafts.get(c.key)
        if (next === c.draft) drafts.delete(c.key)
        else if (next) drafts.set(c.key, { ...next, base: doc.savedAt, snapshot: next.snapshot || doc })
        warnIfDirty()
        app.notice('Report saved.')
      }
    } finally {
      savingKey = ''
      button.disabled = false
      app.render()
    }
    return true
  }
  function exportControls(c) {
    if (!exporting) return ''
    return `<label class="sf-export">Plain text report<textarea readonly rows="8" id="sf-export">${e(reportText(c.report, c.rows, c.notes))}</textarea></label>
      <div class="sf-report-actions"><button class="sd-rowact" data-do="report-copy">Copy text</button>
      <button class="sd-rowact" data-do="report-download">Download .txt</button></div>`
  }
  function render() {
    const c = current(),
      r = c.report,
      n = counts(c.rows)
    const archive = [...app.data.reports].sort((a, b) => b.savedAt.localeCompare(a.savedAt))
    const earlier = earlierReflections(archive, r)
    return `<div class="sf-reports"><section class="sf-report-main" aria-label="Period review">
      <div class="sf-report-tools"><div class="sf-filter" role="group" aria-label="Report period">
        ${Object.entries(periods)
          .map(
            ([v, label]) =>
              `<button data-do="report-period" data-type="${v}" aria-pressed="${v === type}">${label}</button>`
          )
          .join('')}
      </div><label>Period containing <input type="date" id="sf-report-date" aria-label="Date within reporting period" data-do="report-date" max="${e(app.today())}" value="${e(anchor)}"></label></div>
      <div class="sf-report-sheet"><div class="sf-report-title"><h2>${e(r.title)}</h2><p>${e(fullDate(r.start))} – ${e(fullDate(r.through))} · ${r.end === r.through ? 'Full period' : c.saved && !c.draft?.refreshed ? 'Saved to date' : 'In progress'}</p></div>
      <div class="sf-metrics">${kinds.map(([kind, label]) => `<div><b>${n[kind]}</b><span>${label}</span></div>`).join('')}</div>
      <details class="sf-activities"><summary>Recorded activity (${c.rows.length})</summary>
      ${c.rows.map((row) => `<div><time datetime="${e(row.date)}">${e(shortDate(row.date))}</time><span>${e(row.title)}<small>${e(row.area)} · ${e({ task: 'Completed task', bill: 'Bill paid', reply: 'Reply received' }[row.kind])}</small></span></div>`).join('') || '<p class="sd-empty">No activity recorded in this period.</p>'}
      </details><div class="sf-reflections"><h3>Your reflections</h3>
      ${prompts.map(([k, label, hint]) => `<label>${label}<textarea rows="2" maxlength="4000" data-do="report-note" data-note="${k}" placeholder="${hint}">${e(c.notes[k])}</textarea></label>`).join('')}
      </div><div class="sf-report-actions"><button class="sd-primary" data-do="report-save"${savingKey || changedElsewhere(c) ? ' disabled' : ''}>${app.icon('save')}${c.saved ? 'Update saved report' : 'Save to Reports'}</button>
      <button class="sd-rowact" data-do="report-export" aria-expanded="${exporting}">${exporting ? 'Close text copy' : 'Text copy'}</button>
      <small id="sf-save-status" role="status">${e(status(c))}</small>
      ${changedElsewhere(c) ? '<button class="sd-rowact" data-do="report-reload">Load saved version</button>' : ''}</div>
      ${exportControls(c)}</div></section>
      <aside class="sf-fin-aside"><div class="sf-minihead"><h2>Saved reports</h2><span>${archive.length}</span></div><p class="sd-sub">Saved in your private workspace.</p>
      ${archive.map((d) => `<button class="sf-doclink" data-do="report-open" data-id="${e(d.id)}">${app.icon('notebook-pen')}<span><strong>${e(d.title)}</strong><small>Through ${e(fullDate(d.through))}</small></span>${app.icon('arrow-up-right')}</button>`).join('') || '<p class="sf-emptyarchive">Save this review to start your archive.</p>'}
      ${c.saved ? '<div class="sf-aside-rule"></div><h2>Saved activity</h2><p class="sd-sub">Totals stay as saved. Refresh the draft to include changes, then save the updated report.</p><button class="sd-link" data-do="report-refresh">Refresh draft totals</button>' : ''}
      ${
        earlier.length
          ? `<div class="sf-aside-rule"></div><h2>Earlier reflections</h2>${earlier
              .map(
                (d) =>
                  `<details class="sf-lookback"><summary>${e(d.title)}</summary>${prompts
                    .filter(([k]) => d.notes[k]?.trim())
                    .map(([k, label]) => `<p><b>${label}</b> ${e(d.notes[k])}</p>`)
                    .join('')}</details>`
              )
              .join('')}`
          : ''
      }
      </aside></div>`
  }
  function input(target) {
    const { do: action, note } = target.dataset
    if (action !== 'report-note' || !prompts.some(([k]) => k === note)) return false
    const c = current(),
      draft = editState(c)
    drafts.set(c.key, {
      ...draft,
      notes: { ...draft.notes, [note]: target.value },
      status: 'Unsaved changes'
    })
    warnIfDirty()
    const label = byId('sf-save-status')
    if (label) label.textContent = status({ ...c, draft: drafts.get(c.key) })
    const text = byId('sf-export')
    if (text) text.value = reportText(c.report, c.rows, drafts.get(c.key).notes)
    return true
  }
  function change(target) {
    if (target.dataset.do !== 'report-date') return false
    if (!validDate(target.value) || target.value > app.today()) {
      target.value = anchor
      app.notice('Choose today or an earlier date.')
    } else {
      select(type, target.value)
      byId('sf-report-date')?.focus()
    }
    return true
  }
  function selectText() {
    const text = byId('sf-export')
    text?.focus()
    text?.select()
  }
  async function copy() {
    const c = current()
    try {
      await globalThis.navigator.clipboard.writeText(reportText(c.report, c.rows, c.notes))
      app.notice('Report copied.')
    } catch {
      selectText()
      app.notice('The report text is selected. Use your device’s Copy command.')
    }
    return true
  }
  function download() {
    const c = current()
    const file = new Blob([reportText(c.report, c.rows, c.notes)], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(file)
    const a = document.createElement('a')
    a.href = url
    a.download = `switchboard-${c.period.type}-${c.period.start}.txt`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 30000)
  }
  function click(button) {
    const action = button.dataset.do
    switch (action) {
      case 'report-period':
        if (!Object.hasOwn(periods, button.dataset.type)) return false
        select(button.dataset.type, anchor)
        globalThis.document?.querySelector(`[data-do="report-period"][data-type="${type}"]`)?.focus()
        break
      case 'report-open': {
        const doc = app.data.reports.find((r) => r.id === button.dataset.id)
        if (doc) select(doc.type, doc.through)
        break
      }
      case 'report-save':
        return save(button)
      case 'report-refresh': {
        const c = current()
        if (!c.saved || changedElsewhere(c)) break
        drafts.set(c.key, {
          ...editState(c),
          snapshot: { ...c.period, rows: activityRows(app.data, c.period) },
          refreshed: true,
          status: 'Draft totals refreshed. Save to update the archive.'
        })
        warnIfDirty()
        app.render()
        break
      }
      case 'report-reload': {
        const c = current()
        if (changedElsewhere(c)) {
          drafts.delete(c.key)
          warnIfDirty()
          app.render()
        }
        break
      }
      case 'report-export':
        exporting = !exporting
        app.render()
        if (exporting) selectText()
        else globalThis.document?.querySelector('[data-do="report-export"]')?.focus()
        break
      case 'report-copy':
        return copy()
      case 'report-download':
        download()
        break
      default:
        return false
    }
    return true
  }
  function brief() {
    const c = current()
    return `<div><strong>Current review</strong><span>${e(c.report.title)} includes ${c.rows.length} recorded ${c.rows.length === 1 ? 'action' : 'actions'} through ${e(fullDate(c.report.through))}.</span></div>
      <div><strong>Reflection</strong><span>What happened this period that the numbers miss?</span></div>`
  }
  return { render, click, change, input, brief }
}
