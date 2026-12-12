import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { ownerAddress } from './owner.js'
import { validate } from './model.js'
import { billOriginalApi, hasOccurrence } from './bill-original.js'
import { healthApi } from './health.js'
import { readWorkspace } from './monthly-tasks.js'
const hash = (v) => createHash('sha256').update(v).digest('hex')
export const MAX_BODY = 3_800_000
const hours = 12
function json(value, status = 200, extra = {}) {
  return Response.json(value, {
    status,
    headers: { 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', ...extra }
  })
}
export async function api(
  request,
  { store, password = '', ownerEmail = '', origin, client = 'local', demo = false }
) {
  const url = new URL(request.url),
    path = url.pathname,
    method = request.method
  const owner = ownerAddress(ownerEmail)
  if ((password || ownerEmail) && (!owner || !password.trim()))
    return json({ error: 'Owner sign-in is not configured.' }, 503)
  const sessionKey = (token) =>
    createHmac('sha256', JSON.stringify([owner, password]))
      .update(token)
      .digest('hex')
  const secure = new URL(origin).protocol === 'https:',
    cookieName = secure ? '__Host-switchboard' : 'switchboard',
    suffix = '; Path=/; HttpOnly; SameSite=Strict' + (secure ? '; Secure' : '')
  if (
    !['GET', 'HEAD'].includes(method) &&
    (request.headers.get('origin') !== origin || request.headers.get('sec-fetch-site') === 'cross-site')
  )
    return json({ error: 'Request origin rejected.' }, 403)
  const cookies = (request.headers.get('cookie') || '').split(';').map((x) => x.trim())
  const raw = cookies.find((v) => v.startsWith(cookieName + '='))?.slice(cookieName.length + 1)
  const tokenHash = raw && /^[a-f0-9]{64}$/.test(raw) ? sessionKey(raw) : ''
  const now = Date.now()
  async function body() {
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || ''))
      throw Error('Use JSON.')
    if (Number(request.headers.get('content-length')) > MAX_BODY) throw Error('Too large.')
    const content = await request.text()
    if (Buffer.byteLength(content) > MAX_BODY) throw Error('Too large.')
    return JSON.parse(content)
  }
  if (path === '/api/login' && method === 'POST') {
    if (!password) return json({ ok: true })
    if (!(await store.allowLogin(hash(client), now)))
      return json({ error: 'Too many attempts. Try again in 15 minutes.' }, 429)
    let input
    try {
      input = await body()
    } catch {
      return json({ error: 'Invalid login request.' }, 400)
    }
    if (
      typeof input?.password !== 'string' ||
      input.password.length > 4096 ||
      !timingSafeEqual(Buffer.from(hash(input.password)), Buffer.from(hash(password))) ||
      ownerAddress(input.email) !== owner
    )
      return json({ error: 'Incorrect email or password.' }, 401)
    const t = randomBytes(32).toString('hex')
    await store.createSession(sessionKey(t), now + hours * 3600000, now)
    return json({ ok: true }, 200, {
      'set-cookie': cookieName + '=' + t + suffix + '; Max-Age=' + hours * 3600
    })
  }
  if (path === '/api/logout' && method === 'POST') {
    if (tokenHash) await store.dropSession(tokenHash)
    return json({ ok: true }, 200, { 'set-cookie': cookieName + '=' + suffix + '; Max-Age=0' })
  }
  if (password && (!tokenHash || !(await store.hasSession(tokenHash, now))))
    return json({ error: 'Sign in to your workspace.' }, 401)
  if (path === '/api/bill-original') return billOriginalApi(request, store, json)
  if (path === '/api/health') return healthApi(request, store, json, MAX_BODY)
  if (path !== '/api/workspace') return json({ error: 'Unknown API route.' }, 404)
  if (method === 'HEAD')
    return new Response(null, { status: 204, headers: { 'cache-control': 'private, no-store' } })
  if (method === 'GET') {
    const workspace = await readWorkspace(store)
    const originals = await store.listBillOriginals()
    return json({
      ...workspace,
      billOriginals: originals.filter((r) => r.month !== ''),
      expenseOriginals: originals.filter((r) => r.month === '').map((r) => r.billId),
      demo,
      authenticated: Boolean(password)
    })
  }
  if (method !== 'PUT') return json({ error: 'Method not allowed.' }, 405, { allow: 'GET, HEAD, PUT' })
  let payload
  try {
    payload = await body()
  } catch (error) {
    return json(
      { error: 'Invalid or oversized workspace request.' },
      error.message === 'Too large.' ? 413 : 400
    )
  }
  if (!Number.isSafeInteger(payload?.revision) || payload.revision < 1)
    return json({ error: 'Missing workspace revision.' }, 422)
  try {
    validate(payload.data)
  } catch (error) {
    return json({ error: error.message }, 422)
  }
  if ((await store.listBillOriginals()).some((r) => !hasOccurrence(payload.data, r.billId, r.month)))
    return json(
      {
        error:
          'Keep expenses and bill payment months with attached PDFs. End a schedule after the last attached payment.'
      },
      422
    )
  const updated = await store.write(payload.revision, payload.data)
  return updated
    ? json({ revision: updated.revision })
    : json(
        { error: 'The workspace changed on another device. Review the latest records and retry.' },
        409
      )
}
