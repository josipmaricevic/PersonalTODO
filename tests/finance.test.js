import test from 'node:test'
import assert from 'node:assert/strict'
import { createFinance, openOccurrences, recordPayment } from '../public/features/finance.js'
import { spendingForMonth } from '../public/lib/expenses.js'

const rent = {
  id: 'rent',
  title: 'Rent',
  area: 'Family',
  cents: 51055,
  day: 31,
  startMonth: '2023-12',
  endMonth: '2024-02'
}
const water = {
  id: 'water',
  title: 'Water',
  area: 'Property',
  cents: 1254,
  day: 1,
  startMonth: '2024-01',
  endMonth: ''
}
const april = {
  id: 'april',
  title: 'April snapshot',
  date: '2024-04-30',
  holdings: [
    { id: 'asset', title: 'Company share', kind: 'asset', cents: 750050, valuedAt: '2024-03-15' },
    { id: 'loan', title: 'Loan', kind: 'liability', cents: 120055, valuedAt: '2024-04-30' }
  ]
}
const blank = () => ({ bills: [], payments: [], snapshots: [] })
function desk(data = blank(), date = '2024-05-01') {
  const app = {
    data,
    view: 'bills',
    area: 'All',
    areas: ['Family', 'Property', 'Unsorted'],
    today: () => date,
    id: () => crypto.randomUUID(),
    esc: (s) =>
      String(s)
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;'),
    icon: () => '',
    eur: (v) => '€' + v.toFixed(2),
    render() {},
    notice() {},
    async mutate(fn) {
      const next = structuredClone(app.data)
      fn(next)
      app.data = next
      return true
    }
  }
  const f = createFinance(app)
  return {
    app,
    f,
    button: (action, fields = {}) => f.click({ dataset: { do: 'fin-' + action, ...fields } }),
    field: (field, value, id) => f.input({ dataset: { do: 'fin-field', field, id }, value }),
    select: (action, value) => f.change({ dataset: { do: 'fin-' + action }, value })
  }
}

test('carries unpaid months across the year, skips paid months, sorts by due date and clamps leap February', () => {
  const data = {
    ...blank(),
    bills: [rent, water],
    payments: [{ id: 'p', billId: 'rent', month: '2024-01', cents: 51055, paidAt: '2024-01-30' }]
  }
  const out = openOccurrences(data, '2024-03-01')
  assert.deepEqual(
    out.map((x) => [x.billId, x.due]),
    [
      ['rent', '2023-12-31'],
      ['water', '2024-01-01'],
      ['water', '2024-02-01'],
      ['rent', '2024-02-29'],
      ['water', '2024-03-01']
    ]
  )
  assert.deepEqual(out[0], {
    billId: 'rent',
    title: 'Rent',
    area: 'Family',
    cents: 51055,
    month: '2023-12',
    due: '2023-12-31'
  })
})

test('includes scheduled occurrences later this month, clamps ordinary February and excludes future months', () => {
  const out = openOccurrences(
    { ...blank(), bills: [{ ...rent, startMonth: '2025-02', endMonth: '' }] },
    '2025-02-01'
  )
  assert.deepEqual(
    out.map((x) => x.due),
    ['2025-02-28']
  )
})

test('payment freezes the amount, counts an occurrence once and leaves holdings untouched', () => {
  const data = { ...blank(), bills: [{ ...rent }], snapshots: [structuredClone(april)] }
  const [dec, jan] = openOccurrences(data, '2024-01-01')
  recordPayment(data, dec, '2024-01-01')
  data.bills[0].cents = 54000
  recordPayment(data, dec, '2024-01-02')
  assert.equal(data.payments.length, 1)
  assert.deepEqual(data.payments[0], {
    id: data.payments[0].id,
    billId: 'rent',
    month: '2023-12',
    paidAt: '2024-01-01',
    cents: 51055
  })
  assert.match(data.payments[0].id, /^[\da-f-]{36}$/i)
  assert.deepEqual(openOccurrences(data, '2024-01-02'), [{ ...jan, cents: 54000 }])
  assert.deepEqual(data.snapshots, [april])
})

test('register keeps prior unpaid bills visible and reopens only the selected payment', async () => {
  const { app, f, button, select } = desk({ ...blank(), bills: [rent], payments: [] }, '2024-01-01')
  assert.match(f.render('bills'), /Overdue/)
  await button('pay', { id: 'rent', month: '2023-12' })
  await button('pay', { id: 'rent', month: '2024-01' })
  app.data.bills[0].cents = 55555
  await select('month', '2023-12')
  assert.match(f.render('bills'), /€510.55/)
  await button('reopen', { id: 'rent', month: '2023-12' })
  assert.deepEqual(
    app.data.payments.map((p) => p.month),
    ['2024-01']
  )
  assert.match(f.render('bills'), /€555.55/)
})

test('bill editor stores exact cents and rejects an end month before the first bill', async () => {
  const { app, button, field } = desk()
  await button('bill-new')
  field('title', 'Internet')
  field('area', 'Property')
  field('euros', '16,01')
  field('day', '31')
  field('startMonth', '2024-05')
  field('endMonth', '2024-04')
  await button('bill-save')
  assert.equal(app.data.bills.length, 0)
  field('endMonth', '2024-08')
  await button('bill-save')
  assert.deepEqual(app.data.bills, [
    {
      id: app.data.bills[0].id,
      title: 'Internet',
      area: 'Property',
      cents: 1601,
      day: 31,
      startMonth: '2024-05',
      endMonth: '2024-08'
    }
  ])
  await button('bill-edit', { id: app.data.bills[0].id })
  field('euros', '17.66')
  await button('bill-save')
  assert.equal(app.data.bills.length, 1)
  assert.equal(app.data.bills[0].cents, 1766)
})

test('snapshot selection starts private and uses the dated personal share for assets less liabilities', async () => {
  const { f, button, select } = desk({
    ...blank(),
    snapshots: [april, { id: 'march', date: '2024-03-31', holdings: [] }]
  })
  assert.doesNotMatch(f.render('worth'), /7500.50|6299.95|1200.55/)
  await button('reveal')
  assert.match(f.render('worth'), /€6299.95/)
  await select('snapshot', 'march')
  assert.doesNotMatch(f.render('worth'), /Company share|€0.00|6299.95/)
})

test('manual holdings persist as independent dated snapshots and validate each valuation date', async () => {
  const { app, f, button, field } = desk({ ...blank(), snapshots: [structuredClone(april)] })
  await button('snapshot-copy', { id: 'april' })
  field('date', '2024-05-01')
  field('euros', '8100.50', 'asset')
  field('valuedAt', '2024-05-02', 'asset')
  await button('snapshot-save')
  assert.equal(app.data.snapshots.length, 1)
  field('valuedAt', '2024-05-01', 'asset')
  await button('holding-add')
  const ids = [...f.render('worth').matchAll(/data-field="title" data-id="([^"]+)"/g)].map((m) => m[1])
  const id = ids.find((i) => !['asset', 'loan'].includes(i))
  assert.ok(id, 'added holding accepts its own valuation')
  field('title', 'Second loan', id)
  field('kind', 'liability', id)
  field('euros', '45.05', id)
  field('valuedAt', '2024-04-30', id)
  await button('snapshot-save')
  assert.deepEqual(app.data.snapshots[0], april)
  const next = app.data.snapshots[1]
  assert.equal(next.date, '2024-05-01')
  assert.notEqual(next.id, april.id)
  assert.deepEqual(
    next.holdings.map((h) => [h.kind, h.cents, h.valuedAt]),
    [
      ['asset', 810050, '2024-05-01'],
      ['liability', 120055, '2024-04-30'],
      ['liability', 4505, '2024-04-30']
    ]
  )
  await button('snapshot-edit', { id: next.id })
  field('euros', '8012.09', 'asset')
  await button('snapshot-save')
  assert.equal(app.data.snapshots.length, 2)
  assert.equal(app.data.snapshots[1].holdings[0].cents, 801209)
  assert.equal(app.data.snapshots[0].holdings[0].cents, 750050)
})

test('a refused save keeps the draft editable and can be retried', async () => {
  const { app, f, button, field } = desk()
  let markup = ''
  app.render = () => {
    markup = f.render('bills')
  }
  await button('bill-new')
  field('title', 'Internet')
  field('area', 'Property')
  field('euros', '21.09')
  const persist = app.mutate
  app.mutate = async () => {
    app.render()
    return false
  }
  await button('bill-save')
  assert.match(markup, /value="Internet"/)
  assert.doesNotMatch(markup, /data-do="fin-bill-save"[^>]*disabled/)
  app.mutate = persist
  await button('bill-save')
  assert.equal(app.data.bills[0].cents, 2109)
})

test('removing a mistaken schedule requires confirmation and leaves paid schedules intact', async () => {
  const { app, button } = desk({
    ...blank(),
    bills: [rent, water],
    payments: [{ id: 'p', billId: 'water', month: '2024-01', paidAt: '2024-01-19', cents: 1254 }]
  })
  await button('bill-edit', { id: 'rent' })
  await button('bill-remove')
  assert.equal(app.data.bills.length, 2)
  await button('bill-remove-confirm')
  assert.deepEqual(
    app.data.bills.map((b) => b.id),
    ['water']
  )
  await button('bill-edit', { id: 'water' })
  await button('bill-remove')
  await button('bill-remove-confirm')
  assert.deepEqual(
    app.data.bills.map((b) => b.id),
    ['water']
  )
  assert.equal(app.data.payments[0].billId, 'water')
})

test('two separate snapshots on the same day stay selectable', async () => {
  const { app, f, button, field, select } = desk(
    { ...blank(), snapshots: [structuredClone(april)] },
    '2024-04-30'
  )
  await button('snapshot-copy', { id: 'april' })
  field('euros', '4800.50', 'asset')
  await button('snapshot-save')
  assert.equal(app.data.snapshots.length, 2)
  await select('snapshot', app.data.snapshots[1].id)
  await button('reveal')
  assert.match(f.render('worth'), /€3599.95/)
  await select('snapshot', 'april')
  await button('reveal')
  assert.match(f.render('worth'), /€6299.95/)
})

test('original PDF link stays with its specific occurrence, including after payment', async () => {
  const { app, f, button, select } = desk({ ...blank(), bills: [rent] }, '2024-01-01')
  app.billOriginals = new Set(['rent|2023-12'])
  const link = 'original.html?billId=rent&amp;month=2023-12'
  assert.ok(f.render('bills').includes(link))
  assert.ok(!f.render('bills').includes('original.html?billId=rent&amp;month=2024-01'))
  await button('pay', { id: 'rent', month: '2023-12' })
  await select('month', '2023-12')
  assert.ok(f.render('bills').includes(link))
  assert.match(f.render('bills'), /View original PDF/)
})

test('recorded purchases stay out of unpaid bills and estimates never book future costs', async () => {
  const { app, f, button, field, select } = desk(
    { ...blank(), tasks: [], billReminders: [] },
    '2026-04-14'
  )
  await button('expense-new')
  field('title', 'Car fuel')
  field('euros', '87,62')
  field('area', 'Property')
  field('note', 'Sample station · 51 L')
  field('usual', '1')
  field('high', '2')
  await button('expense-save')
  assert.equal(app.data.expenses.length, 1)
  const [entry] = app.data.expenses
  assert.deepEqual(entry, {
    id: entry.id,
    title: 'Car fuel',
    cents: 8762,
    date: '2026-04-14',
    area: 'Property',
    note: 'Sample station · 51 L',
    usual: 1,
    high: 2
  })
  assert.deepEqual(openOccurrences(app.data, '2027-01-01'), [])
  for (const key of ['bills', 'tasks', 'billReminders', 'payments']) assert.deepEqual(app.data[key], [])
  assert.match(f.render('expenses'), /€87.62 – €175.24/)
  await select('expense-month', '2026-05')
  assert.match(f.render('expenses'), /€87.62 – €175.24/)
  assert.match(f.render('expenses'), /No purchases recorded/)
  assert.doesNotMatch(f.render('bills'), /Car fuel/)
  assert.equal(app.data.expenses.length, 1)
  await button('expense-edit', { id: entry.id })
  field('euros', '86.01')
  await button('expense-save')
  assert.equal(app.data.expenses.length, 1)
  assert.equal(app.data.expenses[0].cents, 8601)
})
test('expense totals follow actual transaction dates and count repeat purchases once each', async () => {
  const sample = { title: 'Coffee', note: '', area: 'Family', usual: 1, high: 2 }
  const { app, f, select } = desk(
    {
      ...blank(),
      expenses: [
        { ...sample, id: 'a', cents: 505, date: '2026-04-07' },
        { ...sample, id: 'b', cents: 795, date: '2026-04-08' },
        { ...sample, id: 'c', cents: 1100, date: '2026-05-01' }
      ],
      bills: [water],
      payments: [{ id: 'p', billId: 'water', month: '2026-03', cents: 650, paidAt: '2026-04-01' }]
    },
    '2026-05-01'
  )
  await select('expense-month', '2026-04')
  const html = f.render('expenses')
  assert.match(html, /€19.50/)
  assert.match(html, /€6.50 – €13.00/)
  assert.equal(html.split('€6.50 – €13.00').length, 2)
  const april = spendingForMonth(app.data, '2026-04')
  assert.deepEqual([april.low, april.high, april.total], [1904, 2554, 1950])
  await select('expense-month', '2026-03')
  const march = spendingForMonth(app.data, '2026-03')
  assert.deepEqual([march.scheduledBills, march.billsPaid, march.total], [650, 0, 0])
  assert.match(f.render('expenses'), /class="fin-forecast-total">€6.50</)
  assert.match(f.render('expenses'), /class="sf-big">€0.00</)
  assert.doesNotMatch(f.render('expenses'), /Coffee/)
})

test('paying or reopening a bill updates spending but never adds a second forecast entry', async () => {
  const { app, f, button } = desk({ ...blank(), bills: [rent, water] }, '2024-01-03')
  const summary = (month = '2024-01') => spendingForMonth(app.data, month)
  assert.equal(summary('2023-12').low, 51055)
  assert.equal(summary('2024-03').low, 1254)
  const check = (paid) => {
    const s = summary()
    assert.deepEqual([s.low, s.high, s.recorded, s.billRows.length], [52309, 52309, paid, 2])
    assert.match(f.brief('expenses'), /€523.09 in bills/)
  }
  check(0)
  const row = { id: 'water', month: '2024-01' }
  await button('pay', row)
  check(1254)
  app.data.bills[1].cents = 1500
  check(1254)
  assert.equal(summary('2024-02').low, 52555)
  app.data.bills[1].cents = 1254
  await button('reopen', row)
  check(0)
})

test('one-off flexible bill replaces an estimate for that month and area only', async () => {
  const plan = { id: 'p', title: ' WATER ', area: 'Property', cents: 1000, startMonth: '2023-12' }
  const { app, f, button, field } = desk({ ...blank(), monthlyEstimates: [plan] }, '2024-01-20')
  await button('bill-new')
  field('title', 'Water')
  field('area', 'Property')
  field('euros', '12.54')
  field('day', '17')
  field('endMonth', '2024-01')
  f.input({ dataset: { do: 'fin-field', field: 'flexible' }, checked: true })
  await button('bill-save')
  assert.equal(app.data.bills[0].flexible, true)
  assert.match(f.render('bills'), /Flexible/)
  assert.doesNotMatch(f.render('bills'), /Overdue/)
  assert.equal(spendingForMonth(app.data, '2024-01').low, 1254)
  assert.equal(spendingForMonth(app.data, '2024-02').low, 1000)
  app.data.bills.push({ ...water })
  app.data.monthlyEstimates.push({ ...plan, id: 'other', area: 'Family' })
  assert.equal(spendingForMonth(app.data, '2024-01').high, 3508)
  delete app.data.monthlyEstimates
  app.data.expenses = [{ ...plan, date: '2024-01-02', usual: 1, high: 2 }]
  assert.equal(spendingForMonth(app.data, '2024-01').high, 2508)
})

test('income changes the forecast balance only and allows a new rate after the old one ends', async () => {
  const { app, f, button, field } = desk({ ...blank(), bills: [rent] }, '2023-12-01')
  const add = async (start, amount) => {
    await button('income-new')
    field('title', 'Salary')
    field('euros', amount)
    field('startMonth', start)
    await button('expense-save')
  }
  await add('2023-12', '410,50')
  const [income] = app.data.monthlyIncome
  assert.equal(income.cents, 41050)
  assert.equal(spendingForMonth(app.data, '2023-11').income, 0)
  assert.match(f.render('expenses'), /Gap after listed income/)
  await add('2024-01', '550')
  assert.match(f.render('expenses'), /overlapping month/)
  assert.equal(app.data.monthlyIncome.length, 1)
  await button('cancel')
  await button('income-edit', { id: income.id })
  field('endMonth', '2023-12')
  await button('expense-save')
  await add('2024-01', '550')
  const jan = spendingForMonth(app.data, '2024-01')
  assert.deepEqual([jan.balanceLow, jan.balanceHigh, jan.total, jan.low], [3945, 3945, 0, 51055])
  assert.equal(spendingForMonth(app.data, '2023-12').balanceLow, -10005)
  await button('income-edit', { id: income.id })
  await button('estimate-remove')
  await button('estimate-remove-confirm')
  assert.equal(app.data.monthlyIncome.length, 1)
  assert.equal(app.data.monthlyEstimates, undefined)
  assert.deepEqual(app.data.payments, [])
})

test('a manual estimate carries forward without payments, purchases, tasks or reminders', async () => {
  const { app, f, button, field, select } = desk({
    ...blank(),
    tasks: [],
    expenses: [],
    billReminders: []
  })
  const initial = structuredClone(app.data)
  await button('estimate-new')
  field('title', 'Travel')
  field('area', 'Family')
  field('euros', '110,15')
  field('startMonth', '2024-13')
  await button('expense-save')
  assert.deepEqual(app.data, initial)
  field('startMonth', '2024-12')
  await button('expense-save')
  const [entry] = app.data.monthlyEstimates
  assert.deepEqual(app.data, {
    ...initial,
    monthlyEstimates: [
      { id: entry.id, title: 'Travel', area: 'Family', startMonth: '2024-12', cents: 11015 }
    ]
  })
  assert.match(f.render('expenses'), /€110.15 \/ month/)
  await select('expense-month', '2024-11')
  assert.doesNotMatch(f.render('expenses'), /Travel/)
  await select('expense-month', '2026-01')
  assert.match(f.render('expenses'), /€110.15 \/ month/)
  assert.equal(spendingForMonth(app.data, '2026-01').total, 0)
  await button('estimate-new')
  field('title', ' TRAVEL ')
  field('area', 'Family')
  field('euros', '200')
  await button('expense-save')
  assert.match(f.render('expenses'), /already exists/)
  assert.equal(app.data.monthlyEstimates.length, 1)
  await button('cancel')
  await button('estimate-edit', { id: entry.id })
  field('euros', '120')
  await button('expense-save')
  assert.equal(app.data.monthlyEstimates[0].cents, 12000)
  await button('estimate-edit', { id: entry.id })
  await button('estimate-remove')
  assert.equal(app.data.monthlyEstimates.length, 1)
  await button('estimate-remove-confirm')
  assert.deepEqual(app.data, { ...initial, monthlyEstimates: [] })
})

test('manual amounts override only the matching forecast and leave real spending intact', () => {
  const sample = { title: 'Train', area: 'Family', usual: 2, high: 3, cents: 800, note: '' }
  const data = {
    monthlyEstimates: [{ id: 'm', title: 'train', area: 'Family', startMonth: '2025-01', cents: 4000 }],
    expenses: [
      { ...sample, id: 'a', date: '2024-12-01' },
      { ...sample, id: 'b', date: '2025-01-03' },
      { ...sample, id: 'c', date: '2025-01-04', area: 'Work' }
    ],
    payments: [{ id: 'p', billId: 'water', month: '2024-12', cents: 650, paidAt: '2025-01-01' }]
  }
  const prev = spendingForMonth(data, '2024-12')
  assert.equal(prev.estimates.length, 1)
  assert.equal(prev.manualEstimates.length, 0)
  const next = spendingForMonth(data, '2025-01')
  assert.deepEqual(next.manualEstimates, data.monthlyEstimates)
  assert.deepEqual(
    next.estimates.map((e) => e.latest.area),
    ['Work']
  )
  assert.equal(next.total, 2250)
})

test('link an existing estimate once, protect hidden amounts and keep historical snapshots selectable', async () => {
  const data = {
    ...blank(),
    snapshots: [structuredClone(april)],
    monthlyEstimates: [
      {
        id: 'plan',
        area: 'Property',
        title: 'Loan',
        cents: 25000,
        startMonth: '2024-05'
      }
    ]
  }
  const { app, f, button, field, select } = desk(data, '2024-05-22')
  await button('estimate-edit', { id: 'plan' })
  await select('loan-link', 'loan')
  field('loanDay', '20')
  field('euros', '20')
  field('annualRate', '30')
  await button('expense-save')
  assert.match(f.render('expenses'), /cover interest/)
  field('euros', '250')
  field('annualRate', '6,00')
  await button('expense-save')
  assert.equal(app.data.monthlyEstimates.length, 1)
  assert.deepEqual(app.data.monthlyEstimates[0].loan, { holdingId: 'loan', rateBps: 600, day: 20 })
  assert.match(f.render('expenses'), /Loan payments \(estimated\)/)
  assert.match(f.brief('expenses'), /projected loan payments/)
  assert.doesNotMatch(f.render('worth'), /€1200.55|€956.55|€6543.95|Next instalment/)
  await button('reveal')
  assert.match(f.render('worth'), /€6543.95/)
  assert.match(f.render('worth'), /Next instalment/)
  await select('snapshot', 'april')
  await button('reveal')
  assert.match(f.render('worth'), /€6299.95/)
  assert.doesNotMatch(f.render('worth'), /Next instalment/)
  await select('snapshot', '')
  await button('snapshot-copy', { id: 'april' })
  await button('snapshot-save')
  await button('reveal')
  assert.match(f.render('worth'), /€6543.95/)
  assert.deepEqual(app.data.snapshots[0], april)
  assert.deepEqual(app.data.snapshots[1].holdings, april.holdings)
})
