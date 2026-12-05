import test from 'node:test'
import assert from 'node:assert/strict'
import { makeHandler } from '../server/vercel.js'
import { Store } from '../server/store.js'
import { env, request } from './helpers/handlers.js'

test('hosted login admits only the configured owner and invalidates sessions on owner or password rotation', async (t) => {
  const db = new Store(':memory:')
  t.after(() => db.close())
  const owner = 'owner@example.invalid',
    config = { ...env, SWITCHBOARD_OWNER_EMAIL: owner }
  const run = (cfg) => makeHandler(cfg, () => db),
    handler = run(config)
  const login = (email, password) =>
    handler(request('/api/login', { method: 'POST', body: { email, password } }))
  for (const [email, pass] of [
    [undefined, config.SWITCHBOARD_PASSWORD],
    ['other@example.invalid', config.SWITCHBOARD_PASSWORD],
    [owner, 'incorrect']
  ]) {
    const res = await login(email, pass)
    assert.equal(res.status, 401)
    assert.equal(res.headers.get('set-cookie'), null)
    assert.deepEqual(await res.json(), { error: 'Incorrect email or password.' })
  }
  const ok = await login('  OWNER@example.invalid  ', config.SWITCHBOARD_PASSWORD)
  assert.equal(ok.status, 200)
  const cookie = ok.headers.get('set-cookie').split(';')[0]
  assert.equal((await handler(request('/api/workspace', { method: 'HEAD', cookie }))).status, 204)
  assert.equal((await handler(request('/api/workspace', { method: 'HEAD' }))).status, 401)
  for (const path of ['/api/workspace', '/api/health']) {
    for (const changed of [
      { SWITCHBOARD_OWNER_EMAIL: 'replacement@example.invalid' },
      { SWITCHBOARD_PASSWORD: 'totally-different-password' }
    ])
      assert.equal((await run({ ...config, ...changed })(request(path, { cookie }))).status, 401)
  }
  const signup = await handler(
    request('/api/signup', { method: 'POST', body: { email: 'other@example.invalid' } })
  )
  assert(!signup.ok)
  assert.equal(signup.headers.get('set-cookie'), null)
})

test('incomplete or multiple-owner configuration never opens the hosted workspace', async () => {
  for (const invalid of [
    undefined,
    '',
    'one@a.invalid,other@b.invalid',
    '*@example.invalid',
    'invalid',
    'one@example.invalid\nother@example.invalid'
  ]) {
    const fn = makeHandler({ ...env, SWITCHBOARD_OWNER_EMAIL: invalid }, () => {
      throw Error('must not initialize storage')
    })
    for (const path of ['/api/login', '/api/workspace', '/api/health']) {
      const res = await fn(request(path))
      assert.equal(res.status, 503)
      assert.match((await res.json()).error, /configur/i)
    }
  }
})
