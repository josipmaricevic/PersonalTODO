import { readdirSync } from 'node:fs'

const root = new URL('../', import.meta.resolve('pdfjs-dist/build/pdf.min.mjs'))
const files = [
  'LICENSE',
  'build/pdf.min.mjs',
  'build/pdf.worker.min.mjs',
  'wasm/jbig2_nowasm_fallback.js',
  'wasm/openjpeg_nowasm_fallback.js',
  'wasm/LICENSE_JBIG2',
  'wasm/LICENSE_OPENJPEG',
  'wasm/LICENSE_PDFJS_JBIG2',
  'wasm/LICENSE_PDFJS_OPENJPEG'
]
for (const dir of ['standard_fonts', 'cmaps', 'iccs'])
  for (const file of readdirSync(new URL(dir + '/', root), { withFileTypes: true }))
    if (file.isFile()) files.push(dir + '/' + file.name)

export const pdfAssets = new Map(files.map((file) => ['/vendor/pdfjs/' + file, new URL(file, root)]))
export const readerPolicy =
  "default-src 'none'; script-src 'self'; worker-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
