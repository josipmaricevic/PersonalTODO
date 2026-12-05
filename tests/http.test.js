import test from 'node:test'
import assert from 'node:assert/strict'
import { request as send } from 'node:http'
function raw(url, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((ok, no) => {
    const r = send(url, { method, headers }, (res) => {
      const parts = []
      res.on('data', (p) => parts.push(p))
      res.on('end', () =>
        ok(
          new Response(Buffer.concat(parts), {
            status: res.statusCode,
            headers: Object.fromEntries(
              Object.entries(res.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : v])
            )
          })
        )
      )
    })
    r.on('error', no)
    r.end(body)
  })
}
import { createApp } from '../server/http.js'
import { Store } from '../server/store.js'
async function start(opts = {}) {
  const store = new Store(':memory:'),
    server = createApp({ store, ...opts })
  await new Promise((ok, no) => {
    server.once('error', no)
    server.listen(0, '127.0.0.1', ok)
  })
  return {
    base: 'http://127.0.0.1:' + server.address().port,
    stop: async () => {
      server.closeAllConnections()
      await new Promise((ok) => server.close(ok))
      store.close()
    }
  }
}
test('local app serves shell, persists valid writes, and rejects invalid requests', async () => {
  const a = await start()
  try {
    const get = await fetch(a.base + '/api/workspace'),
      { data, revision } = await get.json()
    assert.equal(get.status, 200)
    assert.equal(data.tasks.length, 0)
    const put = (r, d = data, origin = a.base) =>
      fetch(a.base + '/api/workspace', {
        method: 'PUT',
        headers: { 'content-type': 'application/json', origin },
        body: JSON.stringify({ revision: r, data: d })
      })
    assert.equal((await put(revision)).status, 200)
    assert.equal((await put(revision)).status, 409)
    assert.equal((await put(revision + 1, {})).status, 422)
    assert.equal((await put(revision + 1, data, 'https://different.invalid')).status, 403)
    assert.equal(
      (await raw(a.base + '/api/workspace', { headers: { host: 'other.invalid' } })).status,
      403
    )
    assert.equal((await fetch(a.base + '/server/store.js')).status, 404)
    assert.equal((await fetch(a.base + '/')).status, 200)
  } finally {
    await a.stop()
  }
})
test('password login isolates the workspace and log out invalidates the session', async () => {
  const a = await start({
    password: 'fixture-only',
    ownerEmail: 'owner@example.invalid',
    origin: 'https://planner.example'
  })
  try {
    const call = (url, method = 'GET', body, cookie) =>
      raw(a.base + url, {
        method,
        headers: {
          host: 'planner.example',
          origin: 'https://planner.example',
          'content-type': 'application/json',
          ...(cookie ? { cookie } : {})
        },
        body: body === undefined ? undefined : JSON.stringify(body)
      })
    assert.equal((await call('/api/workspace')).status, 401)
    assert.equal((await call('/api/login', 'POST', { password: 'wrong' })).status, 401)
    const login = await call('/api/login', 'POST', {
      email: 'owner@example.invalid',
      password: 'fixture-only'
    })
    assert.equal(login.status, 200)
    const h = login.headers.get('set-cookie')
    assert.match(h, /HttpOnly/)
    assert.match(h, /Secure/)
    const token = h.split(';')[0]
    assert.equal((await call('/api/workspace', 'GET', undefined, token)).status, 200)
    assert.equal((await call('/api/logout', 'POST', {}, token)).status, 200)
    assert.equal((await call('/api/workspace', 'GET', undefined, token)).status, 401)
  } finally {
    await a.stop()
  }
})
