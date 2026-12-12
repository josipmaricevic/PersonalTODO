const $ = (id) => document.getElementById(id)
const params = new URLSearchParams(location.search)
const isExpense = params.has('expenseId')
const isBill = !isExpense && params.has('billId')
const section = isExpense ? 'Expenses' : isBill ? 'Bills' : 'Health'
const id = params.get(isExpense ? 'expenseId' : isBill ? 'billId' : 'id') || ''
const month = params.get('month') || ''
const source = isExpense
  ? '/api/bill-original?' + new URLSearchParams({ expenseId: id })
  : isBill
    ? '/api/bill-original?' + new URLSearchParams({ billId: id, month })
    : '/api/health?' + new URLSearchParams({ id, original: '1' })
if (isBill || isExpense) {
  const heading = isExpense ? 'Original receipt' : 'Original bill'
  document.title = heading + ' · Dretva'
  $('reader-back').href = '/#' + section.toLowerCase()
  $('reader-back').textContent = '← Back to ' + section
  $('reader-archive').textContent = section
  $('reader-heading').textContent = heading
}
const vendor = new URL('/vendor/pdfjs/', location.origin).href
const limit = 3 * 1024 * 1024,
  maxRaster = 8_000_000
let generation = 0,
  pageGeneration = 0,
  controller,
  loading,
  doc,
  pdfjs,
  renderTask,
  textTask
let imageUrl,
  pageNumber = 1,
  imageSize,
  unlock,
  deadline,
  pageProxy,
  verified = false
let textOpen = false
function status(message, state) {
  $('reader-status').textContent = message
  $('reader').dataset.readerState = state
}
function ready(kind, message) {
  $('controls').hidden = false
  $('sheet-frame').hidden = false
  $('reader').dataset.readerReady = kind
  $('retry').hidden = true
  status(message, 'ready')
}
function clearPage() {
  pageGeneration++
  renderTask?.cancel()
  textTask?.cancel()
  renderTask = textTask = null
  pageProxy?.cleanup()
  pageProxy = null
  for (const canvas of $('sheet').querySelectorAll('canvas')) canvas.width = canvas.height = 0
  $('sheet').replaceChildren()
  $('page-text').textContent = ''
  $('text-panel').hidden = true
  $('sheet-frame').hidden = true
  window.getSelection()?.removeAllRanges()
  delete $('reader').dataset.readerReady
}
function clear() {
  generation++
  clearTimeout(deadline)
  controller?.abort()
  controller = null
  clearPage()
  const old = loading
  loading = doc = unlock = null
  old?.destroy().catch(() => {})
  if (imageUrl) URL.revokeObjectURL(imageUrl)
  imageUrl = imageSize = null
  $('document-lock').hidden =
    $('controls').hidden =
    $('download-original').hidden =
    $('retry').hidden =
      true
  $('download-original').removeAttribute('href')
  $('document-password').value = ''
  $('page-count').textContent = ''
  verified = false
}
function enableDownload() {
  $('download-original').href = source + '&download=1'
  $('download-original').hidden = false
}
function fail(message, download = false) {
  clear()
  if (download) enableDownload()
  $('retry').hidden = false
  status(message, 'error')
}
function timeLimit(ms) {
  clearTimeout(deadline)
  deadline = setTimeout(
    () => fail('The preview timed out. Try again or download the original.', verified),
    ms
  )
}
function signedOut() {
  fail(`Your session has ended. Return to ${section} and sign in to open this original.`)
}
function zoomScale(width) {
  return $('zoom').value === 'fit'
    ? Math.max(
        1,
        $('reader').clientWidth - parseFloat(getComputedStyle($('reader')).paddingLeft) * 2 - 2
      ) / width
    : Number($('zoom').value)
}
async function pageText(page) {
  // Stop extraction before creating a large DOM or text string for one page.
  const reader = page.streamTextContent().getReader()
  const text = { items: [], styles: Object.create(null), lang: null }
  let length = 0
  while (true) {
    const { value, done } = await reader.read()
    if (done) return text
    length += value.items.reduce((n, item) => n + (item.str?.length || 0), 0)
    if (length > 150_000 || text.items.length + value.items.length > 8000) {
      await reader.cancel()
      return null
    }
    text.lang ||= value.lang
    Object.assign(text.styles, value.styles)
    text.items.push(...value.items)
  }
}
async function drawPage() {
  if (!doc) return
  clearPage()
  const token = pageGeneration
  status('Rendering page ' + pageNumber + '…', 'loading')
  $('previous-page').disabled = pageNumber <= 1
  $('next-page').disabled = pageNumber >= doc.numPages
  $('page-count').textContent = 'Page ' + pageNumber + ' of ' + doc.numPages
  timeLimit(25_000)
  try {
    const page = await doc.getPage(pageNumber)
    if (token !== pageGeneration) return
    pageProxy = page
    const base = page.getViewport({ scale: 1 })
    if (!(base.width > 0 && base.height > 0 && Number.isFinite(base.width * base.height)))
      throw new Error('size')
    const cssScale = Math.min(
      (zoomScale((base.width * 4) / 3) * 4) / 3,
      8192 / Math.max(base.width, base.height)
    )
    const viewport = page.getViewport({ scale: cssScale })
    const dpr = Math.min(
      devicePixelRatio || 1,
      2,
      Math.sqrt(maxRaster / (viewport.width * viewport.height)),
      8192 / Math.max(viewport.width, viewport.height)
    )
    const canvas = document.createElement('canvas')
    canvas.id = 'pdf-page'
    canvas.setAttribute('aria-label', 'Scanned appearance of page ' + pageNumber)
    canvas.width = Math.max(1, Math.floor(viewport.width * dpr))
    canvas.height = Math.max(1, Math.floor(viewport.height * dpr))
    canvas.style.width = viewport.width + 'px'
    canvas.style.height = viewport.height + 'px'
    $('sheet').append(canvas)
    renderTask = page.render({
      canvas,
      viewport,
      transform: [dpr, 0, 0, dpr, 0, 0],
      annotationMode: pdfjs.AnnotationMode.ENABLE
    })
    await renderTask.promise
    if (token !== pageGeneration) return
    let content
    try {
      content = await pageText(page)
    } catch {
      content = null
    }
    if (token !== pageGeneration) return
    const text = content?.items
      .map((item) => (item.str || '') + (item.hasEOL ? '\n' : ' '))
      .join('')
      .trim()
    $('page-text').textContent =
      text ||
      (content
        ? 'This page has no embedded text. A scanned page can still be read in the original.'
        : 'Selectable text is unavailable for this page.')
    if (text) {
      const layer = document.createElement('div')
      layer.className = 'text-layer'
      layer.style.setProperty('--total-scale-factor', String(cssScale * base.userUnit))
      layer.setAttribute('aria-hidden', 'true')
      $('sheet').append(layer)
      textTask = new pdfjs.TextLayer({ textContentSource: content, container: layer, viewport })
      try {
        await textTask.render()
      } catch {
        layer.remove()
      }
    }
    if (token !== pageGeneration) return
    clearTimeout(deadline)
    $('text-panel').hidden = !textOpen
    $('text-toggle').setAttribute('aria-pressed', String(textOpen))
    ready(
      'pdf',
      text
        ? 'Select text on the page or open Page text to copy a reading.'
        : 'This page is available as an image. No text recognition is applied.'
    )
  } catch {
    if (token === pageGeneration)
      fail('This PDF page could not be displayed. Download the original to view it.', true)
  }
}
function resizeImage() {
  const img = $('image-page')
  if (img && imageSize)
    img.style.width =
      imageSize * Math.min(zoomScale(imageSize), 8192 / Math.max(imageSize, img.naturalHeight)) + 'px'
}
// Inspect image dimensions before decoding compressed bytes into pixels.
function dimensions(bytes, type) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (type === 'image/png') {
    if (view.getUint32(12) === 0x49484452) return [view.getUint32(16), view.getUint32(20)]
  } else {
    let pos = 2
    while (pos + 8 < bytes.length && bytes[pos++] === 255) {
      while (bytes[pos] === 255) pos++
      const marker = bytes[pos++]
      if (marker === 0xda || marker === 0xd9) break
      const length = view.getUint16(pos)
      if (length < 2 || length > bytes.length - pos) break
      if (
        [0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)
      )
        return [view.getUint16(pos + 5), view.getUint16(pos + 3)]
      pos += length
    }
  }
  throw Error('dimensions')
}
async function openImage(bytes, type, token) {
  const [w, h] = dimensions(bytes, type)
  if (!w || !h || w * h > 24_000_000 || Math.max(w, h) > 16_384)
    return fail('This image is too large to preview safely. Download the original to open it.', true)
  imageUrl = URL.createObjectURL(new Blob([bytes], { type }))
  const img = new Image()
  img.id = 'image-page'
  img.alt = 'Original health report image'
  img.src = imageUrl
  await img.decode()
  if (token !== generation) return
  clearTimeout(deadline)
  imageSize = img.naturalWidth
  $('sheet').append(img)
  resizeImage()
  $('pagination').hidden = $('text-toggle').hidden = true
  ready('image', 'Original image. Use Zoom to inspect the report.')
}
async function boundedBytes(response) {
  const reader = response.body.getReader(),
    chunks = []
  let length = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    length += value.byteLength
    if (length > limit) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}
async function openOriginal() {
  clear()
  if (
    !(isBill || isExpense
      ? /^[a-zA-Z0-9][a-zA-Z0-9:_@.-]{0,159}$/.test(id) &&
        (isExpense || /^\d{4}-(0[1-9]|1[0-2])$/.test(month))
      : /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(id))
  )
    return fail(`This link is incomplete. Return to ${section} and reopen the original.`)
  const token = generation
  status('Opening your private original…', 'loading')
  controller = new AbortController()
  timeLimit(25_000)
  try {
    const response = await fetch(source, {
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      signal: controller.signal
    })
    if (token !== generation) return
    if (response.status === 401 || response.status === 403) return signedOut()
    if (response.status === 404)
      return fail(
        `The original is missing or has been removed. Return to ${section} to check the entry.`
      )
    if (!response.ok) throw Error()
    verified = true
    enableDownload()
    const size = Number(response.headers.get('content-length'))
    if (size > limit)
      return fail('This file exceeds the preview limit. Download the original to open it.', true)
    const type = response.headers.get('content-type')?.split(';')[0]
    const bytes = await boundedBytes(response)
    if (token !== generation) return
    if (!bytes)
      return fail('This file exceeds the preview limit. Download the original to open it.', true)
    if (!bytes.length) throw Error()
    if (type === 'image/png' || type === 'image/jpeg') return await openImage(bytes, type, token)
    if (type !== 'application/pdf') throw Error()
    pdfjs = await import('/vendor/pdfjs/build/pdf.min.mjs')
    if (token !== generation) return
    pdfjs.GlobalWorkerOptions.workerSrc = vendor + 'build/pdf.worker.min.mjs'
    loading = pdfjs.getDocument({
      data: bytes,
      cMapUrl: vendor + 'cmaps/',
      cMapPacked: true,
      standardFontDataUrl: vendor + 'standard_fonts/',
      wasmUrl: vendor + 'wasm/',
      iccUrl: vendor + 'iccs/',
      useWasm: false,
      isEvalSupported: false,
      enableXfa: false,
      useSystemFonts: false,
      disableWorkerRendering: true,
      useWorkerFetch: true,
      maxImageSize: 24_000_000,
      canvasMaxAreaInBytes: 32_000_000,
      disableAutoFetch: true,
      disableRange: true,
      disableStream: true,
      verbosity: 0
    })
    loading.onPassword = (accept, reason) => {
      if (token !== generation) return
      clearTimeout(deadline)
      unlock = accept
      $('document-lock').hidden = false
      status(
        reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD
          ? 'That document password did not unlock the PDF. Try again.'
          : 'This PDF is password-protected. Enter its document password to unlock it in this tab.',
        'locked'
      )
      $('document-password').focus()
    }
    const result = await loading.promise
    if (token !== generation) return
    if (result.numPages > 500)
      return fail('This PDF exceeds the 500-page preview limit. Download the original to open it.', true)
    doc = result
    pageNumber = Math.min(pageNumber, doc.numPages)
    $('pagination').hidden = $('text-toggle').hidden = false
    await drawPage()
  } catch {
    if (token === generation)
      fail(
        verified
          ? 'This file could not be displayed. Download the original or try again.'
          : 'The original could not be opened. Check your connection and try again.',
        verified
      )
  }
}
$('document-lock').addEventListener('submit', (event) => {
  event.preventDefault()
  const accept = unlock
  if (!accept) return
  unlock = null
  $('document-lock').hidden = true
  timeLimit(25_000)
  accept($('document-password').value)
  $('document-password').value = ''
  status('Unlocking PDF…', 'loading')
})
$('previous-page').onclick = () => {
  if (doc && pageNumber > 1) {
    pageNumber--
    drawPage()
  }
}
$('next-page').onclick = () => {
  if (doc && pageNumber < doc.numPages) {
    pageNumber++
    drawPage()
  }
}
$('zoom').onchange = () => {
  if (doc) drawPage()
  else resizeImage()
}
$('text-toggle').onclick = () => {
  textOpen = !textOpen
  $('text-panel').hidden = !textOpen
  $('text-toggle').setAttribute('aria-pressed', String(textOpen))
}
$('retry').onclick = openOriginal
let resizeTimer,
  lastWidth = window.innerWidth
window.addEventListener('resize', () => {
  if (lastWidth === window.innerWidth) return
  lastWidth = window.innerWidth
  clearTimeout(resizeTimer)
  resizeTimer = setTimeout(() => {
    if ($('zoom').value === 'fit') {
      if (doc) drawPage()
      else resizeImage()
    }
  }, 160)
})
function hide() {
  clear()
  status('The private original is hidden.', 'hidden')
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) hide()
  else openOriginal()
})
window.addEventListener('pagehide', hide)
window.addEventListener('pageshow', (event) => {
  if (event.persisted && !document.hidden) openOriginal()
})
if ('BroadcastChannel' in window) {
  const sessionChannel = new BroadcastChannel('switchboard-session')
  sessionChannel.onmessage = (event) => {
    if (event.data === 'signed-out') signedOut()
  }
}
setInterval(async () => {
  if (document.hidden || !verified) return
  const token = generation
  try {
    const response = await fetch('/api/workspace', {
      method: 'HEAD',
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(8000)
    })
    if (token === generation && !response.ok) {
      if (response.status === 401 || response.status === 403) signedOut()
      else fail('Your session could not be verified. Reopen the private original to continue.')
    }
  } catch {
    if (token === generation)
      fail('Your session could not be verified. Reopen the private original to continue.')
  }
}, 60_000)
if (!document.hidden) openOriginal()
