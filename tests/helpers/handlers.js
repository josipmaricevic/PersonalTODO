import assert from 'node:assert/strict'

export const origin = 'https://planner.example'
export const env = {
  DATABASE_URL: 'postgresql://test:test@db.example/fixture',
  SWITCHBOARD_PASSWORD: 'switchboard-test-only',
  SWITCHBOARD_OWNER_EMAIL: 'owner@example.invalid',
  VERCEL_ENV: 'production'
}

export function request(path, { method = 'GET', body, cookie } = {}) {
  const headers = { origin, 'content-type': 'application/json' }
  if (cookie) headers.cookie = cookie
  return new Request(origin + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  })
}

// Exercise independent function instances as two tabs sharing one private workspace.
export async function checkAcrossInstances(first, second) {
  const read = (fn, cookie) => fn(request('/api/workspace', { cookie }))
  assert.equal((await read(second)).status, 401)
  const login = await first(
    request('/api/login', {
      method: 'POST',
      body: { email: env.SWITCHBOARD_OWNER_EMAIL, password: env.SWITCHBOARD_PASSWORD }
    })
  )
  assert.equal(login.status, 200)
  const setCookie = login.headers.get('set-cookie')
  assert.match(setCookie, /^__Host-switchboard=/)
  assert.match(setCookie, /HttpOnly/)
  assert.match(setCookie, /; Secure/)
  assert.match(setCookie, /SameSite=Strict/)
  const cookie = setCookie.split(';')[0]
  const current = await read(second, cookie)
  assert.equal(current.status, 200)
  assert.match(current.headers.get('cache-control'), /no-store/)
  const { revision, data } = await current.json()
  assert.equal(revision, 1)
  assert.deepEqual(data.tasks, [])
  const task = {
    id: 'fresh',
    title: 'Collect a parcel',
    area: 'Family',
    context: 'town',
    due: '',
    minutes: 5,
    doneAt: '',
    remindAt: '',
    projectId: ''
  }
  const put = (fn, title) =>
    fn(
      request('/api/workspace', {
        method: 'PUT',
        cookie,
        body: { revision, data: { ...data, tasks: [{ ...task, title }] } }
      })
    )
  const titles = ['Collect a parcel', 'Pick up vegetables']
  const competing = await Promise.all([put(first, titles[0]), put(second, titles[1])])
  assert.deepEqual(competing.map((r) => r.status).sort(), [200, 409])
  const winner = titles[competing.findIndex((r) => r.ok)]
  const persisted = await (await read(first, cookie)).json()
  assert.equal(persisted.revision, 2)
  assert.equal(persisted.data.tasks.length, 1)
  assert.equal(persisted.data.tasks[0].title, winner)
  const logout = await second(request('/api/logout', { method: 'POST', cookie, body: {} }))
  assert.equal(logout.status, 200)
  assert.match(logout.headers.get('set-cookie'), /Max-Age=0/)
  assert.equal((await read(first, cookie)).status, 401)
  assert.equal((await put(second, 'No longer authorized')).status, 401)
}
