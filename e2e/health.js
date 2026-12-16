import assert from 'node:assert/strict'
import { exampleLabPdf } from './lab-pdf.js'
import { pdfDigest } from '../public/lib/bill-batch.js'

// Use generated fixture bytes only. No personal records are needed to exercise the complete archive.
const tinyPng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
  'base64'
)
const pdf = exampleLabPdf()
export async function checkHealth(page, base) {
  const b = (name) => page.locator('[data-do="health-' + name + '"]').first()
  const field = (name) => page.locator('[data-do="health-field"][data-field="' + name + '"]')
  const result = (name) => page.locator('[data-do="health-result"][data-field="' + name + '"]').first()
  await page.locator('#tab-health').click()
  const saveReport = async (date, title, value, withFile) => {
    await b('new').click()
    await field('date').fill(date)
    await field('title').fill(title)
    await field('lab').fill('Example Laboratory')
    await field('notes').fill('Question to discuss at the next visit.')
    await b('add-row').click()
    for (const [k, v] of Object.entries({
      name: 'Example marker',
      value,
      unit: 'U/L',
      low: '1',
      high: '6'
    }))
      await result(k).fill(v)
    if (withFile)
      await b('original').setInputFiles({
        name: withFile === 'image' ? 'synthetic-fixture.png' : 'synthetic-report.pdf',
        mimeType: withFile === 'image' ? 'image/png' : 'application/pdf',
        buffer: withFile === 'image' ? tinyPng : pdf
      })
    await b('save').click()
    await page.locator('#hl-detail-title').filter({ hasText: title }).waitFor()
  }
  await saveReport('2026-01-03', 'Example winter panel', '4.1', true)
  const viewURL = await b('preview').getAttribute('href')
  assert.match(viewURL, /^\/original\.html\?id=/)
  const openViewer = async () => {
    const popup = page.waitForEvent('popup')
    await b('preview').click()
    return await popup
  }
  const reader = await openViewer()
  await reader.locator('[data-reader-ready="pdf"]').waitFor()
  assert.equal(await reader.title(), 'Original report · Dretva')
  await reader.locator('#text-toggle').click()
  assert.match(await reader.locator('#page-text').innerText(), /Synthetic laboratory report/i)
  const selection = await reader.locator('#page-text').evaluate((el) => {
    const range = document.createRange()
    range.selectNodeContents(el)
    const selection = window.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    return selection.toString()
  })
  assert.match(selection, /Synthetic laboratory report/)

  await reader.locator('#next-page').click()
  await reader.getByText('Example marker result 4.1 U/L - page two', { exact: false }).first().waitFor()
  await reader.locator('#previous-page').click()
  await reader.close()
  const original = await b('download').getAttribute('href')
  const response = await page.request.get(new URL(original, base).href)
  assert.equal(response.status(), 200)
  assert.deepEqual(await response.body(), pdf)
  assert.match(response.headers()['cache-control'], /no-store/)
  const d = await page.request.get(new URL(await b('download').getAttribute('href'), base).href)
  assert.match(d.headers()['content-disposition'], /^attachment;/)
  await saveReport('2026-04-04', 'Example spring panel', '4.8', 'image')
  const image = await openViewer()
  await image.locator('[data-reader-ready="image"]').waitFor()
  await image.close()
  await page.reload()
  await page.locator('#hl-detail-title').filter({ hasText: 'Example spring panel' }).waitFor()
  await b('edit').click()
  await field('notes').fill('Review the change together.')
  await b('save').click()
  await page.getByText('Review the change together.', { exact: true }).waitFor()
  await page.locator('[data-do="health-view"][data-view="trends"]').click()
  await page.getByRole('img', { name: /recorded value/i }).waitFor()
  assert.equal(await page.locator('.hl-history tbody tr').count(), 2)
  assert.match(await page.locator('.hl-history').innerText(), /4\.1/)
  assert.match(await page.locator('.hl-history').innerText(), /4\.8/)
  await page.screenshot({ path: 'artifacts/health-trends-desktop.png', fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.screenshot({ path: 'artifacts/health-trends-mobile.png' })
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
  await page.getByRole('button', { name: 'Example spring panel', exact: true }).click()
  await b('delete').click()
  await b('cancel-delete').click()
  await b('delete').click()
  await b('confirm-delete').click()
  await page.locator('#hl-detail-title').filter({ hasText: 'Example winter panel' }).waitFor()
  await b('edit').click()
  await page.setViewportSize({ width: 320, height: 844 })
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
  await b('cancel').click()
  const pack = {
    format: 'dretva-health-v1',
    report: {
      id: 'demo-import',
      revision: 0,
      lab: 'Example Laboratory',
      date: '2026-03-04',
      title: 'Reviewed laboratory panel',
      notes: 'Check with clinician.',
      results: [
        { name: 'Sample marker', value: '6.50', unit: 'U/L', low: '1', high: '6' },
        { name: 'Sample marker', value: '3.2', unit: '%', low: '2', high: '5' },
        { name: 'Culture', value: 'No growth', unit: '', low: '', high: '' }
      ]
    },
    original: { name: 'example.pdf', sha: await pdfDigest(pdf), base64: pdf.toString('base64') }
  }
  const importFile = async () =>
    b('import').setInputFiles({
      name: 'reviewed.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(pack))
    })
  await importFile()
  await b('save').waitFor()
  assert.equal(await field('title').inputValue(), pack.report.title)
  assert.equal(await result('value').inputValue(), '6.50')
  assert.equal((await (await page.request.get(base + '/api/health')).json()).reports.length, 1)
  await b('save').click()
  await page.getByText('Report saved. Original PDF verified.').waitFor()
  await page.reload()
  await page.locator('.hl-findings').waitFor()
  assert.equal(await page.locator('.hl-measurements tr button').count(), 2)
  assert.match(await page.locator('.hl-measurements').innerText(), /No growth/)
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
  await page.screenshot({ path: 'artifacts/health-review-mobile.png', fullPage: true })
  await page.setViewportSize({ width: 1400, height: 940 })
  await page.screenshot({ path: 'artifacts/health-review-desktop.png', fullPage: true })
  await page.locator('.hl-findings button').click()
  await page.locator('.hl-baseline').waitFor()
  assert.match(await page.locator('.hl-history').innerText(), /6.50 U\/L/)
  await page.locator('[data-do="health-view"][data-view="archive"]').click()
  await importFile()
  await page.getByText(/in the archive already/).waitFor()
  assert.equal((await (await page.request.get(base + '/api/health')).json()).reports.length, 2)
  return { original, viewURL }
}
