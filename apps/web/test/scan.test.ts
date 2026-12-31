import { expect, test } from 'vitest'
import { BANDS, dial, find, stops, who, type Planned } from '../src/lib/scan'

const band = (id: string) => BANDS.find((b) => b.id === id)!
const line = (low: number, span: number, peaks: [number, number][]) => {
  const out = Float32Array.from({ length: 1024 }, (_, i) => -110 + (i % 3))
  for (const [khz, dbm] of peaks) out[Math.floor(((khz - low) / span) * 1024)] = dbm
  return out
}

test('finds carriers on the grid and not their voices', () => {
  const found = find(line(5815, 468.75, [[5900, -60], [5902.3, -80], [6070, -70], [6300, -50]]), 5815, 468.75, band('49m'))
  expect(found.map((f) => f.khz)).toEqual([5900, 6070])
  expect(found[0].over).toBeGreaterThan(found[1].over)
})

test('medium wave has its own grid', () => {
  expect(find(line(0, 1875, [[693, -60]]), 0, 1875, band('medium')).map((f) => f.khz)).toEqual([693])
})

test('noise alone is nothing', () => {
  expect(find(line(5815, 468.75, []), 5815, 468.75, band('49m'))).toEqual([])
})

test('The Buzzer is always worth a stop, exactly where it is', () => {
  const list = stops([{ khz: 4626.4, over: 20 }, { khz: 4583, over: 14 }], band('military'))
  expect(list.map((f) => f.khz)).toEqual([4583, 4625])
  expect(list[1].over).toBe(20)
  expect(dial(4625, band('military'))).toBe(4625)
  expect(dial(3701.4, band('80m'))).toBe(3703)
  expect(dial(6070, band('49m'))).toBe(6070)
})

test('names the likeliest station, and none that cannot reach', () => {
  const p = (khz: number, station: string, target: string, sure = true): Planned => ({ khz, station, target, sure, language: null, country: '', until: null })
  expect(who(6070, [p(6070, 'Far', 'NAm'), p(6070, 'Near', 'Eu'), p(6080, 'Other', 'Eu')]).map((x) => x.station)).toEqual(['Near', 'Far'])
  expect(who(702, [p(702, 'Manila', 'PHL')])).toEqual([])
})
