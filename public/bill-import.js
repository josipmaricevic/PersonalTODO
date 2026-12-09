import { prepareBillBatch, pdfDigest } from './lib/bill-batch.js'
const el = (id) => document.getElementById(id)
const pick = el('package'),
  submit = el('attach'),
  status = (msg) => {
    el('status').textContent = msg
  }
let selected = null,
  rows = [],
  busy = false,
  generation = 0
function clear() {
  generation++
  pick.value = ''
  selected = null
  rows = []
  el('matches').replaceChildren()
  submit.hidden = true
}
async function call(path, opts = {}) {
  const res = await fetch(path, {
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    ...opts
  })
  if (res.status === 401) throw Error('Return to Bills and sign in, then reopen this page.')
  if (!res.ok)
    throw Error(
      (await res.json().catch(() => ({}))).error || 'The request failed. Check your connection.'
    )
  return res
}
async function validate(file) {
  const { data } = await (await call('/api/workspace')).json()
  return prepareBillBatch(file, data)
}
pick.onchange = async () => {
  if (busy) return
  const file = pick.files[0],
    ticket = ++generation
  selected = null
  rows = []
  submit.hidden = true
  el('matches').replaceChildren()
  if (!file) return status('No file selected.')
  status('Checking the package against your Bills register…')
  try {
    const checked = await validate(file)
    if (ticket !== generation) return
    selected = file
    rows = checked
    for (const row of rows) {
      const li = document.createElement('li')
      li.textContent =
        row.title +
        ' · ' +
        row.month +
        ' · ' +
        new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' }).format(row.cents / 100)
      el('matches').append(li)
    }
    const docs = new Set(rows.map((r) => r.sha)).size
    status(
      docs +
        ' PDF' +
        (docs === 1 ? '' : 's') +
        ' matched to ' +
        rows.length +
        ' payments. Nothing has been uploaded.'
    )
    submit.hidden = false
  } catch (e) {
    if (ticket === generation) status(e.message)
  }
}
submit.onclick = async () => {
  if (!selected || !rows.length || busy) return
  busy = true
  pick.disabled = true
  submit.disabled = true
  let done = 0
  const ticket = generation
  try {
    const checked = await validate(selected)
    for (const row of checked) {
      if (ticket !== generation) return
      status('Attaching original ' + (done + 1) + ' of ' + checked.length + '…')
      const url = '/api/bill-original?' + new URLSearchParams({ billId: row.id, month: row.month })
      await call(url, {
        method: 'POST',
        headers: { 'content-type': 'application/pdf' },
        body: row.bytes
      })
      const saved = await (await call(url)).arrayBuffer()
      if ((await pdfDigest(saved)) !== row.sha) throw Error('The saved original could not be verified.')
      done++
    }
    if (ticket === generation) {
      clear()
      status(done + ' payment links verified. Your originals are available in Bills.')
    }
  } catch (e) {
    if (ticket === generation)
      status(
        done + ' verified before stopping. ' + e.message + ' You can safely retry the same package.'
      )
  } finally {
    busy = false
    pick.disabled = false
    submit.disabled = false
  }
}
if ('BroadcastChannel' in window) {
  const session = new BroadcastChannel('switchboard-session')
  session.onmessage = (e) => {
    if (e.data === 'signed-out') {
      clear()
      status('Signed out. Return to Bills to sign in.')
    }
  }
}
window.addEventListener('pagehide', clear)
