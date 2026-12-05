// The binary uses units in which the relative semimajor axis and total GM are one.
const TAU = 2 * Math.PI
const ECC = 0.54
const WALK = 0.01
const TRACES = 2100
const CYAN = [117, 247, 241],
  VIOLET = [184, 155, 255]

export function solveKepler(mean, eccentricity) {
  const turns = Math.round(mean / TAU) * TAU
  const m = mean - turns
  let E = eccentricity > 0.8 && m !== 0 ? Math.sign(m) * Math.PI : m
  for (let n = 0; n < 16; n++) {
    const delta = (E - eccentricity * Math.sin(E) - m) / (1 - eccentricity * Math.cos(E))
    E -= delta
    if (Math.abs(delta) < 1e-13) break
  }
  return E + turns
}

export function binaryState(mean) {
  const E = solveKepler(mean, ECC)
  const x = Math.cos(E) - ECC,
    y = Math.sqrt(1 - ECC * ECC) * Math.sin(E)
  return { primary: [-x / 3, -y / 3], secondary: [(2 * x) / 3, (2 * y) / 3] }
}

function flow([x, y, z]) {
  return [10 * (y - x), x * (28 - z) - y, x * y - (8 * z) / 3]
}
function plus(p, v, h) {
  return [p[0] + h * v[0], p[1] + h * v[1], p[2] + h * v[2]]
}
export function stepLorenz(p, dt) {
  const a = flow(p),
    b = flow(plus(p, a, dt / 2)),
    c = flow(plus(p, b, dt / 2)),
    d = flow(plus(p, c, dt))
  return p.map((v, i) => v + (dt * (a[i] + 2 * b[i] + 2 * c[i] + d[i])) / 6)
}

// Pre-roll the attractor so the first still frame already shows both lobes.
// The ring stays the same length for as long as the dashboard is open.
function lorenzTrail() {
  let point = [1, 1, 1],
    head = 0,
    remainder = 0
  for (let i = 0; i < 800; i++) point = stepLorenz(point, WALK)
  const ring = Array.from({ length: TRACES }, () => (point = stepLorenz(point, WALK)))
  return {
    at(i) {
      return ring[(head + i) % TRACES]
    },
    advance(seconds) {
      remainder += seconds * 1.7
      while (remainder >= WALK) {
        remainder -= WALK
        point = stepLorenz(point, WALK)
        ring[head] = point
        head = (head + 1) % TRACES
      }
    }
  }
}

const rgba = (rgb, alpha) => `rgba(${rgb.join(',')},${alpha})`
function stroke(ctx, points, color, width = 1, dash = []) {
  ctx.beginPath()
  points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.setLineDash(dash)
  ctx.stroke()
  ctx.setLineDash([])
}
function dot(ctx, x, y, r, color) {
  ctx.beginPath()
  ctx.arc(x, y, r, 0, TAU)
  ctx.fillStyle = color
  ctx.fill()
}
function halo(ctx, x, y, r, rgb, strength) {
  const glow = ctx.createRadialGradient(x, y, 0, x, y, r)
  glow.addColorStop(0, rgba(rgb, strength))
  glow.addColorStop(0.33, rgba(rgb, strength * 0.5))
  glow.addColorStop(1, rgba(rgb, 0))
  dot(ctx, x, y, r, glow)
}
function star(ctx, [x, y], r, rgb) {
  halo(ctx, x, y, r * 6, rgb, 0.22)
  stroke(
    ctx,
    [
      [x - r * 2.7, y],
      [x + r * 2.7, y]
    ],
    rgba(rgb, 0.54),
    0.65
  )
  stroke(
    ctx,
    [
      [x, y - r * 2.4],
      [x, y + r * 2.4]
    ],
    rgba(rgb, 0.54),
    0.65
  )
  dot(ctx, x, y, r, rgba(rgb, 1))
  dot(ctx, x, y, r * 0.54, '#f1ffff')
}
function guide(ctx, w, h, large) {
  // A fixed star field and sparse measuring marks leave the moving paths legible.
  for (let i = 1; i <= (large ? 66 : 20); i++) {
    const x = (((i * 157.3) % 97) / 97) * w,
      y = (((i * i * 31.1) % 113) / 113) * h
    dot(ctx, x, y, i % 7 === 0 ? 0.9 : 0.55, rgba(i % 3 ? CYAN : VIOLET, 0.16 + (i % 5) * 0.045))
  }
  if (!large) return
  const margin = 14
  for (let x = margin; x < w - margin; x += 16) {
    const length = Math.round((x - margin) / 16) % 4 === 0 ? 6 : 2
    stroke(
      ctx,
      [
        [x, h - margin],
        [x, h - margin - length]
      ],
      'rgba(140,173,191,.31)',
      0.8
    )
  }
  for (const [x, sx] of [
    [margin, 1],
    [w - margin, -1]
  ])
    for (const [y, sy] of [
      [margin, 1],
      [h - margin, -1]
    ]) {
      stroke(
        ctx,
        [
          [x + sx * 12, y],
          [x, y],
          [x, y + sy * 12]
        ],
        'rgba(143,216,218,.56)',
        0.8
      )
    }
}
const orbit = Array.from({ length: 161 }, (_, i) => binaryState((i * TAU) / 160))
const tilt = ([x, y]) => [x * 0.955 + y * 0.146, -x * 0.295 + y * 0.473]
const projected = orbit.flatMap((state) => [tilt(state.primary), tilt(state.secondary)])
const bounds = [0, 1].map((axis) => {
  const coordinates = projected.map((p) => p[axis])
  return [Math.min(...coordinates), Math.max(...coordinates)]
})
export function orbitFrame(w, h) {
  const [[left, right], [top, bottom]] = bounds
  const scale = Math.min((w * 0.82) / (right - left), (h * 0.79) / (bottom - top))
  const cx = w / 2 - (scale * (right + left)) / 2,
    cy = h / 2 - (scale * (bottom + top)) / 2
  return (point) => {
    const [x, y] = tilt(point)
    return [cx + scale * x, cy + scale * y]
  }
}

function drawBinary(ctx, w, h, mean, large) {
  // Orthographic tilt of the same plane for both stars. The cross never moves.
  const proj = orbitFrame(w, h),
    [cx, cy] = proj([0, 0])
  const now = binaryState(mean),
    p = proj(now.primary),
    s = proj(now.secondary)
  halo(ctx, cx, cy, Math.min(w, h) * 0.7, [100, 104, 235], 0.13)
  for (const [name, color] of [
    ['secondary', VIOLET],
    ['primary', CYAN]
  ]) {
    const track = orbit.map((state) => proj(state[name]))
    stroke(ctx, track, rgba(color, 0.12), large ? 5 : 3)
    stroke(ctx, track, rgba(color, 0.6), large ? 1.3 : 1)
    // Equal-time samples spread farther apart as the stars round periapsis.
    orbit.forEach((state, i) => {
      if (i % 10 === 0) {
        const [x, y] = proj(state[name])
        dot(ctx, x, y, large ? 1.7 : 1, rgba(color, 0.72))
      }
    })
    const sector = Array.from({ length: 17 }, (_, i) =>
      proj(binaryState(mean - 0.68 + (0.68 * i) / 16)[name])
    )
    ctx.beginPath()
    ctx.moveTo(cx, cy)
    sector.forEach(([x, y]) => ctx.lineTo(x, y))
    ctx.closePath()
    ctx.fillStyle = rgba(color, 0.075)
    ctx.fill()
    for (let i = 0; i < 12; i++) {
      const points = Array.from({ length: 5 }, (_, j) =>
        proj(binaryState(mean - 0.68 + (0.68 * (i + j / 4)) / 12)[name])
      )
      stroke(ctx, points, rgba(color, 0.08 + (0.85 * (i + 1)) / 12), large ? 2.45 : 1.75)
    }
  }
  stroke(ctx, [p, s], 'rgba(208,220,246,.35)', 0.8, [2, 4])
  stroke(
    ctx,
    [
      [cx - 5, cy],
      [cx + 5, cy]
    ],
    '#9bbdc8',
    0.8
  )
  stroke(
    ctx,
    [
      [cx, cy - 5],
      [cx, cy + 5]
    ],
    '#9bbdc8',
    0.8
  )
  if (large) {
    const [x, y] = proj(orbit[0].secondary)
    const side = x + 100 < w ? 1 : -1
    stroke(
      ctx,
      [
        [x, y],
        [x + 14 * side, y - 19],
        [x + 32 * side, y - 19]
      ],
      rgba(VIOLET, 0.65),
      0.9
    )
    ctx.font = '10px ui-monospace, monospace'
    ctx.fillStyle = '#cec0ea'
    ctx.textAlign = side === 1 ? 'left' : 'right'
    ctx.fillText('PERIAPSIS', x + 35 * side, y - 16)
    ctx.textAlign = 'left'
  }
  const radius = Math.max(2.2, Math.min(7, h * 0.033))
  star(ctx, p, radius, CYAN)
  star(ctx, s, radius * 0.78, VIOLET)
}

function drawLorenz(ctx, w, h, trail, angle, large) {
  const scale = Math.min(w / 55, h / 48),
    cos = Math.cos(angle),
    sin = Math.sin(angle)
  const project = ([x, y, z]) => [
    w * 0.5 + scale * (cos * x + sin * y),
    h * 0.51 - scale * ((z - 26) * 0.85 + (y * cos - x * sin) * 0.23)
  ]
  const gradient = ctx.createLinearGradient(w * 0.18, 0, w * 0.82, h * 0.2)
  gradient.addColorStop(0, '#66eee6')
  gradient.addColorStop(0.48, '#70a5ea')
  gradient.addColorStop(1, '#c7a6ff')
  halo(ctx, w * 0.51, h * 0.5, Math.min(w, h) * 0.57, [130, 119, 235], 0.13)
  const count = 15,
    step = large ? 1 : 2
  for (let i = 0; i < count; i++) {
    const start = Math.floor((i * (TRACES - 1)) / count),
      end = Math.floor(((i + 1) * (TRACES - 1)) / count)
    const points = []
    for (let j = start; j < end; j += step) points.push(project(trail.at(j)))
    points.push(project(trail.at(end)))
    ctx.globalAlpha = 0.22 + (0.58 * i) / (count - 1)
    stroke(ctx, points, gradient, large ? 1.15 : 0.82)
  }
  ctx.globalAlpha = 1
  const tail = Array.from({ length: 35 }, (_, i) => project(trail.at(TRACES - 35 + i)))
  stroke(ctx, tail, '#e1ddff', large ? 1.85 : 1.15)
  star(ctx, tail.at(-1), large ? 3.5 : 2, VIOLET)
}

const models = {
  binary: {
    name: 'Binary stars',
    series: '01 / CELESTIAL MECHANICS',
    description:
      'Two stars orbit a fixed centre of mass, marked by the cross. Dots along each track mark equal time intervals. They spread out near periapsis, where the stars are closest and move fastest.',
    values: [
      ['Mass ratio', '2 ∶ 1'],
      ['Eccentricity', '0.54'],
      ['Orbit on screen', '18 s']
    ]
  },
  lorenz: {
    name: 'Lorenz attractor',
    series: '02 / NONLINEAR DYNAMICS',
    description:
      'A point traces the changing state of a simplified model of convection. Its three coordinates follow the Lorenz equations. The recent path glows as the point winds between the two lobes.',
    values: [
      ['σ', '10'],
      ['ρ', '28'],
      ['β', '8 / 3']
    ]
  }
}
const glyphs = {
  play: '<path d="m6 3 10 7-10 7z"/>',
  pause: '<path d="M7 4v12m6-12v12"/>',
  expand: '<path d="M7 3H3v4m9-4h5v5M3 12v5h5m5 0h4v-4"/>',
  close: '<path d="m5 5 10 10M15 5 5 15"/>'
}
const icon = (name) =>
  `<svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${glyphs[name]}</svg>`
const instances = new WeakMap()

export function mountInstrument(element) {
  if (!element || instances.has(element)) return instances.get(element)
  const doc = element.ownerDocument,
    win = doc.defaultView
  const media = win.matchMedia('(prefers-reduced-motion: reduce)')
  let mode = 'binary',
    playing = !media.matches,
    intersecting = true,
    frame = 0,
    last = 0,
    phase = 2.2,
    angle = 0,
    trail = null
  element.classList.add('si-instrument')
  element.removeAttribute('aria-hidden')
  element.setAttribute('role', 'group')
  element.setAttribute('aria-label', 'Science instrument')
  element.innerHTML = `<button type="button" class="si-preview" data-si="open" aria-haspopup="dialog">
    <canvas aria-hidden="true"></canvas><span class="si-caption"><span class="si-indicator"></span><span class="si-name"></span><span class="si-short-name"></span>${icon('expand')}</span>
  </button><button type="button" data-si="play" class="si-inline-play"></button>`
  const dialog = doc.createElement('dialog')
  dialog.className = 'si-dialog'
  dialog.setAttribute('aria-label', 'Science instrument')
  dialog.innerHTML = `<header class="si-dialog-head"><div><small>SWITCHBOARD / SCIENCE INSTRUMENT</small><h2></h2></div>
    <button type="button" data-si="close" class="si-close" aria-label="Close instrument" autofocus>${icon('close')}</button></header>
    <div class="si-switches" role="group" aria-label="Choose model"><button data-si="binary" type="button">Binary stars</button><button data-si="lorenz" type="button">Lorenz attractor</button></div>
    <div class="si-stage"><canvas aria-hidden="true"></canvas></div>
    <div class="si-reading"><span></span><button type="button" data-si="play"></button></div><p class="si-description"></p><dl class="si-values"></dl>`
  doc.body.append(dialog)
  const preview = element.querySelector('canvas'),
    stage = dialog.querySelector('canvas')
  const previewButton = element.querySelector('[data-si="open"]')
  const controls = [element.querySelector('[data-si="play"]'), dialog.querySelector('[data-si="play"]')]
  function updateLabels() {
    const m = models[mode]
    element.querySelector('.si-name').textContent = m.name
    element.querySelector('.si-short-name').textContent = mode === 'binary' ? 'Orbit' : 'Lorenz'
    previewButton.setAttribute('aria-label', 'Explore science instrument, ' + m.name)
    previewButton.title = 'Explore ' + m.name
    element.dataset.playing = String(playing)
    controls.forEach((button, i) => {
      const label = playing ? 'Pause animation' : 'Play animation'
      button.setAttribute('aria-label', label)
      button.title = label
      button.innerHTML = icon(playing ? 'pause' : 'play') + (i === 1 ? (playing ? 'Pause' : 'Play') : '')
    })
    dialog.querySelector('h2').textContent = m.name
    dialog.querySelector('.si-reading span').textContent = m.series
    dialog.querySelector('.si-description').textContent = m.description
    dialog.querySelector('.si-values').innerHTML = m.values
      .map(([term, value]) => `<div><dt>${term}</dt><dd>${value}</dd></div>`)
      .join('')
    for (const id of Object.keys(models))
      dialog.querySelector(`[data-si="${id}"]`).setAttribute('aria-pressed', String(mode === id))
  }
  function draw(canvas, expanded) {
    const w = canvas.clientWidth,
      h = canvas.clientHeight
    if (!w || !h) return
    const ratio = Math.min(2, win.devicePixelRatio || 1)
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
      canvas.width = Math.round(w * ratio)
      canvas.height = Math.round(h * ratio)
    }
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    ctx.clearRect(0, 0, w, h)
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    guide(ctx, w, h, expanded)
    if (mode === 'binary') drawBinary(ctx, w, h, phase, expanded && w > 400)
    else {
      if (!trail) trail = lorenzTrail()
      drawLorenz(ctx, w, h, trail, 0.56 + 0.25 * Math.sin(angle), expanded)
    }
  }
  const paint = () => {
    if (dialog.open) draw(stage, true)
    else if (intersecting) draw(preview, false)
  }
  const active = () => playing && !doc.hidden && (dialog.open || intersecting)
  function tick(time) {
    frame = 0
    if (!active()) {
      last = 0
      return
    }
    if (!last || time - last >= 1000 / 30 - 1) {
      const seconds = last ? Math.min((time - last) / 1000, 0.12) : 0
      last = time
      if (mode === 'binary') phase = (phase + (seconds * TAU) / 18) % TAU
      else {
        if (!trail) trail = lorenzTrail()
        trail.advance(seconds)
        angle = (angle + seconds * 0.15) % TAU
      }
      paint()
    }
    frame = win.requestAnimationFrame(tick)
  }
  function sync() {
    if (frame) win.cancelAnimationFrame(frame)
    frame = 0
    last = 0
    if (!doc.hidden) paint()
    if (active()) frame = win.requestAnimationFrame(tick)
  }
  function interact(event) {
    const token = event.target.closest('button[data-si]')?.dataset.si
    if (!token) return
    if (token === 'open') dialog.showModal()
    else if (token === 'close') {
      dialog.close()
      return
    } else if (token === 'play') playing = !playing
    else if (Object.hasOwn(models, token)) mode = token
    updateLabels()
    sync()
  }
  const onClose = () => {
    previewButton.focus({ preventScroll: true })
    sync()
  }
  const onMedia = () => {
    if (media.matches) playing = false
    updateLabels()
    sync()
  }
  element.addEventListener('click', interact)
  dialog.addEventListener('click', interact)
  dialog.addEventListener('close', onClose)
  doc.addEventListener('visibilitychange', sync)
  media.addEventListener('change', onMedia)
  const visibility = new win.IntersectionObserver(([entry]) => {
    intersecting = entry.isIntersecting
    sync()
  })
  visibility.observe(element)
  const size = new win.ResizeObserver(() => {
    if (!doc.hidden) paint()
  })
  size.observe(preview)
  size.observe(stage)
  updateLabels()
  sync()
  const controller = {
    destroy() {
      playing = false
      if (frame) win.cancelAnimationFrame(frame)
      visibility.disconnect()
      size.disconnect()
      media.removeEventListener('change', onMedia)
      doc.removeEventListener('visibilitychange', sync)
      element.removeEventListener('click', interact)
      dialog.removeEventListener('click', interact)
      dialog.removeEventListener('close', onClose)
      dialog.remove()
      element.replaceChildren()
      element.classList.remove('si-instrument')
      instances.delete(element)
    }
  }
  instances.set(element, controller)
  return controller
}
