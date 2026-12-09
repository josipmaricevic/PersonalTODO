export async function pdfDigest(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) =>
    b.toString(16).padStart(2, '0')
  ).join('')
}
export async function prepareBillBatch(file, data) {
  const fail = () => {
    throw Error('This package is invalid or a payment no longer matches. No files were uploaded.')
  }
  if (!file || file.size > 24 * 1024 * 1024) return fail()
  let pack
  try {
    pack = JSON.parse(await file.text())
  } catch {
    return fail()
  }
  if (
    pack?.format !== 'dretva-bill-originals-v1' ||
    !Array.isArray(pack.files) ||
    !pack.files.length ||
    pack.files.length > 20 ||
    !Array.isArray(pack.rows) ||
    !pack.rows.length ||
    pack.rows.length > 100
  )
    return fail()
  const files = new Map(),
    seen = new Set()
  for (const f of pack.files) {
    if (
      !f ||
      typeof f.sha !== 'string' ||
      !/^[0-9a-f]{64}$/.test(f.sha) ||
      files.has(f.sha) ||
      typeof f.base64 !== 'string' ||
      f.base64.length > 4 * 1024 * 1024
    )
      return fail()
    let bytes
    try {
      bytes = Uint8Array.from(atob(f.base64), (c) => c.charCodeAt(0))
    } catch {
      return fail()
    }
    if (new TextDecoder().decode(bytes.slice(0, 5)) !== '%PDF-' || (await pdfDigest(bytes)) !== f.sha)
      return fail()
    files.set(f.sha, bytes)
  }
  return pack.rows.map((r) => {
    if (!r || !/^\d{4}-(0[1-9]|1[0-2])$/.test(r.month)) return fail()
    const b = data.bills.find((b) => b.id === r.id),
      k = r.id + '|' + r.month
    const paid = data.payments.find((p) => p.billId === r.id && p.month === r.month)
    if (
      !b ||
      !files.has(r.sha) ||
      seen.has(k) ||
      b.title !== r.title ||
      b.area !== r.area ||
      b.day !== r.day ||
      (paid?.cents ?? b.cents) !== r.cents ||
      (!paid && (b.startMonth > r.month || (b.endMonth && b.endMonth < r.month)))
    )
      return fail()
    seen.add(k)
    return {
      id: b.id,
      title: b.title,
      month: r.month,
      cents: r.cents,
      day: r.day,
      sha: r.sha,
      bytes: files.get(r.sha)
    }
  })
}
