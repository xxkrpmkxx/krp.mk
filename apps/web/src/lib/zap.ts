import { tuning, type Mode, type Tuned } from './receivers'
import type { Card } from './types'

export interface Channel {
  id: string; kind: 'sound' | 'video' | 'picture' | 'page' | 'satellite' | 'live' | 'station'; title: string; text: string; themes: string[]
  place: string | null; when: string | null; page: string; credit: string; license: string
  src?: string; youtube?: string | null; channel?: string | null; refresh?: number; norad?: number; signal?: string | null; tuned?: Tuned; hz?: number; mode?: Mode
}

export const THEMES = [['all', 'Everything'], ['spooky', 'Spooky'], ['space', 'Space'], ['deep', 'Deep sea'], ['high', 'High up'], ['poles', 'Poles'], ['volcanoes', 'Volcanoes'], ['cities', 'Cities'], ['live', 'Live now']] as const
export type Theme = (typeof THEMES)[number][0]

/** Signals on the air now, heard through somebody's receiver. */
export function liveSignals(signals: Card[]): Channel[] {
  return signals.flatMap((s) => {
    const tuned = tuning(s as never)
    // Only what is on the air every day and can be heard from Europe, where the receiver is.
    if (!tuned || tuned.receiver !== 'twente' || s.data.activity !== 'active') return []
    return [{ id: s.id, kind: 'live' as const, title: s.title, text: s.summary, themes: ['spooky'], place: s.data.location_name ?? null, when: null, page: s.url ?? '', credit: '', license: '', signal: s.id, tuned: { ...tuned, receiver: 'twente' } }]
  })
}

/** Channels in the catalogue that only name a frequency. */
export const withTuning = (list: Channel[]): Channel[] => list.map((c) => (c.kind === 'live' && c.hz ? { ...c, tuned: { id: null, title: c.title, hz: c.hz, options: [], mode: c.mode!, receiver: 'twente' } } : c))

export const isLive = (c: Channel) => c.kind === 'live' || c.kind === 'video'

/** A new order each time, never the same kind twice in a row while there's a choice. */
export function shuffle(list: Channel[], theme: Theme, random = Math.random): Channel[] {
  const left = list.filter((c) => theme === 'all' || (theme === 'live' ? isLive(c) : c.themes.includes(theme))).map((c) => [random(), c] as const).sort((a, b) => a[0] - b[0]).map(([, c]) => c)
  const out: Channel[] = []
  // The one everybody has heard of opens the spooky ones.
  const first = theme === 'spooky' ? left.findIndex((c) => c.id === 'signal:the-buzzer') : -1
  if (first > 0) left.unshift(...left.splice(first, 1))
  while (left.length) {
    const other = left.findIndex((c) => c.kind !== out.at(-1)?.kind)
    out.push(...left.splice(Math.max(0, other), 1))
  }
  return out
}

export function videoAddress(c: Channel): string {
  const base = 'https://www.youtube-nocookie.com/embed/'
  return c.youtube ? `${base}${c.youtube}?autoplay=1&playsinline=1&rel=0` : `${base}live_stream?channel=${c.channel}&autoplay=1&playsinline=1`
}
