export const frequency = (hz: number): string => {
  for (const [unit, size] of [['GHz', 1e9], ['MHz', 1e6], ['kHz', 1e3]] as const) {
    if (hz >= size) return `${+(hz / size).toFixed(hz / size < 10 ? 4 : 3)} ${unit}`
  }
  return `${+hz.toFixed(2)} Hz`
}

export const wavelength = (hz: number): string => {
  const m = 299_792_458 / hz
  return m >= 1000 ? `${(m / 1000).toFixed(m >= 10_000 ? 0 : 1)} km` : m >= 1 ? `${m.toFixed(m >= 10 ? 0 : 1)} m` : m >= 0.01 ? `${(m * 100).toFixed(1)} cm` : `${(m * 1000).toFixed(1)} mm`
}

export const number = (value: number) => value.toLocaleString('en-GB').replaceAll(',', ' ')

/** A date as the source gave it: a bare date never gains a time. */
export const when = (iso: string | null | undefined): string => {
  if (!iso) return 'Unknown'
  return iso.length === 10 ? iso : `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`
}

export const ago = (iso: string | null | undefined, now = Date.now()): string => {
  if (!iso) return 'date unknown'
  const s = (now - Date.parse(iso)) / 1000
  if (iso.length === 10 && s < 86_400 * 2) return iso
  if (s < 0) return `in ${span(-s)}`
  return s < 60 ? 'just now' : `${span(s)} ago`
}

export const span = (seconds: number): string => {
  const [n, unit] = seconds < 3600 ? [seconds / 60, 'min'] : seconds < 86_400 * 2 ? [seconds / 3600, 'h'] : seconds < 86_400 * 60 ? [seconds / 86_400, 'days'] : seconds < 86_400 * 730 ? [seconds / 2_629_800, 'months'] : [seconds / 31_557_600, 'years']
  return `${Math.max(1, Math.round(n))} ${unit}`
}

export const coordinates = (lat: number, lon: number, digits = 2) =>
  `${Math.abs(lat).toFixed(digits)}°${lat >= 0 ? 'N' : 'S'} ${Math.abs(lon).toFixed(digits)}°${lon >= 0 ? 'E' : 'W'}`

export const flag = (iso: string | null) =>
  iso && /^[A-Z]{2}$/.test(iso) ? String.fromCodePoint(...[...iso].map((c) => 0x1f1a5 + c.charCodeAt(0))) : ''

export const label = (slug: string | null | undefined) => (slug ? (slug[0].toUpperCase() + slug.slice(1)).replaceAll('-', ' ').replace(/^Ddos$/, 'DDoS') : 'Unknown')
