// Takes a reviewed transcription and its source. No network access or OCR.
import { readFile, writeFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { pdfDigest } from '../public/lib/bill-batch.js'
import { readHealthPackage } from '../public/lib/health-import.js'

const [fields, source, destination] = process.argv.slice(2)
if (!destination) throw Error('Usage: node scripts/pack-health.js fields.json original.pdf package.json')
const bytes = await readFile(source)
const report = JSON.parse(await readFile(fields, 'utf8'))
const original = {
  name: basename(source),
  base64: bytes.toString('base64'),
  sha: await pdfDigest(bytes)
}
const json = JSON.stringify({
  format: 'dretva-health-v1',
  report: { ...report, id: crypto.randomUUID(), revision: 0 },
  original
})
await readHealthPackage(new Blob([json]), [])
await writeFile(destination, json, { flag: 'wx', mode: 0o600 })
console.log('Prepared a private health package. Review it in Health before saving.')
