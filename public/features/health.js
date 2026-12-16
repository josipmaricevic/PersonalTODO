import { fmt, validDate } from '../lib/dates.js'
import { measurementKey, rangeFlag, seriesFor } from '../lib/health.js'
import { readHealthPackage, verifyHealthPDF } from '../lib/health-import.js'

const byteLimit = 3 * 1024 * 1024
const allowedTypes = ['application/pdf', 'image/jpeg', 'image/png']
const resultFields = {
  name: ['Measurement', 160],
  value: ['Result', 240],
  unit: ['Unit', 64],
  low: ['Printed low', 120],
  high: ['Printed high', 120]
}
const emptyRow = () => ({ name: '', value: '', unit: '', low: '', high: '' })
const sizeText = (size) =>
  size >= 1024 * 1024 ? (size / (1024 * 1024)).toFixed(1) + ' MiB' : Math.ceil(size / 1024) + ' KiB'
const plural = (n, singular) => n + ' ' + singular + (n === 1 ? '' : 's')
const printed = (r) =>
  r.low && r.high ? `${r.low} – ${r.high}` : r.low ? `Low ${r.low}` : r.high ? `High ${r.high}` : '—'
const focus = (selector) => globalThis.document?.querySelector(selector)?.focus()

// Both axes use the scale of the recorded values. Each row remains available in the table below.
function plot(group, e) {
  const points = group.points,
    dates = points.map((p) => Date.parse(p.date + 'T12:00:00Z')),
    minDate = dates[0],
    maxDate = dates[dates.length - 1],
    values = points.map((p) => p.value),
    min = values.reduce((a, b) => Math.min(a, b)),
    max = values.reduce((a, b) => Math.max(a, b)),
    scale = Math.max(Math.abs(min), Math.abs(max)) || 1,
    lo = min / scale,
    hi = max / scale
  const xy = values.map((v, i) => [
    minDate === maxDate ? 250 : 8 + ((dates[i] - minDate) / (maxDate - minDate)) * 484,
    hi === lo ? 64 : 115 - ((v / scale - lo) / (hi - lo)) * 102
  ])
  const label = (v) => e(String(v))
  return `<figure class="hl-chart" aria-label="${e(group.name)} over time"><div class="hl-axis-y">${min === max ? `<span>${label(min)}</span>` : `<span>${label(max)}</span><span>${label(min)}</span>`}</div><div class="hl-drawing"><svg viewBox="0 0 500 128" preserveAspectRatio="none" role="img" aria-label="${e(plural(points.length, 'recorded value'))}. Exact values and dates follow in the table."><path class="hl-guides" d="M0 13H500 M0 64H500 M0 115H500"/>${points.length > 1 && new Set(dates).size === dates.length ? `<polyline points="${xy.map(([x, y]) => x.toFixed(2) + ',' + y.toFixed(2)).join(' ')}"/>` : ''}${xy.map(([x, y]) => `<path class="hl-dot" d="M${x.toFixed(2)} ${y.toFixed(2)}h0.01"/>`).join('')}</svg></div><figcaption class="hl-axis-x"><span>${e(fmt(points[0].date))}</span>${maxDate !== minDate ? `<span>${e(fmt(points.at(-1).date))}</span>` : ''}</figcaption></figure>`
}

function comparison(group, e) {
  const points = group.points,
    last = points.at(-1),
    previous = points.findLast((p) => p.date < last.date)
  if (!previous) return ''
  const repeated = [previous.date, last.date].filter(
    (date) => points.filter((p) => p.date === date).length > 1
  )
  if (repeated.length)
    return `<p class="hl-comparison">Multiple results were recorded on ${repeated.map((d) => e(fmt(d))).join(' and ')}. See the dated entries below.</p>`
  const observation = (name, p) =>
    `<span>${name} <strong>${e(p.raw)} ${e(group.unit)}</strong> on <time datetime="${e(p.date)}">${e(fmt(p.date))}</time></span>`
  return `<p class="hl-comparison">${observation('Previous', previous)} <span aria-hidden="true">·</span> ${observation('Latest', last)}</p>`
}

export function createHealth(app) {
  const e = app.esc,
    icon = app.icon
  let reports = [],
    selected = '',
    view = 'archive',
    seriesKey = '',
    draft = null,
    copiedPanel = false,
    importHash = '',
    importing = null,
    file = null,
    remove = null,
    notice = '',
    loadError = '',
    editError = '',
    fileError = '',
    active = false,
    loaded = false,
    read = null,
    write = null
  const selectedReport = () => reports.find((r) => r.id === selected)
  const sortReports = () =>
    reports.sort(
      (a, b) =>
        b.date.localeCompare(a.date) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id)
    )
  const conflicts = () =>
    draft?.revision > 0 && loaded && reports.find((r) => r.id === draft.id)?.revision !== draft.revision
  const button = (action, label, cls = 'sd-rowact', attrs = '') =>
    `<button type="button" class="${cls}" data-do="health-${action}" ${attrs}>${label}</button>`
  const originalURL = (id, download) =>
    download
      ? '/api/health?id=' + encodeURIComponent(id) + '&original=1&download=1'
      : '/original.html?id=' + encodeURIComponent(id)
  function originalLink(r, download = false, label = '') {
    return `<a class="hl-link" data-do="health-${download ? 'download' : 'preview'}" href="${e(originalURL(r.id, download))}" target="_blank" rel="noopener noreferrer" aria-label="${e((download ? 'Download original for ' : 'Open original in a new tab for ') + r.title)}">${label || (download ? 'Download' : 'Open original')}${download ? '' : icon('external-link')}</a>`
  }
  function forgetDraft() {
    copiedPanel = false
    importHash = ''
    importing = null
    draft = file = null
    editError = fileError = ''
  }
  function leave() {
    active = loaded = false
    read?.abort()
    write?.abort()
    read = write = null
    reports = []
    selected = seriesKey = notice = loadError = ''
    view = 'archive'
    remove = null
    forgetDraft()
  }
  async function enter() {
    active = true
    if (write) return
    read?.abort()
    const req = (read = new AbortController())
    loadError = ''
    if (!loaded) app.render()
    try {
      const res = await fetch('/api/health', {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
        signal: req.signal
      })
      if (read !== req || !active) return
      if (res.status === 401) {
        leave()
        app.sessionExpired()
        return
      }
      if (!res.ok)
        throw new Error('Could not load your health reports. Check your connection and try again.')
      const data = await res.json()
      if (read !== req || !active) return
      if (!Array.isArray(data.reports)) throw new Error('The archive could not be read. Try again.')
      reports = data.reports.slice()
      sortReports()
      loaded = true
      if (!selectedReport()) selected = reports[0]?.id || ''
      if (remove && (remove.id !== selected || selectedReport()?.revision !== remove.revision))
        remove = null
    } catch (err) {
      if (read === req && active)
        loadError =
          err instanceof TypeError
            ? 'Connection unavailable. Try loading your reports again.'
            : err.message
    } finally {
      if (read === req && active) {
        read = null
        app.render()
      }
    }
  }
  async function importReport(input) {
    if (!input || draft || importing || !loaded || remove) return
    const request = (importing = {})
    notice = editError = ''
    try {
      const pack = await readHealthPackage(input, reports)
      if (!active || importing !== request || draft || write || remove) return
      draft = pack.report
      file = pack.file
      importHash = pack.sha
      copiedPanel = false
      fileError = ''
      notice =
        'Review the date, measurements and original PDF before saving. Nothing has been uploaded yet.'
    } catch (error) {
      if (importing === request) editError = error.message
    } finally {
      if (importing === request) {
        importing = null
        app.render()
        focus(editError ? '[data-health-error]' : '#hl-title')
      }
    }
  }
  async function persist(method) {
    if (!active || write || (method === 'POST' ? !draft : !remove)) return
    let url = '/api/health',
      body
    if (method === 'POST') {
      editError = ''
      if (fileError || conflicts()) return
      const report = {
        ...draft,
        title: draft.title.trim(),
        lab: draft.lab.trim(),
        results: draft.results.filter((r) => Object.values(r).some((v) => v.trim()))
      }
      if (!report.title || !report.lab || !validDate(report.date))
        editError = 'Enter a report title, laboratory and valid report date.'
      const incomplete = report.results.findIndex((r) => !r.name.trim() || !r.value.trim())
      if (!editError && incomplete >= 0)
        editError = 'Enter both the measurement name and its result, or remove the incomplete row.'
      if (editError) {
        app.render()
        focus('[data-health-error]')
        return
      }
      body = new FormData()
      body.set('report', JSON.stringify(report))
      if (file) body.set('original', file)
    } else {
      url += '?id=' + encodeURIComponent(remove.id) + '&revision=' + encodeURIComponent(remove.revision)
    }
    const req = (write = new AbortController())
    read?.abort()
    read = null
    notice = loadError = editError = ''
    app.render()
    try {
      const res = await fetch(url, {
        method,
        body,
        credentials: 'same-origin',
        cache: 'no-store',
        signal: req.signal
      })
      if (write !== req || !active) return
      if (res.status === 401) {
        leave()
        app.sessionExpired()
        return
      }
      if (res.status === 409 || (res.status === 404 && (method === 'DELETE' || draft?.revision))) {
        remove = null
        editError =
          'This report changed on another device. Review the latest version before trying again.'
        write = null
        await enter()
        return
      }
      if (!res.ok) {
        const detail = await res.json().catch(() => ({}))
        throw new Error(
          typeof detail.error === 'string' ? detail.error : 'The change could not be saved. Try again.'
        )
      }
      if (method === 'DELETE') {
        reports = reports.filter((r) => r.id !== remove.id)
        selected = reports[0]?.id || ''
        remove = null
        notice = 'Report deleted.'
      } else {
        const { report } = await res.json()
        if (write !== req || !active) return
        if (!report?.id)
          throw new Error('The save could not be confirmed. Refresh the archive before retrying.')
        let confirmation = 'Report saved.'
        if (importHash) {
          const verified = await verifyHealthPDF(report.id, importHash, req.signal).catch(() => false)
          if (write !== req || !active) return
          confirmation = verified
            ? 'Report saved. Original PDF verified.'
            : 'Report saved. Open the original to check it because verification was unavailable.'
        }
        reports = [report, ...reports.filter((r) => r.id !== report.id)]
        sortReports()
        selected = report.id
        forgetDraft()
        view = 'archive'
        notice = confirmation
      }
    } catch (err) {
      if (write === req && active)
        editError =
          err instanceof TypeError
            ? 'Connection unavailable. Check your connection and try again.'
            : err.message
    } finally {
      if (write === req && active) {
        write = null
        app.render()
        focus(editError ? '[data-health-error]' : '#hl-detail-title, [data-do="health-new"]')
      }
    }
  }
  function beginEdit(r, repeat = false) {
    importing = null
    importHash = ''
    copiedPanel = repeat
    draft =
      r && !repeat
        ? {
            id: r.id,
            revision: r.revision,
            date: r.date,
            lab: r.lab,
            title: r.title,
            notes: r.notes,
            results: r.results.map((row) => ({ ...row }))
          }
        : {
            id: app.id(),
            revision: 0,
            date: '',
            lab: repeat ? r.lab : '',
            title: '',
            notes: '',
            results: repeat ? r.results.map(({ name, unit }) => ({ ...emptyRow(), name, unit })) : []
          }
    notice = editError = fileError = ''
    file = remove = null
    app.render()
    focus('#hl-title')
  }
  function flagCount(r) {
    const n = r.results.filter((row) => ['low', 'high'].includes(rangeFlag(row))).length
    return n ? `<span class="hl-outside"> · ${n} outside range</span>` : ''
  }
  function reportList() {
    return `<aside class="hl-list" aria-label="Report archive"><header class="hl-subhead"><h2>Report archive</h2><span>${plural(reports.length, 'report')}</span></header><div class="hl-list-items">${reports.map((r) => button('open', `<span><strong>${e(r.title)}</strong><small>${e(r.lab)} · <time datetime="${e(r.date)}">${e(fmt(r.date))}</time></small><small>${plural(r.results.length, 'result')}${flagCount(r)}</small></span>${icon('chevron-right')}`, 'hl-report', `data-id="${e(r.id)}" aria-current="${r.id === selected ? 'true' : 'false'}"`)).join('')}</div></aside>`
  }
  function detail(r) {
    const available = new Set(seriesFor([r]).map((g) => g.key))
    const marker = (row, i) =>
      available.has(measurementKey(row, r.lab))
        ? button(
            'trend',
            e(row.name),
            'hl-link',
            `data-row="${i}" aria-label="View history of ${e(row.name)} in ${e(row.unit)}"`
          )
        : e(row.name)
    const flags = r.results
      .map((row, i) => {
        const flag = rangeFlag(row)
        if (flag !== 'high' && flag !== 'low') return ''
        return `<div>${marker(row, i)} <strong>${e(row.value)} ${e(row.unit)}</strong> <span>${flag === 'high' ? 'Above ' + e(row.high) : 'Below ' + e(row.low)}</span></div>`
      })
      .filter(Boolean)
    return `<article class="hl-detail" aria-labelledby="hl-detail-title"><div class="hl-detail-head"><div><h2 id="hl-detail-title" tabindex="-1">${e(r.title)}</h2><p class="hl-meta"><time datetime="${e(r.date)}">${e(fmt(r.date))}</time><span>·</span>${e(r.lab)}</p></div><div class="hl-actions">${button('repeat', icon('layers') + 'Repeat panel')}${button('edit', icon('pencil') + 'Edit report')}${button('delete', icon('trash-2') + 'Delete', 'sd-rowact hl-danger')}</div></div>${remove ? `<div class="hl-confirm" role="group" aria-label="Confirm deletion"><strong>Delete “${e(r.title)}”?</strong><p>Its original file, measurements and notes will also be deleted. This cannot be undone.</p><div class="hl-actions">${button('cancel-delete', 'Keep report', 'sd-rowact', write ? 'disabled' : '')}${button('confirm-delete', write ? 'Deleting…' : 'Delete report', 'sd-rowact hl-danger', write ? 'disabled' : '')}</div></div>` : ''}
      <section class="hl-section"><h3>Original report</h3>${r.original ? `<div class="hl-source">${icon('notebook-pen')}<div><strong>${e(r.original.name)}</strong><small>${e(sizeText(r.original.size))}</small></div><div class="hl-actions">${originalLink(r)}${originalLink(r, true)}</div></div>` : '<p class="hl-muted">No original file attached.</p>'}</section>
      ${flags.length ? `<section class="hl-section hl-findings"><h3>Outside the printed range · ${flags.length}</h3>${flags.join('')}</section>` : ''}
      <section class="hl-section"><h3>Measurements</h3>${
        r.results.length
          ? `<table class="hl-table hl-measurements"><thead><tr><th scope="col">Measurement</th><th scope="col">Result</th><th scope="col">Printed range</th></tr></thead><tbody>${r.results
              .map((row, i) => {
                const flag = rangeFlag(row)
                return `<tr><th scope="row">${marker(row, i)}</th><td><strong>${e(row.value)}</strong>${row.unit ? ' ' + e(row.unit) : ''}</td><td>${e(printed(row))}${flag === 'low' || flag === 'high' ? `<small class="hl-flag">${flag === 'low' ? 'Below' : 'Above'} printed range</small>` : ''}</td></tr>`
              })
              .join('')}</tbody></table>`
          : '<p class="hl-muted">No measurements entered. Edit this report to add results from the original.</p>'
      }</section>
      <section class="hl-section"><h3>Observations &amp; questions</h3>${r.notes ? `<p class="hl-note">${e(r.notes)}</p>` : '<p class="hl-muted">No personal notes or questions for your clinician yet.</p>'}</section></article>`
  }
  function trendView() {
    const groups = seriesFor(reports),
      group = groups.find((g) => g.key === seriesKey) || groups[0]
    if (!group)
      return empty(
        'No measurements to plot yet',
        'Enter a numeric result, its unit and the laboratory to start a series. Text results, qualified values and ambiguous entries stay in their source reports.'
      )
    return `<section class="hl-trends"><div class="hl-trend-head"><div><h2>Measurement trends</h2><p class="hl-muted">Each series uses one measurement, unit and laboratory. Values are shown as entered.</p></div><label class="hl-field">Measurement series<select data-do="health-series">${groups.map((g, i) => `<option value="${i}"${g.key === group.key ? ' selected' : ''}>${e(g.name)} · ${e(g.unit || 'No unit recorded')} · ${e(g.lab)}</option>`).join('')}</select></label></div><div class="hl-trend-body"><div class="hl-subhead"><div><h3>${e(group.name)}</h3><span>${e(group.unit || 'No unit recorded')} · ${e(group.lab)}</span></div><span>${plural(group.points.length, 'result')}</span></div>${comparison(group, e)}${group.points[0].date === group.points.at(-1).date ? '<p class="hl-muted hl-baseline">Baseline only. A second date will show change over time.</p>' : plot(group, e)}<h3 class="hl-history-title">Recorded values</h3><table class="hl-table hl-history"><thead><tr><th scope="col">Date</th><th scope="col">Result</th><th scope="col">Printed range</th><th scope="col">Source report</th></tr></thead><tbody>${group.points
      .map((p) => {
        const r = reports.find((v) => v.id === p.id)
        return `<tr><th scope="row"><time datetime="${e(p.date)}">${e(fmt(p.date))}</time></th><td><strong>${e(p.raw)}</strong>${group.unit ? ' ' + e(group.unit) : ''}</td><td>${e(printed(p))}</td><td>${button('open', e(p.title), 'hl-link', `data-id="${e(p.id)}"`)}${r?.original ? originalLink(r, false, 'Original') : ''}</td></tr>`
      })
      .join('')}</tbody></table></div></section>`
  }
  const empty = (heading, text) =>
    `<section class="hl-empty"><div class="hl-empty-icon">${icon(view === 'trends' ? 'audio-lines' : 'notebook-pen')}</div><h2>${heading}</h2><p>${text}</p></section>`
  function editor() {
    const existing = reports.find((r) => r.id === draft.id)?.original
    const field = (key, label, max, type = 'text') =>
      `<label class="hl-field hl-${key}">${label}<input id="hl-${key}" data-do="health-field" data-field="${key}" type="${type}" ${max ? `maxlength="${max}"` : ''} required value="${e(draft[key])}"></label>`
    return `<form class="hl-editor" autocomplete="off" aria-labelledby="hl-editor-title"><fieldset class="hl-form-wrap"${write ? ' disabled' : ''}><div class="hl-detail-head"><h2 id="hl-editor-title">${draft.revision ? 'Edit report' : 'New health report'}</h2></div><div class="hl-editor-content">${copiedPanel ? '<p class="hl-muted hl-copy-note">Laboratory, measurement names and units copied. Check the units against your new report before entering results.</p>' : ''}<div class="hl-fields">${field('title', 'Report title', 240)}${field('lab', 'Laboratory', 160)}${field('date', 'Report date', 0, 'date')}</div>
      <section class="hl-section"><h3>Original report</h3><label class="hl-field">${existing ? 'Replace original file (optional)' : 'Attach original file (optional)'}<input type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" data-do="health-original" aria-describedby="hl-file-help"></label><p class="hl-muted" id="hl-file-help">PDF, JPEG or PNG up to 3 MiB. ${file ? `Selected file · ${e(file.name)}` : existing ? `Current file · ${e(existing.name)}` : 'Measurements can also be entered without a file.'}</p>${file || fileError ? button('clear-file', existing ? 'Keep current file' : 'Clear selected file', 'hl-link') : ''}${fileError ? `<p class="hl-error" role="alert">${e(fileError)}</p>` : ''}</section>
      <section class="hl-section"><div class="hl-subhead"><h3>Measurements</h3><span>${plural(draft.results.length, 'row')}</span></div><p class="hl-muted">Copy values and units exactly as printed. Leave missing reference limits blank.</p>${draft.results
        .map(
          (r, i) =>
            `<fieldset class="hl-row"><legend>Measurement ${i + 1}</legend><div class="hl-row-fields">${Object.entries(
              resultFields
            )
              .map(
                ([key, [label, max]]) =>
                  `<label class="hl-field hl-row-${key}">${label}<input type="text" data-do="health-result" data-row="${i}" data-field="${key}" maxlength="${max}" value="${e(r[key])}"></label>`
              )
              .join(
                ''
              )}</div>${button('remove-row', icon('x') + 'Remove', 'hl-link', `data-row="${i}" aria-label="Remove measurement ${i + 1}"`)}</fieldset>`
        )
        .join(
          ''
        )}${button('add-row', icon('plus') + 'Add measurement', 'sd-rowact hl-add-row', draft.results.length >= 200 ? 'disabled' : '')}</section>
      <section class="hl-section"><label class="hl-field"><strong>Observations &amp; questions</strong><span>Record anything you noticed or want to discuss with your clinician.</span><textarea rows="3" maxlength="8000" data-do="health-field" data-field="notes">${e(draft.notes)}</textarea></label></section></div></fieldset>${conflicts() ? `<div class="hl-confirm"><strong>The saved report changed.</strong><p>Your draft is still here. Copy any edits you want to keep, then cancel to see the current archive.</p></div>` : ''}<div class="hl-footer">${button('cancel', 'Cancel', 'sd-rowact', write ? 'disabled' : '')}<button type="submit" class="sd-primary" data-do="health-save"${write || fileError || conflicts() ? ' disabled' : ''}>${icon('save')}${write ? 'Saving…' : 'Save report'}</button></div></form>`
  }
  function render() {
    if (!active || (!loaded && !loadError))
      return '<div class="hl-loading" role="status">Loading health reports…</div>'
    const err = editError || loadError
    const status = err
      ? `<div class="hl-error" role="alert" tabindex="-1" data-health-error>${e(err)} ${loadError ? button('retry', 'Retry') : ''}</div>`
      : notice
        ? `<p class="hl-status" role="status">${e(notice)}</p>`
        : ''
    if (!loaded) return `<div class="hl-workspace">${status}</div>`
    const selectedDoc = selectedReport()
    return `<div class="hl-workspace">${draft ? '' : `<div class="hl-toolbar"><div class="sf-filter" role="group" aria-label="Health view">${['archive', 'trends'].map((k) => button('view', k === 'archive' ? 'Archive' : 'Trends', '', `data-view="${k}" aria-pressed="${view === k}"${write ? ' disabled' : ''}`)).join('')}</div><div class="hl-actions">${remove || write ? '' : '<label class="sd-rowact hl-import" title="Review a Dretva health JSON package">Import report<input data-do="health-import" type="file" accept=".json,application/json" aria-label="Import report package"></label>'}${button('new', icon('plus') + 'Add report', 'sd-primary', write ? 'disabled' : '')}</div></div>`}${status}${draft ? editor() : view === 'trends' ? trendView() : selectedDoc ? `<div class="hl-archive">${reportList()}${detail(selectedDoc)}</div>` : empty('No health reports yet', 'Add a laboratory report to keep its original, measurements and your questions together.')}</div>`
  }
  function click(b) {
    if (!active || write) return false
    const { do: action, id, row } = b.dataset
    switch (action) {
      case 'health-retry':
        return enter()
      case 'health-save':
        return persist('POST')
      case 'health-confirm-delete':
        return persist('DELETE')
      case 'health-new':
        if (!draft) beginEdit(null)
        break
      case 'health-repeat':
        if (!draft && selectedReport()) beginEdit(selectedReport(), true)
        break
      case 'health-edit':
        if (!draft && selectedReport()) beginEdit(selectedReport())
        break
      case 'health-cancel':
        forgetDraft()
        notice = ''
        app.render()
        focus('[data-do="health-edit"], [data-do="health-new"]')
        break
      case 'health-delete':
        if (!draft && selectedReport()) {
          remove = { id: selected, revision: selectedReport().revision }
          app.render()
          focus('[data-do="health-cancel-delete"]')
        }
        break
      case 'health-cancel-delete':
        remove = null
        editError = ''
        app.render()
        focus('[data-do="health-delete"]')
        break
      case 'health-open':
        if (!draft && reports.some((r) => r.id === id)) {
          selected = id
          view = 'archive'
          remove = null
          notice = editError = ''
          app.render()
          focus('#hl-detail-title')
        }
        break
      case 'health-view':
        if (!draft && ['archive', 'trends'].includes(b.dataset.view)) {
          view = b.dataset.view
          remove = null
          notice = editError = ''
          app.render()
          focus('[data-do="health-view"][aria-pressed="true"]')
        }
        break
      case 'health-trend': {
        const r = selectedReport()
        const measurement = r?.results[row]
        if (draft || !measurement) break
        seriesKey = measurementKey(measurement, r.lab)
        view = 'trends'
        remove = null
        notice = editError = ''
        app.render()
        focus('[data-do="health-series"]')
        break
      }
      case 'health-add-row':
        if (draft && draft.results.length < 200) {
          draft.results.push(emptyRow())
          app.render()
          focus(`[data-do="health-result"][data-field="name"][data-row="${draft.results.length - 1}"]`)
        }
        break
      case 'health-remove-row':
        if (draft && Number.isInteger(+row) && draft.results[row]) {
          draft.results.splice(+row, 1)
          app.render()
          focus(
            `[data-do="health-result"][data-row="${Math.min(+row, draft.results.length - 1)}"], [data-do="health-add-row"]`
          )
        }
        break
      case 'health-clear-file':
        if (draft) {
          file = null
          importHash = notice = ''
          fileError = ''
          app.render()
          focus('[data-do="health-original"]')
        }
        break
      default:
        return false
    }
    return true
  }
  function input(target) {
    if (!active || !draft || write) return false
    const { do: action, field, row } = target.dataset
    if (action === 'health-field' && ['date', 'lab', 'title', 'notes'].includes(field))
      draft[field] = target.value
    else if (action === 'health-result' && draft.results[row] && Object.hasOwn(resultFields, field))
      draft.results[row][field] = target.value
    else return false
    return true
  }
  function change(target) {
    if (!active || write) return false
    if (target.dataset.do === 'health-import') return importReport(target.files?.[0])
    if (target.dataset.do === 'health-series') {
      const current = seriesFor(reports)[Number(target.value)]
      if (current) {
        seriesKey = current.key
        app.render()
        focus('[data-do="health-series"]')
      }
      return true
    }
    if (target.dataset.do !== 'health-original' || !draft) return input(target)
    const next = target.files?.[0]
    if (!next) return true
    importHash = notice = ''
    const supported =
      allowedTypes.includes(next.type) ||
      ((!next.type || next.type === 'application/octet-stream') &&
        /\.(?:pdf|jpe?g|png)$/i.test(next.name))
    if (next.size <= 0 || next.size > byteLimit || !supported) {
      file = null
      fileError = 'Choose a non-empty PDF, JPEG or PNG no larger than 3 MiB.'
    } else {
      file = next
      fileError = ''
    }
    app.render()
    focus('[data-do="health-original"]')
    return true
  }
  return {
    enter,
    leave,
    render,
    click,
    change,
    input,
    brief: () =>
      '<div><strong>Health archive</strong><span>Open a report to review its original and your notes. Use Trends to see numeric results over time.</span></div>'
  }
}
