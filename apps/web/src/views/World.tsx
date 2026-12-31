import { useEffect, useRef, useState } from 'react'
import { imageryDate } from '../globe/globe'
import { globe } from '../globe/instance'
import { CATEGORY, LAYER } from '../globe/palette'
import { get, queries, useGet } from '../lib/api'
import { clock, DAY, FUTURE, HOUR, PAST, useClock, useSecond } from '../lib/clock'
import { number } from '../lib/format'
import type { ElementRow } from '../lib/orbit'
import { markRead, set, toast, useStore, type Category, type Layer, type MapStyle } from '../lib/store'
import type { Card, LayerItem, LiveLayer, SystemStatus } from '../lib/types'
import { Button, Empty, FeedMeta, Loading, Row, Switch, Tabs } from '../ui/parts'
import { KeyForm } from './Places'

const STYLES: readonly (readonly [MapStyle, string])[] = [['earth', 'Earth'], ['tactical', 'Dark'], ['satellite', 'Today'], ['scientific', 'Atlas']]

function Shape({ layer }: { layer: Layer }) {
  const { shape, color } = LAYER[layer]
  const d = { ring: 'M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2', dot: 'M8 5a3 3 0 1 0 0 6 3 3 0 0 0 0-6', triangle: 'M8 2l6 11H2z', square: 'M3 3h10v10H3z', diamond: 'M8 1.500L14.500 8 8 14.500 1.500 8z', plus: 'M8 3v10M3 8h10', arrow: 'M8 1.500L13 14 8 11 3 14z' }[shape]
  return <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d={d} fill={color} fillOpacity={shape === 'dot' || shape === 'arrow' ? 1 : 0.24} stroke={color} strokeWidth={shape === 'plus' ? 3 : 1.5} /></svg>
}

export function LayerPanel() {
  const s = useStore((s) => s)
  const { data: status } = useGet<SystemStatus>('status')
  const { data: rows } = useGet<ElementRow[]>('satellites/elements', { staleTime: Infinity })
  const { data: moving } = useGet<LiveLayer[]>('live', { staleTime: 0, every: 20_000 })
  const space = s.view === 'space'
  const key = space ? 'spaceCategories' : 'worldCategories'
  const chosen = s[key]
  const tally = (rows ?? []).reduce<Record<string, number>>((n, r) => ((n[r[2]] = (n[r[2]] ?? 0) + 1), n), {})
  const toggle = (c: Category) => set({ [key]: chosen.includes(c) ? chosen.filter((x) => x !== c) : [...chosen, c] })
  const counts = { ...status?.counts, quake: undefined } as Record<string, number | undefined>
  return (
    <div className="panel-scroll">
      {!space && (
        <section>
          <h3>Layers</h3>
          {(Object.keys(LAYER) as Layer[]).filter((l) => l !== 'item' || counts.item).map((l) => (
            <Switch key={l} label={LAYER[l].name} on={s.layers[l]} onChange={(on) => set({ layers: { ...s.layers, [l]: on } })}>
              <Shape layer={l} /><span className="grow"><b>{LAYER[l].name}</b><small>{s.layers[l] && moving?.find((m) => m.kind === l)?.error || LAYER[l].note}</small></span>
            </Switch>
          ))}
          {moving?.filter((m) => m.needs_key && !m.has_key && s.layers[m.kind as Layer]).map((m) => <div key={m.kind} className="layer-key"><p className="hint">{LAYER[m.kind as Layer].name} need a free key of your own.</p><KeyForm s={{ id: m.id!, name: m.name, needs_key: m.needs_key, key_help: m.key_help, homepage: m.homepage, has_key: false }} /></div>)}
        </section>
      )}
      {(space || s.layers.satellite) && (
        <section>
          <h3>{space ? 'Satellites' : 'Which satellites'}</h3>
          <div className="cats">
            {(Object.keys(CATEGORY) as Category[]).filter((c) => tally[c]).map((c) => (
              <button key={c} type="button" aria-pressed={chosen.includes(c)} onClick={() => toggle(c)}><i style={{ background: CATEGORY[c].color }} /><span className="grow">{CATEGORY[c].name}</span><small>{number(tally[c])}</small></button>
            ))}
          </div>
          {!rows && <Loading rows={3} />}
          {rows && !rows.length && <Empty title="No satellites yet">CelesTrak hasn't answered yet. See Sources.</Empty>}
        </section>
      )}
      {space && (
        <section>
          <h3>Orbit</h3>
          <div className="orbits">{([['LEO', 'Low, under 2 000 km'], ['MEO', 'Medium'], ['GEO', 'Turns with Earth'], ['HEO', 'Long ellipses']] as const).map(([o, text]) => <button key={o} type="button" title={text} aria-pressed={s.orbits.includes(o)} onClick={() => set({ orbits: s.orbits.includes(o) ? s.orbits.filter((x) => x !== o) : [...s.orbits, o] })}>{o}</button>)}</div>
          <Switch label="Only with a documented active transmitter" on={s.radioOnly} onChange={(radioOnly) => set({ radioOnly })} />
          <p className="hint">Calculated from published elements. Classified and lost satellites are missing.</p>
        </section>
      )}
      <section>
        <h3>Map</h3>
        <Tabs label="Map style" value={s.mapStyle} options={STYLES} onChange={(mapStyle) => set({ mapStyle })} />
        {!space && <Tabs label="Projection" value={s.flat ? '2d' : '3d'} options={[['3d', 'Globe'], ['2d', 'Flat']] as const} onChange={(v) => set({ flat: v === '2d' })} />}
        <Switch label="Night and day" on={s.lighting} onChange={(lighting) => set({ lighting })} />
        <Switch label="Country names" on={s.labels} onChange={(labels) => set({ labels })} />
        {s.mapStyle === 'satellite' && <p className="hint">NASA images from {imageryDate()}, not live. Black stripes are gaps between passes.</p>}
        {s.mapStyle === 'satellite' && <p className="hint">This style loads pictures from NASA as you move. The others load nothing.</p>}
      </section>
    </div>
  )
}

/** The layers people turn on and off the most, without opening anything. */
export function Chips() {
  const layers = useStore((s) => s.layers)
  const { data: moving } = useGet<LiveLayer[]>('live', { staleTime: 0 })
  const toggle = (l: Layer) => {
    set({ layers: { ...layers, [l]: !layers[l] } })
    if (layers[l]) return
    // A layer that would stay empty says why, instead of looking broken.
    if (moving?.some((m) => m.kind === l && m.needs_key && !m.has_key)) set({ left: true, drawer: 'left' })
    else if (l === 'ship' && !queries.getQueryData<unknown[]>(['places'])?.length) void get<unknown[]>('places').then((p) => p.length || toast('Ships are shown around the towns you watch. Add one under Places.'), () => {})
  }
  return <div className="map-chips" role="group" aria-label="Layers">{(['plane', 'ship', 'train', 'fire', 'jamming', 'outage', 'quake', 'natural'] as const).map((l) => <button key={l} type="button" aria-pressed={layers[l]} onClick={() => toggle(l)}><Shape layer={l} />{LAYER[l].name}</button>)}</div>
}

export function MapButtons() {
  return (
    <div className="map-buttons">
      <Button icon="plus" aria-label="Zoom in" onClick={() => globe()?.zoom(0.6)} />
      <Button icon="minus" aria-label="Zoom out" onClick={() => globe()?.zoom(1.6)} />
      <Button icon="home" aria-label="Whole Earth" onClick={() => globe()?.home()} />
    </div>
  )
}

const FILTERS = [['', 'All'], ['advisory,cve,incident,news', 'Cyber'], ['quake,natural', 'Earth'], ['spaceweather', 'Space'], ['item', 'Yours']] as const

export function IntelFeed() {
  const [filter, setFilter] = useState<string>('')
  const [paused, setPaused] = useState(false)
  const [unread, setUnread] = useState(false)
  const read = useStore((s) => s.read)
  const { data, error } = useGet<{ items: Card[]; total: number }>(`feed?limit=120&kinds=${filter || 'advisory,cve,news,quake,natural,spaceweather,item,incident&notable=true'}`, { keep: true })
  const [held, setHeld] = useState<Card[] | null>(null)
  const items = paused && held ? held : data?.items ?? []
  const news = paused && held && data ? data.items.filter((i) => !held.some((h) => h.id === i.id)).length : 0
  const shown = unread ? items.filter((i) => !read.includes(i.id)) : items
  return (
    <div className="feed">
      <header className="panel-head"><h3>What's new</h3>{news > 0 && <span className="count">{news} new</span>}<Button kind="ghost" icon={paused ? 'play' : 'pause'} aria-label={paused ? 'Resume the feed' : 'Pause the feed'} aria-pressed={paused} onClick={() => { setHeld(data?.items ?? null); setPaused(!paused) }} /><Button kind="ghost" icon="close" aria-label="Close the feed" onClick={() => set({ right: false, drawer: null })} /></header>
      <Tabs label="Feed" value={filter as ''} options={FILTERS as unknown as readonly (readonly ['', string])[]} onChange={(f) => { setFilter(f); setPaused(false) }} />
      <div className="feed-tools"><label className="check"><input type="checkbox" checked={unread} onChange={(e) => setUnread(e.target.checked)} />Unread only</label><button type="button" className="textual" onClick={() => markRead(items.map((i) => i.id))}>Mark all read</button></div>
      <div className="panel-scroll" onClick={(e) => { const id = (e.target as HTMLElement).closest<HTMLElement>('[data-id]')?.dataset.id; if (id) markRead([id]) }}>
        {error && !data && <Empty title="The feed can't be read">{error.message}</Empty>}
        {!data && !error && <Loading rows={9} />}
        {data && !shown.length && <Empty title={unread ? 'All read' : 'Nothing here'}>{filter === 'item' ? 'Add a source of your own under Sources.' : unread ? 'New reports turn up as the sources publish them.' : 'It’s quiet. Nothing is made up to fill the space.'}</Empty>}
        {!filter && !!shown.length && <p className="hint">Earthquakes from magnitude 4.5. The rest are under Earth.</p>}
        {shown.map((i) => <div key={i.id} data-id={i.id} className={read.includes(i.id) ? 'is-read' : ''}><Row item={i} meta={<FeedMeta card={i} />} /></div>)}
      </div>
    </div>
  )
}

const RATES = [[0, 'Pause'], [1, '1×'], [60, '60×'], [600, '600×'], [3600, '1 h/s']] as const

export function Timeline() {
  useClock()
  useSecond()
  const [, redraw] = useState(0)
  const bar = useRef<HTMLDivElement>(null)
  const { data: quakes } = useGet<LayerItem[]>('layer/quake', { staleTime: 300_000 })
  // Played fast, once a second would look like it was stuttering.
  useEffect(() => {
    if (clock.rate <= 1) return
    const t = setInterval(() => redraw((n) => n + 1), 100)
    return () => clearInterval(t)
  }, [clock.rate])
  const real = Date.now()
  const from = real - PAST
  const whole = PAST + FUTURE
  const now = clock.now()
  const x = (t: number) => ((t - from) / whole) * 100
  const bins = new Array<number>(84).fill(0)
  for (const q of quakes ?? []) {
    const i = Math.floor((Date.parse(q.time!) - from) / (PAST / bins.length))
    if (i >= 0 && i < bins.length) bins[i]++
  }
  const most = Math.max(1, ...bins)
  const seek = (e: React.PointerEvent) => {
    const r = bar.current!.getBoundingClientRect()
    clock.seek(from + ((e.clientX - r.left) / r.width) * whole)
  }
  const midnight = Math.ceil(from / DAY) * DAY
  return (
    <div className="timeline">
      <div className="timeline-tools">
        <span className={`state ${clock.live ? 'live' : now > real ? 'ahead' : 'past'}`}>{clock.live ? 'Now' : now > real + 60_000 ? 'Forecast' : now < real - 60_000 ? 'Past' : 'Now'}</span>
        <time>{new Date(now).toISOString().slice(0, 19).replace('T', ' ')} UTC</time>
        <div className="tabs small" role="group" aria-label="Speed" id="speed">{RATES.map(([r, t]) => <button key={r} type="button" aria-pressed={clock.rate === r} onClick={() => clock.setRate(r)}>{t}</button>)}</div>
        {!clock.live && <Button onClick={() => clock.goLive()}>Go to now</Button>}<Button kind="ghost" icon="close" aria-label="Close the timeline" onClick={() => { clock.goLive(); set({ timeline: false }) }} />
      </div>
      <div ref={bar} className="track" role="slider" tabIndex={0} aria-label="Time" aria-valuemin={-PAST / HOUR} aria-valuemax={FUTURE / HOUR} aria-valuenow={Math.round((now - real) / HOUR)} aria-valuetext={`${new Date(now).toISOString().slice(0, 16).replace('T', ' ')} UTC`}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); seek(e) }} onPointerMove={(e) => e.buttons === 1 && seek(e)}
        onKeyDown={(e) => { const step = { ArrowLeft: -HOUR, ArrowRight: HOUR, PageDown: -DAY, PageUp: DAY }[e.key]; if (step) { clock.seek(now + step); e.preventDefault() } }}>
        <div className="future" style={{ left: `${x(real)}%` }} />
        {bins.map((n, i) => <i key={i} className="bin" style={{ left: `${(i / bins.length) * (PAST / whole) * 100}%`, width: `${(1 / bins.length) * (PAST / whole) * 80}%`, height: `${(n / most) * 70}%` }} />)}
        {Array.from({ length: 9 }, (_, i) => midnight + i * DAY).filter((t) => t < from + whole).map((t) => <span key={t} className="day" style={{ left: `${x(t)}%` }}>{new Date(t).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', timeZone: 'UTC' })}</span>)}
        <div className="needle" style={{ left: `${x(now)}%` }} />
      </div>
      <span className="track-key">Bars: earthquakes read here, every two hours</span>
    </div>
  )
}

