import { readFileSync, openSync, closeSync, mkdirSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { Store } from './store.js'
import { validate } from './model.js'
process.umask(0o077)
const [source, directory] = process.argv.slice(2)
if (!source || !directory) throw Error('Usage: npm run restore -- backup.json new-data-directory')
const input = JSON.parse(readFileSync(source, 'utf8'))
if (input.format !== 'switchboard-backup-v1') throw Error('This file is not a Switchboard JSON export.')
validate(input.data)
const destination = resolve(directory, 'personal.sqlite')
mkdirSync(dirname(destination), { recursive: true, mode: 0o700 })
const fd = openSync(destination, 'wx', 0o600)
closeSync(fd)
const db = new Store(destination, () => input.data)
try {
  console.log('Recovered workspace in ' + destination)
} finally {
  db.close()
}
