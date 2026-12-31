// The interface's own state: small enough for one object and a subscription.
import type { Tuned } from './receivers'
import { useSyncExternalStore } from 'react'

export const VIEWS = ['world', 'places', 'space', 'zap', 'scan', 'radio', 'cyber', 'discover', 'lab', 'sources'] as const
export type View = (typeof VIEWS)[number]
export type MapStyle = 'earth' | 'tactical' | 'satellite' | 'scientific'
export type Layer = 'place' | 'satellite' | 'quake' | 'natural' | 'incident' | 'signal' | 'station' | 'item' | Moving
/** What moves, read while somebody looks. */
export const MOVING = ['plane', 'ship', 'train', 'jamming', 'outage', 'fire'] as const
export type Moving = (typeof MOVING)[number]
export type Category = 'stations' | 'navigation' | 'weather' | 'earth' | 'science' | 'amateur' | 'communications' | 'other' | 'debris'

export interface Playing { id: string; title: string; stream: string; place: string }
export interface Crumb { id: string; title: string; kind: string }

export interface Preferences {
  layers: Record<Layer, boolean>; worldCategories: Category[]; spaceCategories: Category[]; mapStyle: MapStyle; flat: boolean
  labels: boolean; lighting: boolean; effects: boolean; theme: 'krpmk' | 'omarchy'; left: boolean; right: boolean; timeline: boolean
  leftWidth: number; rightWidth: number; observer: { lat: number; lon: number } | null; read: string[]
}

export interface State extends Preferences {
  view: View; place: string | null; focus: { lat: number; lon: number } | null; selected: string | null; trail: Crumb[]; palette: boolean; help: boolean; settings: boolean; playing: Playing | null; tuned: Tuned | null
  orbits: string[]; radioOnly: boolean; drawer: 'left' | 'right' | null; toast: string | null
}

const DEFAULTS: Preferences = {
  layers: { place: true, satellite: false, quake: true, natural: true, incident: false, signal: false, station: false, item: true, plane: true, ship: false, train: false, jamming: false, outage: false, fire: false },
  worldCategories: ['stations', 'weather', 'navigation'],
  spaceCategories: ['stations', 'navigation', 'weather', 'earth', 'science', 'amateur', 'communications', 'other', 'debris'],
  mapStyle: 'earth', flat: false, labels: true, lighting: true, effects: false, theme: 'krpmk', left: false, right: true, timeline: false,
  leftWidth: 248, rightWidth: 380, observer: null, read: [],
}
const KEY = 'krpmk.preferences.2'

function load(): Preferences {
  try {
    // What the first version showed was too much at once. What the person told it is kept.
    const { theme, observer, read } = JSON.parse(localStorage.getItem('krpmk.preferences') ?? '{}')
    const saved = JSON.parse(localStorage.getItem(KEY) ?? JSON.stringify({ theme, observer, read }))
    return { ...DEFAULTS, ...saved, layers: { ...DEFAULTS.layers, ...saved.layers } }
  } catch {
    return DEFAULTS
  }
}

export function parseHash(hash: string): { view: View; place: string | null; selected: string | null } {
  const [where, query] = hash.replace(/^#\/?/, '').split('?')
  const [path, place] = where.split('/')
  const view = (VIEWS as readonly string[]).includes(path) ? (path as View) : 'world'
  return { view, place: (view === 'places' && place) || null, selected: new URLSearchParams(query).get('sel') }
}

let state: State = {
  ...load(), ...parseHash(location.hash), focus: null, trail: [], palette: false, help: false, settings: false, playing: null, tuned: null,
  orbits: ['LEO', 'MEO', 'GEO', 'HEO'], radioOnly: false, drawer: null, toast: null,
}
const listeners = new Set<() => void>()

export const getState = () => state

export function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export function set(change: Partial<State>) {
  const before = state
  // Going to Places from the menu always starts at the list.
  state = { ...state, ...(change.view && change.place === undefined && change.view !== before.view ? { place: null } : {}), ...change }
  if (Object.keys(change).some((k) => k in DEFAULTS)) {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(Object.keys(DEFAULTS).map((k) => [k, state[k as keyof State]]))))
  }
  if (state.view !== before.view || state.place !== before.place || state.selected !== before.selected) {
    const hash = `#/${state.view}${state.place ? `/${state.place}` : ''}${state.selected ? `?sel=${encodeURIComponent(state.selected)}` : ''}`
    if (hash !== location.hash) history.pushState(null, '', hash)
  }
  listeners.forEach((l) => l())
}

export function useStore<T>(pick: (s: State) => T): T {
  return useSyncExternalStore(subscribe, () => pick(state))
}

addEventListener('popstate', () => set(parseHash(location.hash)))

/** Open something. Following a link adds to the trail; starting over begins a new one. */
export function select(id: string | null, options: { follow?: boolean; view?: View } = {}) {
  set({ selected: id, ...(options.follow ? {} : { trail: [] }), ...(options.view ? { view: options.view } : {}) })
}

/** The panel reports what it is showing, so the trail has names in it. */
export function visited(crumb: Crumb) {
  const at = state.trail.findIndex((c) => c.id === crumb.id)
  const trail = at >= 0 ? state.trail.slice(0, at + 1) : [...state.trail, crumb].slice(-12)
  if (trail.length !== state.trail.length || trail.at(-1)?.title !== state.trail.at(-1)?.title) set({ trail })
}

export function markRead(ids: string[]) {
  const fresh = ids.filter((i) => !state.read.includes(i))
  if (fresh.length) set({ read: [...state.read, ...fresh].slice(-3000) })
}

let toastTimer = 0
export function toast(text: string) {
  set({ toast: text })
  clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => set({ toast: null }), 4500)
}
