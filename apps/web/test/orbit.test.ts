import { json2satrec, propagate, twoline2satrec } from 'satellite.js'
import { describe, expect, test } from 'vitest'
import { passes, place, record, ring, type ElementRow } from '../src/lib/orbit'

// From the verification set published with "Revisiting Spacetrack Report #3".
const VECTORS: [string, string, [number, [number, number, number]][]][] = [
  ['1 00005U 58002B   00179.78495062  .00000023  00000-0  28098-4 0  4753', '2 00005  34.2682 348.7242 1859667 331.7664  19.3264 10.82419157413667', [[0, [7022.46529266, -1400.08296755, 0.03995155]], [360, [-7154.03120202, -3783.17682504, -3536.19412294]]]],
  ['1 06251U 62025E   06176.82412014  .00008885  00000-0  12808-3 0  3985', '2 06251  58.0579  54.0425 0030035 139.1568 221.1854 15.56387291  6774', [[0, [3988.31022699, 5498.96657235, 0.90055879]]]],
]

const row = (number: number, motion = 15.5, inclination = 51.6, epoch = '2026-12-30T00:00:00.000000'): ElementRow => [number, 'DEMO', 'other', 'LEO', 0, epoch, motion, 0.0008, inclination, 100, 80, 20, 0.0001, 0.0001, 0]

describe('SGP4', () => {
  test.each(VECTORS)('agrees with the published positions', (one, two, points) => {
    const sat = twoline2satrec(one, two)
    for (const [minutes, expected] of points) {
      const p = propagate(sat, new Date((sat.jdsatepoch - 2440587.5) * 86_400_000 + minutes * 60_000))!.position
      for (const [got, want] of [[p.x, expected[0]], [p.y, expected[1]], [p.z, expected[2]]]) expect(Math.abs(got - want)).toBeLessThan(0.02)
    }
  })

  test('takes catalogue numbers of more than five digits', () => {
    for (const number of [99_999, 100_000, 339_999, 123_456_789]) {
      const p = place(record(row(number)), new Date('2026-12-30T06:00:00Z'))!
      expect(p.height).toBeGreaterThan(350)
      expect(p.height).toBeLessThan(480)
      expect(Math.abs(p.lat)).toBeLessThanOrEqual(52)
      expect(p.speed).toBeCloseTo(7.66, 1)
    }
    expect(json2satrec).toBeTypeOf('function')
  })

  test('an orbit closes on itself', () => {
    const points = ring(record(row(1)), new Date('2026-12-30T06:00:00Z'))
    const [a, b] = [points[0], points.at(-1)!]
    expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])).toBeLessThan(80_000)
  })
})

test('passes are above ten degrees, in order and of a believable length', () => {
  const found = passes(record(row(1)), 59.3, 18.1, new Date('2026-12-30T00:00:00Z'))
  expect(found.length).toBeGreaterThan(1)
  for (const [i, p] of found.entries()) {
    expect(p.elevation).toBeGreaterThanOrEqual(10)
    expect(p.end - p.start).toBeLessThan(9 * 60_000)
    expect(p.peak >= p.start && p.peak <= p.end).toBe(true)
    if (i) expect(p.start).toBeGreaterThan(found[i - 1].end)
  }
  // A satellite over the equator never rises this far north.
  expect(passes(record(row(2, 15.5, 0.1)), 70, 18, new Date('2026-12-30T00:00:00Z'))).toEqual([])
})
