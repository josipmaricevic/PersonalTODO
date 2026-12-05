import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { makeHandler } from '../server/vercel.js'
import { createApp } from '../server/http.js'
import { Store } from '../server/store.js'
import { PostgresStore } from '../server/postgres.js'
import { startPostgres } from './helpers/postgres.js'
import { env, origin, request } from './helpers/handlers.js'

const report = {
  id: 'report-fixture',
  revision: 0,
  date: '2026-03-01',
  lab: 'Example lab',
  title: 'Synthetic fixture',
  notes: 'Example note',
  results: [{ name: 'Synthetic marker', value: '7,4', unit: 'a.u.', low: '5', high: '11' }]
}
const path = '/api/health'
const originalPath = path + '?id=report-fixture&original=1'
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
  'base64'
)
const pdf = Buffer.from('%PDF-1.4\n% synthetic fixture\n%%EOF\n')
const pngFile = new File([png], 'fixture.png', { type: 'image/png' })

function submission(data, original) {
  const form = new FormData()
  form.set('report', JSON.stringify(data))
  if (original) form.set('original', original)
  return form
}
const post = (body, cookie, recOrigin = origin) =>
  new Request(origin + path, {
    method: 'POST',
    headers: { origin: recOrigin, ...(cookie ? { cookie } : {}) },
    body
  })
async function login(handler) {
  const res = await handler(
    request('/api/login', {
      method: 'POST',
      body: { email: env.SWITCHBOARD_OWNER_EMAIL, password: env.SWITCHBOARD_PASSWORD }
    })
  )
  assert.equal(res.status, 200)
  return res.headers.get('set-cookie').split(';')[0]
}

async function checkRecords(firstStore, secondStore) {
  const first = makeHandler(env, () => firstStore)
  const second = makeHandler(env, () => secondStore)
  const cookie = await login(first)
  const del = (rev, session = cookie) =>
    request(path + '?id=report-fixture&revision=' + rev, { method: 'DELETE', cookie: session })
  const readFile = (fn = second, params = '') => fn(request(originalPath + params, { cookie }))
  assert.equal((await second(request(path))).status, 401)
  assert.equal((await second(request(originalPath))).status, 401)
  assert.equal((await second(post(submission(report, pngFile)))).status, 401)
  assert.equal((await first(del(1, 'bad'))).status, 401)
  assert.equal(
    (await first(post(submission(report, pngFile), cookie, 'https://other.invalid'))).status,
    403
  )
  const initial = await second(request(path, { cookie }))
  assert.equal(initial.status, 200)
  assert.deepEqual(await initial.json(), { reports: [] })
  assert.match(initial.headers.get('cache-control'), /no-store/)

  const save = await first(post(submission(report, pngFile), cookie))
  assert.equal(save.status, 200)
  const created = {
    ...report,
    revision: 1,
    original: { name: 'fixture.png', type: 'image/png', size: png.length }
  }
  assert.deepEqual(await save.json(), { report: created })
  assert.equal((await second(post(submission(report), cookie))).status, 409)
  assert.deepEqual(await (await second(request(path, { cookie }))).json(), { reports: [created] })
  const file = await readFile()
  assert.equal(file.status, 200)
  assert.equal(file.headers.get('content-type'), 'image/png')
  assert.match(file.headers.get('content-security-policy'), /\bsandbox\b/)
  assert.match(file.headers.get('cache-control'), /no-store/)
  assert.equal(file.headers.get('x-content-type-options'), 'nosniff')
  assert.match(file.headers.get('content-disposition'), /^inline;/)
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), png)
  assert.match((await readFile(first, '&download=1')).headers.get('content-disposition'), /^attachment;/)

  const planner = await (await second(request('/api/workspace', { cookie }))).json()
  assert.ok(!JSON.stringify(planner).includes('Synthetic fixture'))
  assert.equal(
    (
      await second(
        request('/api/workspace', {
          method: 'PUT',
          cookie,
          body: { revision: planner.revision, data: planner.data }
        })
      )
    ).status,
    200
  )
  assert.deepEqual(await (await second(request(path, { cookie }))).json(), { reports: [created] })

  const competing = ['First note', 'Second note'].map((notes, i) =>
    (i ? second : first)(post(submission({ ...report, revision: 1, notes }), cookie))
  )
  const attempts = await Promise.all(competing)
  assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 409])
  const winner = (await attempts.find((r) => r.ok).json()).report
  assert.deepEqual(winner.original, created.original)
  assert.equal(winner.revision, 2)
  assert.deepEqual(Buffer.from(await (await readFile()).arrayBuffer()), png)

  const safeBytes = new File([pdf], 'example.pdf', { type: 'application/pdf' })
  assert.equal(
    (await second(post(submission({ ...report, revision: 1 }, safeBytes), cookie))).status,
    409
  )
  assert.equal((await first(del(1))).status, 409)
  assert.deepEqual(Buffer.from(await (await readFile()).arrayBuffer()), png)
  const changed = await second(post(submission({ ...report, revision: 2 }, safeBytes), cookie))
  assert.equal(changed.status, 200)
  assert.deepEqual((await changed.json()).report.original, {
    name: 'example.pdf',
    type: 'application/pdf',
    size: pdf.length
  })
  assert.deepEqual(Buffer.from(await (await readFile(first)).arrayBuffer()), pdf)
  assert.deepEqual(await (await first(del(3))).json(), { ok: true })
  assert.equal((await readFile()).status, 404)
  assert.deepEqual(await (await second(request(path, { cookie }))).json(), { reports: [] })
  assert.equal(
    (await second(post(submission({ ...report, revision: 2 }, safeBytes), cookie))).status,
    409
  )
  const manual = await first(post(submission({ ...report, id: 'manual-only' }), cookie))
  assert.equal(manual.status, 200)
  assert.equal((await manual.json()).report.original, null)
  const manualFilePath = path + '?id=manual-only&original=1'
  assert.equal((await second(request(manualFilePath, { cookie }))).status, 404)
  const unicodeFile = new File([png], 'nalaz č.csv', { type: 'application/octet-stream' })
  const attach = await second(
    post(submission({ ...report, id: 'manual-only', revision: 1 }, unicodeFile), cookie)
  )
  assert.equal(attach.status, 200)
  assert.equal((await attach.json()).report.original.type, 'image/png')
  const download = await first(request(manualFilePath + '&download=1', { cookie }))
  assert.equal(
    download.headers.get('content-disposition'),
    `attachment; filename="nalaz _.csv.png"; filename*=UTF-8''nalaz%20%C4%8D.csv.png`
  )
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), png)
  await first(request('/api/logout', { method: 'POST', cookie }))
  assert.equal((await readFile()).status, 401)
}

test('private Health records retain original bytes and honor revision conflicts across SQLite connections', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'switchboard-health-'))
  const file = join(dir, 'fixture.sqlite')
  const a = new Store(file),
    b = new Store(file)
  t.after(async () => {
    a.close()
    b.close()
    await rm(dir, { recursive: true, force: true })
  })
  await checkRecords(a, b)
})

test(
  'private Health records and original bytes round-trip across independent Neon clients on PostgreSQL 17',
  { skip: process.env.SWITCHBOARD_TEST_POSTGRES !== '1' && 'set SWITCHBOARD_TEST_POSTGRES=1' },
  async (t) => {
    await startPostgres(t)
    await checkRecords(new PostgresStore(env.DATABASE_URL), new PostgresStore(env.DATABASE_URL))
  }
)

test('Health upload enforces shape, signature, exact raw file limit and bounded multipart body', async (t) => {
  const db = new Store(':memory:'),
    handler = makeHandler(env, () => db)
  t.after(() => db.close())
  const cookie = await login(handler)
  const attempt = (form) => handler(post(form, cookie))
  const valid = submission(report, pngFile)
  valid.append('original', pngFile)
  const duplicate = submission(report)
  duplicate.append('report', '{}')
  for (const [form, status] of [
    [valid, 400],
    [duplicate, 400],
    [submission({ ...report, date: '2026-02-31' }), 422],
    [submission(report, new File([pdf], 'wrong.png', { type: 'image/png' })), 415],
    [
      submission(report, new File(['<html>Example</html>'], 'wrong.pdf', { type: 'application/pdf' })),
      415
    ],
    [
      submission(
        report,
        new File([png, new Uint8Array(3 * 1024 * 1024 + 1 - png.length)], 'large.png', {
          type: 'image/png'
        })
      ),
      413
    ],
    [submission(report, new File([new Uint8Array(4_000_000)], 'large.png', { type: 'image/png' })), 413]
  ])
    assert.equal((await attempt(form)).status, status)
  const size = 3 * 1024 * 1024
  const jpeg = Buffer.alloc(size)
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]).copy(jpeg)
  const accepted = await attempt(
    submission(report, new File([jpeg], 'sample.jpg', { type: 'image/jpeg' }))
  )
  assert.equal(accepted.status, 200)
  assert.equal((await accepted.json()).report.original.size, size)
  assert.deepEqual(
    Buffer.from(await (await handler(request(originalPath, { cookie }))).arrayBuffer()),
    jpeg
  )
})

test('local HTTP server serves original bytes with the restrictive original-file policy', async (t) => {
  const store = new Store(':memory:')
  const server = createApp({ store })
  await new Promise((ok, no) => {
    server.once('error', no)
    server.listen(0, '127.0.0.1', ok)
  })
  t.after(async () => {
    server.closeAllConnections()
    await new Promise((ok) => server.close(ok))
    store.close()
  })
  const base = 'http://127.0.0.1:' + server.address().port
  const created = await fetch(base + path, {
    method: 'POST',
    headers: { origin: base },
    body: submission(report, pngFile)
  })
  assert.equal(created.status, 200)
  const res = await fetch(base + originalPath)
  assert.match(res.headers.get('content-security-policy'), /\bsandbox\b/)
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), png)
})

test('local database backups retain Health metadata and the original file outside the planner export', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'switchboard-health-backup-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const store = new Store(join(dir, 'db.sqlite'))
  const backupPath = join(dir, 'snapshot.sqlite')
  try {
    const handler = makeHandler(env, () => store)
    const cookie = await login(handler)
    assert.equal((await handler(post(submission(report, pngFile), cookie))).status, 200)
    store.backup(backupPath)
  } finally {
    store.close()
  }
  const reopened = new Store(backupPath)
  try {
    const handler = makeHandler(env, () => reopened)
    const cookie = await login(handler)
    assert.equal(
      (await (await handler(request(path, { cookie }))).json()).reports[0].title,
      report.title
    )
    assert.deepEqual(
      Buffer.from(await (await handler(request(originalPath, { cookie }))).arrayBuffer()),
      png
    )
    assert.ok(!JSON.stringify(reopened.read()).includes(report.title))
  } finally {
    reopened.close()
  }
})
