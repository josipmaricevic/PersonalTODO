import { api } from './api.js'
import { PostgresStore } from './postgres.js'
let db
export function makeHandler(env = process.env, storeFactory = (url) => (db ??= new PostgresStore(url))) {
  return async function handle(request) {
    const unavailable = (message) =>
      Response.json(
        { error: message },
        { status: 503, headers: { 'cache-control': 'private, no-store' } }
      )
    if (!env.DATABASE_URL || !env.SWITCHBOARD_PASSWORD)
      return unavailable(
        'Private workspace is not configured. Set DATABASE_URL and SWITCHBOARD_PASSWORD on Vercel.'
      )
    const url = new URL(request.url)
    if (url.protocol !== 'https:' && env.VERCEL_ENV !== 'development')
      return unavailable('A secure origin is required.')
    try {
      return await api(request, {
        store: storeFactory(env.DATABASE_URL),
        password: env.SWITCHBOARD_PASSWORD,
        origin: url.origin,
        client: request.headers.get('x-vercel-forwarded-for')?.split(',')[0].trim() || 'shared'
      })
    } catch {
      return unavailable('Database temporarily unavailable. No changes were confirmed.')
    }
  }
}
