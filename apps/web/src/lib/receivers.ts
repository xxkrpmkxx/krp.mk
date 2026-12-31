/** Other people's receivers that let anybody listen, opened on their own pages so their own rules hold. */
export interface Receiver { id: string; name: string; place: string; type: 'websdr' | 'kiwi'; url: string; low: number; high: number; west?: boolean }
export type Mode = 'usb' | 'lsb' | 'am' | 'cw' | 'fm'
export interface Tuned { id: string | null; title: string; hz: number; options: number[]; mode: Mode; receiver: string }

export const RECEIVERS: Receiver[] = [
  { id: 'twente', name: 'University of Twente', place: 'Netherlands', type: 'websdr', url: 'http://websdr.ewi.utwente.nl:8901/', low: 5e3, high: 29.15e6 },
  { id: 'cornwall', name: 'St Just in Penwith', place: 'England', type: 'kiwi', url: 'http://21246.proxy2.kiwisdr.com:8073/', low: 10e3, high: 30e6 },
  { id: 'kph', name: 'KPH, Point Reyes', place: 'California', type: 'kiwi', url: 'http://kphsdr.com:8073/', low: 10e3, high: 30e6, west: true },
]
const KEY = 'krpmk.receivers'

export function own(): Receiver[] {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? '[]') as Receiver[]).filter((r) => clean(r.url))
  } catch {
    return []
  }
}
export const all = () => [...own(), ...RECEIVERS]
export const save = (list: Receiver[]) => localStorage.setItem(KEY, JSON.stringify(list))

/** An http(s) address without its query, or null. This app itself is not a receiver. */
export function clean(text: string): string | null {
  try {
    const url = new URL(/^\w+:\/\//.test(text) ? text : `http://${text}`)
    if (!/^https?:$/.test(url.protocol) || url.username || (typeof location !== 'undefined' && url.host === location.host)) return null
    return url.origin + url.pathname
  } catch {
    return null
  }
}

export function address(r: Receiver, hz: number, mode: Mode): string {
  const khz = Number((hz / 1000).toFixed(3))
  if (r.type === 'websdr') return `${r.url}?tune=${khz}${mode}`
  return `${r.url}?f=${khz}${mode === 'fm' ? 'nbfm' : mode}z8`
}

export const reaches = (hz: number, list = RECEIVERS) => list.some((r) => hz >= r.low && hz <= r.high)

/** How to hear it: bare carriers and keyed ones only make a tone in Morse mode. */
export function modeFor(text: string | null, hz: number): Mode {
  const m = (text ?? '').toLowerCase()
  if (/upper sideband|usb/.test(m)) return 'usb'
  if (/lower sideband|lsb/.test(m)) return 'lsb'
  if (hz < 148_000 || /cw|keyed|pulse/.test(m)) return 'cw'
  if (/\bam\b/.test(m)) return 'am'
  if (/\bfm\b/.test(m)) return 'fm'
  return 'usb'
}

interface Signal { id: string; title: string; lat: number | null; lon: number | null; data: { activity?: string; signal_kind?: string; frequencies_hz?: number[]; mode?: string | null } }

/** What to tune to, or null when it's gone or nobody's open receiver reaches it. */
export function tuning(s: Signal): Tuned | null {
  const options = (s.data.frequencies_hz ?? []).filter((hz) => reaches(hz))
  if (s.data.activity === 'historic' || !options.length) return null
  // The nearest side of the Atlantic hears it best.
  const west = s.lon !== null && (s.lon < -30 || s.lon > 100)
  const receiver = RECEIVERS.find((r) => !!r.west === west)!
  // Ten megahertz or so carries far by day and by night.
  const hz = options.length > 2 ? options.reduce((a, b) => (Math.abs(b - 10e6) < Math.abs(a - 10e6) ? b : a)) : options[0]
  return { id: s.id, title: s.title, hz, options, mode: modeFor(s.data.mode ?? null, hz), receiver: receiver.id }
}
