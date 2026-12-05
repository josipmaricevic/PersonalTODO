import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { resolve, sep, extname } from 'node:path'
import { api, MAX_BODY } from './api.js'
import { pdfAssets, readerPolicy } from './pdf-assets.js'
const root = fileURLToPath(new URL('../public/', import.meta.url))
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.png': 'image/png'
}
export const csp =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
export function createApp(opts) {
  return createServer(async (req, res) => {
    try {
      const host = req.headers.host || '',
        origin = opts.origin || 'http://' + host
      if (
        opts.origin
          ? host !== new URL(opts.origin).host
          : !(
              /^(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?$/i.test(host) &&
              ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)
            )
      ) {
        res.writeHead(403)
        res.end()
        return
      }
      const url = new URL(req.url, origin)
      res.setHeader('content-security-policy', csp)
      res.setHeader('referrer-policy', 'no-referrer')
      res.setHeader('x-content-type-options', 'nosniff')
      res.setHeader('cache-control', 'no-store')
      if (url.pathname.startsWith('/api/')) {
        let data = [],
          n = 0
        for await (const chunk of req) {
          n += chunk.length
          if (n > MAX_BODY) {
            res.writeHead(413)
            res.end()
            return
          }
          data.push(chunk)
        }
        const r = new Request(url, {
          method: req.method,
          headers: req.headers,
          ...(data.length ? { body: Buffer.concat(data) } : {})
        })
        const answer = await api(r, { ...opts, origin, client: req.socket.remoteAddress })
        res.writeHead(answer.status, Object.fromEntries(answer.headers))
        res.end(Buffer.from(await answer.arrayBuffer()))
        return
      }
      if (!['GET', 'HEAD'].includes(req.method)) {
        res.writeHead(405)
        res.end()
        return
      }
      let pathname
      try {
        pathname = decodeURIComponent(url.pathname)
      } catch {
        res.writeHead(400)
        res.end()
        return
      }
      const asset = pdfAssets.get(pathname)
      const file = asset
        ? fileURLToPath(asset)
        : resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname))
      const type = asset
        ? {
            '.mjs': types['.js'],
            '.js': types['.js'],
            '.ttf': 'font/ttf',
            '': 'text/plain; charset=utf-8'
          }[extname(file)] || 'application/octet-stream'
        : types[extname(file)]
      if (
        (!asset && (!file.startsWith(resolve(root) + sep) || pathname.startsWith('/vendor/pdfjs/'))) ||
        !type
      ) {
        res.writeHead(404)
        res.end()
        return
      }
      let bytes
      try {
        bytes = await readFile(file)
      } catch {
        res.writeHead(404)
        res.end()
        return
      }
      if (pathname === '/original.html' || asset) res.setHeader('content-security-policy', readerPolicy)
      res.writeHead(200, { 'content-type': type })
      res.end(req.method === 'HEAD' ? undefined : bytes)
    } catch {
      if (!res.headersSent) res.writeHead(500)
      res.end('Workspace temporarily unavailable.')
    }
  })
}
