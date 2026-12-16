import { eligible, occurrence, order, monthlyRows } from '../lib/bills.js'
import { estimateKey, overlappingIncome, spendingForMonth } from '../lib/expenses.js'
import { fmt, validDate } from '../lib/dates.js'
import { currentSnapshot, latestSnapshot, monthlyInterest, dueDate } from '../lib/loans.js'

const monthOf = (date) => date.slice(0, 7)
const validMonth = (v) =>
  typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v) && validDate(v + '-01')
const pad = (n) => String(n).padStart(2, '0')
const indexOfMonth = (m) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1
const atMonth = (i) => String(Math.floor(i / 12)).padStart(4, '0') + '-' + pad((i % 12) + 1)
const fullDate = (date) => fmt(date, { day: 'numeric', month: 'short', year: 'numeric' })
const monthLabel = (month) => fmt(month + '-01', { month: 'long', year: 'numeric' })
const sum = (rows) => rows.reduce((total, row) => total + row.cents, 0)

export function openOccurrences(data, asOf) {
  if (!validDate(asOf)) return []
  const through = indexOfMonth(monthOf(asOf))
  const paid = new Set(data.payments.map((p) => p.billId + '|' + p.month)),
    rows = []
  for (const bill of data.bills) {
    const last = bill.endMonth ? Math.min(through, indexOfMonth(bill.endMonth)) : through
    for (let i = indexOfMonth(bill.startMonth); i <= last; i++) {
      const month = atMonth(i)
      if (!paid.has(bill.id + '|' + month)) rows.push(occurrence(bill, month))
    }
  }
  return rows.sort(order)
}

export function recordPayment(draft, entry, date) {
  if (!entry || !validDate(date) || !validMonth(entry.month)) return false
  if (draft.payments.some((p) => p.billId === entry.billId && p.month === entry.month)) return false
  const bill = draft.bills.find((b) => b.id === entry.billId)
  if (!bill || !eligible(bill, entry.month)) return false
  draft.payments.push({
    id: crypto.randomUUID(),
    billId: bill.id,
    month: entry.month,
    paidAt: date,
    cents: bill.cents
  })
  return true
}

function nextUnpaid(data, afterMonth) {
  const paid = new Set(data.payments.map((p) => p.billId + '|' + p.month)),
    candidates = []
  for (const b of data.bills) {
    let i = Math.max(indexOfMonth(b.startMonth), indexOfMonth(afterMonth) + 1)
    const last = b.endMonth ? indexOfMonth(b.endMonth) : 119999
    while (i <= last && paid.has(b.id + '|' + atMonth(i))) i++
    if (i <= last) candidates.push(occurrence(b, atMonth(i)))
  }
  return candidates.sort(order)[0]
}

function toCents(value) {
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(String(value).trim())
  if (!match) return NaN
  const cents = Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0'))
  return Number.isSafeInteger(cents) ? cents : NaN
}

export function createFinance(app) {
  const { esc, icon } = app
  const money = (cents) => esc(app.eur(cents / 100))
  const dateNow = () => app.today()
  let month = '',
    filter = 'all',
    paymentDate = '',
    managing = false,
    billDraft = null,
    expenseDraft = null,
    expenseMonth = '',
    snapshotDraft = null
  let snapshotId = '',
    revealed = false,
    error = '',
    busy = false
  const currentMonth = () => month || monthOf(dateNow())
  const orderedSnapshots = () =>
    [...app.data.snapshots].reverse().sort((a, b) => b.date.localeCompare(a.date))
  const selected = (current = currentSnapshot(app.data, dateNow())) =>
    app.data.snapshots.find((s) => s.id === snapshotId) || current
  const liabilities = () =>
    latestSnapshot(app.data, dateNow())?.holdings.filter((h) => h.kind === 'liability') || []
  const button = (action, label, cls = 'sd-rowact', attrs = '') =>
    `<button type="button" class="${cls}" data-do="fin-${action}" ${attrs}>${label}</button>`
  const empty = (message) => `<p class="sd-empty">${message}</p>`
  const field = (label, key, value, type = 'text', extra = '', id = '') =>
    `<label class="sd-field">${label}<input type="${type}" data-do="fin-field" data-field="${key}"${id ? ' data-id="' + esc(id) + '"' : ''} value="${esc(value)}" ${extra}></label>`
  const options = (entries, value) =>
    entries
      .map(
        ([key, label]) =>
          `<option value="${esc(key)}"${key === value ? ' selected' : ''}>${esc(label)}</option>`
      )
      .join('')
  const ids = (id) => 'data-id="' + esc(id) + '"'
  const formError = () => `<div class="sd-err" role="alert">${esc(error)}</div>`
  const buttons = (save, label) =>
    `<div class="fin-form-footer">${button('cancel', 'Cancel')}${button(save, label, 'sd-primary', busy ? 'disabled' : '')}</div>`
  const activeBills = () => app.data.bills

  function originalControl(row, expense = false) {
    const params = expense ? { expenseId: row.id } : { billId: row.billId, month: row.month }
    const query = new URLSearchParams(params).toString()
    const label = esc(
      row.title + (expense ? ' on ' + fullDate(row.date) : ' for ' + monthLabel(row.month))
    )
    const attached = expense
      ? app.expenseOriginals?.has(row.id)
      : app.billOriginals?.has(row.billId + '|' + row.month)
    if (attached)
      return `<a class="fin-original" href="/original.html?${esc(query)}" target="_blank" rel="noopener" aria-label="View original PDF for ${label}">View original PDF</a>`
    return `<label class="fin-original fin-attach"><input type="file" accept="application/pdf,.pdf" data-do="fin-attach" data-query="${esc(query)}" aria-label="Attach PDF for ${label}">Attach PDF</label>`
  }

  async function attachOriginal(target) {
    const file = target.files?.[0]
    if (!file) return
    if (file.size > 3 * 1024 * 1024) {
      target.value = ''
      return app.notice('Choose a PDF of 3 MiB or less.')
    }
    const query = target.dataset.query
    target.disabled = true
    app.notice('Saving original PDF…')
    try {
      const response = await fetch('/api/bill-original?' + query, {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'content-type': 'application/pdf' },
        body: file
      })
      if (response.status === 401) return app.sessionExpired()
      if (!response.ok) throw Error((await response.json()).error || 'Could not save this PDF.')
      if (await app.reload()) app.notice('Original PDF attached.')
    } catch (e) {
      app.notice(
        e instanceof TypeError
          ? 'Connection unavailable. Refresh your workspace before retrying.'
          : e.message
      )
    } finally {
      target.disabled = false
      target.value = ''
    }
  }

  const areaPicker = (area) =>
    `<label class="sd-field">Area<select data-do="fin-field" data-field="area">${options(
      app.areas.map((a) => [a, a]),
      area
    )}</select></label>`

  function estimateEditor(d) {
    const debts = d.income ? [] : liabilities().map((h) => [h.id, h.title])
    if (d.holdingId && !debts.some(([id]) => id === d.holdingId))
      debts.push([d.holdingId, 'Liability missing from current snapshot'])
    const noun = d.income ? 'income source' : 'estimate'
    const remove = d.confirmRemove
      ? 'Remove this ' +
        noun +
        ' for all months? ' +
        button('estimate-remove-confirm', 'Confirm removal') +
        button('estimate-keep', 'Keep ' + noun, 'sd-link')
      : button('estimate-remove', 'Remove ' + noun, 'sd-link')
    return `<section class="sd-panel sf-register fin-editor" id="fin-editor">
      <div class="sd-sectionhead"><h2>${d.edit ? 'Edit' : 'New'} monthly ${d.income ? 'income' : 'estimate'}</h2></div>
      <div class="fin-fields">
        ${field(d.income ? 'Income source' : 'Estimate name', 'title', d.title, 'text', 'maxlength="120" required')}
        ${field('Monthly amount (EUR)', 'euros', d.euros, 'text', 'inputmode="decimal" placeholder="0.00" required')}
        ${field('From month', 'startMonth', d.startMonth, 'month', 'required')}
        ${d.income ? field('Last month (optional)', 'endMonth', d.endMonth, 'month') : areaPicker(d.area)}
        ${debts.length ? `<label class="sd-field fin-expense-note">Link to liability<select data-do="fin-loan-link">${options([['', 'No link · estimate only'], ...debts], d.holdingId)}</select></label>` : ''}
        ${d.holdingId ? field('Annual interest (%)', 'annualRate', d.annualRate, 'text', 'inputmode="decimal" placeholder="0.00" required') + field('Payment day', 'loanDay', d.loanDay, 'number', 'min="1" max="31" step="1" required') : ''}
      </div>
      <p class="fin-help">${d.income ? 'Expected income affects the forecast only. To change pay from a future month, end this period first and add the new amount.' : d.holdingId ? 'From the first payment month, each instalment counts toward expenses on its due day. Only principal reduces the estimated debt. The latest dated balance is the starting point.' : 'Use this amount each month for planning only. It replaces any forecast for purchases with the same name and area.'}</p>
      ${d.edit ? `<div class="fin-tools">${remove}</div>` : ''}
      ${formError()}${buttons('expense-save', d.income ? 'Save income' : 'Save estimate')}
    </section>`
  }

  function expenseEditor() {
    const d = expenseDraft
    if (d.estimate) return estimateEditor(d)
    const count = 'min="1" max="1000" step="1" inputmode="numeric" placeholder="Optional"'
    return `<section class="sd-panel sf-register fin-editor" id="fin-editor">
      <div class="sd-sectionhead"><h2>${d.edit ? 'Edit expense' : 'New expense'}</h2></div>
      <div class="fin-fields">
        ${field('Purchase', 'title', d.title, 'text', 'maxlength="120" required placeholder="e.g. Car fuel"')}
        ${field('Amount (EUR)', 'euros', d.euros, 'text', 'inputmode="decimal" placeholder="0.00" required')}
        ${field('Purchase date', 'date', d.date, 'date', 'required max="' + dateNow() + '"')}
        ${areaPicker(d.area)}
        <div class="fin-expense-note">${field('Details (optional)', 'note', d.note, 'text', 'maxlength="500" placeholder="Merchant, quantity or receipt number"')}</div>
        ${field('Usual purchases per month', 'usual', d.usual, 'number', count)}
        ${field('In a busier month', 'high', d.high, 'number', count)}
      </div>
      <p class="fin-help">Use the same purchase name and area to track a pattern. Counts only affect estimates. They never schedule payments or reminders.</p>
      ${formError()}${buttons('expense-save', 'Save expense')}
    </section>`
  }

  const range = (low, high) =>
    low === high ? money(low) : `<span>${money(low)}</span> – <span>${money(high)}</span>`

  function incomeView({ incomeRows, income, balanceLow, balanceHigh }) {
    const row = (e) => `<div class="fin-income-row">
      <div><strong class="sd-row-title">${esc(e.title)}</strong><span class="sd-sub">${e.endMonth ? esc(monthLabel(e.startMonth)) + ' – ' + esc(monthLabel(e.endMonth)) : 'From ' + esc(monthLabel(e.startMonth))}</span></div>
      <b>${money(e.cents)}</b>
      ${button('income-edit', 'Edit', 'sd-link', ids(e.id) + ' aria-label="Edit income from ' + esc(e.title) + '"')}
    </div>`
    return `<section class="sd-panel sf-register fin-income">
      <div class="sd-sectionhead"><h2>Monthly income</h2>${button('income-new', icon('plus') + 'Add income', 'sd-rowact')}</div>
      ${
        incomeRows.length
          ? `<div class="sf-bills">
        ${incomeRows.map(row).join('')}
        ${incomeRows.length > 1 ? `<div class="sd-finrow"><span>Expected income</span><strong>${money(income)}</strong></div>` : ''}
        <div class="sd-finrow fin-balance"><span>${balanceHigh < 0 ? 'Gap after listed income' : 'Balance after estimated expenses'}</span><strong>${balanceHigh < 0 ? range(-balanceHigh, -balanceLow) : range(balanceLow, balanceHigh)}</strong></div>
      </div>`
          : ''
      }
    </section>`
  }

  function expenseForecast(summary, picked) {
    const {
      billRows,
      scheduledBills,
      scheduledLoans,
      manualCosts,
      purchaseLow,
      purchaseHigh,
      low,
      high
    } = summary
    const paidCount = billRows.filter((row) => row.paidAt).length
    const line = (label, amount) =>
      `<div class="sd-finrow"><span>${label}</span><strong>${amount}</strong></div>`
    const bill = (row) => `<div class="fin-forecast-bill">
      <div><strong>${esc(row.title)}</strong><span class="sd-sub">${esc(row.area)} · ${row.flexible ? 'Target' : 'Due'} ${esc(fullDate(row.due))} · ${row.paidAt ? 'Paid ' + esc(fullDate(row.paidAt)) : 'Unpaid'}</span></div>
      <b>${money(row.cents)}</b></div>`
    return `<section class="sd-panel sf-register fin-forecast">
      <div class="fin-toolbar"><h2>Estimated monthly expenses</h2>
      <div class="fin-page">
          ${button('expense-prev', icon('chevron-left'), 'sd-iconbtn', 'aria-label="Previous month"')}
          <label class="fin-picker"><span>Month</span><input type="month" aria-label="Expense month" data-do="fin-expense-month" value="${esc(picked)}"></label>
          ${button('expense-next', icon('chevron-right'), 'sd-iconbtn', 'aria-label="Next month"')}
        </div></div>
      <div class="sf-bills">
        <div class="fin-forecast-total">${range(low, high)}</div>
        ${
          billRows.length
            ? `<details class="fin-forecast-bills">
          <summary><span>Bills <small>${paidCount} paid · ${billRows.length - paidCount} unpaid</small></span><strong>${money(scheduledBills)}</strong></summary>
          ${billRows.map(bill).join('')}
        </details>`
            : line('Bills', money(0))
        }
        ${scheduledLoans ? line('Loan instalments', money(scheduledLoans)) : ''}
        ${manualCosts ? line('Other monthly estimates', money(manualCosts)) : ''}
        ${purchaseHigh ? line('Purchase forecasts', range(purchaseLow, purchaseHigh)) : ''}
      </div>
      <p class="sf-footnote">Each bill counts once in its due month. Recorded spending uses the payment date.</p>
    </section>`
  }

  function expensesView() {
    const picked = expenseMonth || monthOf(dateNow())
    const summary = spendingForMonth(app.data, picked, dateNow())
    const {
      purchases,
      estimates,
      manualEstimates,
      instalments,
      spent,
      billsPaid,
      loanExpenses,
      total,
      billKeys
    } = summary
    const row = (e) => `<div class="fin-schedule fin-purchase">
      <div><strong class="sd-row-title">${esc(e.title)}</strong>
        <span class="sd-sub">${esc(fullDate(e.date))} · ${esc(e.area)}</span>
        ${e.note ? `<span class="sd-sub">${esc(e.note)}</span>` : ''}
        ${originalControl(e, true)}
      </div>
      <b>${money(e.cents)}</b>
      ${button('expense-edit', 'Edit', 'sd-rowact', ids(e.id) + ' aria-label="Edit ' + esc(e.title) + ' on ' + esc(fullDate(e.date)) + '"')}
    </div>`
    const manualPlan = (e) => {
      const row = instalments.get(e.id)
      const covered = billKeys.has(estimateKey(e))
      const active = !covered && (!e.loan || row)
      const status = row
        ? row.matched
          ? 'Already recorded'
          : row.due <= dateNow()
            ? 'Included in monthly expenses'
            : 'Upcoming'
        : ''
      return `<div class="fin-plan">
      <strong class="sd-row-title">${esc(e.title)}</strong>
      <span class="sd-sub">${esc(e.area)} · ${row ? 'Instalment on ' + esc(fullDate(row.due)) : 'From ' + esc(monthLabel(e.startMonth))}</span>
      ${active ? `<div class="fin-range">${money(row?.payment ?? e.cents)}${row ? '' : ' / month'}</div>` : ''}
      ${covered ? '<span class="sd-sub">Included in Bills</span>' : e.loan ? `<span class="sd-sub">${status || 'No projected payment this month'}</span>` : ''}
      ${button('estimate-edit', 'Edit estimate', 'sd-link', ids(e.id) + ' aria-label="Edit estimate for ' + esc(e.title) + '"')}
    </div>`
    }
    const plan = ({ latest: e, count, low, high }) => `<div class="fin-plan">
      <strong class="sd-row-title">${esc(e.title)}</strong>
      <span class="sd-sub">${esc(e.area)} · ${count} ${count === 1 ? 'purchase' : 'purchases'} logged</span>
      <div class="fin-range">${money(low)}${high !== low ? ' – ' + money(high) : ''}</div>
      <span class="sd-sub">${e.usual === e.high ? e.usual : e.usual + '–' + e.high} per month · Usually ${e.usual}</span>
      ${button('expense-again', 'Log another', 'sd-link', ids(e.id) + ' aria-label="Log another ' + esc(e.title) + '"')}
    </div>`
    return `<div class="sf-fin-grid"><div class="fin-column">
      ${expenseForecast(summary, picked)}
      ${incomeView(summary)}
      ${expenseDraft?.income ? expenseEditor() : ''}
      <section class="sd-panel sf-register">
        <div class="sd-sectionhead"><h2>Purchases</h2>${button('expense-new', icon('plus') + 'Add expense', 'sd-rowact')}</div>
        <div class="sf-bills">${purchases.map(row).join('') || empty('No purchases recorded for this month.')}</div>
      </section>
      ${expenseDraft && !expenseDraft.income ? expenseEditor() : ''}
    </div>
    <aside class="sf-fin-aside">
      <h2>${loanExpenses ? 'Spending to date' : 'Recorded spending'}</h2><div class="sf-big">${money(total)}</div>
      <div class="sd-finrow"><span>Purchases</span><strong>${money(spent)}</strong></div>
      <div class="sd-finrow"><span>Bills paid</span><strong>${money(billsPaid)}</strong></div>
      ${loanExpenses ? `<div class="sd-finrow"><span>Loan payments (estimated)</span><strong>${money(loanExpenses)}</strong></div>` : ''}
      <div class="sf-aside-rule"></div>
      <div class="fin-estimates-head"><h2>Monthly estimates</h2>${button('estimate-new', icon('plus') + 'Add estimate', 'sd-link')}</div>
      ${manualEstimates.map(manualPlan).join('')}
      ${estimates.map(plan).join('')}
      <p class="sf-footnote">${estimates.length ? 'Purchase forecasts use the average price over the last 12 months. ' : ''}${instalments.size ? 'Loan payments enter monthly expenses on the due date. A purchase or paid bill with the same name and area replaces the estimate.' : 'Estimates are excluded from recorded spending.'}</p>
    </aside></div>`
  }

  function beginExpense(entry, { again = false, estimate = false, income = false } = {}) {
    const edit = Boolean(entry && !again)
    expenseDraft = {
      id: edit ? entry.id : app.id(),
      edit,
      estimate: estimate || income,
      income,
      endMonth: entry?.endMonth || '',
      holdingId: entry?.loan?.holdingId || '',
      annualRate: entry?.loan ? (entry.loan.rateBps / 100).toFixed(2) : '',
      loanDay: String(entry?.loan?.day || ''),
      startMonth: entry?.startMonth || expenseMonth || monthOf(dateNow()),
      original: edit ? JSON.stringify(entry) : '',
      title: entry?.title || '',
      note: edit ? entry.note || '' : '',
      area: entry?.area || (app.areas.includes(app.area) ? app.area : 'Unsorted'),
      date: edit && !estimate ? entry.date : dateNow(),
      euros: edit ? (entry.cents / 100).toFixed(2) : '',
      usual: String(entry?.usual || ''),
      high: String(entry?.high || '')
    }
    drawEditor()
  }
  function saveExpense() {
    const d = expenseDraft
    if (!d) return false
    const cents = toCents(d.euros),
      title = d.title.trim(),
      usual = Number(d.usual),
      high = Number(d.high || d.usual)
    if (!title || title.length > 120) return invalid('Enter a name of up to 120 characters.')
    if (!(cents > 0 && cents <= 1_000_000_000))
      return invalid('Enter a positive euro amount up to €10,000,000 with up to two decimal places.')
    if (d.income) {
      if (
        !validMonth(d.startMonth) ||
        (d.endMonth && (!validMonth(d.endMonth) || d.endMonth < d.startMonth))
      )
        return invalid('Choose a first month and an optional last month on or after it.')
      const entry = { id: d.id, title, cents, startMonth: d.startMonth, endMonth: d.endMonth }
      const others = (app.data.monthlyIncome || []).filter((e) => e.id !== d.id)
      if (overlappingIncome([...others, entry]))
        return invalid('This source already has income for an overlapping month.')
      return persistEstimate(d, entry)
    }
    if (!app.areas.includes(d.area)) return invalid('Choose an area.')
    if (d.estimate) {
      if (!validMonth(d.startMonth)) return invalid('Choose a valid first month.')
      const entry = { id: d.id, area: d.area, title, cents, startMonth: d.startMonth }
      if (d.holdingId) {
        const debt = liabilities().find((h) => h.id === d.holdingId)
        const rateBps = toCents(d.annualRate),
          day = Number(d.loanDay)
        if (!debt) return invalid('Select a liability from the current snapshot.')
        if (!(rateBps >= 0 && rateBps <= 10000))
          return invalid('Enter an annual rate from 0 to 100% with up to two decimals.')
        if (!Number.isInteger(day) || day < 1 || day > 31)
          return invalid('Enter a payment day from 1 to 31.')
        if (cents <= monthlyInterest(debt.cents, rateBps))
          return invalid('The instalment must cover interest and reduce the balance.')
        if (app.data.monthlyEstimates?.some((e) => e.id !== d.id && e.loan?.holdingId === d.holdingId))
          return invalid('This liability already has a linked estimate.')
        if (
          !app.data.monthlyEstimates?.some((e) => e.id === d.id && e.loan?.holdingId === d.holdingId) &&
          dueDate(d.startMonth, day) <= debt.valuedAt
        )
          return invalid(
            'Choose the first payment after the balance date of ' + fullDate(debt.valuedAt) + '.'
          )
        entry.loan = { holdingId: d.holdingId, rateBps, day }
      }
      const existing = app.data.monthlyEstimates?.find(
        (e) => e.id !== d.id && estimateKey(e) === estimateKey(entry)
      )
      if (existing)
        return invalid(
          'An estimate already exists from ' +
            monthLabel(existing.startMonth) +
            '. Edit that estimate instead.'
        )
      return persistEstimate(d, entry)
    }
    if (!validDate(d.date) || d.date > dateNow())
      return invalid('Choose the purchase date, up to today.')
    if (
      [d.usual, d.high].some((v) => v && !/^[1-9]\d{0,3}$/.test(v)) ||
      high > 1000 ||
      high < usual ||
      (!usual && high)
    )
      return invalid(
        'Enter a usual count from 1 to 1,000. The busier month can be the same or higher. Leave both blank for no estimate.'
      )
    const entry = {
      id: d.id,
      title,
      date: d.date,
      area: d.area,
      note: d.note.trim(),
      cents,
      usual,
      high
    }
    if (d.edit && d.original !== JSON.stringify(app.data.expenses?.find((e) => e.id === d.id)))
      return invalid('This expense changed. Cancel and reopen it before editing.')
    return persist(
      (draft) => {
        const list = (draft.expenses ??= [])
        if (d.edit) list[list.findIndex((e) => e.id === entry.id)] = entry
        else list.push(entry)
      },
      () => {
        expenseDraft = null
        expenseMonth = monthOf(entry.date)
        error = ''
      },
      'Expense saved.'
    )
  }

  function persistEstimate(d, entry) {
    const collection = d.income ? 'monthlyIncome' : 'monthlyEstimates'
    if (d.edit && d.original !== JSON.stringify(app.data[collection]?.find((e) => e.id === d.id)))
      return invalid('The estimate changed. Cancel and reopen it before editing.')
    return persist(
      (draft) => {
        const list = (draft[collection] ??= [])
        if (!d.edit) list.push(entry)
        else {
          const index = list.findIndex((e) => e.id === d.id)
          if (entry) list[index] = entry
          else list.splice(index, 1)
        }
      },
      () => {
        expenseDraft = null
        if (entry && (!d.edit || (expenseMonth || monthOf(dateNow())) < entry.startMonth))
          expenseMonth = entry.startMonth
        error = ''
      },
      (d.income ? 'Monthly income' : 'Monthly estimate') + (entry ? ' saved.' : ' removed.')
    )
  }

  function billRow(row) {
    const id = ids(row.billId) + ' data-month="' + esc(row.month) + '"'
    const status = row.paidAt
      ? 'Paid'
      : row.flexible
        ? 'Flexible'
        : row.due < dateNow()
          ? 'Overdue'
          : row.due === dateNow()
            ? 'Due today'
            : 'Scheduled'
    const detail = row.paidAt
      ? 'Paid ' + fullDate(row.paidAt)
      : row.flexible
        ? 'Target ' + fullDate(row.due)
        : row.month !== currentMonth()
          ? 'Due ' + fullDate(row.due)
          : 'Monthly'
    return `<div class="sf-billrow"><time datetime="${esc(row.due)}"><strong>${row.due.slice(-2)}</strong>${esc(fmt(row.due, { month: 'short' }).toUpperCase())}</time><div><strong class="sd-row-title">${esc(row.title)}</strong><span class="sd-sub">${esc(row.area)} · ${esc(detail)}</span>${originalControl(row)}</div><span class="sf-bstatus ${row.paidAt ? 'paid' : status === 'Overdue' ? 'fin-overdue' : status === 'Due today' ? 'due' : ''}">${status}</span><b>${money(row.cents)}</b>${button(row.paidAt ? 'reopen' : 'pay', row.paidAt ? 'Reopen' : 'Mark paid', 'sd-rowact', id + ' aria-label="' + esc((row.paidAt ? 'Reopen ' : 'Mark paid ') + row.title + ' for ' + monthLabel(row.month)) + '"')}</div>`
  }

  function billsView() {
    const picked = currentMonth(),
      rows = monthlyRows(app.data, picked),
      open = rows.filter((r) => !r.paidAt),
      paid = rows.filter((r) => r.paidAt)
    const show = filter === 'all' ? rows : filter === 'open' ? open : paid
    const earlier =
      picked === monthOf(dateNow())
        ? openOccurrences(app.data, dateNow()).filter((r) => r.month < picked)
        : []
    const next = earlier[0] || open[0] || nextUnpaid(app.data, picked)
    const nextDesc = next
      ? `${next.flexible ? 'Target' : next.due < dateNow() ? 'Was due' : 'Due'} ${fullDate(next.due)}`
      : 'Add a recurring bill to set your next deadline.'
    const filters = [
      ['all', 'All', rows],
      ['open', 'Unpaid', open],
      ['paid', 'Paid', paid]
    ]
      .map(([key, title, group]) =>
        button(
          'filter',
          `${title} <small>${group.length}</small>`,
          '',
          'data-key="' + key + '" aria-pressed="' + (filter === key) + '"'
        )
      )
      .join('')
    const changeMonth =
      button('prev', icon('chevron-left'), 'sd-iconbtn', 'aria-label="Previous month"') +
      `<label class="fin-picker"><span>Register month</span><input type="month" data-do="fin-month" value="${esc(picked)}"></label>` +
      button('next', icon('chevron-right'), 'sd-iconbtn', 'aria-label="Next month"')
    return `<div class="sf-fin-grid"><div class="fin-column"><section class="sd-panel sf-register"><div class="sd-sectionhead"><h2>Payment register</h2><span class="sd-aside-note">${esc(monthLabel(picked))}</span></div><div class="fin-toolbar"><div class="fin-page">${changeMonth}</div>${button('bill-new', icon('plus') + 'Add bill')}</div>${earlier.length ? `<div class="fin-arrears${earlier.every((r) => r.flexible) ? ' flexible' : ''}"><h3>Unpaid from earlier months</h3><span>${earlier.length} unpaid · ${money(sum(earlier))}</span></div><div class="sf-bills">${earlier.map(billRow).join('')}</div>` : ''}<div class="sf-filter" role="group" aria-label="Filter this month’s payments">${filters}</div><div class="sf-bills">${show.length ? show.map(billRow).join('') : empty(filter === 'all' ? 'No bills scheduled for this month. Add a recurring bill to set its first due date.' : filter === 'paid' ? 'No payments recorded for this month.' : 'No unpaid bills for this month.')}</div><div class="fin-paydate"><label class="fin-picker"><span>Payment date</span><input type="date" data-do="fin-paid-date" value="${esc(paymentDate || dateNow())}" max="${dateNow()}"></label><small>Used when you mark a bill paid.</small></div><p class="sf-footnote">Recording a payment updates this register. No money is transferred. <a class="fin-original" href="/bill-import.html">Import matched PDFs</a></p></section>${billDraft ? billEditor() : ''}${scheduleView()}</div><aside class="sf-fin-aside"><h2>${esc(fmt(picked + '-01', { month: 'long' }))} balance</h2><div class="sf-big">${money(sum(open))}</div><p class="sd-sub">Still to pay this month</p><div class="sf-bill-track" aria-hidden="true">${rows.map((r) => `<i class="${r.paidAt ? 'settled' : ''}" style="flex:${r.cents}"></i>`).join('')}</div><div class="sd-finrow"><span>Monthly total</span><strong>${money(sum(rows))}</strong></div><div class="sd-finrow"><span>Recorded paid</span><strong>${money(sum(paid))}</strong></div>${earlier.length ? `<div class="sd-finrow"><span>Earlier unpaid</span><strong>${money(sum(earlier))}</strong></div>` : ''}<div class="sf-aside-rule"></div><h2>Next payment</h2><p class="sf-next">${esc(next?.title || 'No upcoming bills')}</p><p class="sd-sub">${next ? money(next.cents) + ' · ' : ''}${esc(nextDesc)}</p></aside></div>`
  }

  function scheduleView() {
    return `<section class="sd-panel sf-register"><div class="sd-sectionhead"><h2>Recurring bills</h2>${button('manage', managing ? 'Close list' : 'Manage (' + activeBills().length + ')', 'sd-link', 'aria-expanded="' + managing + '"')}</div>${
      managing
        ? `<div class="sf-bills">${
            activeBills()
              .map(
                (b) =>
                  `<div class="fin-schedule"><div><strong class="sd-row-title">${esc(b.title)}</strong><span class="sd-sub">${esc(b.area)} · Day ${b.day} · ${esc(monthLabel(b.startMonth))}${b.endMonth ? ' through ' + esc(monthLabel(b.endMonth)) : ' onward'}</span></div><b>${money(b.cents)}</b>${button('bill-edit', 'Edit', 'sd-rowact', ids(b.id) + ' aria-label="Edit ' + esc(b.title) + '"')}</div>`
              )
              .join('') || empty('No recurring bills yet.')
          }</div>`
        : ''
    }</section>`
  }

  function billEditor() {
    const d = billDraft,
      removable = d.edit && !app.data.payments.some((p) => p.billId === d.id)
    const remove = removable
      ? `<div class="fin-tools">${d.confirmRemove ? 'Remove this schedule and its unpaid occurrences? ' + button('bill-remove-confirm', 'Confirm removal', 'sd-rowact') + ' ' + button('bill-remove-cancel', 'Keep schedule', 'sd-link') : button('bill-remove', 'Remove schedule', 'sd-link')}</div>`
      : ''
    return `<section class="sd-panel sf-register fin-editor" id="fin-editor"><div class="sd-sectionhead"><h2>${d.edit ? 'Edit recurring bill' : 'New recurring bill'}</h2></div><div class="fin-fields">${field('Bill name', 'title', d.title, 'text', 'maxlength="120" required autofocus')}${field('Amount (EUR)', 'euros', d.euros, 'text', 'inputmode="decimal" placeholder="0.00" required')}<label class="sd-field">Area<select data-do="fin-field" data-field="area">${options(
      app.areas.map((a) => [a, a]),
      d.area
    )}</select></label>${field('Due day each month', 'day', d.day, 'number', 'min="1" max="31" step="1" required')}${field('First month', 'startMonth', d.startMonth, 'month', 'required')}${field('Last month (optional)', 'endMonth', d.endMonth, 'month')}</div>
    <label class="fin-flexible"><input type="checkbox" data-do="fin-field" data-field="flexible" ${d.flexible ? 'checked' : ''}> Flexible due date</label>
    <p class="fin-help">Flexible bills appear on the Action desk one day early and stay visible without an overdue alert.</p>
    <p class="fin-help">Use the same first and last month for a single bill. Shorter months use their last day. Changes apply to unpaid bills only.</p>${remove}${formError()}${buttons('bill-save', 'Save bill')}</section>`
  }

  function snapshotOptions(snaps) {
    const count = new Map()
    for (const s of snaps) count.set(s.date, (count.get(s.date) || 0) + 1)
    const positions = new Map(count)
    return snaps.map((s) => {
      const serial = positions.get(s.date)
      positions.set(s.date, serial - 1)
      return [s.id, fullDate(s.date) + (count.get(s.date) > 1 ? ' · ' + serial : '')]
    })
  }
  function loanDetail(info) {
    const row = info.next
    const base = `Balance on ${esc(fullDate(info.baseDate))} · ${money(info.baseCents)} · ${(info.rateBps / 100).toFixed(2)}% annual interest`
    const detail = info.stalled
      ? 'Check the interest rate and instalment. The payment does not reduce this balance.'
      : row
        ? `<strong>Next instalment · ${esc(fullDate(row.due))} · ${money(row.payment)}</strong>
        <span>${money(row.principal)} principal + ${money(row.interest)} interest</span>
        <span>Estimated balance after payment · ${money(row.balance)}</span>`
        : 'No remaining instalments projected.'
    return `<div class="fin-loan"><span>${base}</span>${detail}</div>`
  }

  function worthView() {
    const current = currentSnapshot(app.data, dateNow())
    const s = selected(current),
      holdings = s?.holdings || [],
      snaps = orderedSnapshots(),
      assets = holdings.filter((h) => h.kind === 'asset'),
      debts = holdings.filter((h) => h.kind === 'liability')
    const oldest = [...holdings].sort((a, b) => a.valuedAt.localeCompare(b.valuedAt))[0]
    const balance = (cents) =>
      revealed ? money(cents) : '<span aria-label="Balance hidden">••••</span>'
    const colors = ['#8fe7df', '#a49ad6', '#8cbee0', '#ecd29b', '#e2a99e']
    const bars = assets.filter((a) => a.cents > 0)
    const choices = snapshotOptions(snaps)
    if (current?.linked) choices.unshift(['', 'Current · ' + fullDate(dateNow())])
    const holding = (h, i) => {
      const info = h.loanInfo
      const label = info?.last ? 'Estimated liability' : h.kind === 'asset' ? 'Asset' : 'Liability'
      return `<div class="sf-holdrow">
        <span class="sd-areadot" style="--dot:${h.kind === 'liability' ? '#ffab99' : colors[i % colors.length]}"></span>
        <div><strong class="sd-row-title">${esc(h.title)}</strong><span class="sd-sub">${label} · Personal share</span></div>
        <time datetime="${esc(h.valuedAt)}">${esc(fullDate(h.valuedAt))}</time>
        <b>${balance(h.cents * (h.kind === 'liability' ? -1 : 1))}</b>
        ${info && revealed ? loanDetail(info) : ''}
      </div>`
    }
    return `<div class="sf-fin-grid"><div class="fin-column"><section class="sd-panel sf-register"><div class="sd-sectionhead"><h2>Personal holdings</h2><span class="sd-aside-note">${s ? esc(fullDate(s.date)) : 'No snapshot'}</span></div>
      <div class="fin-toolbar">${snaps.length ? `<label class="fin-picker"><span>Snapshot</span><select data-do="fin-snapshot">${options(choices, s?.linked ? '' : s?.id)}</select></label>` : '<span class="sd-aside-note">Manual valuations</span>'}${button('snapshot-new', icon('plus') + 'New snapshot')}</div>
      <div class="sf-holdings">${holdings.map(holding).join('') || empty(s ? 'This snapshot has no holdings. Edit figures to add an asset or liability.' : 'Create a dated snapshot to list the assets you own and the debts you owe.')}</div>
      ${s ? `<div class="fin-tools">${button('snapshot-edit', s.linked ? 'Edit saved figures' : 'Edit figures', 'sd-rowact', ids(s.id))}${button('snapshot-copy', 'Copy to new snapshot', 'sd-rowact', ids(s.id))}</div>` : ''}
      <p class="sf-footnote">${s?.linked ? 'Based on ' + esc(fullDate(s.sourceDate)) + '. Edit or copy the saved figures to enter a new bank balance and valuation date. Projections assume on-time payments.' : 'Enter only your personal share of jointly owned assets, company interests and liabilities.'}</p></section>
      ${snapshotDraft ? snapshotEditor() : ''}</div>
    <aside class="sf-fin-aside"><div class="sf-minihead"><h2>Personal net worth</h2>${s ? button('reveal', icon(revealed ? 'eye-off' : 'eye') + (revealed ? 'Hide' : 'Reveal'), 'sd-link', 'aria-pressed="' + revealed + '"') : ''}</div><div class="sf-big">${s ? balance(sum(assets) - sum(debts)) : '—'}</div><p class="sd-sub">${s?.projected ? 'Includes estimated loan balances' : 'Assets less liabilities · EUR'}</p>
      <div class="sf-aside-rule"></div>
      <div class="sd-finrow"><span>Total assets</span><strong>${s ? balance(sum(assets)) : '—'}</strong></div>
      <div class="sd-finrow"><span>Liabilities</span><strong>${s ? balance(sum(debts)) : '—'}</strong></div>
      ${s && revealed && bars.length ? `<div class="sf-allocation" aria-label="Assets by share">${bars.map((a, i) => `<i style="flex:${a.cents};background:${colors[i % colors.length]}"></i>`).join('')}</div>` : ''}${s && !revealed ? '<p class="sf-footnote">Balances and allocation stay hidden until you reveal them.</p>' : ''}
      <div class="sf-aside-rule"></div><h2>Oldest valuation</h2><p class="sf-next">${esc(oldest?.title || 'No valuations yet')}</p><p class="sd-sub">${oldest ? 'Last valued ' + esc(fullDate(oldest.valuedAt)) + '.' : 'Each holding keeps its own valuation date.'}</p></aside></div>`
  }

  function snapshotEditor() {
    const d = snapshotDraft
    return `<section class="sd-panel sf-register fin-editor" id="fin-editor"><div class="sd-sectionhead"><h2>${d.edit ? 'Edit snapshot' : 'New snapshot'}</h2></div><div class="fin-fields">${field('Snapshot date', 'date', d.date, 'date', 'max="' + dateNow() + '" required autofocus')}</div><p class="fin-help">Use positive amounts for your personal share. Liabilities are subtracted automatically.</p>${d.holdings
      .map(
        (h, i) =>
          `<fieldset class="fin-holding"><legend>Holding ${i + 1}</legend><div class="fin-fields">${field('Holding name', 'title', h.title, 'text', 'maxlength="120" required', h.id)}<label class="sd-field">Kind<select data-do="fin-field" data-field="kind" data-id="${esc(h.id)}">${options(
            [
              ['asset', 'Asset'],
              ['liability', 'Liability']
            ],
            h.kind
          )}</select></label>${field('Personal share (EUR)', 'euros', h.euros, 'text', 'inputmode="decimal" required placeholder="0.00"', h.id)}${field('Valuation date', 'valuedAt', h.valuedAt, 'date', 'required max="' + esc(d.date) + '"', h.id)}</div>${button('holding-remove', 'Remove holding', 'sd-link', ids(h.id))}</fieldset>`
      )
      .join(
        ''
      )}<div class="fin-tools">${button('holding-add', icon('plus') + 'Add holding')}</div>${formError()}${buttons('snapshot-save', 'Save snapshot')}</section>`
  }

  function drawEditor() {
    error = ''
    app.render()
    if (typeof document !== 'undefined') document.querySelector('#fin-editor input')?.focus()
  }

  function beginBill(bill) {
    billDraft = bill
      ? {
          id: bill.id,
          edit: true,
          original: JSON.stringify(bill),
          title: bill.title,
          area: bill.area,
          euros: (bill.cents / 100).toFixed(2),
          day: String(bill.day),
          flexible: bill.flexible,
          startMonth: bill.startMonth,
          endMonth: bill.endMonth || ''
        }
      : {
          id: app.id(),
          edit: false,
          title: '',
          area: app.areas.includes(app.area) ? app.area : 'Unsorted',
          euros: '',
          day: String(Number(dateNow().slice(-2))),
          startMonth: currentMonth(),
          endMonth: ''
        }
    drawEditor()
  }
  const newHolding = (date) => ({ id: app.id(), title: '', kind: 'asset', euros: '', valuedAt: date })
  function beginSnapshot(source, edit) {
    const date = edit ? source.date : dateNow()
    snapshotDraft = {
      id: edit ? source.id : app.id(),
      date,
      edit,
      original: edit ? JSON.stringify(source) : '',
      holdings: source
        ? source.holdings.map((h) => ({
            id: h.id,
            title: h.title,
            kind: h.kind,
            euros: (h.cents / 100).toFixed(2),
            valuedAt: h.valuedAt
          }))
        : [newHolding(date)]
    }
    drawEditor()
  }

  function invalid(message) {
    error = message
    app.render()
    if (typeof document !== 'undefined')
      document.querySelector('#fin-editor [role="alert"]')?.scrollIntoView?.({ block: 'nearest' })
    return true
  }
  async function persist(callback, after, message) {
    if (busy) return true
    busy = true
    let saved = false
    try {
      saved = await app.mutate(callback)
      if (saved) after()
    } finally {
      busy = false
      app.render()
    }
    if (saved) app.notice(message)
    return true
  }

  async function saveBill() {
    const d = billDraft
    if (!d) return false
    const title = d.title.trim(),
      cents = toCents(d.euros),
      day = Number(d.day)
    if (!title || title.length > 120) return invalid('Enter a bill name of up to 120 characters.')
    if (!(cents > 0)) return invalid('Enter a positive amount in euros, with up to two decimal places.')
    if (!app.areas.includes(d.area)) return invalid('Choose an area for this bill.')
    if (!Number.isInteger(day) || day < 1 || day > 31) return invalid('Choose a due day from 1 to 31.')
    if (
      !validMonth(d.startMonth) ||
      (d.endMonth && (!validMonth(d.endMonth) || d.endMonth < d.startMonth))
    )
      return invalid(
        'Choose a first month and a last month on or after it, or leave the last month empty.'
      )
    const entry = {
      id: d.id,
      title,
      area: d.area,
      cents,
      day,
      ...(d.flexible ? { flexible: true } : {}),
      startMonth: d.startMonth,
      endMonth: d.endMonth
    }
    if (d.edit && d.original !== JSON.stringify(app.data.bills.find((b) => b.id === d.id)))
      return invalid(
        'This bill changed while you were editing. Cancel and reopen it to see the latest schedule.'
      )
    if (app.data.payments.some((p) => p.billId === d.id && !eligible(entry, p.month)))
      return invalid('Keep the months with recorded payments inside the schedule.')
    return persist(
      (draft) => {
        if (d.edit) draft.bills[draft.bills.findIndex((b) => b.id === entry.id)] = entry
        else draft.bills.push(entry)
      },
      () => {
        billDraft = null
        error = ''
      },
      'Recurring bill saved.'
    )
  }

  async function saveSnapshot() {
    const d = snapshotDraft
    if (!d) return false
    if (!validDate(d.date) || d.date > dateNow())
      return invalid('Choose a snapshot date on or before today.')
    if (d.edit && d.original !== JSON.stringify(app.data.snapshots.find((s) => s.id === d.id)))
      return invalid(
        'This snapshot changed while you were editing. Cancel and reopen it to see the latest figures.'
      )
    const holdings = []
    for (const [i, h] of d.holdings.entries()) {
      const title = h.title.trim(),
        cents = toCents(h.euros),
        which = 'Holding ' + (i + 1)
      if (!title || title.length > 120) return invalid(which + ' needs a name of up to 120 characters.')
      if (!['asset', 'liability'].includes(h.kind))
        return invalid(which + ' must be an asset or a liability.')
      if (!Number.isSafeInteger(cents))
        return invalid(which + ' needs a nonnegative amount in euros, with up to two decimal places.')
      if (!validDate(h.valuedAt) || h.valuedAt > d.date)
        return invalid(which + ' needs a valuation date on or before the snapshot date.')
      holdings.push({ id: h.id, title, kind: h.kind, cents, valuedAt: h.valuedAt })
    }
    const entry = { id: d.id, date: d.date, holdings }
    return persist(
      (draft) => {
        if (d.edit) draft.snapshots[draft.snapshots.findIndex((s) => s.id === entry.id)] = entry
        else draft.snapshots.push(entry)
      },
      () => {
        snapshotId = currentSnapshot(app.data, dateNow())?.id === entry.id ? '' : entry.id
        snapshotDraft = null
        revealed = false
        error = ''
      },
      'Net worth snapshot saved.'
    )
  }

  async function click(target) {
    const { do: action, id, month: period, key } = target.dataset
    if (busy && action?.startsWith('fin-')) return true
    switch (action) {
      case 'fin-income-new':
        beginExpense(null, { income: true })
        return true
      case 'fin-income-edit': {
        const entry = app.data.monthlyIncome?.find((e) => e.id === id)
        if (entry) beginExpense(entry, { income: true })
        return true
      }
      case 'fin-estimate-new':
        beginExpense(null, { estimate: true })
        return true
      case 'fin-estimate-edit': {
        const entry = app.data.monthlyEstimates?.find((e) => e.id === id)
        if (entry) beginExpense(entry, { estimate: true })
        return true
      }
      case 'fin-estimate-remove':
      case 'fin-estimate-keep':
      case 'fin-estimate-remove-confirm': {
        const d = expenseDraft
        if (!d?.estimate || !d.edit) return true
        if (action === 'fin-estimate-remove-confirm' && d.confirmRemove) return persistEstimate(d, null)
        d.confirmRemove = action === 'fin-estimate-remove'
        break
      }
      case 'fin-expense-new':
        beginExpense()
        return true
      case 'fin-expense-edit':
      case 'fin-expense-again': {
        const entry = app.data.expenses?.find((e) => e.id === id)
        if (entry) beginExpense(entry, { again: action === 'fin-expense-again' })
        return true
      }
      case 'fin-expense-save':
        return saveExpense()
      case 'fin-expense-prev':
      case 'fin-expense-next': {
        const moved = atMonth(
          indexOfMonth(expenseMonth || monthOf(dateNow())) + (action === 'fin-expense-prev' ? -1 : 1)
        )
        if (validMonth(moved)) expenseMonth = moved
        break
      }
      case 'fin-bill-new':
        beginBill()
        return true
      case 'fin-bill-edit': {
        const b = app.data.bills.find((b) => b.id === id)
        if (b) beginBill(b)
        return true
      }
      case 'fin-bill-save':
        return saveBill()
      case 'fin-bill-remove':
      case 'fin-bill-remove-cancel':
      case 'fin-bill-remove-confirm': {
        const d = billDraft
        if (!d?.edit || app.data.payments.some((p) => p.billId === d.id)) return true
        if (d.original !== JSON.stringify(app.data.bills.find((b) => b.id === d.id)))
          return invalid('The schedule changed. Reopen it before removing it.')
        if (action === 'fin-bill-remove-confirm' && d.confirmRemove)
          return persist(
            (draft) => {
              draft.bills = draft.bills.filter((b) => b.id !== d.id)
              if (draft.billReminders)
                draft.billReminders = draft.billReminders.filter((r) => r.billId !== d.id)
            },
            () => {
              billDraft = null
              error = ''
            },
            'Recurring bill removed.'
          )
        d.confirmRemove = action === 'fin-bill-remove'
        break
      }
      case 'fin-manage':
        managing = !managing
        break
      case 'fin-filter':
        if (['all', 'open', 'paid'].includes(key)) filter = key
        break
      case 'fin-prev':
      case 'fin-next': {
        const newMonth = atMonth(indexOfMonth(currentMonth()) + (action === 'fin-prev' ? -1 : 1))
        if (validMonth(newMonth)) month = newMonth
        break
      }
      case 'fin-pay': {
        const b = app.data.bills.find((b) => b.id === id)
        if (!b || !validMonth(period) || !eligible(b, period)) return true
        const date = paymentDate || dateNow()
        if (!validDate(date) || date > dateNow()) {
          app.notice('Choose a payment date on or before today.')
          return true
        }
        return persist(
          (d) => recordPayment(d, occurrence(b, period), date),
          () => {},
          'Payment recorded.'
        )
      }
      case 'fin-reopen':
        return persist(
          (d) => {
            d.payments = d.payments.filter((p) => !(p.billId === id && p.month === period))
          },
          () => {},
          'Payment reopened.'
        )
      case 'fin-snapshot-new':
        beginSnapshot(null, false)
        return true
      case 'fin-snapshot-edit':
      case 'fin-snapshot-copy': {
        const s = app.data.snapshots.find((s) => s.id === id)
        if (s) beginSnapshot(s, action === 'fin-snapshot-edit')
        return true
      }
      case 'fin-holding-add': {
        if (snapshotDraft) snapshotDraft.holdings.push(newHolding(snapshotDraft.date))
        break
      }
      case 'fin-holding-remove': {
        if (snapshotDraft) snapshotDraft.holdings = snapshotDraft.holdings.filter((h) => h.id !== id)
        break
      }
      case 'fin-snapshot-save':
        return saveSnapshot()
      case 'fin-reveal':
        revealed = !revealed
        if (!revealed) snapshotDraft = null
        break
      case 'fin-cancel':
        expenseDraft = null
        billDraft = null
        snapshotDraft = null
        error = ''
        break
      default:
        return false
    }
    app.render()
    return true
  }

  function input(target) {
    const { do: action, field, id } = target.dataset
    if (action !== 'fin-field') return false
    if (
      expenseDraft &&
      [
        'title',
        'date',
        'startMonth',
        'endMonth',
        'euros',
        'area',
        'note',
        'usual',
        'high',
        'annualRate',
        'loanDay'
      ].includes(field)
    )
      expenseDraft[field] = target.value
    if (billDraft && ['title', 'area', 'euros', 'day', 'startMonth', 'endMonth'].includes(field))
      billDraft[field] = target.value
    if (billDraft && field === 'flexible') billDraft.flexible = target.checked
    if (snapshotDraft) {
      if (!id && field === 'date') snapshotDraft.date = target.value
      else if (['title', 'kind', 'euros', 'valuedAt'].includes(field)) {
        const h = snapshotDraft.holdings.find((h) => h.id === id)
        if (h) h[field] = target.value
      }
    }
    return true
  }
  function change(target) {
    switch (target.dataset.do) {
      case 'fin-attach':
        return attachOriginal(target)
      case 'fin-field':
        return input(target)
      case 'fin-loan-link':
        if (!expenseDraft?.estimate) return false
        expenseDraft.holdingId = target.value
        error = ''
        break
      case 'fin-expense-month':
        if (validMonth(target.value)) expenseMonth = target.value
        break
      case 'fin-month':
        if (validMonth(target.value)) month = target.value
        break
      case 'fin-snapshot':
        snapshotId = target.value
        revealed = false
        snapshotDraft = null
        error = ''
        break
      case 'fin-paid-date':
        if (validDate(target.value) && target.value <= dateNow()) paymentDate = target.value
        else {
          paymentDate = ''
          app.notice('Use a payment date on or before today.')
        }
        break
      default:
        return false
    }
    app.render()
    return true
  }
  function brief(view) {
    let details = []
    if (view === 'bills') {
      const all = openOccurrences(app.data, dateNow()),
        next = all[0],
        late = all.filter((r) => !r.flexible && r.due < dateNow()),
        current = all.filter((r) => r.month === monthOf(dateNow()))
      details = [
        [
          'Next payment',
          next
            ? next.title + ' is due ' + fullDate(next.due) + '.'
            : 'No outstanding bills through this month.'
        ],
        [
          'This month',
          app.eur(sum(current) / 100) +
            ' outstanding this month. ' +
            late.length +
            ' overdue ' +
            (late.length === 1 ? 'payment' : 'payments') +
            ' in total.'
        ]
      ]
    } else if (view === 'expenses') {
      const picked = expenseMonth || monthOf(dateNow())
      const summary = spendingForMonth(app.data, picked, dateNow())
      details = [
        [
          'Estimated expenses · ' + monthLabel(picked),
          app.eur(summary.low / 100) +
            (summary.low === summary.high ? '' : ' – ' + app.eur(summary.high / 100)) +
            ' including ' +
            app.eur(summary.scheduledBills / 100) +
            ' in bills due this month.'
        ],
        [
          'Spending to date',
          app.eur(summary.total / 100) +
            (summary.loanExpenses
              ? ' including ' + app.eur(summary.loanExpenses / 100) + ' in projected loan payments.'
              : ' recorded across purchases and paid bills.')
        ],
        ['Purchases', summary.purchases.length + ' logged for ' + app.eur(summary.spent / 100) + '.']
      ]
    } else if (view === 'worth') {
      const s = selected(),
        oldest = s && [...s.holdings].sort((a, b) => a.valuedAt.localeCompare(b.valuedAt))[0]
      details = [
        [
          s?.linked ? 'Current net worth' : 'Selected snapshot',
          s
            ? fullDate(s.date) + ' · ' + s.holdings.length + ' personal holdings.'
            : 'Create a dated snapshot to track your personal share.'
        ],
        [
          'Valuations',
          oldest
            ? oldest.title + ' has the oldest valuation, from ' + fullDate(oldest.valuedAt) + '.'
            : 'Each asset and liability can have a separate valuation date.'
        ]
      ]
    }
    return details
      .map(([label, line]) => `<div><strong>${esc(label)}</strong><span>${esc(line)}</span></div>`)
      .join('')
  }
  function leave() {
    expenseDraft = null
    billDraft = null
    snapshotDraft = null
    revealed = false
    error = ''
    paymentDate = ''
  }
  return {
    render: (view) =>
      view === 'bills'
        ? billsView()
        : view === 'expenses'
          ? expensesView()
          : view === 'worth'
            ? worthView()
            : '',
    click,
    change,
    input,
    brief,
    leave
  }
}
