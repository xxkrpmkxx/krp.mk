import type { Mode } from './receivers'

export interface Band { id: string; name: string; hint: string; low: number; high: number; mode: Mode; step?: number; first?: number; /** Worth a stop even when nothing shows. */ always?: number[] }
/** Frequencies in kHz. Broadcasters keep to a grid, which tells their carriers from their voices. */
export const BANDS: Band[] = [
  { id: '49m', name: 'World radio 49 m', hint: 'Best in the evening and at night', low: 5850, high: 6250, mode: 'am', step: 5 },
  { id: 'military', name: 'Military and unknown', hint: 'The Buzzer lives here. Best after dark', low: 4438, high: 4800, mode: 'usb', always: [4625] },
  { id: '41m', name: 'World radio 41 m', hint: 'Best in the evening and at night', low: 7200, high: 7500, mode: 'am', step: 5 },
  { id: '31m', name: 'World radio 31 m', hint: 'Good most of the day', low: 9390, high: 9950, mode: 'am', step: 5 },
  { id: '25m', name: 'World radio 25 m', hint: 'Good most of the day', low: 11550, high: 12150, mode: 'am', step: 5 },
  { id: '19m', name: 'World radio 19 m', hint: 'Best by day', low: 15050, high: 15850, mode: 'am', step: 5 },
  { id: '16m', name: 'World radio 16 m', hint: 'Best by day', low: 17450, high: 17950, mode: 'am', step: 5 },
  { id: 'medium', name: 'Medium wave', hint: 'Far away stations appear after dark', low: 526, high: 1607, mode: 'am', step: 9, first: 531 },
  { id: 'aircraft', name: 'Aircraft over the oceans', hint: 'Short calls, long silences', low: 8815, high: 9040, mode: 'usb', always: [8992] },
  { id: 'ships', name: 'Ships', hint: 'Mostly data, sometimes voices', low: 8195, high: 8815, mode: 'usb' },
  { id: '80m', name: 'Amateurs 80 m', hint: 'Best after dark', low: 3600, high: 3800, mode: 'lsb' },
  { id: '40m', name: 'Amateurs 40 m', hint: 'Busy nearly always', low: 7050, high: 7200, mode: 'lsb' },
  { id: '20m', name: 'Amateurs 20 m', hint: 'Best by day', low: 14100, high: 14350, mode: 'usb' },
]

export interface Found { khz: number; over: number; fixed?: boolean }

/** Power in dBm from one line of the spectrum. */
export const power = (byte: number) => byte - 255

const middle = (values: ArrayLike<number>) => Array.from(values).sort((a, b) => a - b)[values.length >> 1]

/** What stands out of the noise, lowest frequency first. `line` is dBm from `low` over `span`, in kHz. */
export function find(line: Float32Array, low: number, span: number, band: Band, least = 12): Found[] {
  const bin = span / line.length
  const from = Math.max(1, Math.ceil((band.low - low) / bin))
  const to = Math.min(line.length - 2, Math.floor((band.high - low) / bin))
  if (to - from < 8) return []
  const floor = middle(line.subarray(from, to))
  const best = new Map<number, number>()
  for (let i = from; i <= to; i++) {
    const over = line[i] - floor
    if (over < least || line[i] < line[i - 1] || line[i] < line[i + 1]) continue
    const at = low + (i + 0.5) * bin
    let khz: number
    if (band.step) {
      const base = band.first ?? 0
      khz = base + Math.round((at - base) / band.step) * band.step
      if (Math.abs(at - khz) > Math.max(0.6, bin * 1.2)) continue
    } else khz = at
    if (over > (best.get(khz) ?? 0)) best.set(khz, over)
  }
  // Strongest first, so that what is only the edge of a neighbour gives way to it.
  const apart = band.step ? band.step * 0.9 : 3
  const kept: Found[] = []
  for (const [khz, over] of [...best].sort((a, b) => b[1] - a[1])) if (kept.every((k) => Math.abs(k.khz - khz) >= apart)) kept.push({ khz, over })
  return kept.slice(0, 40).sort((a, b) => a.khz - b.khz)
}

/** The finds together with the places always worth a stop, whose frequency is known exactly. */
export function stops(found: Found[], band: Band): Found[] {
  const always = (band.always ?? []).map((khz) => ({ khz, fixed: true, over: Math.max(0, ...found.filter((f) => Math.abs(f.khz - khz) < 3).map((f) => f.over)) }))
  return [...found.filter((f) => always.every((a) => Math.abs(a.khz - f.khz) >= 3)), ...always].sort((a, b) => a.khz - b.khz)
}

/** Where to put the dial: a voice on one sideband lies beside it, not on it. */
export function dial(khz: number, band: Band): number {
  if (band.mode === 'am' || band.always?.includes(khz)) return khz
  return Math.round((khz + (band.mode === 'lsb' ? 1.4 : -1.4)) * 2) / 2
}

export interface Planned { khz: number; station: string; language: string | null; country: string; target: string; until: string | null; sure: boolean }

/** Who it may be: those meant for Europe first, where the receiver is. */
export function who(khz: number, plan: Planned[], near = 1.6): Planned[] {
  const score = (p: Planned) => Math.abs(p.khz - khz) + (p.sure ? 0 : 3) + (/Eu/.test(p.target) ? 0 : 2)
  // Medium wave carries a thousand kilometres or two, not round the world.
  return plan.filter((p) => Math.abs(p.khz - khz) <= near && (khz > 1700 || /Eu|NAf|^(G|IRL|F|E|D|HOL|BEL|POR|ALG|MRC|TUN|I|S|NOR|DNK|POL|ROU|HRV|RUS|UKR)$/.test(p.target))).sort((a, b) => score(a) - score(b)).slice(0, 3)
}
