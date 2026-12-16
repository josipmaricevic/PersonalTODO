import test from 'node:test'
import assert from 'node:assert/strict'
import { createHealth } from '../public/features/health.js'
import { readHealthPackage } from '../public/lib/health-import.js'
import { pdfDigest } from '../public/lib/bill-batch.js'

async function screen(t, responder) {
  const app = {
    today: () => '2026-03-01',
    id: () => 'new-test-report',
    icon: () => '',
    esc: (s) =>
      String(s ?? '')
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;'),
    render() {},
    notice() {},
    sessionExpired() {
      this.expired = true
    }
  }
  t.mock.method(globalThis, 'fetch', responder)
  const ui = createHealth(app)
  return {
    app,
    ui,
    click: (action, attrs = {}) => ui.click({ dataset: { do: 'health-' + action, ...attrs } }),
    field: (name, value, row) =>
      ui.input({
        dataset: { do: row === undefined ? 'health-field' : 'health-result', field: name, row },
        value
      })
  }
}
const report = {
  id: 'sample-test',
  revision: 1,
  title: 'First <test>',
  lab: 'Example Lab',
  date: '2026-02-01',
  notes: 'A trial note.',
  results: [
    { name: 'Marker A', value: '4.50', unit: 'u', low: '1', high: '5' },
    { name: 'Marker B', value: '<2', unit: 'u', low: '', high: '' }
  ],
  original: { name: 'example.pdf', type: 'application/pdf', size: 45 }
}
const json = (body, status = 200) => Response.json(body, { status })

test('a PDF package is a validated new draft and cannot overwrite a report or silently change its file', async (t) => {
  const bytes = Buffer.from('%PDF-test')
  const { original, ...fields } = report
  const pack = {
    format: 'dretva-health-v1',
    report: { ...fields, revision: 0 },
    original: { name: original.name, sha: await pdfDigest(bytes), base64: bytes.toString('base64') }
  }
  const input = (changes = {}) => new File([JSON.stringify({ ...pack, ...changes })], 'report.json')
  const opened = await readHealthPackage(input(), [])
  assert.deepEqual(opened.report, pack.report)
  assert.deepEqual(Buffer.from(await opened.file.arrayBuffer()), bytes)
  await assert.rejects(readHealthPackage(input(), [report]), /archive already/)
  await assert.rejects(readHealthPackage(input(), [{ ...report, id: 'other' }]), /archive already/)
  await assert.rejects(readHealthPackage(input({ report: fields }), []))
  await assert.rejects(readHealthPackage(input({ report: { ...pack.report, date: '2025-02-29' } }), []))
  await assert.rejects(
    readHealthPackage(input({ original: { ...pack.original, sha: 'a'.repeat(64) } }), [])
  )
  await assert.rejects(
    readHealthPackage(input({ original: { ...pack.original, name: '../file.pdf' } }), [])
  )
  let posts = 0
  const { ui, click } = await screen(t, async (_, req) => {
    if (req.method === 'POST') posts++
    return json({ reports: [] })
  })
  await ui.enter()
  const change = () => ui.change({ dataset: { do: 'health-import' }, files: [input()] })
  await change()
  assert.match(ui.render(), /Nothing has been uploaded/)
  await click('cancel')
  assert.doesNotMatch(ui.render(), /example\.pdf/)
  const late = change()
  ui.leave()
  await late
  await ui.enter()
  assert.doesNotMatch(ui.render(), /example\.pdf/)
  assert.equal(posts, 0)
})

test('typing and choosing an original survive a refresh and adding another measurement', async (t) => {
  let saved
  const { ui, click, field } = await screen(t, async (_, req) => {
    if (req.method !== 'POST') return json({ reports: [] })
    const r = JSON.parse(req.body.get('report'))
    saved = { r, file: req.body.get('original') }
    return json({ report: { ...r, revision: 1, original: null } })
  })
  await ui.enter()
  await click('new')
  field('title', 'Private test')
  field('lab', 'Test lab')
  field('date', '2026-02-01')
  field('notes', 'Ask at next visit')
  const file = new File(['%PDF-test'], 'trial.pdf', { type: 'application/pdf' })
  ui.change({ dataset: { do: 'health-original' }, files: [file] })
  await click('add-row')
  field('name', 'Marker', 0)
  field('value', 'Not detected', 0)
  await ui.enter()
  assert.match(ui.render(), /trial\.pdf/)
  assert.match(ui.render(), /Not detected/)
  await click('save')
  assert.equal(saved.file.name, 'trial.pdf')
  assert.equal(saved.r.results[0].value, 'Not detected')
  assert.equal(saved.r.notes, 'Ask at next visit')
  assert.match(ui.render(), /Private test/)
  ui.leave()
  assert.doesNotMatch(ui.render(), /Private test/)
})
test('report and trend views preserve source precision, escape titles and link to the private reader and original download', async (t) => {
  const { ui, click } = await screen(t, async () => json({ reports: [report] }))
  await ui.enter()
  assert.match(ui.render(), /First &lt;test&gt;/)
  assert.doesNotMatch(ui.render(), /First <test>/)
  assert.match(ui.render(), /&lt;2/)
  assert.match(
    ui.render(),
    /data-do="health-download" href="\/api\/health\?id=sample-test&amp;original=1&amp;download=1"/
  )
  await click('view', { view: 'trends' })
  const html = ui.render()
  assert.match(html, /4\.50/)
  assert.match(html, /data-do="health-preview"/)
  assert.match(html, /data-do="health-preview" href="\/original\.html\?id=sample-test" target="_blank"/)
  assert.doesNotMatch(html, /Marker B/)
})
test('an expired or stale request cannot repopulate a closed tab', async (t) => {
  let release
  const { app, ui } = await screen(
    t,
    () =>
      new Promise((resolve) => {
        release = resolve
      })
  )
  const pending = ui.enter()
  ui.leave()
  release(json({ reports: [report] }))
  await pending
  assert.doesNotMatch(ui.render(), /Example Lab/)
  const unauthorized = ui.enter()
  release(json({}, 401))
  await unauthorized
  assert.equal(app.expired, true)
})
test('deletion requires a second action and uses the selected revision', async (t) => {
  let deleted = ''
  const { ui, click } = await screen(t, async (url, req) => {
    if (req.method === 'DELETE') deleted = String(url)
    return json({ reports: [report] })
  })
  await ui.enter()
  await click('delete')
  assert.equal(deleted, '')
  await click('cancel-delete')
  await click('confirm-delete')
  assert.equal(deleted, '')
  await click('delete')
  await click('confirm-delete')
  assert.match(deleted, /revision=1/)
  assert.doesNotMatch(ui.render(), /Example Lab/)
})

test('trend comparison shows the last two dates and avoids inferring order for tied readings', async (t) => {
  const later = {
    ...report,
    id: 'later',
    date: '2026-03-01',
    results: [{ ...report.results[0], value: '4.90' }]
  }
  let records = [report, later]
  const { ui, click } = await screen(t, async () => json({ reports: records }))
  await ui.enter()
  await click('view', { view: 'trends' })
  const summary = (html) => html.match(/<p class="hl-comparison">(.*?)<\/p>/s)?.[1] || ''
  assert.match(summary(ui.render()), /4\.50 u.*1 Feb 2026.*4\.90 u.*1 Mar 2026/s)
  records = [...records, { ...later, id: 'another', results: [{ ...report.results[0], value: '8.1' }] }]
  await ui.enter()
  assert.doesNotMatch(summary(ui.render()), /Latest/)
  assert.match(summary(ui.render()), /multiple results/i)
})

test('an invalid attachment can be cleared, and a PDF without an OS MIME type can be selected', async (t) => {
  const { ui, click } = await screen(t, async () => json({ reports: [] }))
  await ui.enter()
  await click('new')
  const choose = (file) => ui.change({ dataset: { do: 'health-original' }, files: [file] })
  choose(new File(['x'], 'file.txt', { type: 'text/plain' }))
  assert.match(ui.render(), /data-do="health-clear-file"/)
  assert.match(ui.render(), /data-do="health-save" disabled/)
  await click('clear-file')
  assert.doesNotMatch(ui.render(), /data-do="health-save" disabled/)
  choose(new File(['%PDF-test'], 'trial.PDF', { type: '' }))
  assert.match(ui.render(), /trial\.PDF/)
  assert.doesNotMatch(ui.render(), /data-do="health-save" disabled/)
})

test('repeating a panel creates an unsaved draft with only its laboratory and measurement names and units', async (t) => {
  const writes = []
  const { ui, click, field } = await screen(t, async (_, req) => {
    if (req.method === 'GET') return json({ reports: [report] })
    const saved = JSON.parse(req.body.get('report'))
    writes.push({ saved, file: req.body.get('original') })
    return json({ report: { ...saved, revision: 1, original: null } })
  })
  await ui.enter()
  assert.match(ui.render(), /data-do="health-repeat"/)
  await click('repeat')
  await ui.enter()
  const html = ui.render()
  assert.match(html, /check the units/i)
  assert.doesNotMatch(html, /First &lt;test&gt;|example\.pdf|A trial note\.|2026-02-01|4\.50|&lt;2/)
  await click('save')
  assert.equal(writes.length, 0)
  field('date', '2026-03-01')
  field('title', 'Follow-up')
  field('value', '8', 0)
  field('value', 'Not detected', 1)
  await click('save')
  assert.deepEqual(writes, [
    {
      file: null,
      saved: {
        id: 'new-test-report',
        revision: 0,
        lab: 'Example Lab',
        date: '2026-03-01',
        title: 'Follow-up',
        notes: '',
        results: [
          { name: 'Marker A', value: '8', unit: 'u', low: '', high: '' },
          { name: 'Marker B', value: 'Not detected', unit: 'u', low: '', high: '' }
        ]
      }
    }
  ])
  assert.doesNotMatch(ui.render(), /check the units/i)
})
