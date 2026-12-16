import { validateReport } from './health.js'
import { pdfDigest } from './bill-batch.js'

// An import only prepares an editable draft. Saving uses the same restricted
// endpoint as a manual report, always with revision zero (create only).
export async function readHealthPackage(input, reports) {
  const invalid = () =>
    Error('Choose a Dretva health JSON package containing results and its original PDF.')
  if (!input || input.size > 5 * 1024 * 1024) throw invalid()
  let pack
  try {
    pack = JSON.parse(await input.text())
  } catch {
    throw invalid()
  }
  if (pack?.format !== 'dretva-health-v1' || pack.report?.revision !== 0) throw invalid()
  const report = validateReport(pack.report)
  const { name, base64, sha } = pack.original || {}
  if (
    typeof name !== 'string' ||
    name.length > 255 ||
    !/\.pdf$/i.test(name) ||
    /[\\/\p{Cc}\p{Cf}]/u.test(name) ||
    typeof base64 !== 'string' ||
    base64.length > 4 * 1024 * 1024
  )
    throw invalid()
  let bytes
  try {
    bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
  } catch {
    throw invalid()
  }
  if (new TextDecoder().decode(bytes.slice(0, 5)) !== '%PDF-' || (await pdfDigest(bytes)) !== sha)
    throw Error('The original PDF failed verification. Nothing was imported.')
  const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase()
  if (
    reports.some(
      (r) =>
        r.id === report.id ||
        (r.date === report.date && same(r.lab, report.lab) && same(r.title, report.title))
    )
  )
    throw Error(
      'This report appears to be in the archive already. Check the existing entry before adding another.'
    )
  return { report, file: new File([bytes], name, { type: 'application/pdf' }), sha }
}

export async function verifyHealthPDF(id, sha, signal) {
  const response = await fetch('/api/health?id=' + encodeURIComponent(id) + '&original=1', {
    signal,
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error'
  })
  return response.ok && (await pdfDigest(await response.arrayBuffer())) === sha
}
