import { neon } from '@neondatabase/serverless'
import { emptyWorkspace } from './model.js'
// All private durable state, including session revocation and login limits, lives in Postgres.
function healthReport(row) {
  return row ? { id: row.id, revision: row.revision, ...row.document, original: row.original } : null
}
export class PostgresStore {
  constructor(url) {
    this.sql = neon(url)
    this.ready = null
  }
  async init() {
    if (!this.ready) {
      const s = this.sql
      this.ready = s
        .transaction([
          // Concurrent cold starts can otherwise race while creating PostgreSQL catalog entries.
          s`SELECT pg_advisory_xact_lock(hashtext('switchboard'), hashtext('bootstrap'))`,
          s`CREATE TABLE IF NOT EXISTS switchboard_workspace (id integer PRIMARY KEY CHECK(id=1), revision integer NOT NULL, document jsonb NOT NULL)`,
          s`CREATE TABLE IF NOT EXISTS switchboard_health_reports (
            id text PRIMARY KEY, revision integer NOT NULL, document jsonb NOT NULL,
            original jsonb, content bytea, CHECK ((original IS NULL) = (content IS NULL))
          )`,
          s`CREATE TABLE IF NOT EXISTS switchboard_bill_pdfs(digest text PRIMARY KEY, content bytea NOT NULL)`,
          s`CREATE TABLE IF NOT EXISTS switchboard_bill_originals(bill_id text NOT NULL, month text NOT NULL, digest text NOT NULL REFERENCES switchboard_bill_pdfs(digest) DEFERRABLE INITIALLY DEFERRED, PRIMARY KEY(bill_id,month))`,
          s`CREATE TABLE IF NOT EXISTS switchboard_sessions (token text PRIMARY KEY, expires bigint NOT NULL)`,
          s`CREATE TABLE IF NOT EXISTS switchboard_login_limits (client text PRIMARY KEY, bucket bigint NOT NULL, hits integer NOT NULL)`,
          s`INSERT INTO switchboard_workspace VALUES (1,1,${JSON.stringify(emptyWorkspace())}::jsonb) ON CONFLICT (id) DO NOTHING`
        ])
        .catch((e) => {
          this.ready = null
          throw e
        })
    }
    await this.ready
  }
  async read() {
    await this.init()
    const [r] = await this.sql`SELECT revision, document AS data FROM switchboard_workspace WHERE id=1`
    return r
  }
  async write(rev, data) {
    await this.init()
    const [r] = await this
      .sql`UPDATE switchboard_workspace SET revision=revision+1,document=${JSON.stringify(data)}::jsonb WHERE id=1 AND revision=${rev} RETURNING revision`
    return r || null
  }
  async listBillOriginals() {
    await this.init()
    return this.sql`SELECT bill_id AS "billId",month FROM switchboard_bill_originals`
  }
  async billOriginal(id, month) {
    await this.init()
    const [row] = await this
      .sql`SELECT encode(content,'base64') AS content FROM switchboard_bill_originals JOIN switchboard_bill_pdfs USING(digest) WHERE bill_id=${id} AND month=${month}`
    return row && Buffer.from(row.content, 'base64')
  }
  async attachBillOriginal(revision, id, month, digest, bytes) {
    await this.init()
    const s = this.sql
    // Lock the revision before linking. Never retain a rejected upload or overwrite an original.
    const rows = await s`WITH current AS (
        SELECT id FROM switchboard_workspace WHERE id=1 AND revision=${revision} FOR UPDATE
      ), linked AS (
        INSERT INTO switchboard_bill_originals(bill_id,month,digest) SELECT ${id},${month},${digest} FROM current
        ON CONFLICT (bill_id,month) DO NOTHING RETURNING digest
      ), stored AS (
        INSERT INTO switchboard_bill_pdfs(digest,content) SELECT digest,decode(${bytes.toString('base64')},'base64') FROM linked
        ON CONFLICT(digest) DO NOTHING
      ) UPDATE switchboard_workspace SET revision=revision+1 WHERE id=1 AND EXISTS(SELECT 1 FROM linked) RETURNING revision`
    if (rows.length) return true
    return (
      (
        await s`SELECT 1 FROM switchboard_bill_originals WHERE bill_id=${id} AND month=${month} AND digest=${digest}`
      ).length > 0
    )
  }
  async listHealth() {
    await this.init()
    const rows = await this
      .sql`SELECT id, revision, document, original FROM switchboard_health_reports ORDER BY document->>'date' DESC, id`
    return rows.map(healthReport)
  }
  async saveHealth({ id, revision, ...document }, original) {
    await this.init()
    const data = JSON.stringify(document)
    const meta = original ? JSON.stringify(original.meta) : null
    // A base64 parameter avoids relying on the HTTP driver's Buffer serialization.
    const bytes = original ? original.bytes.toString('base64') : null
    const rows =
      revision === 0
        ? await this.sql`INSERT INTO switchboard_health_reports(id,revision,document,original,content)
          VALUES(${id},1,${data}::jsonb,${meta}::jsonb,decode(${bytes},'base64'))
          ON CONFLICT(id) DO NOTHING RETURNING id,revision,document,original`
        : await this.sql`UPDATE switchboard_health_reports SET revision=revision+1,
          document=${data}::jsonb, original=coalesce(${meta}::jsonb,original),
          content=coalesce(decode(${bytes},'base64'),content) WHERE id=${id} AND revision::bigint=${revision}
          RETURNING id,revision,document,original`
    return healthReport(rows[0])
  }
  async healthOriginal(id) {
    await this.init()
    const [row] = await this
      .sql`SELECT original,encode(content,'base64') AS content FROM switchboard_health_reports WHERE id=${id} AND original IS NOT NULL`
    return row ? { meta: row.original, bytes: Buffer.from(row.content, 'base64') } : null
  }
  async deleteHealth(id, revision) {
    await this.init()
    const rows = await this
      .sql`DELETE FROM switchboard_health_reports WHERE id=${id} AND revision::bigint=${revision} RETURNING id`
    return rows.length === 1
  }
  async hasSession(t, now) {
    await this.init()
    return (
      (await this.sql`SELECT 1 FROM switchboard_sessions WHERE token=${t} AND expires>${now}`).length > 0
    )
  }
  async dropSession(t) {
    await this.init()
    await this.sql`DELETE FROM switchboard_sessions WHERE token=${t}`
  }
  async createSession(t, end, now) {
    await this.init()
    const s = this.sql
    await s.transaction([
      s`DELETE FROM switchboard_sessions WHERE expires<=${now}`,
      s`INSERT INTO switchboard_sessions VALUES(${t},${end})`
    ])
  }
  async allowLogin(client, now) {
    await this.init()
    const s = this.sql,
      b = Math.floor(now / 900000)
    const [, rows] = await s.transaction([
      s`DELETE FROM switchboard_login_limits WHERE bucket<${b}`,
      s`INSERT INTO switchboard_login_limits VALUES(${client},${b},1) ON CONFLICT(client) DO UPDATE SET hits=CASE WHEN switchboard_login_limits.bucket=EXCLUDED.bucket THEN switchboard_login_limits.hits+1 ELSE 1 END,bucket=EXCLUDED.bucket RETURNING hits`
    ])
    return rows[0].hits <= 25
  }
}
