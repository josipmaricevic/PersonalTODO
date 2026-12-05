import { cp, mkdir, rm } from 'node:fs/promises'
import { pdfAssets } from '../server/pdf-assets.js'
const out = new URL('../dist/', import.meta.url)
await rm(out, { force: true, recursive: true })
await mkdir(out, { recursive: true })
await cp(new URL('../public/', import.meta.url), out, { recursive: true })
for (const [pathname, source] of pdfAssets) {
  const target = new URL('.' + pathname, out)
  await mkdir(new URL('./', target), { recursive: true })
  await cp(source, target)
}
console.log('Built Switchboard static assets in dist/.')
