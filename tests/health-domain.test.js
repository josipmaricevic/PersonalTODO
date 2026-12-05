import test from 'node:test'
import assert from 'node:assert/strict'
import * as health from '../public/lib/health.js'

const row = (value = '4.4', extra = {}) => ({
  name: 'Marker A',
  value,
  unit: 'mg/L',
  low: '2',
  high: '8',
  ...extra
})
const report = (extra = {}) => ({
  id: 'report-1',
  revision: 0,
  date: '2024-02-29',
  title: 'Winter panel',
  lab: 'Lab A',
  notes: '',
  results: [],
  ...extra
})

test('validates originals and manually entered reports without changing printed values', () => {
  for (const r of [
    report(),
    report({
      revision: 3,
      results: [
        row('<0,02', { low: '', high: '< 0,03' }),
        row('Not detected', { name: 'Culture', unit: '', low: '', high: '' })
      ]
    })
  ]) {
    const original = structuredClone(r)
    assert.equal(health.validateReport(r), r)
    assert.deepEqual(r, original)
  }
})

test('rejects invalid IDs, revisions, impossible calendar dates, and absent required fields', () => {
  for (const id of ['../record', 'a/b', ' a', 'a\n', 'x'.repeat(65), '__proto__', 'constructor'])
    assert.throws(() => health.validateReport(report({ id })), /id/i)
  for (const revision of [-1, 0.1, '1', null, 2 ** 53])
    assert.throws(() => health.validateReport(report({ revision })), /revision/i)
  for (const date of ['2025-02-29', '2024-04-31', '0000-01-01', '2024-02-1', '2024-02-29T12:00Z'])
    assert.throws(() => health.validateReport(report({ date })), /date/i)
  for (const field of ['title', 'lab', 'date']) {
    assert.throws(() => health.validateReport(report({ [field]: '  ' })), new RegExp(field, 'i'))
    assert.throws(() => health.validateReport(report({ [field]: 5 })), new RegExp(field, 'i'))
  }
  assert.throws(() => health.validateReport(null), /report/i)
})

test('rejects unpaired surrogates in report and result text while preserving Unicode characters', () => {
  for (const bad of ['x\uD800y', '\uDC00', '\uDC00\uD800']) {
    assert.throws(() => health.validateReport(report({ notes: bad })), /notes/i)
    assert.throws(() => health.validateReport(report({ results: [row(bad)] })), /value/i)
  }
  const original = 'Željezo 🧪'
  assert.equal(health.validateReport(report({ notes: original })).notes, original)
})

test('bounds report and row data and rejects fields outside the editable report', () => {
  for (const [field, length] of [
    ['title', 240],
    ['lab', 160],
    ['notes', 8000]
  ]) {
    health.validateReport(report({ [field]: 'x'.repeat(length) }))
    assert.throws(
      () => health.validateReport(report({ [field]: 'x'.repeat(length + 1) })),
      new RegExp(field, 'i')
    )
  }
  assert.throws(() => health.validateReport(report({ notes: null })), /notes/i)
  assert.throws(() => health.validateReport(report({ notes: 'a\u0000b' })), /notes/i)
  assert.throws(() => health.validateReport(report({ attachment: {} })), /field/i)
  assert.throws(() => health.validateReport(report({ results: {} })), /results/i)
  assert.throws(() => health.validateReport(report({ results: Array(201).fill(row()) })), /200|results/i)
  assert.throws(() => health.validateReport(report({ results: [null] })), /result/i)
  for (const [field, length] of [
    ['name', 160],
    ['value', 240],
    ['unit', 64],
    ['low', 120],
    ['high', 120]
  ]) {
    for (const invalid of [null, 23, 'x'.repeat(length + 1)])
      assert.throws(
        () => health.validateReport(report({ results: [row('4', { [field]: invalid })] })),
        new RegExp(field, 'i')
      )
  }
  for (const field of ['name', 'value'])
    assert.throws(
      () => health.validateReport(report({ results: [row('4', { [field]: '  ' })] })),
      new RegExp(field, 'i')
    )
  assert.throws(
    () => health.validateReport(report({ results: [row('4', { arbitrary: 23 })] })),
    /field/i
  )
})

test('groups by marker, exact unit, and lab, with deterministic chronological points and original bounds', () => {
  const first = report({ id: 'a', title: 'First', results: [row(' 4,25 ', { low: '', high: '≤8' })] })
  const next = report({
    id: 'b',
    date: '2024-03-01',
    lab: '  lAb    A',
    results: [
      row('5.5', { name: 'MARKER   a' }),
      row('6', { name: 'Marker A', unit: 'Mg/L' }),
      row('7', { name: 'Marker A', unit: 'mg/L ' })
    ]
  })
  const other = report({ id: 'c', lab: 'Lab B', results: [row('3')] })
  const expanded = [other, next, first]
  const series = health.seriesFor(expanded)
  assert.deepEqual(series, health.seriesFor([first, next, other]))
  assert.equal(new Set(series.map((s) => s.key)).size, 4)
  const same = series.find((s) => s.points.length === 2)
  assert.deepEqual([same.name, same.unit, same.lab], ['Marker A', 'mg/L', 'Lab A'])
  assert.deepEqual(same.points, [
    { id: 'a', date: '2024-02-29', value: 4.25, raw: ' 4,25 ', low: '', high: '≤8', title: 'First' },
    { id: 'b', date: '2024-03-01', value: 5.5, raw: '5.5', low: '2', high: '8', title: 'Winter panel' }
  ])
})

test('charts only unambiguous plain numbers with explicit units and labs', () => {
  const parse = (v, r = {}, fields = {}) =>
    health
      .seriesFor([report({ results: [row(v, fields)], ...r })])
      .flatMap((s) => s.points.map((p) => p.value))
  for (const [raw, number] of [
    ['0,015', 0.015],
    ['-3.5', -3.5],
    ['+11', 11],
    ['12,50', 12.5],
    ['.05', 0.05],
    ['-0', 0],
    ['1234', 1234]
  ])
    assert.deepEqual(parse(raw), [number], raw)
  for (const raw of [
    '<5',
    '≥0,02',
    'not detected',
    '5 mg/L',
    '5 *',
    '2–4',
    '1,234',
    '12.345',
    '1,234.50',
    '1.234.567',
    '1 234',
    '1e3',
    '1/2',
    '0x08',
    '',
    'NaN',
    'Infinity',
    '9007199254740993'
  ])
    assert.deepEqual(parse(raw), [], raw)
  assert.deepEqual(parse('2', { lab: '  ' }), [])
  assert.deepEqual(parse('2', {}, { unit: '' }), [])
  assert.deepEqual(parse('2', {}, { name: ' ' }), [])
})

test('repeated matching rows are preserved but cannot create or skew a trend', () => {
  const ambiguous = report({
    id: 'repeat',
    results: [row('4'), row('<5', { name: ' Marker   A ' }), row('8', { name: 'Marker B' })]
  })
  assert.equal(health.validateReport(ambiguous).results.length, 3)
  const only = health.seriesFor([ambiguous, report({ id: 'good', results: [row('6')] })])
  assert.deepEqual(
    only.map((s) => [s.name, s.points.map((p) => p.id)]),
    [
      ['Marker A', ['good']],
      ['Marker B', ['repeat']]
    ]
  )
})

test('flags use only numeric bounds on the same row and leave unclear bounds uninterpreted', () => {
  for (const [value, low, high, want] of [
    ['4', '4', '7', 'within'],
    ['7', '4', '7', 'within'],
    ['3,5', '4', '', 'low'],
    ['8', '', '7', 'high'],
    ['5', '', '', ''],
    ['<4', '4', '7', ''],
    ['4', 'negative', '7', ''],
    ['4', '8', '2', ''],
    ['4', '', '1,234', '']
  ])
    assert.equal(health.rangeFlag(row(value, { low, high })), want)
})
