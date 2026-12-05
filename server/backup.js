import { resolve } from 'node:path'
import { existsSync } from 'node:fs'
import { Store } from './store.js'
process.umask(0o077)
const dest = process.argv[2]
if (!dest) throw Error('Usage: npm run backup -- /path/to/new-backup.sqlite')
const src = resolve(process.env.SWITCHBOARD_DATA_DIR || '.data', 'personal.sqlite')
if (!existsSync(src)) throw Error('No local personal database exists.')
const db = new Store(src)
try {
  db.backup(dest)
  console.log('Saved local database backup. Keep it private.')
} finally {
  db.close()
}
