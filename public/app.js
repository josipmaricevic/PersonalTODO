import { today, fmt } from './lib/dates.js'
import { icon } from './lib/icons.js'
import { mountInstrument } from './lib/instrument.js'
import { createWork } from './features/work.js'
import { createFinance } from './features/finance.js'
import { createHealth } from './features/health.js'
import { createReports } from './features/reports.js'
const $ = (s) => document.querySelector(s),
  root = $('#sb-desk'),
  gate = $('#gate'),
  zone = 'Europe/Zagreb'
const esc = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  )
const defaults = ['Work', 'Family', 'Property', 'Vehicles', 'Unsorted']
const colors = ['#afa6ed', '#8bd7bf', '#edb79e', '#f6c880', '#b5cc85', '#91c3e9', '#b9c9d1']
const tabs = [
  ['desk', 'Action desk', 'layout-dashboard'],
  ['projects', 'Projects', 'folders'],
  ['bills', 'Bills', 'receipt'],
  ['expenses', 'Expenses', 'wallet'],
  ['worth', 'Net worth', 'landmark'],
  ['reports', 'Reports', 'notebook-pen'],
  ['health', 'Health', 'activity']
]
const api = (path, method = 'GET', body) =>
  fetch('/api/' + path, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    cache: 'no-store',
    credentials: 'same-origin',
    body: body === undefined ? undefined : JSON.stringify(body)
  })
const originalKeys = (rows = []) => new Set(rows.map((r) => r.billId + '|' + r.month))
let billOriginals = new Set(),
  expenseOriginals = new Set()
let data = null,
  revision = 0,
  active = tabs.some((t) => t[0] === location.hash.slice(1)) ? location.hash.slice(1) : 'desk',
  area = 'All',
  busy = false,
  brief = false,
  capture = false,
  auth = false,
  demo = false,
  day = today(zone),
  hasInstrument = false,
  sessionEpoch = 0
let delivered = new Set()
try {
  delivered = new Set(JSON.parse(sessionStorage.getItem('switchboard:reminders') || '[]'))
} catch {}
const app = {
  get expenseOriginals() {
    return expenseOriginals
  },
  get billOriginals() {
    return billOriginals
  },
  reload: () => load(),
  get data() {
    return data
  },
  get view() {
    return active
  },
  get area() {
    return area
  },
  get areas() {
    return data?.profile?.areas || defaults
  },
  esc,
  icon,
  id: () => crypto.randomUUID(),
  eur: (n) =>
    new Intl.NumberFormat('en-IE', {
      style: 'currency',
      currency: 'EUR',
      minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
      maximumFractionDigits: 2
    }).format(n),
  today: () => today(zone),
  setArea(a) {
    area = ['All', ...app.areas].includes(a) ? a : 'All'
    go('desk')
  },
  go,
  render,
  notice,
  openCapture,
  sessionExpired: () => gateMessage('Sign in', 'Your session has ended. Sign in to continue.', true),
  closeCapture,
  mutate
}
const sessions =
  typeof BroadcastChannel === 'function' ? new BroadcastChannel('switchboard-session') : null
sessions?.addEventListener('message', ({ data: signal }) => {
  if (signal === 'signed-out' && auth && data)
    gateMessage('Sign in', 'You signed out in another tab.', true)
})
const work = createWork(app),
  finance = createFinance(app),
  reports = createReports(app),
  health = createHealth(app)
const section = () =>
  active === 'desk' || active === 'projects'
    ? work
    : active === 'reports'
      ? reports
      : active === 'health'
        ? health
        : finance
const owner = (target) =>
  target.dataset.do?.startsWith('report-')
    ? reports
    : target.dataset.do?.startsWith('fin-')
      ? finance
      : target.dataset.do?.startsWith('work-') || target.closest('[data-work-form]')
        ? work
        : section()
const intro = {
  health: 'Lab reports, original files and measurements over time.',
  bills: 'Monthly payments, due dates and recorded payments.',
  expenses: 'Compare monthly income and estimated expenses. Track spending by payment date.',
  worth: 'Dated personal assets and liabilities. Amounts are private until revealed.',
  reports: 'Weekly, monthly and yearly reviews · Your activity and reflections',
  projects: 'Next actions and dated follow-ups across your projects.',
  desk: 'Your commitments, next actions and follow-ups.'
}
function notice(message) {
  $('#sd-notetext').textContent = message
  $('#sd-note').hidden = !message
}
function go(view, updateURL = true) {
  if (!tabs.some((t) => t[0] === view)) return
  const changed = view !== active
  if (changed) {
    section().leave?.()
    brief = false
    closeCapture(false)
    active = view
  }
  if (updateURL && location.hash !== '#' + active) history.pushState(null, '', '#' + active)
  render()
  if (changed && data) section().enter?.()
}
function openCapture() {
  capture = true
  $('#capture-box').hidden = false
  $('#capture-box').innerHTML = work.capture()
  $('[data-global=capture]').setAttribute('aria-expanded', 'true')
  $('#capture-box input')?.focus()
}
function closeCapture(focus = true) {
  capture = false
  $('#capture-box').hidden = true
  $('#capture-box').replaceChildren()
  $('[data-global=capture]').setAttribute('aria-expanded', 'false')
  if (focus) $('[data-global=capture]').focus()
}
function render() {
  if (!data) return
  const name = data.profile?.name || 'Personal workspace'
  $('#profile-name').textContent = name
  $('#profile-initial').textContent = name.slice(0, 1).toUpperCase()
  const t = tabs.find((v) => v[0] === active)
  root.dataset.view = active
  $('#sd-title').textContent = t[1]
  document.title = t[1] + ' · Dretva'
  $('#sd-intro').innerHTML = section().intro?.(active) || intro[active]
  const date = app.today()
  $('#today-label').textContent = fmt(date, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  })
  $('#today-label').dateTime = date
  $('.sf-tabs')
    .querySelectorAll('button')
    .forEach((b) => {
      const sel = b.dataset.nav === active
      b.setAttribute('aria-selected', String(sel))
      b.tabIndex = sel ? 0 : -1
    })
  $('#sd-areas').innerHTML = ['All', ...app.areas]
    .map(
      (a, i) =>
        '<button data-global="area" data-area="' +
        esc(a) +
        '" aria-pressed="' +
        (a === area) +
        '">' +
        (i
          ? '<span class="sd-areadot" style="--dot:' + colors[(i - 1) % colors.length] + '"></span>'
          : icon('layers')) +
        esc(i ? a : 'All areas') +
        '</button>'
    )
    .join('')
  $('#sd-body').innerHTML = section().render(active)
  $('#sd-body').setAttribute('aria-labelledby', 'tab-' + active)
  $('#sf-brief').hidden = !brief
  $('#sf-brief').innerHTML = brief ? section().brief(active) : ''
  $('[data-global=brief]').setAttribute('aria-expanded', String(brief))
  $('[data-global=brief]').innerHTML = icon('audio-lines') + (brief ? 'Close briefing' : 'Brief me')
  $('#connection').textContent = demo ? 'Demo workspace' : 'Private workspace'
  $('[data-global=logout]').hidden = !auth
}
function gateMessage(title, message, login = false) {
  sessionEpoch++
  section().leave?.()
  data = null
  billOriginals = new Set()
  expenseOriginals = new Set()
  revision = 0
  area = 'All'
  brief = false
  closeCapture(false)
  notice('')
  $('#profile-form').reset()
  $('#profile-form').hidden = true
  for (const selector of [
    '#sd-body',
    '#sf-brief',
    '#sd-areas',
    '#sd-intro',
    '#profile-name',
    '#profile-initial'
  ])
    $(selector).replaceChildren()
  root.hidden = true
  gate.hidden = false
  $('#gate-title').textContent = title
  $('#gate-msg').textContent = message
  $('#login').hidden = !login
  $('#retry').hidden = login
  if (login) $('#login input').focus()
}
async function load(initial = false) {
  const epoch = sessionEpoch
  const r = await api('workspace')
  if (epoch !== sessionEpoch) return false
  if (r.status === 401) {
    gateMessage('Sign in', 'Sign in with the owner email and password.', true)
    return false
  }
  if (!r.ok) {
    const msg = await r.json().catch(() => ({}))
    if (initial) gateMessage('Workspace unavailable', msg.error || 'Please try again.')
    else notice(msg.error || 'Workspace unavailable.')
    return false
  }
  const result = await r.json()
  if (epoch !== sessionEpoch) return false
  billOriginals = originalKeys(result.billOriginals)
  expenseOriginals = new Set(result.expenseOriginals)
  data = result.data
  revision = result.revision
  auth = result.authenticated
  demo = result.demo
  gate.hidden = true
  root.hidden = false
  render()
  section().enter?.()
  if (!hasInstrument) {
    mountInstrument($('.sf-holo'))
    hasInstrument = true
  }
  return true
}
async function mutate(fn) {
  if (!data || busy) {
    notice('Another save is in progress. Try again in a moment.')
    return false
  }
  const epoch = sessionEpoch
  const expected = revision,
    patched = structuredClone(data)
  busy = true
  try {
    fn(patched)
    const r = await api('workspace', 'PUT', { revision: expected, data: patched })
    if (epoch !== sessionEpoch) return false
    if (r.status === 401) {
      gateMessage('Session expired', 'Sign in again to continue.', true)
      return false
    }
    if (r.status === 409) {
      await load()
      notice(
        'Another device changed this workspace. The latest records are loaded. Review your edit before saving again.'
      )
      return false
    }
    if (!r.ok) {
      const e = await r.json().catch(() => ({}))
      notice(e.error || 'Could not confirm your save. Your input is still here.')
      return false
    }
    const out = await r.json()
    if (epoch !== sessionEpoch) return false
    data = patched
    revision = out.revision
    render()
    return true
  } catch (e) {
    notice(
      e instanceof TypeError
        ? 'Connection unavailable. Check your connection before retrying.'
        : e.message || 'Unable to save.'
    )
    return false
  } finally {
    busy = false
  }
}
function exportCopy() {
  const url = URL.createObjectURL(
    new Blob(
      [
        JSON.stringify(
          { format: 'switchboard-backup-v1', exportedAt: new Date().toISOString(), data },
          null,
          2
        )
      ],
      { type: 'application/json' }
    )
  )
  const a = document.createElement('a')
  a.href = url
  a.download = 'dretva-' + app.today() + '.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}
async function notifySettings() {
  if (!('Notification' in window) || !window.isSecureContext) {
    notice(
      'Reminders appear here while the app is open. System notifications require a supported browser and HTTPS or localhost.'
    )
    return
  }
  const result = await Notification.requestPermission()
  notice(
    result === 'granted'
      ? 'System reminders are enabled while Dretva is open.'
      : 'In-app reminders remain available while Dretva is open.'
  )
}
function checkReminders() {
  if (!data) return
  const now = Date.now(),
    paid = new Set(data.payments.map((p) => p.billId + '|' + p.month)),
    names = new Map(data.bills.map((b) => [b.id, b.title]))
  const pendingBills = (data.billReminders || [])
    .filter((r) => names.has(r.billId) && !paid.has(r.billId + '|' + r.month))
    .map((r) => ({ ...r, title: names.get(r.billId) + ' · ' + r.month }))
  const due = [...data.tasks, ...pendingBills].filter(
    (t) =>
      !t.doneAt && t.remindAt && Date.parse(t.remindAt) <= now && !delivered.has(t.id + '|' + t.remindAt)
  )
  if (!due.length) return
  for (const t of due) delivered.add(t.id + '|' + t.remindAt)
  try {
    sessionStorage.setItem('switchboard:reminders', JSON.stringify([...delivered].slice(-1000)))
  } catch {}
  notice(
    due.length === 1
      ? 'Reminder · ' + due[0].title
      : due.length + ' reminders · ' + due.map((t) => t.title).join(', ')
  )
  if ('Notification' in window && Notification.permission === 'granted')
    try {
      new Notification('Dretva reminder', {
        body: 'Open your action desk to review your commitments.',
        tag: 'switchboard-due'
      })
    } catch {}
}
async function refreshOnFocus() {
  if (!data || busy || document.hidden) return
  const epoch = sessionEpoch
  try {
    const r = await api('workspace')
    if (epoch !== sessionEpoch) return
    if (r.status === 401) {
      gateMessage('Sign in', 'Your session has ended.', true)
      return
    }
    if (!r.ok) return
    const latest = await r.json()
    if (epoch !== sessionEpoch || !data) return
    if (latest.revision > revision && !busy) {
      if (
        capture ||
        root.querySelector('#sd-body form,#sd-body textarea,#sd-body [data-do="fin-field"]') ||
        !$('#profile-form').hidden
      ) {
        notice('Changes on another device. Finish your current edit or use Refresh workspace.')
        return
      }
      billOriginals = originalKeys(latest.billOriginals)
      expenseOriginals = new Set(latest.expenseOriginals)
      data = latest.data
      revision = latest.revision
      render()
    }
  } catch {
    /* Current view remains available. */
  }
  checkReminders()
}
$('.sf-tabs').innerHTML = tabs
  .map(
    ([id, label, i]) =>
      '<button role="tab" id="tab-' +
      id +
      '" aria-controls="sd-body" data-nav="' +
      id +
      '">' +
      icon(i) +
      label +
      '</button>'
  )
  .join('')
for (const i of document.querySelectorAll('i[data-lucide]')) i.outerHTML = icon(i.dataset.lucide)
const refresh = document.createElement('button')
refresh.textContent = 'Refresh workspace'
refresh.dataset.global = 'refresh'
$('.shell-tools').prepend(refresh)
root.addEventListener('click', (e) => {
  const b = e.target.closest('button')
  if (!b) return
  if (b.dataset.nav) {
    go(b.dataset.nav)
    $('#tab-' + b.dataset.nav)?.focus({ preventScroll: true })
    return
  }
  if (b.dataset.global) {
    switch (b.dataset.global) {
      case 'settings': {
        const f = $('#profile-form')
        f.hidden = !f.hidden
        if (!f.hidden) {
          f.elements.display.value = data.profile?.name || 'Personal workspace'
          f.elements.areas.value = app.areas.join('\n')
          f.scrollIntoView({ block: 'nearest' })
          f.elements.display.focus()
        }
        break
      }
      case 'area':
        app.setArea(b.dataset.area)
        break
      case 'capture':
        capture ? closeCapture() : openCapture()
        break
      case 'brief':
        brief = !brief
        render()
        break
      case 'dismiss':
        notice('')
        break
      case 'backup':
        exportCopy()
        break
      case 'notifications':
        notifySettings().catch(() => notice('System notifications are unavailable.'))
        break
      case 'refresh':
        load()
          .then((ok) => {
            if (ok) notice('Workspace refreshed.')
          })
          .catch(() => notice('Could not refresh.'))
        break
      case 'logout':
        api('logout', 'POST', {})
          .then((r) => {
            if (r.ok) {
              sessions?.postMessage('signed-out')
              gateMessage('Sign in', 'You are signed out.', true)
              location.reload()
            } else notice('Could not sign out. Retry.')
          })
          .catch(() => notice('Could not sign out. Retry.'))
        break
    }
    return
  }
  if (b.dataset.do)
    Promise.resolve(owner(b).click?.(b, e)).catch(() => notice('The action could not be completed.'))
})
for (const event of ['change', 'input'])
  root.addEventListener(event, (e) => {
    if (e.target instanceof HTMLElement) owner(e.target)[event]?.(e.target, e)
  })
root.addEventListener('submit', (e) => e.preventDefault())
$('#profile-form').addEventListener('submit', async (e) => {
  e.preventDefault()
  const f = e.currentTarget,
    name = f.elements.display.value.trim(),
    typed = f.elements.areas.value
      .split(/\r?\n/)
      .map((x) => x.trim())
      .filter(Boolean),
    areas = [...new Set([...typed, 'Unsorted'])]
  const used = new Set(
    [
      ...data.tasks,
      ...data.projects,
      ...data.bills,
      ...(data.expenses || []),
      ...(data.monthlyEstimates || [])
    ].map((x) => x.area)
  )
  if ([...used].some((v) => !areas.includes(v))) {
    notice('Keep each area already used by a task, project, bill, expense or estimate.')
    return
  }
  if (
    await mutate((d) => {
      d.profile = { name, areas }
    })
  ) {
    if (!areas.includes(area)) area = 'All'
    f.hidden = true
    render()
    notice('Workspace settings saved.')
  }
})
$('.sf-tabs').addEventListener('keydown', (e) => {
  const i = tabs.findIndex((v) => v[0] === active),
    n = tabs.length,
    target =
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? n - 1
          : e.key === 'ArrowRight'
            ? (i + 1) % n
            : e.key === 'ArrowLeft'
              ? (i + n - 1) % n
              : -1
  if (target >= 0) {
    e.preventDefault()
    $('#tab-' + tabs[target][0]).click()
  }
})
window.addEventListener('popstate', () =>
  go(tabs.some((t) => t[0] === location.hash.slice(1)) ? location.hash.slice(1) : 'desk', false)
)
document.addEventListener('keydown', (e) => {
  if (!data || e.defaultPrevented) return
  if (e.key === 'Escape' && capture) {
    closeCapture()
    return
  }
  if (
    e.key.toLowerCase() === 'c' &&
    !e.altKey &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.target.closest('select,textarea,input,[contenteditable=true]')
  ) {
    e.preventDefault()
    openCapture()
  }
})
$('#login').addEventListener('submit', async (e) => {
  e.preventDefault()
  const password = e.currentTarget.elements.password.value,
    email = e.currentTarget.elements.email.value
  try {
    const r = await api('login', 'POST', { email, password })
    if (!r.ok) {
      $('#gate-msg').textContent = (await r.json()).error
      return
    }
    $('#login').reset()
    await load(true)
  } catch {
    gateMessage('Sign in', 'Connection unavailable. Try again.', true)
  }
})
const start = () =>
  load(true)
    .then((ok) => {
      if (ok) checkReminders()
    })
    .catch(() => gateMessage('Workspace unavailable', 'Check your connection and try again.'))
$('#retry').addEventListener('click', start)
window.addEventListener('focus', refreshOnFocus)
window.addEventListener('pageshow', (event) => {
  if (event.persisted) refreshOnFocus()
})
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refreshOnFocus()
})
setInterval(() => {
  if (!data) return
  const d = app.today()
  if (d !== day) {
    day = d
    render()
    void refreshOnFocus()
  }
  checkReminders()
}, 15000)
start()
