import test from 'node:test'
import assert from 'node:assert/strict'
import { makeHandler } from '../server/vercel.js'
import { PostgresStore } from '../server/postgres.js'
import { checkAcrossInstances, env } from './helpers/handlers.js'
import { startPostgres } from './helpers/postgres.js'

test(
  'Vercel handlers and Neon SQL run against disposable PostgreSQL 17',
  {
    skip:
      process.env.SWITCHBOARD_TEST_POSTGRES !== '1' &&
      'set SWITCHBOARD_TEST_POSTGRES=1 with the postgres:17-alpine Docker image available'
  },
  async (t) => {
    await startPostgres(t)
    const a = new PostgresStore(env.DATABASE_URL),
      b = new PostgresStore(env.DATABASE_URL)
    await t.test('fresh instances can initialize the same workspace concurrently', async () => {
      const [first, second] = await Promise.all([a.read(), b.read()])
      assert.equal(first.revision, 1)
      assert.deepEqual(second, first)
    })
    await t.test(
      'authenticated reads, competing writes and revocation work across instances',
      async () => {
        await checkAcrossInstances(
          makeHandler(env, () => a),
          makeHandler(env, () => b)
        )
      }
    )
    await t.test('session expiry and login limits follow database state across instances', async () => {
      await a.createSession('expiring-test-session', 100, 1)
      assert.equal(await b.hasSession('expiring-test-session', 99), true)
      assert.equal(await a.hasSession('expiring-test-session', 100), false)
      for (let i = 0; i < 25; i++)
        assert.equal(await (i % 2 ? a : b).allowLogin('fixture-client', 1000), true)
      assert.equal(await b.allowLogin('fixture-client', 1001), false)
      assert.equal(await a.allowLogin('fixture-client', 900000), true)
    })
  }
)
