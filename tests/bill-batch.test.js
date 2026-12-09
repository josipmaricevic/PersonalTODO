import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { prepareBillBatch } from '../public/lib/bill-batch.js'
const pdf = Buffer.from('%PDF-1.6\nsynthetic only\n%%EOF')
const sha = createHash('sha256').update(pdf).digest('hex')
const data = {
  bills: [
    { id: 'one', title: 'Example bill', cents: 100, day: 25, startMonth: '2026-10', area: 'Family' }
  ],
  payments: []
}
const row = {
  id: 'one',
  title: 'Example bill',
  month: '2026-10',
  cents: 100,
  day: 25,
  area: 'Family',
  sha
}
const pack = (rows, encode = pdf.toString('base64')) =>
  new Blob([
    JSON.stringify({ format: 'dretva-bill-originals-v1', files: [{ sha, base64: encode }], rows })
  ])
test('match a local PDF to two valid occurrences, preserving the original bytes', async () => {
  const batch = await prepareBillBatch(pack([row, { ...row, month: '2026-11' }]), data)
  assert.equal(batch.length, 2)
  assert.equal(batch[0].bytes, batch[1].bytes)
  assert.deepEqual(Buffer.from(batch[0].bytes), pdf)
})
test('reject the entire package before upload on any mismatched or duplicate occurrence or damaged PDF', async () => {
  for (const r of [
    { ...row, cents: 101 },
    { ...row, id: 'other' },
    { ...row, day: 1 },
    { ...row, title: 'Other' },
    { ...row, area: 'Property' },
    { ...row, month: '2026-09' },
    row
  ])
    await assert.rejects(prepareBillBatch(pack([row, r]), data))
  await assert.rejects(
    prepareBillBatch(pack([row], Buffer.from('%PDF-edited').toString('base64')), data)
  )
})
