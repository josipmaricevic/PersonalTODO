import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import workspace from '../api/workspace.js'
import login from '../api/login.js'
import health from '../api/health.js'
import logout from '../api/logout.js'
import { makeHandler } from '../server/vercel.js'
import { Store } from '../server/store.js'
import { checkAcrossInstances, env, request } from './helpers/handlers.js'

test('actual Vercel functions return 503 when a required setting is missing', async (t) => {
  const keys = ['SWITCHBOARD_PASSWORD', 'DATABASE_URL', 'SWITCHBOARD_OWNER_EMAIL'],
    previous = keys.map((k) => process.env[k])
  t.after(() =>
    keys.forEach((k, i) => {
      if (previous[i] === undefined) delete process.env[k]
      else process.env[k] = previous[i]
    })
  )
  for (const [password, url, owner] of [
    [undefined, undefined],
    ['test-only', undefined],
    [env.SWITCHBOARD_PASSWORD, undefined, env.SWITCHBOARD_OWNER_EMAIL],
    [undefined, env.DATABASE_URL, env.SWITCHBOARD_OWNER_EMAIL],
    [env.SWITCHBOARD_PASSWORD, env.DATABASE_URL, undefined]
  ]) {
    for (const [i, value] of [password, url, owner].entries()) {
      if (value === undefined) delete process.env[keys[i]]
      else process.env[keys[i]] = value
    }
    for (const [fn, path, method] of [
      [login, 'login', 'POST'],
      [logout, 'logout', 'POST'],
      [health, 'health', 'GET'],
      [workspace, 'workspace', 'GET']
    ]) {
      const response = await fn.fetch(request('/api/' + path, { method }))
      assert.equal(response.status, 503, path)
      assert.match(response.headers.get('cache-control'), /no-store/)
      assert.equal(response.headers.get('set-cookie'), null)
      assert.deepEqual(Object.keys(await response.json()), ['error'])
    }
  }
})

test('Vercel adapter requires HTTPS and returns no workspace when the store is unavailable', async () => {
  const handler = makeHandler(env, () => {
    throw new Error('test connection detail')
  })
  const insecure = await handler(new Request('http://planner.example/api/workspace'))
  assert.equal(insecure.status, 503)
  const failed = await handler(request('/api/workspace'))
  assert.equal(failed.status, 503)
  assert.deepEqual(Object.keys(await failed.json()), ['error'])
})

test('independent function handlers share authenticated revision checks and logout in a durable SQLite fixture', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'switchboard-vercel-test-')),
    file = join(dir, 'fixture.sqlite')
  const a = new Store(file),
    b = new Store(file)
  t.after(async () => {
    a.close()
    b.close()
    await rm(dir, { recursive: true, force: true })
  })
  await checkAcrossInstances(
    makeHandler(env, () => a),
    makeHandler(env, () => b)
  )
})
