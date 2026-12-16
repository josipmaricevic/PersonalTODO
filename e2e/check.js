import assert from 'node:assert/strict'
import { mkdtemp, rm, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { exampleLabPdf } from './lab-pdf.js'
import { checkHealth } from './health.js'
import { chromium } from 'playwright'
import { createApp } from '../server/http.js'
import { Store } from '../server/store.js'
import { addDays, fmt, today } from '../public/lib/dates.js'
import { demoWorkspace } from '../server/demo.js'
const directory = await mkdtemp(join(tmpdir(), 'switchboard-browser-')),
  db = new Store(join(directory, 'test.sqlite'), demoWorkspace),
  server = createApp({
    store: db,
    demo: true,
    ownerEmail: 'owner@example.invalid',
    password: 'browser-test-only'
  })
let browser
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  browser = await chromium.launch({
    ...(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : {}),
    args: ['--disable-background-networking']
  })
  const ctx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      timezoneId: 'America/New_York',
      reducedMotion: 'reduce'
    }),
    page = await ctx.newPage(),
    errors = []
  page.setDefaultTimeout(5000)
  page.on('pageerror', (err) => errors.push(err.message))
  const q = (s) => page.locator(s),
    tab = (v) => q('#tab-' + v).click(),
    click = (a) =>
      q('[data-do="' + a + '"]')
        .first()
        .click(),
    filled = (sel, value) => q(sel).fill(value),
    waitForText = (sel, text) =>
      page.waitForFunction(([s, t]) => document.querySelector(s)?.textContent.includes(t), [sel, text])
  await page.goto(base)
  await q('#login').waitFor()
  assert.equal(await page.title(), 'Dretva · Personal assistant')
  assert.equal(await q('.gate-brand').innerText(), 'Dretva')
  assert.equal(await q('#sb-desk').isVisible(), false)
  await filled('#login [name=email]', 'other@example.invalid')
  await filled('#login [name=password]', 'browser-test-only')
  await q('#login button').click()
  await waitForText('#gate-msg', 'Incorrect email or password.')
  await filled('#login [name=email]', 'owner@example.invalid')
  await q('#login button').click()
  await q('#tab-desk').waitFor()
  await q('#sb-desk canvas').first().waitFor({ state: 'attached' })
  assert.equal(await q('[role=tab]').count(), 7)
  assert.equal(await page.title(), 'Action desk · Dretva')
  assert.equal((await q('.sd-brand').innerText()).trim(), 'Dretva')
  const [backup] = await Promise.all([page.waitForEvent('download'), q('[data-global=backup]').click()])
  assert.match(backup.suggestedFilename(), /^dretva-\d{4}-\d{2}-\d{2}\.json$/)
  const backupStream = await backup.createReadStream()
  const parts = []
  for await (const part of backupStream) parts.push(part)
  assert.equal(JSON.parse(Buffer.concat(parts)).format, 'switchboard-backup-v1')
  await page.evaluate(() => window.scrollTo(0, 0))

  await mkdir('artifacts', { recursive: true })
  await page.screenshot({ path: 'artifacts/desktop.png', fullPage: true })
  await q('[data-si=open]').click()
  await q('[data-si=lorenz]').click()
  await q('.si-dialog[open] canvas').waitFor({ state: 'visible' })
  assert.equal(await q('[data-si=lorenz]').getAttribute('aria-pressed'), 'true')
  assert.equal(await q('.si-dialog-head small').innerText(), 'DRETVA / SCIENCE INSTRUMENT')
  await q('.si-dialog').screenshot({ path: 'artifacts/lorenz.png' })
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Workspace settings' }).click()
  await filled('#profile-form [name=display]', 'Test workspace')
  const areaBox = q('#profile-form [name=areas]')
  await areaBox.fill((await areaBox.inputValue()) + '\nGarden')
  await q('#profile-form button[type=submit]').click()
  await waitForText('#profile-name', 'Test workspace')
  await page.reload()
  await waitForText('#sd-areas', 'Garden')
  await waitForText('#profile-name', 'Test workspace')
  await q('[data-global=brief]').click()
  assert.match(await q('#sf-brief').innerText(), /commitment/i)
  await tab('reports')
  await q('[data-global=capture]').click()
  await filled('#sd-new', 'Browser test promise')
  await q('#sd-new').press('Enter')
  await waitForText('#sd-body', 'Browser test promise')
  await page.reload()
  await q('button[aria-label="Complete Browser test promise"]').click()
  await waitForText('#sd-notetext', 'marked done')
  await q('[data-global=capture]').click()
  await filled('#sd-new', 'Feed garden beds')
  await filled('#capture-box [name=due]', addDays(today(), 7))
  await q('#capture-box [name=repeat]').selectOption('weeks')
  await filled('#capture-box [name=repeatWeeks]', '4')
  await filled('#capture-box [name=maxWeeks]', '6')
  await click('work-save-task')
  const garden = q('.sd-urgent-row').filter({ hasText: 'Feed garden beds' })
  await garden.getByText('Ready', { exact: true }).waitFor()
  await garden.getByRole('button', { name: 'Done', exact: true }).click()
  await waitForText('.work-routines', 'Every 4–6 weeks')
  await page.reload()
  await waitForText('.work-routines', 'Feed garden beds')
  const gardenRows = () => db.read().data.tasks.filter((t) => t.title === 'Feed garden beds')
  assert.equal(gardenRows().length, 2)
  assert.equal(gardenRows().find((t) => !t.doneAt).due, addDays(today(), 42))
  const completion = q('.work-completion')
  const dayField = completion.getByLabel('Completed on')
  const saveDate = completion.getByRole('button', { name: 'Save date' })
  await q('.work-routines').getByText('Change date').click()
  assert.equal(await dayField.inputValue(), today())
  await dayField.fill(addDays(today(), -1))
  await saveDate.click()
  await completion.waitFor({ state: 'detached' })
  assert.equal(gardenRows().length, 2)
  assert.equal(gardenRows().find((t) => !t.doneAt).due, addDays(today(), 41))
  await click('work-history')
  await q('.sd-history').filter({ hasText: 'Feed garden beds' }).getByText('Reopen').click()
  await garden.waitFor()
  assert.equal(gardenRows().length, 1)
  await click('work-history')
  await garden.getByText('Done on…').click()
  assert.equal(await dayField.inputValue(), addDays(today(), -1))
  assert.equal(await dayField.getAttribute('max'), today())
  await dayField.fill(addDays(today(), 1))
  await saveDate.click()
  assert.equal(gardenRows().length, 1)
  await dayField.fill(addDays(today(), -3))
  const dateText = (day) => fmt(day, { day: 'numeric', month: 'short' })
  await waitForText('.work-completion output', dateText(addDays(today(), 25)))
  await waitForText('.work-completion output', dateText(addDays(today(), 39)))
  await completion.screenshot({ path: 'artifacts/completion.png' })
  await saveDate.click()
  await waitForText('.work-routines', 'Last done')
  assert.equal(gardenRows().find((t) => t.doneAt).doneAt, addDays(today(), -3))
  assert.equal(gardenRows().find((t) => !t.doneAt).due, addDays(today(), 39))
  await q('.work-routines').getByText('Done on…').click()
  assert.equal(await dayField.getAttribute('min'), addDays(today(), -2))
  await dayField.fill(addDays(today(), -3))
  await saveDate.click()
  assert.equal(gardenRows().length, 2)
  await completion.getByText('Cancel').click()
  await click('work-history')
  await q('.sd-history').filter({ hasText: 'Feed garden beds' }).getByText('Change date').click()
  assert.equal(await dayField.inputValue(), addDays(today(), -3))
  await dayField.fill(addDays(today(), -2))
  await saveDate.click()
  await completion.waitFor({ state: 'detached' })
  await page.reload()
  await waitForText('.work-routines', 'Last done ' + dateText(addDays(today(), -2)))
  assert.equal(gardenRows().length, 2)
  assert.equal(gardenRows().find((t) => !t.doneAt).due, addDays(today(), 40))
  await q('.work-routines').screenshot({ path: 'artifacts/routines.png' })
  await tab('projects')
  await click('work-new-project')
  await filled('input[name=title]', 'Replace gate')
  await q('select[name=nextTaskId]').selectOption('__new__')
  await filled('input[name=nextTitle]', 'Measure gate')
  await click('work-save-project')
  await waitForText('#sd-body', 'Replace gate')
  await tab('bills')
  await click('fin-bill-new')
  await filled('[data-field=title]', 'Internet test')
  await filled('[data-field=euros]', '24.50')
  await filled('[data-field=day]', '1')
  await q('[data-field=flexible]').check()
  await click('fin-bill-save')
  await waitForText('#sd-body', 'Internet test')
  const bill = q('.sf-billrow').filter({ hasText: 'Internet test' })
  assert.match(await bill.innerText(), /flexible/i)
  await tab('expenses')
  const unpaidForecast = await q('.fin-forecast-total').innerText()
  await tab('bills')
  await bill.getByRole('button', { name: /paid/i }).click()
  await waitForText('#sd-notetext', 'recorded')
  assert.equal(db.read().data.payments.length, 1)
  await tab('expenses')
  assert.equal(await q('.fin-forecast-total').innerText(), unpaidForecast)
  await q('.fin-forecast-bills summary').click()
  const included = q('.fin-forecast-bill').filter({ hasText: 'Internet test' })
  assert.equal(await included.count(), 1)
  assert.match(await included.innerText(), /\bPaid\b/i)
  await tab('bills')
  await bill
    .locator('input[type=file]')
    .setInputFiles({ name: 'sample.pdf', mimeType: 'application/pdf', buffer: exampleLabPdf() })
  await bill.getByRole('link', { name: /View original PDF/ }).waitFor()
  await page.reload()
  const originalBill = bill.getByRole('link', { name: /View original PDF/ })
  const [billReader] = await Promise.all([ctx.waitForEvent('page'), originalBill.click()])
  await billReader.locator('[data-reader-ready="pdf"]').waitFor()
  assert.equal(await billReader.title(), 'Original bill · Dretva')
  assert.equal(
    await billReader.getByRole('link', { name: 'Back to Bills', exact: false }).getAttribute('href'),
    '/#bills'
  )
  await billReader.setViewportSize({ width: 390, height: 844 })
  await billReader.getByRole('button', { name: 'Next page' }).click()
  await billReader.locator('[data-reader-ready="pdf"]').waitFor()
  assert.match(await billReader.locator('#page-count').innerText(), /2 of 2|2 \/ 2/)
  assert(await billReader.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
  await billReader.close()
  const bulk = await ctx.newPage()
  await bulk.goto(base + '/bill-import.html')
  const template = db.read().data.bills.find((b) => b.title === 'Internet test')
  const sample = exampleLabPdf()
  const sha = (await import('node:crypto')).createHash('sha256').update(sample).digest('hex')
  const month = template.startMonth
  const destinationMonth = month.endsWith('-12')
    ? Number(month.slice(0, 4)) + 1 + '-01'
    : month.slice(0, 5) + String(Number(month.slice(5)) + 1).padStart(2, '0')
  const entry = {
    id: template.id,
    title: template.title,
    day: template.day,
    cents: template.cents,
    area: template.area,
    sha
  }
  const before = await db.listBillOriginals()
  const pack = {
    format: 'dretva-bill-originals-v1',
    files: [{ sha, base64: sample.toString('base64') }],
    rows: [
      { ...entry, month },
      { ...entry, month: destinationMonth }
    ]
  }
  await bulk.getByLabel('Bill package').setInputFiles({
    name: 'sample.dretva',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(pack))
  })
  await bulk.getByText('1 PDF matched to 2 payments. Nothing has been uploaded.').waitFor()
  assert.deepEqual(await db.listBillOriginals(), before)
  await bulk.getByRole('button', { name: 'Attach originals' }).click()
  await bulk.getByText('2 payment links verified. Your originals are available in Bills.').waitFor()
  assert.deepEqual(Buffer.from(await db.billOriginal(template.id, destinationMonth)), sample)
  await bulk.close()
  await page.reload()
  await originalBill.waitFor()
  const preExpense = db.read().data
  await tab('expenses')
  await click('fin-expense-new')
  await filled('[data-field=title]', 'Test vehicle fuel')
  await filled('[data-field=euros]', '80.25')
  await q('[data-field=area]').selectOption({ label: 'Vehicles' })
  await filled('[data-field=note]', 'Test station · 50 L')
  await filled('[data-field=usual]', '1')
  await filled('[data-field=high]', '2')
  await click('fin-expense-save')
  await waitForText('#sd-body', '€80.25 – €160.50')
  const afterExpense = db.read().data
  assert.equal(afterExpense.expenses.length, 1)
  for (const key of ['bills', 'tasks', 'payments', 'billReminders'])
    assert.deepEqual(afterExpense[key], preExpense[key])
  await q('.fin-purchase input[type=file]').setInputFiles({
    name: 'receipt.pdf',
    mimeType: 'application/pdf',
    buffer: exampleLabPdf()
  })
  await q('.fin-purchase a').waitFor()
  await page.reload()
  const [receiptReader] = await Promise.all([ctx.waitForEvent('page'), q('.fin-purchase a').click()])
  await receiptReader.locator('[data-reader-ready="pdf"]').waitFor()
  assert.equal(await receiptReader.title(), 'Original receipt · Dretva')
  assert.equal(await receiptReader.locator('#reader-back').getAttribute('href'), '/#expenses')
  await receiptReader.close()
  const recorded = await q('.sf-fin-aside .sf-big').innerText()
  await click('fin-estimate-new')
  await filled('[data-field=title]', 'Leisure')
  await filled('[data-field=euros]', '112,50')
  await q('[data-field=area]').selectOption({ label: 'Family' })
  await click('fin-expense-save')
  await waitForText('#sd-body', '€112.50 / month')
  await page.reload()
  await waitForText('#sd-body', '€112.50 / month')
  assert.equal(await q('.sf-fin-aside .sf-big').innerText(), recorded)
  const { monthlyEstimates } = db.read().data
  assert.equal(monthlyEstimates.length, 1)
  assert.equal(monthlyEstimates[0].cents, 11250)
  assert.deepEqual(db.read().data, { ...afterExpense, monthlyEstimates })
  const beforeIncome = await q('.fin-forecast-total').innerText()
  await click('fin-income-new')
  await filled('[data-field=title]', 'Test salary')
  await filled('[data-field=euros]', '1550,75')
  await click('fin-expense-save')
  await waitForText('.fin-income', 'Test salary')
  await page.reload()
  await waitForText('.fin-income', 'Test salary')
  const { monthlyIncome } = db.read().data
  assert.equal(monthlyIncome.length, 1)
  assert.equal(monthlyIncome[0].cents, 155075)
  assert.equal(monthlyIncome[0].startMonth, month)
  assert.deepEqual(db.read().data, { ...afterExpense, monthlyEstimates, monthlyIncome })
  assert.equal(await q('.fin-forecast-total').innerText(), beforeIncome)
  assert.equal(await q('.sf-fin-aside .sf-big').innerText(), recorded)
  await q('.fin-forecast-bills summary').click()
  await page.screenshot({ path: 'artifacts/expenses.png', fullPage: true })
  await click('fin-expense-next')
  await waitForText('#sd-body', 'No purchases recorded')
  assert.match(await q('.sf-fin-aside').innerText(), /€112.50 \/ month/)
  await click('fin-expense-again')
  assert.equal(await q('[data-field=title]').inputValue(), 'Test vehicle fuel')
  assert.equal(await q('[data-field=euros]').inputValue(), '')
  await click('fin-cancel')
  await click('fin-expense-prev')
  await tab('worth')
  await click('fin-reveal')
  await waitForText('#sd-body', '745,000')
  // The demo statement is five days old. Set the first payment to today.
  await tab('expenses')
  await click('fin-estimate-new')
  await filled('[data-field=title]', 'Test home loan')
  await filled('[data-field=euros]', '1100')
  await q('[data-field=area]').selectOption({ label: 'Property' })
  await q('[data-do=fin-loan-link]').selectOption({ label: 'Loans' })
  await filled('[data-field=annualRate]', '4.00')
  await filled('[data-field=loanDay]', String(Number(today().slice(8))))
  await click('fin-expense-save')
  await waitForText('#sd-body', 'Included in monthly expenses')
  await page.reload()
  await waitForText('#sd-body', 'Loan payments (estimated)')
  assert.equal(await q('.sf-fin-aside .sf-big').innerText(), '€1,204.75')
  await tab('desk')
  await click('work-reveal')
  await waitForText('#sd-body', '745,350')
  await tab('worth')
  assert.equal(await q('.fin-loan').count(), 0)
  await click('fin-reveal')
  await waitForText('#sd-body', '745,350')
  await waitForText('.fin-loan', 'Next instalment')
  assert.equal(db.read().data.snapshots.length, 1)
  await page.screenshot({ path: 'artifacts/loan.png', fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
  await page.screenshot({ path: 'artifacts/loan-mobile.png', fullPage: true })
  await page.setViewportSize({ width: 1440, height: 900 })
  await q('[data-do=fin-snapshot]').selectOption('opening')
  await click('fin-reveal')
  await waitForText('#sd-body', '745,000')
  await click('fin-snapshot-new')
  await filled('.fin-holding input[data-field=title]', 'Cash test')
  await filled('.fin-holding input[data-field=euros]', '1000')
  await click('fin-snapshot-save')
  await waitForText('#sd-body', 'Cash test')
  await tab('reports')
  await q('[data-do=report-period][data-type=week]').click()
  await filled('[data-note=lesson]', 'Keep one evening free.')
  await click('report-save')
  await waitForText('#sd-notetext', 'Report saved')
  const snap = db.read().data.reports[0]
  assert.equal(snap.notes.lesson, 'Keep one evening free.')
  assert(snap.rows.find((x) => x.title === 'Browser test promise'))
  await page.reload()
  await q('[data-do=report-open]').first().click()
  assert.equal(await q('[data-note=lesson]').inputValue(), 'Keep one evening free.')
  await click('report-export')
  assert.match(await q('#sf-export').inputValue(), /Keep one evening free/)
  const [review] = await Promise.all([page.waitForEvent('download'), click('report-download')])
  assert.match(review.suggestedFilename(), /^dretva-week-\d{4}-\d{2}-\d{2}\.txt$/)

  const { original: originalURL, viewURL } = await checkHealth(page, base)
  for (const width of [1024, 736, 390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    for (const v of ['desk', 'projects', 'bills', 'expenses', 'worth', 'reports', 'health']) {
      await tab(v)
      if (v === 'expenses' && width === 390)
        await page.screenshot({ path: 'artifacts/expenses-mobile.png', fullPage: true })
      await q('#sd-body').waitFor()
      assert(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        'Overflow ' + v + ' at ' + width
      )
    }
    if (width === 390) {
      await tab('desk')
      await q('.work-routines').getByText('Done on…').click()
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
      await q('.work-routines').screenshot({ path: 'artifacts/completion-mobile.png' })
      await completion.getByText('Cancel').click()
      await q('.work-routines').screenshot({ path: 'artifacts/routines-mobile.png' })
      await page.getByRole('button', { name: 'Edit Feed garden beds' }).click()
      assert.equal(await q('.work-editor [name=maxWeeks]').inputValue(), '6')
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
      await q('.work-editor').screenshot({ path: 'artifacts/routine-editor-mobile.png' })
      await page.getByRole('button', { name: 'Close task editor' }).click()
      await page.screenshot({ path: 'artifacts/mobile.png', fullPage: true })
    }
  }
  const viewer = await ctx.newPage()
  await viewer.goto(new URL(viewURL, base).href)
  await viewer.locator('[data-reader-ready="pdf"]').waitFor()
  await q('[data-global=logout]').click()
  await q('#login').waitFor()
  for (const endpoint of ['/api/workspace', '/api/health', originalURL])
    assert.equal((await ctx.request.get(new URL(endpoint, base).href)).status(), 401)
  await viewer.bringToFront()
  await viewer.locator('[data-reader-state="error"],#login:visible').first().waitFor()
  assert(
    !(
      await viewer
        .locator('#page-text')
        .textContent()
        .catch(() => '')
    )?.includes('Synthetic laboratory')
  )
  await viewer.close()
  assert.deepEqual(errors, [])
  console.log(
    'PASS: capture, routine dates, corrections and undo, projects, bills, portfolio snapshots, archived reports across reload, owner-only sign-in and logout, health archive and trends, protected originals, seven responsive tabs including expenses, and instrument mounted. No page errors.'
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  if (server.listening) await new Promise((ok) => server.close(ok))
  db.close()
  await rm(directory, { force: true, recursive: true })
}
