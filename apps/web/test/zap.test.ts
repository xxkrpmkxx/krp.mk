import { expect, test } from 'vitest'
import { address, clean, modeFor, RECEIVERS, tuning } from '../src/lib/receivers'
import { shuffle, videoAddress, type Channel } from '../src/lib/zap'

const signal = (data: object, lon: number | null = 37) => ({ id: 'signal:demo', title: 'DEMO', lat: 55, lon, data: { activity: 'active', ...data } })

test('a signal is tuned as it should be heard', () => {
  const buzzer = tuning(signal({ frequencies_hz: [4_625_000], mode: 'upper sideband with carrier' }))!
  expect(address(RECEIVERS[0], buzzer.hz, buzzer.mode)).toBe('http://websdr.ewi.utwente.nl:8901/?tune=4625usb')
  expect(address(RECEIVERS[1], buzzer.hz, buzzer.mode)).toMatch(/\?f=4625usbz8$/)
  expect(modeFor('AM', 5e6)).toBe('am')
  expect(modeFor('pulse-width time code', 60e3)).toBe('cw')
  expect(tuning(signal({ frequencies_hz: [2.5e6, 5e6, 10e6, 15e6], mode: 'AM' }, -105))).toMatchObject({ hz: 10e6, receiver: 'kph' })
})

test('what cannot be heard is not offered', () => {
  expect(tuning(signal({ frequencies_hz: [8.4e9] }))).toBeNull()
  expect(tuning(signal({ frequencies_hz: [4e6], activity: 'historic' }))).toBeNull()
})

test('only web addresses can be added as receivers', () => {
  expect(clean('example.org:8073')).toBe('http://example.org:8073/')
  expect(clean('javascript:alert(1)')).toBeNull()
  expect(clean('file:///etc/passwd')).toBeNull()
  expect(clean('http://user:pw@example.org')).toBeNull()
})

test('zapping goes through everything once and mixes kinds', () => {
  const make = (id: string, kind: Channel['kind'], themes: string[]) => ({ id, kind, themes, title: id }) as Channel
  const all = [...'abcd'].map((x) => make(x, 'sound', ['spooky'])).concat([...'efgh'].map((x) => make(x, 'video', ['space'])), make('signal:the-buzzer', 'live', ['spooky']))
  const mixed = shuffle(all, 'all')
  expect(new Set(mixed.map((c) => c.id)).size).toBe(all.length)
  expect(shuffle(all, 'spooky')[0].id).toBe('signal:the-buzzer')
  expect(shuffle(all, 'live').every((c) => c.kind !== 'sound')).toBe(true)
  expect(mixed.slice(0, 5).every((c, i) => !i || c.kind !== mixed[i - 1].kind)).toBe(true)
})

test('a video without a fixed address follows its channel', () => {
  expect(videoAddress({ channel: 'UCx' } as Channel)).toContain('live_stream?channel=UCx')
})
