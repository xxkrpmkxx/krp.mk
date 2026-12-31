import { useEffect, useMemo, useState } from 'react'
import { globe } from '../globe/instance'
import { get, useGet } from '../lib/api'
import { clock, DAY } from '../lib/clock'
import { flag } from '../lib/format'
import { getState, select, set, toast, VIEWS, type Layer, type MapStyle } from '../lib/store'
import type { Brief, Card } from '../lib/types'
import { LAYER } from '../globe/palette'
import { Dialog, Icon, KINDS } from './parts'

interface Command { id: string; name: string; hint: string; run: () => void }

/** Commands in this app and nothing else: it never touches a shell. */
function commands(): Command[] {
  const s = getState()
  return [
    ...VIEWS.map((v) => ({ id: `go-${v}`, name: `Go to ${v}`, hint: 'View', run: () => set({ view: v }) })),
    { id: 'surprise', name: 'Surprise me', hint: 'Discover', run: () => void get<Card>('discover/surprise').then((c) => select(c.id), (e: Error) => toast(e.message)) },
    ...(Object.keys(LAYER) as Layer[]).map((l) => ({ id: `layer-${l}`, name: `${s.layers[l] ? 'Hide' : 'Show'} ${LAYER[l].name.toLowerCase()}`, hint: 'Layer', run: () => set({ layers: { ...getState().layers, [l]: !getState().layers[l] } }) })),
    ...([['earth', 'Earth'], ['tactical', 'Dark'], ['satellite', 'Today'], ['scientific', 'Atlas']] as [MapStyle, string][]).map(([m, n]) => ({ id: `map-${m}`, name: `Map: ${n}`, hint: 'Map', run: () => set({ mapStyle: m }) })),
    { id: 'flat', name: s.flat ? 'Show as a globe' : 'Show as a flat map', hint: 'Map', run: () => set({ flat: !getState().flat }) },
    { id: 'home', name: 'Whole Earth', hint: 'Map', run: () => globe()?.home() },
    { id: 'now', name: 'Time: go to now', hint: 'Time', run: () => clock.goLive() },
    { id: 'yesterday', name: 'Time: a day back', hint: 'Time', run: () => clock.seek(clock.now() - DAY) },
    { id: 'fast', name: 'Time: play at 600×', hint: 'Time', run: () => clock.setRate(600) },
    { id: 'settings', name: 'Settings', hint: 'App', run: () => set({ settings: true }) },
    { id: 'help', name: 'Keyboard shortcuts', hint: 'App', run: () => set({ help: true }) },
  ]
}

export function Palette() {
  const [q, setQ] = useState('')
  const [late, setLate] = useState('')
  const [at, setAt] = useState(0)
  useEffect(() => {
    const t = setTimeout(() => setLate(q.trim()), 120)
    return () => clearTimeout(t)
  }, [q])
  const { data } = useGet<Brief[]>(late ? `search?limit=40&q=${encodeURIComponent(late)}` : null, { keep: true })
  const list = useMemo(commands, [])
  const coordinates = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(q)
  const found = q.trim() ? list.filter((c) => q.toLowerCase().split(/\s+/).every((w) => c.name.toLowerCase().includes(w))).slice(0, 5) : list
  const place = coordinates && Math.abs(+coordinates[1]) <= 90 && Math.abs(+coordinates[2]) <= 180 ? [{ id: 'coordinates', name: `Fly to ${coordinates[1]}, ${coordinates[2]}`, hint: 'Coordinates', run: () => { set({ view: 'world' }); globe()?.fly({ lat: +coordinates[1], lon: +coordinates[2], height: 1_500_000 }) } }] : []
  const actions = [...place, ...found]
  const things = q.trim() ? data ?? [] : []
  const close = () => set({ palette: false })
  const total = actions.length + things.length
  const choose = (i: number) => {
    close()
    if (i < actions.length) return actions[i].run()
    const t = things[i - actions.length]
    if (!t) return
    select(t.id)
    const view = getState().view
    if (t.lat !== null && t.lon !== null && (view === 'world' || t.kind === 'country')) {
      if (view !== 'world') set({ view: 'world' })
      globe()?.fly({ lat: t.lat, lon: t.lon })
    } else if (t.kind === 'satellite' && (view === 'world' || view === 'space')) globe()?.flyToSatellite(t.id)
  }
  useEffect(() => setAt(0), [q])
  // Newer browsers return a promise from this, which React would take for a clean-up.
  useEffect(() => void document.getElementById(`option-${at}`)?.scrollIntoView({ block: 'nearest' }), [at])
  const option = (i: number, content: React.ReactNode) => <li key={i} id={`option-${i}`} role="option" aria-selected={i === at} onPointerMove={() => setAt(i)} onClick={() => choose(i)}>{content}</li>
  return (
    <Dialog title="Search and commands" className="palette" onClose={close}>
      <div className="palette-input"><Icon name="search" size={18} />
        <input data-first value={q} onChange={(e) => setQ(e.target.value)} placeholder="Satellite, CVE, station, country, coordinates or command" role="combobox" aria-expanded="true" aria-controls="palette-list" aria-activedescendant={`option-${at}`} aria-label="Search and commands"
          onKeyDown={(e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setAt((n) => (n + (e.key === 'ArrowDown' ? 1 : total - 1)) % Math.max(1, total)) } else if (e.key === 'Enter') choose(at) }} /></div>
      <ul id="palette-list" role="listbox">
        {actions.map((c, i) => option(i, <><Icon name="chevron" /><span className="grow">{c.name}</span><small>{c.hint}</small></>))}
        {things.map((t, i) => option(actions.length + i, <><i className="dot" style={{ background: KINDS[t.kind]?.color }} /><span className="grow"><b>{t.title}</b><span>{t.summary}</span></span><small>{KINDS[t.kind]?.name} {flag(t.country)}</small></>))}
        {q.trim() && late === q.trim() && data && !total && <li className="none">Nothing found for “{q}”.</li>}
      </ul>
    </Dialog>
  )
}
