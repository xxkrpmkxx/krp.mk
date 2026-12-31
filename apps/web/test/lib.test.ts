import { expect, test } from 'vitest'
import { ago, coordinates, flag, frequency, wavelength, when } from '../src/lib/format'
import { DEMOS, spectrum } from '../src/lib/signals'

test('formats', () => {
  expect(frequency(4_625_000)).toBe('4.625 MHz')
  expect(frequency(17_200)).toBe('17.2 kHz')
  expect(frequency(1_420_405_751)).toBe('1.4204 GHz')
  expect(wavelength(100e6)).toBe('3.0 m')
  expect(coordinates(-33.5, 151)).toBe('33.50°S 151.00°E')
  expect(flag('SE')).toBe('🇸🇪')
  expect(flag('XYZ')).toBe('')
})

test('a bare date never gains a time, and the unknown stays unknown', () => {
  expect(when('2021-07-02')).toBe('2021-07-02')
  expect(when('2021-07-02T10:20:30Z')).toBe('2021-07-02 10:20 UTC')
  expect(when(null)).toBe('Unknown')
  expect(ago(null)).toBe('date unknown')
  expect(ago('2026-01-01T00:00:00Z', Date.parse('2026-01-01T03:00:00Z'))).toBe('3 h ago')
})

test('the demonstrations look like what they show', () => {
  const peak = (id: string) => {
    const line = spectrum(DEMOS.find((d) => d.id === id)!.make(4096, 8000), 0, 1024)
    return (line.indexOf(Math.max(...line)) / 1024) * 8000
  }
  expect(Math.abs(peak('am') - 1500)).toBeLessThan(12)
  expect(Math.abs(peak('ssb') - 1590)).toBeLessThan(12)
  for (const d of DEMOS) for (const v of d.make(2000, 8000)) expect(Math.abs(v)).toBeLessThanOrEqual(2.3)
})
