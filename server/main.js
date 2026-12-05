import { existsSync, readFileSync } from 'node:fs'
import { emptyWorkspace } from './model.js'
import { resolve } from 'node:path'
import { Store } from './store.js'
import { createApp } from './http.js'
import { demoWorkspace } from './demo.js'
import { ownerAddress } from './owner.js'
process.umask(0o077)
const demo = process.argv.includes('--demo'),
  port = Number(process.env.PORT || (demo ? 4174 : 4173)),
  host = process.env.HOST || '127.0.0.1',
  origin = process.env.SWITCHBOARD_ORIGIN || '',
  password = process.env.SWITCHBOARD_PASSWORD || '',
  ownerEmail = process.env.SWITCHBOARD_OWNER_EMAIL || ''
if ((password || ownerEmail) && (!ownerAddress(ownerEmail) || !password.trim()))
  throw Error('Set both SWITCHBOARD_OWNER_EMAIL and SWITCHBOARD_PASSWORD to enable local sign-in.')
if (!['127.0.0.1', '::1', 'localhost'].includes(host) && !(origin.startsWith('https://') && password))
  throw Error(
    'For remote access, configure HTTPS SWITCHBOARD_ORIGIN and SWITCHBOARD_PASSWORD, or deploy on Vercel.'
  )
if (origin && !password) throw Error('A configured external origin requires a workspace password.')
if (process.env.VERCEL) throw Error('Use api/ on Vercel. Local SQLite is for the local server only.')
const file = resolve(
  process.env.SWITCHBOARD_DATA_DIR || '.data',
  demo ? 'demo.sqlite' : 'personal.sqlite'
)
const profileFile = resolve(process.env.SWITCHBOARD_DATA_DIR || '.data', 'profile.json')
const initial = () => {
  const w = emptyWorkspace()
  if (existsSync(profileFile)) w.profile = JSON.parse(readFileSync(profileFile, 'utf8'))
  return w
}
const store = new Store(file, demo ? demoWorkspace : initial),
  server = createApp({ store, origin: origin || undefined, password, ownerEmail, demo })
server.on('error', (e) => {
  console.error('Could not start Switchboard:', e.message)
  store.close()
  process.exitCode = 1
})
server.listen(port, host, () =>
  console.log(
    'Switchboard ' +
      (demo ? 'demo' : 'personal workspace') +
      ' ready at ' +
      (origin || 'http://' + (host === '::1' ? '[::1]' : host) + ':' + server.address().port)
  )
)
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, () =>
    server.close(() => {
      store.close()
      process.exit(0)
    })
  )
