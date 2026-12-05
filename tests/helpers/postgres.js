import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { randomBytes } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import pg from 'pg'
import { neonConfig } from '@neondatabase/serverless'

const exec = promisify(execFile)

// Opt in with SWITCHBOARD_TEST_POSTGRES=1. The published port is loopback-only,
// the data directory lives in memory, and the container is removed at teardown.
export async function startPostgres(t) {
  const name = 'switchboard-pg-test-' + randomBytes(8).toString('hex')
  const password = randomBytes(16).toString('hex')
  await exec(
    'docker',
    [
      'run',
      '--rm',
      '--detach',
      '--pull=never',
      '--name',
      name,
      '--label',
      'purpose=switchboard-tests',
      '--tmpfs',
      '/var/lib/postgresql/data:rw',
      '-p',
      '127.0.0.1::5432',
      '-e',
      'POSTGRES_PASSWORD=' + password,
      'postgres:17-alpine'
    ],
    { timeout: 30000 }
  )
  let pool,
    previousFetch = neonConfig.fetchFunction
  t.after(async () => {
    neonConfig.fetchFunction = previousFetch
    try {
      if (pool) await pool.end()
    } finally {
      await exec('docker', ['rm', '--force', name], { timeout: 20000 })
    }
  })
  const { stdout } = await exec('docker', ['port', name, '5432/tcp'])
  const port = Number(stdout.trim().match(/^127\.0\.0\.1:(\d+)$/)?.[1])
  if (!port) throw new Error('Disposable Postgres has no loopback port.')
  pool = new pg.Pool({
    host: '127.0.0.1',
    port,
    user: 'postgres',
    password,
    database: 'postgres',
    connectionTimeoutMillis: 1000
  })
  const end = Date.now() + 25000
  while (true) {
    try {
      await pool.query('SELECT 1')
      break
    } catch (error) {
      if (Date.now() >= end) throw error
      await delay(200)
    }
  }
  // The actual Neon driver produces parameterized SQL and decodes PostgreSQL OIDs.
  // This local fetch transport executes its query/batch envelopes over TCP instead of Neon's HTTPS proxy.
  neonConfig.fetchFunction = async (_url, options) => {
    const payload = JSON.parse(options.body),
      batch = Array.isArray(payload.queries),
      client = await pool.connect()
    try {
      if (batch) await client.query('BEGIN')
      const results = []
      for (const q of batch ? payload.queries : [payload]) {
        const { fields, rows, rowCount, command } = await client.query({
          text: q.query,
          values: q.params,
          rowMode: 'array',
          types: { getTypeParser: () => (v) => v }
        })
        results.push({
          fields: fields.map(({ name, dataTypeID }) => ({ name, dataTypeID })),
          rows,
          rowCount,
          command
        })
      }
      if (batch) await client.query('COMMIT')
      return Response.json(batch ? { results } : results[0])
    } catch (error) {
      if (batch) await client.query('ROLLBACK')
      return Response.json({ message: error.message, code: error.code }, { status: 400 })
    } finally {
      client.release()
    }
  }
  return pool
}
