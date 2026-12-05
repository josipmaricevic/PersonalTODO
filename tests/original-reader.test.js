import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createApp } from '../server/http.js'

test('private reader serves local display assets, worker and notices without exposing the scripting sandbox', async (t) => {
  const app = createApp({})
  await new Promise((ok, no) => app.once('error', no).listen(0, '127.0.0.1', ok))
  t.after(() => new Promise((ok) => app.close(ok)))
  const url = 'http://127.0.0.1:' + app.address().port
  const head = (path) => fetch(url + path, { method: 'HEAD' })
  for (const [asset, mime] of [
    ['original.html', /text\/html/],
    ['original.js', /javascript/],
    ['original.css', /text\/css/],
    ['vendor/pdfjs/build/pdf.min.mjs', /javascript/],
    ['vendor/pdfjs/build/pdf.worker.min.mjs', /javascript/],
    ['vendor/pdfjs/standard_fonts/LiberationSans-Regular.ttf', /font/],
    ['vendor/pdfjs/cmaps/Adobe-Japan1-UCS2.bcmap', /octet-stream/],
    ['vendor/pdfjs/wasm/jbig2_nowasm_fallback.js', /javascript/],
    ['vendor/pdfjs/LICENSE', /text\/plain/]
  ]) {
    const response = await head('/' + asset)
    assert.equal(response.status, 200, asset)
    assert.match(response.headers.get('content-type'), mime)
  }
  for (const asset of [
    'build/pdf.sandbox.min.mjs',
    'wasm/quickjs-eval.js',
    'package.json',
    'types/src/pdf.d.ts'
  ])
    assert.equal((await head('/vendor/pdfjs/' + asset)).status, 404, asset)
  for (const file of ['/original.html', '/vendor/pdfjs/build/pdf.worker.min.mjs']) {
    const policy = (await head(file)).headers.get('content-security-policy')
    assert.match(policy, /worker-src 'self'/)
    assert.match(policy, /connect-src 'self'/)
    assert.doesNotMatch(policy, /unsafe-eval|unsafe-inline|https?:|\*/)
  }
  const lock = JSON.parse(await readFile(new URL('../package-lock.json', import.meta.url), 'utf8'))
  assert.match(lock.packages[''].dependencies['pdfjs-dist'], /^\d+\.\d+\.\d+$/)
})
