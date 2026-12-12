import { createHash } from 'node:crypto'

export const billPdfLimit = 3 * 1024 * 1024
export function hasOccurrence(data, billId, month) {
  // The empty month is reserved for a unique purchase. Its receipt follows date corrections.
  if (month === '') return data.expenses?.some((e) => e.id === billId) ?? false
  const b = data.bills.find((b) => b.id === billId)
  return Boolean(
    b &&
    ((b.startMonth <= month && (!b.endMonth || month <= b.endMonth)) ||
      data.payments.some((p) => p.billId === billId && p.month === month))
  )
}

export async function billOriginalApi(request, store, json) {
  const q = new URL(request.url).searchParams
  const expense = q.has('expenseId')
  const billId = q.get(expense ? 'expenseId' : 'billId'),
    month = expense ? '' : q.get('month')
  if (
    !/^[a-zA-Z0-9][a-zA-Z0-9:_@.-]{0,159}$/.test(billId || '') ||
    (expense ? q.has('billId') || q.has('month') : !/^\d{4}-(0[1-9]|1[0-2])$/.test(month || ''))
  )
    return json({ error: 'Choose an expense or a bill and payment month.' }, 400)
  const missing = () => json({ error: 'No original PDF for this entry.' }, 404)
  if (request.method === 'GET') {
    const bytes = await store.billOriginal(billId, month)
    if (!bytes) return missing()
    return new Response(bytes, {
      headers: {
        'content-type': 'application/pdf',
        'content-length': String(bytes.byteLength),
        'content-disposition':
          (q.get('download') === '1' ? 'attachment' : 'inline') +
          (expense ? '; filename="receipt.pdf"' : '; filename="bill-' + month + '.pdf"'),
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
        'content-security-policy':
          "sandbox; default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
      }
    })
  }
  if (request.method !== 'POST')
    return json({ error: 'Method not allowed.' }, 405, { allow: 'GET, POST' })
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/pdf')
    return json({ error: 'Choose a PDF file.' }, 415)
  const large = () => json({ error: 'Choose a PDF of 3 MiB or less.' }, 413)
  if (Number(request.headers.get('content-length')) > billPdfLimit) return large()
  const { revision, data } = await store.read()
  if (!hasOccurrence(data, billId, month)) return missing()
  const chunks = []
  let length = 0
  if (request.body)
    for await (const chunk of request.body.values({ preventCancel: true })) {
      length += chunk.byteLength
      if (length > billPdfLimit) return large()
      chunks.push(chunk)
    }
  const bytes = Buffer.concat(chunks, length)
  if (!bytes.subarray(0, 5).equals(Buffer.from('%PDF-')))
    return json({ error: 'This file does not have a PDF header.' }, 415)
  const digest = createHash('sha256').update(bytes).digest('hex')
  return (await store.attachBillOriginal(revision, billId, month, digest, bytes))
    ? json({ ok: true })
    : json(
        {
          error:
            'The entry changed or already has a different original. Refresh your workspace and review it.'
        },
        409
      )
}
