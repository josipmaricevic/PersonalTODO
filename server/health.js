import { validateReport } from '../public/lib/health.js'

const maxFile = 3 * 1024 * 1024
const signatures = [
  ['application/pdf', Buffer.from('%PDF-')],
  ['image/png', Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])],
  ['image/jpeg', Buffer.from([255, 216, 255])]
]

class InputError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

async function parseUpload(request, maxBody) {
  const type = request.headers.get('content-type') || ''
  if (!/^multipart\/form-data\s*;/i.test(type))
    throw new InputError(415, 'Use a multipart form to save a report.')
  const tooLarge = () =>
    new InputError(413, 'The upload is too large. Each original can be up to 3 MiB.')
  if (Number(request.headers.get('content-length')) > maxBody) throw tooLarge()
  const chunks = []
  let length = 0
  if (!request.body) throw new InputError(400, 'Missing report.')
  // Leave transport cleanup to the adapter when rejecting an oversized streaming form.
  for await (const chunk of request.body.values({ preventCancel: true })) {
    length += chunk.byteLength
    if (length > maxBody) throw tooLarge()
    chunks.push(chunk)
  }
  let form
  try {
    form = await new Response(Buffer.concat(chunks, length), {
      headers: { 'content-type': type }
    }).formData()
  } catch {
    throw new InputError(400, 'Invalid multipart form.')
  }
  if (
    [...form.keys()].some((k) => k !== 'report' && k !== 'original') ||
    form.getAll('report').length !== 1 ||
    typeof form.get('report') !== 'string' ||
    form.getAll('original').length > 1
  )
    throw new InputError(400, 'Send one report and at most one original.')
  let report
  try {
    report = JSON.parse(form.get('report'))
  } catch {
    throw new InputError(400, 'Invalid report JSON.')
  }
  try {
    validateReport(report)
  } catch (error) {
    throw new InputError(422, error.message)
  }
  const file = form.get('original')
  if (file === null) return { report, original: null }
  if (typeof file === 'string') throw new InputError(400, 'Send the original as a file.')
  if (file.size > maxFile) throw tooLarge()
  const bytes = Buffer.from(await file.arrayBuffer())
  const detected = signatures.find(([, prefix]) => bytes.subarray(0, prefix.length).equals(prefix))?.[0]
  if (!detected || (file.type && file.type !== 'application/octet-stream' && file.type !== detected))
    throw new InputError(415, 'Choose a PDF, JPEG, or PNG with matching file contents.')
  const name = file.name.split(/[\\/]/).at(-1)?.normalize('NFC').trim()
  if (!name || name.length > 255 || /[\p{Cc}\p{Cf}]/u.test(name))
    throw new InputError(422, 'Use a filename of 1–255 characters without control characters.')
  return { report, original: { meta: { name, type: detected, size: file.size }, bytes } }
}

function disposition(meta, download) {
  const ext = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg' }[meta.type]
  const allowed = meta.type === 'image/jpeg' ? /\.jpe?g$/i : new RegExp('\\.' + ext + '$', 'i')
  const name = allowed.test(meta.name) ? meta.name : meta.name + '.' + ext
  const quoted = name.replace(/[^A-Za-z0-9 ._-]/g, '_')
  const utf8 = encodeURIComponent(name).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16))
  return (download ? 'attachment' : 'inline') + '; filename="' + quoted + "\"; filename*=UTF-8''" + utf8
}

export async function healthApi(request, store, json, maxBody) {
  const { searchParams: params } = new URL(request.url)
  const id = params.get('id')
  const conflict = () =>
    json({ error: 'This report has changed or was removed. Reload it before trying again.' }, 409)
  if (request.method === 'GET') {
    if (!params.size) return json({ reports: await store.listHealth() })
    if (!id || params.get('original') !== '1')
      return json({ error: 'Specify a report and its original.' }, 400)
    const file = await store.healthOriginal(id)
    if (!file) return json({ error: 'Original not found.' }, 404)
    return new Response(file.bytes, {
      headers: {
        'content-type': file.meta.type,
        'content-length': String(file.bytes.byteLength),
        'content-disposition': disposition(file.meta, params.get('download') === '1'),
        'content-security-policy':
          "sandbox; default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
        'cache-control': 'private, no-store'
      }
    })
  }
  if (request.method === 'DELETE') {
    const raw = params.get('revision')
    if (!id || !/^[1-9]\d*$/.test(raw || '') || !Number.isSafeInteger(Number(raw)))
      return json({ error: 'Specify the report ID and its saved revision.' }, 422)
    return (await store.deleteHealth(id, Number(raw))) ? json({ ok: true }) : conflict()
  }
  if (request.method !== 'POST')
    return json({ error: 'Method not allowed.' }, 405, { allow: 'GET, POST, DELETE' })
  let input
  try {
    input = await parseUpload(request, maxBody)
  } catch (error) {
    if (!(error instanceof InputError)) throw error
    return json({ error: error.message }, error.status)
  }
  const saved = await store.saveHealth(input.report, input.original)
  return saved ? json({ report: saved }) : conflict()
}
