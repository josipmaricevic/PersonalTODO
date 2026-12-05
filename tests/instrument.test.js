import test from 'node:test'
import assert from 'node:assert/strict'
import { solveKepler, binaryState, stepLorenz } from '../public/lib/instrument.js'
const near = (a, b, tol = 1e-10) =>
  assert.ok(Math.abs(a - b) < tol, `expected ${a} within ${tol} of ${b}`)
const tau = 2 * Math.PI

test('Kepler solver satisfies the eccentric-anomaly equation across turns', () => {
  for (const e of [0, 0.54, 0.96])
    for (const mean of [-3 * tau - 0.2, -0.01, 0, 0.1, Math.PI, 7 * tau + 0.4]) {
      const E = solveKepler(mean, e)
      near(E - e * Math.sin(E), mean)
    }
})
test('both stars orbit a fixed barycentre and return to the same positions', () => {
  for (const m of [0, 0.4, 2, Math.PI, 4.8]) {
    const { primary: a, secondary: b } = binaryState(m)
    const next = binaryState(m + tau)
    for (let axis = 0; axis < 2; axis++) {
      near(2 * a[axis] + b[axis], 0)
      near(next.primary[axis], a[axis])
      near(next.secondary[axis], b[axis])
    }
  }
})
test('equal time steps travel faster at periapsis while sweeping equal area', () => {
  const relative = (m) => {
    const { primary: a, secondary: b } = binaryState(m)
    return [b[0] - a[0], b[1] - a[1]]
  }
  const h = 1e-5
  const p = relative(0),
    a = relative(Math.PI)
  near(Math.hypot(...p), 0.46)
  near(Math.hypot(...a), 1.54)
  const velocity = (m) => relative(m + h).map((x, i) => (x - relative(m - h)[i]) / (2 * h))
  const vp = velocity(0),
    va = velocity(Math.PI)
  assert.ok(Math.hypot(...vp) > 3 * Math.hypot(...va))
  near(p[0] * vp[1] - p[1] * vp[0], a[0] * va[1] - a[1] * va[0], 1e-8)
})
test('Lorenz integrator follows the reference step, preserving its equilibrium and bounded orbit', () => {
  const next = stepLorenz([1, 1, 1], 0.01)
  for (const [i, n] of [1.012567, 1.259918, 0.984891].entries()) near(next[i], n, 0.000002)
  const k = Math.sqrt(72),
    eq = stepLorenz([k, k, 27], 0.01)
  near(eq[0], k)
  near(eq[1], k)
  near(eq[2], 27)
  let p = [1, 1, 1]
  for (let i = 0; i < 10000; i++) {
    p = stepLorenz(p, 0.01)
    assert.ok(Math.hypot(...p) < 65)
  }
})

test('both complete projected orbits fit inside phone, header and expanded plots', async () => {
  const { orbitFrame } = await import('../public/lib/instrument.js')
  for (const [w, h] of [
    [56, 42],
    [306, 110],
    [603, 294]
  ]) {
    const project = orbitFrame(w, h)
    for (let deg = 0; deg < 360; deg += 3) {
      for (const position of Object.values(binaryState((deg * Math.PI) / 180))) {
        const [x, y] = project(position)
        assert.ok(
          x > w * 0.04 && x < w * 0.96 && y > h * 0.04 && y < h * 0.96,
          'the full orbit stays within its frame'
        )
      }
    }
  }
})
