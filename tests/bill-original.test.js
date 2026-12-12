import test from 'node:test'
import assert from 'node:assert/strict'
import { Store } from '../server/store.js'
import { PostgresStore } from '../server/postgres.js'
import { startPostgres } from './helpers/postgres.js'
import { makeHandler } from '../server/vercel.js'
import { env, request, origin } from './helpers/handlers.js'

async function exercise(store, other = store) {
  const { revision, data } = await store.read()
  data.bills.push(
    ...['house', 'garage'].map((id) => ({
      id,
      title: id,
      area: 'Property',
      cents: 100,
      day: 15,
      startMonth: '2026-11'
    }))
  )
  data.expenses = [
    {
      id: 'house',
      date: '2026-11-05',
      title: 'Day trip',
      area: 'Family',
      cents: 5500,
      note: '',
      usual: 0,
      high: 0
    }
  ]
  await store.write(revision, data)
  const handle = makeHandler(env, () => store),
    read = makeHandler(env, () => other)
  const login = await handle(
    request('/api/login', {
      method: 'POST',
      body: { email: env.SWITCHBOARD_OWNER_EMAIL, password: env.SWITCHBOARD_PASSWORD }
    })
  )
  const cookie = login.headers.get('set-cookie').split(';')[0]
  const path = '/api/bill-original?billId=house&month=2026-11'
  const pdf = Buffer.from('%PDF-1.6\nsynthetic fixture\n%%EOF')
  const upload = (p = path, content = pdf, o = origin, mime = 'application/pdf', session = cookie) =>
    handle(
      new Request(origin + p, {
        method: 'POST',
        headers: { origin: o, cookie: session, 'content-type': mime },
        body: content
      })
    )
  assert.equal((await read(request(path))).status, 401)
  assert.equal((await upload(path, pdf, origin, 'application/pdf', '')).status, 401)
  assert.equal((await upload(path, pdf, 'https://other.invalid')).status, 403)
  assert.equal((await read(request(path, { cookie }))).status, 404)
  assert.equal((await upload(path, Buffer.from('ordinary text'))).status, 415)
  assert.equal((await upload(path, pdf, origin, 'text/html')).status, 415)
  assert.equal((await upload(path, Buffer.alloc(3 * 1024 * 1024 + 1))).status, 413)
  assert.equal((await upload(path.replace('house', 'elsewhere'))).status, 404)
  assert.equal((await upload(path.replace('2026-11', '2026-10'))).status, 404)
  assert.equal((await upload()).status, 200)
  assert.equal((await upload()).status, 200)
  assert.equal((await upload(path, Buffer.concat([pdf, Buffer.from('different')]))).status, 409)
  assert.equal((await upload(path.replace('2026-11', '2027-01'))).status, 200)
  const result = await read(request(path, { cookie }))
  assert.equal(result.headers.get('content-type'), 'application/pdf')
  assert.match(result.headers.get('cache-control'), /no-store/)
  assert.match(result.headers.get('content-security-policy'), /sandbox/)
  assert.deepEqual(Buffer.from(await result.arrayBuffer()), pdf)
  assert.match(
    (await read(request(path + '&download=1', { cookie }))).headers.get('content-disposition'),
    /^attachment/
  )
  for (const p of [path.replace('2026-11', '2026-12'), path.replace('house', 'garage')])
    assert.equal((await read(request(p, { cookie }))).status, 404)
  const w = await (await read(request('/api/workspace', { cookie }))).json()
  assert.deepEqual(w.data, data)
  assert.equal(w.billOriginals.length, 2)
  assert.ok(w.billOriginals.some((x) => x.billId === 'house' && x.month === '2026-11'))
  assert.ok(!JSON.stringify(w).includes('synthetic fixture'))
  const receipt = '/api/bill-original?expenseId=house'
  assert.equal((await read(request(receipt))).status, 401)
  assert.equal((await read(request(receipt, { cookie }))).status, 404)
  assert.equal((await upload(receipt.replace('house', 'unknown'))).status, 404)
  assert.equal((await upload(receipt)).status, 200)
  const original = await read(request(receipt, { cookie }))
  assert.equal(original.status, 200)
  assert.deepEqual(Buffer.from(await original.arrayBuffer()), pdf)
  const refreshed = await (await read(request('/api/workspace', { cookie }))).json()
  assert.deepEqual(refreshed.expenseOriginals, ['house'])
  assert.equal(refreshed.billOriginals.length, 2)
  assert.equal(
    (
      await handle(
        request('/api/workspace', {
          method: 'PUT',
          cookie,
          body: { revision: refreshed.revision, data: { ...data, expenses: [] } }
        })
      )
    ).status,
    422
  )
  await handle(request('/api/logout', { method: 'POST', cookie }))
  assert.equal((await read(request(path, { cookie }))).status, 401)
}
test('bill PDFs are private, immutable, deduplicated and scoped to individual payments', async (t) => {
  const store = new Store(':memory:')
  t.after(() => store.close())
  await exercise(store)
  assert.equal(store.db.prepare('select count(*) as n from bill_pdfs').get().n, 1)
})
test(
  'bill originals survive independent Neon handlers',
  { skip: process.env.SWITCHBOARD_TEST_POSTGRES !== '1' },
  async (t) => {
    await startPostgres(t)
    const store = new PostgresStore(env.DATABASE_URL)
    await exercise(store, new PostgresStore(env.DATABASE_URL))
    assert.equal((await store.sql`SELECT count(*)::int AS n FROM switchboard_bill_pdfs`)[0].n, 1)
  }
)
