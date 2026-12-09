import { DatabaseSync } from 'node:sqlite'
import { chmodSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { emptyWorkspace, validate } from './model.js'
const healthColumns = 'id, revision, document, original'
function healthReport(row) {
  return row
    ? {
        id: row.id,
        revision: row.revision,
        ...JSON.parse(row.document),
        original: JSON.parse(row.original)
      }
    : null
}
export class Store {
  constructor(file, initial = emptyWorkspace) {
    if (file !== ':memory:') mkdirSync(dirname(resolve(file)), { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(file)
    if (file !== ':memory:') chmodSync(file, 0o600)
    this.db.exec(
      'PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS workspace (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, document TEXT NOT NULL)'
    )
    this.db.exec(`CREATE TABLE IF NOT EXISTS health_reports (
      id TEXT PRIMARY KEY NOT NULL, revision INTEGER NOT NULL, document TEXT NOT NULL,
      original TEXT, content BLOB, CHECK ((original IS NULL) = (content IS NULL))
    )`)
    this.db.exec(`CREATE TABLE IF NOT EXISTS bill_pdfs(digest TEXT PRIMARY KEY, content BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS bill_originals(bill_id TEXT NOT NULL, month TEXT NOT NULL, digest TEXT NOT NULL REFERENCES bill_pdfs(digest), PRIMARY KEY(bill_id,month))`)
    if (!this.db.prepare('SELECT 1 FROM workspace WHERE id=1').get())
      this.db
        .prepare('INSERT OR IGNORE INTO workspace VALUES(1,1,?)')
        .run(JSON.stringify(validate(initial())))
  }
  read() {
    const row = this.db.prepare('SELECT revision, document FROM workspace WHERE id=1').get()
    return { revision: row.revision, data: JSON.parse(row.document) }
  }
  write(revision, data) {
    validate(data)
    const result = this.db
      .prepare('UPDATE workspace SET revision=revision+1,document=? WHERE id=1 AND revision=?')
      .run(JSON.stringify(data), revision)
    return result.changes ? { revision: revision + 1, data } : null
  }
  listBillOriginals() {
    return this.db.prepare('SELECT bill_id AS billId,month FROM bill_originals').all()
  }
  billOriginal(id, month) {
    return this.db
      .prepare(
        'SELECT content FROM bill_originals JOIN bill_pdfs USING(digest) WHERE bill_id=? AND month=?'
      )
      .get(id, month)?.content
  }
  attachBillOriginal(revision, id, month, digest, bytes) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const current = this.db
        .prepare('SELECT digest FROM bill_originals WHERE bill_id=? AND month=?')
        .get(id, month)
      let ok = current?.digest === digest
      if (
        !current &&
        this.db
          .prepare('UPDATE workspace SET revision=revision+1 WHERE id=1 AND revision=?')
          .run(revision).changes
      ) {
        this.db
          .prepare('INSERT INTO bill_pdfs VALUES(?,?) ON CONFLICT(digest) DO NOTHING')
          .run(digest, bytes)
        this.db.prepare('INSERT INTO bill_originals VALUES(?,?,?)').run(id, month, digest)
        ok = true
      }
      this.db.exec('COMMIT')
      return ok
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  listHealth() {
    return this.db
      .prepare(`SELECT ${healthColumns} FROM health_reports ORDER BY document->>'date' DESC, id`)
      .all()
      .map(healthReport)
  }
  saveHealth({ id, revision, ...document }, original) {
    const data = JSON.stringify(document)
    const meta = original ? JSON.stringify(original.meta) : null,
      bytes = original?.bytes ?? null
    if (revision === 0)
      return healthReport(
        this.db
          .prepare(
            `INSERT INTO health_reports(id,revision,document,original,content)
        VALUES(?,1,?,?,?) ON CONFLICT(id) DO NOTHING RETURNING ${healthColumns}`
          )
          .get(id, data, meta, bytes)
      )
    return healthReport(
      this.db
        .prepare(
          `UPDATE health_reports SET revision=revision+1, document=?,
      original=coalesce(?,original), content=coalesce(?,content) WHERE id=? AND revision=?
      RETURNING ${healthColumns}`
        )
        .get(data, meta, bytes, id, revision)
    )
  }
  healthOriginal(id) {
    const row = this.db
      .prepare('SELECT original, content FROM health_reports WHERE id=? AND original IS NOT NULL')
      .get(id)
    return row ? { meta: JSON.parse(row.original), bytes: row.content } : null
  }
  deleteHealth(id, revision) {
    return (
      this.db.prepare('DELETE FROM health_reports WHERE id=? AND revision=?').run(id, revision)
        .changes === 1
    )
  }
  backup(file) {
    if (existsSync(file)) throw Error('Choose a new backup filename')
    this.db.prepare('VACUUM INTO ?').run(resolve(file))
    chmodSync(file, 0o600)
  }
  close() {
    this.db.close()
  }
}
const localAuthTables = `CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS login_limits(client TEXT PRIMARY KEY, bucket INTEGER NOT NULL, hits INTEGER NOT NULL);`
Store.prototype.authTables = function () {
  if (!this._auth) {
    this.db.exec(localAuthTables)
    this._auth = true
  }
}
Store.prototype.createSession = function (t, expires, now) {
  this.authTables()
  this.db.prepare('DELETE FROM sessions WHERE expires<=?').run(now)
  this.db.prepare('INSERT INTO sessions VALUES(?,?)').run(t, expires)
}
Store.prototype.hasSession = function (t, now) {
  this.authTables()
  return !!this.db.prepare('SELECT 1 FROM sessions WHERE token=? AND expires>?').get(t, now)
}
Store.prototype.dropSession = function (t) {
  this.authTables()
  this.db.prepare('DELETE FROM sessions WHERE token=?').run(t)
}
Store.prototype.allowLogin = function (client, now) {
  this.authTables()
  const bucket = Math.floor(now / 900000)
  this.db.prepare('DELETE FROM login_limits WHERE bucket < ?').run(bucket)
  return (
    this.db
      .prepare(
        'INSERT INTO login_limits VALUES(?,?,1) ON CONFLICT(client) DO UPDATE SET hits=login_limits.hits+1 RETURNING hits'
      )
      .get(client, bucket).hits <= 25
  )
}
