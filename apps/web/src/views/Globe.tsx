// Ties the globe to the interface's state. It stays mounted, so nobody loses their place.
import { useEffect, useRef, useState } from 'react'
import { countries } from '../globe/countries'
import { Globe, type Hover } from '../globe/globe'
import { setGlobe } from '../globe/instance'
import { useGet } from '../lib/api'
import type { ElementRow } from '../lib/orbit'
import { getState, MOVING, select, set, useStore, type Layer, type Moving } from '../lib/store'
import type { LayerItem } from '../lib/types'

const GROUND: Layer[] = ['place', 'quake', 'natural', 'incident', 'signal', 'station', 'item', ...MOVING]
const moves = (kind: string): kind is Moving => (MOVING as readonly string[]).includes(kind)

export function GlobeView({ hidden }: { hidden: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  const credits = useRef<HTMLDivElement>(null)
  const [g, setG] = useState<Globe | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [hover, setHover] = useState<Hover | null>(null)
  const [ready, setReady] = useState(false)
  const s = useStore((s) => s)
  const { data: rows } = useGet<ElementRow[]>('satellites/elements', { staleTime: Infinity })

  useEffect(() => {
    let made: Globe | null = null
    try {
      made = new Globe(box.current!, credits.current!)
    } catch (error) {
      setFailed(String((error as Error).message ?? error))
      return
    }
    const globe = made
    globe.onSelect = (id) => (id?.startsWith('place:') ? set({ view: 'places', place: id.slice(6), selected: null }) : select(id))
    globe.onHover = setHover
    setGlobe(globe)
    setG(globe)
    // For looking at it from the console and the tests; it holds nothing secret.
    ;(window as unknown as { krpmkGlobe: Globe }).krpmkGlobe = globe
    // Names drawn before their typeface has arrived would keep the wrong one.
    Promise.all([countries(), document.fonts.load('600 22px "IBM Plex Sans Condensed"').catch(() => null), document.fonts.load('500 22px "IBM Plex Sans Condensed"').catch(() => null)]).then(([all]) => {
      if (globe.widget.isDestroyed()) return
      globe.setCountries(all)
      setReady(true)
    }, (e: Error) => setFailed(e.message))
    return () => {
      setGlobe(null)
      globe.destroy()
    }
  }, [])

  useEffect(() => void g?.pause(hidden), [g, hidden])
  useEffect(() => { if (g && s.focus && !hidden) { g.fly({ ...s.focus, height: 1_600_000 }); set({ focus: null }) } }, [g, hidden, s.focus])
  useEffect(() => { if (ready) g?.setStyle(s.mapStyle, s.labels, s.lighting, s.effects) }, [g, ready, s.mapStyle, s.labels, s.lighting, s.effects])
  useEffect(() => void g?.setFlat(s.flat && s.view !== 'space'), [g, s.flat, s.view])
  useEffect(() => { if (rows) g?.setSatellites(rows) }, [g, rows])
  const space = s.view === 'space'
  const inView = space || s.view === 'world'
  useEffect(() => {
    if (inView) g?.filterSatellites(space || s.layers.satellite, space ? s.spaceCategories : s.worldCategories, s.orbits, s.radioOnly && space)
  }, [g, rows, inView, space, s.layers.satellite, s.spaceCategories, s.worldCategories, s.orbits, s.radioOnly])

  const { data: chosen } = useGet<LayerItem & { kind: string }>(s.selected && !s.selected.startsWith('country:') ? `entity/${encodeURIComponent(s.selected).replaceAll('%2F', '/')}` : null, { every: s.selected?.startsWith('live:') ? 60_000 : undefined })
  useEffect(() => {
    const at = chosen && chosen.id === s.selected && chosen.lat !== null ? { lat: chosen.lat, lon: chosen.lon } : null
    g?.select(s.selected, at, g.row(s.selected)?.[1] ?? chosen?.title ?? '')
  }, [g, ready, rows, s.selected, chosen])

  const onKey = (e: React.KeyboardEvent) => {
    if (!g || getState().palette) return
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key]
    if (step) g.turn(step[0], step[1])
    else if (e.key === '+' || e.key === '=') g.zoom(0.7)
    else if (e.key === '-') g.zoom(1.4)
    else return
    e.preventDefault()
  }

  return (
    <div className={`globe ${hidden ? 'behind' : ''}`} inert={hidden}>
      <div ref={box} className="globe-canvas" tabIndex={0} role="application" aria-label="Interactive globe. Arrow keys turn it, plus and minus zoom. Use search to open things without the mouse." onKeyDown={onKey} />
      {g && GROUND.map((kind) => <GroundLayer key={kind} g={g} kind={kind} show={!space && s.layers[kind]} />)}
      {hover && !hidden && <div className="hover" style={{ left: hover.x, top: hover.y }}><b>{hover.title}</b><span>{hover.kind}</span></div>}
      {failed && <div className="globe-failed"><strong>The globe can't be shown</strong><p>{failed.includes('WebGL') ? 'This browser has no working WebGL. Everything else here still works.' : failed}</p></div>}
      <div ref={credits} className="credits" />
    </div>
  )
}

function GroundLayer({ g, kind, show }: { g: Globe; kind: Layer; show: boolean }) {
  // Thousands of stations are only fetched once somebody wants to see them.
  const [wanted, setWanted] = useState(show)
  if (show && !wanted) setWanted(true)
  const { data } = useGet<LayerItem[]>(wanted ? (kind === 'place' ? 'places/layer' : moves(kind) ? `live/${kind}` : `layer/${kind}`) : null, moves(kind) ? { staleTime: 30_000, every: show ? 60_000 : undefined } : { staleTime: 300_000 })
  useEffect(() => { if (data) g.setLayer(kind, data) }, [g, kind, data])
  useEffect(() => void g.showLayer(kind, show), [g, kind, show, data])
  return null
}
