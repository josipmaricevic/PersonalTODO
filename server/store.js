import { DatabaseSync } from 'node:sqlite'
import { chmodSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { emptyWorkspace, validate } from './model.js'
export class Store {
  constructor(file, initial = emptyWorkspace) {
    if (file !== ':memory:') mkdirSync(dirname(resolve(file)), { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(file)
    if (file !== ':memory:') chmodSync(file, 0o600)
    this.db.exec(
      'PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS workspace (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL, document TEXT NOT NULL)'
    )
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
