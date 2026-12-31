import { clean, own, reaches, save, tuning, type Mode, type Receiver } from '../lib/receivers'
import { tune } from '../ui/Receiver'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query'
import { get, useGet } from '../lib/api'
import { flag, frequency, label, number, wavelength } from '../lib/format'
import { select, useStore } from '../lib/store'
import type { Card } from '../lib/types'
import { play } from '../ui/Player'
import { Button, Empty, Failed, Loading, Note, Out, Tabs } from '../ui/parts'

const SERVICES: Record<string, string> = { broadcast: '#5cc8ff', amateur: '#ffc857', navigation: '#7cf29a', time: '#c79bff', aviation: '#ff9e5e', maritime: '#4b8fd6', satellite: '#3fd9b8', ism: '#ff8fa0', science: '#e3dcff', mobile: '#93a4ae' }
const NAMES: [number, number, string][] = [[3e3, 3e4, 'VLF'], [3e4, 3e5, 'LF'], [3e5, 3e6, 'MF'], [3e6, 3e7, 'HF · shortwave'], [3e7, 3e8, 'VHF'], [3e8, 3e9, 'UHF'], [3e9, 3e10, 'SHF · microwave'], [3e10, 3e11, 'EHF']]
const LOW = Math.log10(3e3)
const HIGH = Math.log10(3e11)
const REGIONS = [['ITU-R1', 'Europe, Africa'], ['ITU-R2', 'Americas'], ['ITU-R3', 'Asia, Oceania']] as const
/** Places finer than a region belong to one of the three. */
const applies = (region: string, chosen: string) => region === 'global' || region === chosen || (region === 'EU' && chosen === 'ITU-R1') || (region === 'US' && chosen === 'ITU-R2')

type Spectrum = { satellites: [number, string, string, string][]; signals: [number, string, string][] }
type Hit = { x0: number; x1: number; y0: number; y1: number; id: string; title: string; text: string }

function Atlas() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const { data: bands } = useGet<Card[]>('bands', { staleTime: Infinity })
  const { data: spectrum } = useGet<Spectrum>('spectrum', { staleTime: 600_000 })
  const [range, setRange] = useState<[number, number]>([LOW, HIGH])
  const [region, setRegion] = useState<string>('ITU-R1')
  const [width, setWidth] = useState(900)
  const [hover, setHover] = useState<{ x: number; y: number; hit: Hit | null; f: number } | null>(null)
  const drag = useRef<{ x: number; range: [number, number]; moved: boolean } | null>(null)
  const selected = useStore((s) => s.selected)
  const hits = useRef<Hit[]>([])
  const HEIGHT = 300
  useEffect(() => {
    const o = new ResizeObserver(([e]) => setWidth(Math.max(300, Math.round(e.contentRect.width))))
    o.observe(box.current!)
    return () => o.disconnect()
  }, [])
  const clamp = ([a, b]: [number, number]): [number, number] => {
    const w = Math.min(HIGH - LOW, Math.max(0.0004, b - a))
    const start = Math.min(HIGH - w, Math.max(LOW, a))
    return [start, start + w]
  }
  const zoom = (at: number, factor: number) => setRange(([a, b]) => { const m = a + (b - a) * at; return clamp([m - (m - a) * factor, m + (b - m) * factor]) })
  useEffect(() => {
    // React listens passively, where the page would scroll as well.
    const c = canvas.current!
    const wheel = (e: WheelEvent) => { e.preventDefault(); zoom(e.offsetX / c.clientWidth, e.deltaY > 0 ? 1.18 : 0.85) }
    c.addEventListener('wheel', wheel, { passive: false })
    return () => c.removeEventListener('wheel', wheel)
  }, [])

  const shown = useMemo(() => (bands ?? []).filter((b) => applies(b.data.region, region)).sort((a, b) => a.data.low_hz - b.data.low_hz), [bands, region])
  useEffect(() => {
    const c = canvas.current!
    const dpr = Math.min(2, devicePixelRatio)
    c.width = width * dpr
    c.height = HEIGHT * dpr
    const g = c.getContext('2d')!
    g.scale(dpr, dpr)
    const css = getComputedStyle(document.documentElement)
    const ink = css.getPropertyValue('--ink').trim()
    const dim = css.getPropertyValue('--ink-3').trim()
    const line = css.getPropertyValue('--line').trim()
    const [a, b] = range
    const X = (hz: number) => ((Math.log10(hz) - a) / (b - a)) * width
    hits.current = []
    g.clearRect(0, 0, width, HEIGHT)
    g.textBaseline = 'middle'
    const text = (t: string, x: number, y: number, room: number, color: string, font: string) => {
      g.font = font
      let s = t
      while (s.length > 1 && g.measureText(s).width > room) s = s.slice(0, -2) + '…'
      if (s.length < 3 && s !== t) return
      g.fillStyle = color
      g.fillText(s, x, y)
    }
    const mono = '11px "IBM Plex Mono"'
    const sans = '500 12px "IBM Plex Sans"'
    NAMES.forEach(([lo, hi, name], i) => {
      const x0 = Math.max(0, X(lo)), x1 = Math.min(width, X(hi))
      if (x1 <= x0) return
      g.fillStyle = i % 2 ? 'rgba(130,190,205,.09)' : 'rgba(130,190,205,.045)'
      g.fillRect(x0, 0, x1 - x0, HEIGHT - 24)
      text(name, x0 + 7, 12, x1 - x0 - 12, dim, '600 12px "IBM Plex Sans Condensed"')
    })
    // Bands, in as many rows as they need so that none hides another.
    const ends: number[] = []
    for (const band of shown) {
      const x0 = X(band.data.low_hz)
      const x1 = Math.max(x0 + 3, X(band.data.high_hz))
      if (x1 < 0 || x0 > width) continue
      let row = ends.findIndex((e) => e <= x0)
      if (row < 0) row = ends.length < 6 ? ends.length : ends.indexOf(Math.min(...ends))
      ends[row] = x1 + 2
      const y = 30 + row * 25
      const color = SERVICES[band.data.service] ?? '#93a4ae'
      const chosen = band.id === selected
      g.globalAlpha = chosen ? 0.6 : 0.26
      g.fillStyle = color
      g.fillRect(Math.max(-2, x0), y, Math.min(width + 2, x1) - Math.max(-2, x0), 21)
      g.globalAlpha = 1
      g.fillRect(Math.max(-2, x0), y, 2, 21)
      const from = Math.max(0, x0) + 7
      text(band.title, from, y + 11, Math.min(width, x1) - from - 4, ink, sans)
      hits.current.push({ x0, x1, y0: y, y1: y + 21, id: band.id, title: band.title, text: `${frequency(band.data.low_hz)} – ${frequency(band.data.high_hz)} · set aside for ${label(band.data.service).toLowerCase()}` })
    }
    // Satellites: how many documented transmitters there are at each place.
    const base = HEIGHT - 26
    const bins = new Map<number, [number, string, string, string][]>()
    for (const t of spectrum?.satellites ?? []) {
      const x = Math.floor(X(t[0]) / 3)
      if (x >= 0 && x * 3 < width) bins.set(x, [...(bins.get(x) ?? []), t])
    }
    const most = Math.max(1, ...[...bins.values()].map((v) => v.length))
    g.fillStyle = SERVICES.satellite
    for (const [x, list] of bins) {
      const h = 5 + 38 * Math.sqrt(list.length / most)
      g.fillRect(x * 3, base - h, 2, h)
      hits.current.push({ x0: x * 3 - 1, x1: x * 3 + 3, y0: base - 46, y1: base, id: list[0][1], title: list.length === 1 ? list[0][2] : `${list.length} satellite transmitters`, text: list.length === 1 ? `${frequency(list[0][0])} ${list[0][3]}` : `${frequency(list[0][0])}: ${[...new Set(list.map((l) => l[2]))].slice(0, 3).join(', ')}…` })
    }
    for (const [hz, id, title] of spectrum?.signals ?? []) {
      const x = X(hz)
      if (x < 0 || x > width) continue
      const y = base - 62
      g.fillStyle = id === selected ? ink : '#c79bff'
      g.beginPath()
      g.moveTo(x, y - 6); g.lineTo(x + 5, y); g.lineTo(x, y + 6); g.lineTo(x - 5, y); g.fill()
      hits.current.unshift({ x0: x - 6, x1: x + 6, y0: y - 8, y1: y + 8, id, title, text: `${frequency(hz)} · documented signal` })
    }
    // The scale, with round numbers however far in it is.
    g.strokeStyle = line
    g.beginPath(); g.moveTo(0, base + 0.5); g.lineTo(width, base + 0.5); g.stroke()
    let last = -100
    const mark = (hz: number) => { const x = X(hz); if (x > last + 78 && x < width - 30) { last = x; g.fillStyle = dim; g.fillRect(x, base, 1, 5); text(frequency(hz), x + 4, HEIGHT - 11, 90, dim, mono) } }
    if (b - a > 0.7) for (let e = Math.floor(a); e <= b; e++) for (const m of b - a > 3 ? [1] : [1, 2, 5]) mark(m * 10 ** e)
    else {
      const lo = 10 ** a, hi = 10 ** b
      const rough = (hi - lo) / 7
      const ten = 10 ** Math.floor(Math.log10(rough))
      const step = [1, 2, 5, 10].map((m) => m * ten).find((s) => s >= rough)!
      for (let hz = Math.ceil(lo / step) * step; hz <= hi; hz += step) mark(hz)
    }
  }, [range, width, shown, spectrum, selected])

  const find = (x: number, y: number) => hits.current.find((h) => x >= h.x0 && x <= h.x1 && y >= h.y0 && y <= h.y1) ?? null
  const spot = (e: React.PointerEvent) => { const r = canvas.current!.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] as const }
  return (
    <section className="atlas">
      <div className="atlas-head"><h2>The spectrum</h2>
        <label>Rules for<select value={region} onChange={(e) => setRegion(e.target.value)}>{REGIONS.map(([r, t]) => <option key={r} value={r}>{t}</option>)}</select></label>
        <span className="grow" />
        {([['All', LOW, HIGH], ['Shortwave', Math.log10(3e6), Math.log10(3e7)], ['VHF and UHF', Math.log10(8e7), Math.log10(1.2e9)], ['Microwave', Math.log10(1.1e9), Math.log10(3e10)]] as const).map(([t, a, b]) => <Button key={t} kind={range[0] === a && range[1] === b ? 'on' : ''} onClick={() => setRange([a, b])}>{t}</Button>)}
        <Button icon="plus" aria-label="Zoom in" onClick={() => zoom(0.5, 0.6)} /><Button icon="minus" aria-label="Zoom out" onClick={() => zoom(0.5, 1.6)} />
      </div>
      <div ref={box} className="atlas-box">
        <canvas ref={canvas} style={{ height: HEIGHT, width }} tabIndex={0} role="img" aria-label={`Frequency map from ${frequency(10 ** range[0])} to ${frequency(10 ** range[1])}. The same bands are in the list below.`}
          onKeyDown={(e) => { const w = range[1] - range[0]; if (e.key === 'ArrowLeft') setRange(clamp([range[0] - w * 0.15, range[1] - w * 0.15])); else if (e.key === 'ArrowRight') setRange(clamp([range[0] + w * 0.15, range[1] + w * 0.15])); else if (e.key === '+') zoom(0.5, 0.6); else if (e.key === '-') zoom(0.5, 1.6) }}
          onPointerDown={(e) => { drag.current = { x: e.clientX, range, moved: false }; e.currentTarget.setPointerCapture(e.pointerId) }}
          onPointerMove={(e) => {
            const [x, y] = spot(e)
            if (drag.current && e.buttons) {
              const by = ((drag.current.x - e.clientX) / width) * (drag.current.range[1] - drag.current.range[0])
              if (Math.abs(drag.current.x - e.clientX) > 3) drag.current.moved = true
              setRange(clamp([drag.current.range[0] + by, drag.current.range[1] + by]))
            }
            setHover({ x, y, hit: find(x, y), f: 10 ** (range[0] + (x / width) * (range[1] - range[0])) })
          }}
          onPointerUp={(e) => { const hit = !drag.current?.moved && find(...spot(e)); drag.current = null; if (hit) select(hit.id) }} onPointerLeave={() => setHover(null)} />
        {hover && <div className="atlas-tip" style={{ left: Math.min(width - 250, Math.max(0, hover.x + 14)), top: hover.y > 170 ? hover.y - 74 : hover.y + 18 }}>{hover.hit ? <><b>{hover.hit.title}</b><span>{hover.hit.text}</span></> : <span>{frequency(hover.f)} · wavelength {wavelength(hover.f)}</span>}</div>}
      </div>
      <p className="key"><i className="wide" />Allocated on paper <i className="diamond" />Documented signal <i style={{ background: SERVICES.satellite }} />Satellite transmitters in SatNOGS <span>Observed by you: none, no receiver connected</span></p>
    </section>
  )
}

const TABS = [['stations', 'Stations'], ['signals', 'Notable signals'], ['receivers', 'Listen through others'], ['bands', 'Bands']] as const

export function Radio() {
  const [tab, setTab] = useState<(typeof TABS)[number][0]>('stations')
  return (
    <div className="page">
      <header className="page-head"><div><h1>Radio and spectrum</h1><p>What the frequencies are for, what's documented there, and stations to listen to now.</p></div></header>
      <Atlas />
      <Tabs label="Radio" value={tab} options={TABS} onChange={setTab} />
      {tab === 'stations' ? <Stations /> : tab === 'signals' ? <Signals /> : tab === 'receivers' ? <Receivers /> : <BandList />}
    </div>
  )
}

function Stations() {
  const [q, setQ] = useState('')
  const [country, setCountry] = useState(() => { const c = sessionStorage.getItem('stations.country') ?? ''; sessionStorage.removeItem('stations.country'); return c })
  const playing = useStore((s) => s.playing?.id)
  const { data, error, fetchNextPage, hasNextPage, refetch } = useInfiniteQuery({
    queryKey: [`stations-${q}-${country}`], initialPageParam: 0, placeholderData: keepPreviousData,
    queryFn: ({ pageParam, signal }) => get<{ total: number; items: Card[]; countries: { country: string; n: number }[] }>(`stations?q=${encodeURIComponent(q)}&country=${country}&offset=${pageParam}`, signal), getNextPageParam: (p, all) => (all.length * 60 < p.total && p.items.length ? all.length * 60 : null),
  })
  const items = data?.pages.flatMap((p) => p.items) ?? []
  const names = new Intl.DisplayNames('en', { type: 'region', fallback: 'code' })
  return (
    <>
      <div className="filters"><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, genre, language or city" aria-label="Search stations" />
        <label>Country<select value={country} onChange={(e) => setCountry(e.target.value)}><option value="">All</option>{data?.pages[0].countries.map((c) => <option key={c.country} value={c.country}>{/^[A-Z]{2}$/.test(c.country) ? names.of(c.country) : c.country} ({c.n})</option>)}</select></label><span className="hint">{data ? `${number(data.pages[0].total)} stations` : ''}</span></div>
      {error ? <Failed error={error} retry={() => void refetch()} /> : !data ? <Loading /> : !items.length ? <Empty title="No station matches" /> : (
        <div className="stations">{items.map((s) => <div key={s.id} className={`station ${playing === s.id ? 'playing' : ''}`}><Button icon="play" kind="round" aria-label={`Listen to ${s.title}`} onClick={() => play({ id: s.id, title: s.title, stream: s.data.stream, place: s.data.place })} /><button type="button" onClick={() => select(s.id)}><b>{s.title}</b><span>{flag(s.country)} {s.summary}</span></button></div>)}</div>
      )}
      {hasNextPage && <div className="end"><Button onClick={() => void fetchNextPage()}>Show more</Button></div>}
    </>
  )
}

function SignalRow({ s, children }: { s: Card; children: ReactNode }) {
  const live = tuning(s)
  return <div className="signal-row">{live ? <Button icon="play" kind="round" aria-label={`Listen live to ${s.title}`} onClick={() => tune(live)} /> : <span className="no-play" />}{children}</div>
}

function Signals() {
  const { data, error } = useGet<Card[]>('signals', { staleTime: Infinity })
  if (error) return <Failed error={error} />
  if (!data) return <Loading />
  const groups = Map.groupBy(data.filter((s) => s.data.signal_kind !== 'receiver'), (s) => s.data.signal_kind as string)
  return <>{[...groups].map(([kind, list]) => <section key={kind}><h2>{label(kind)}{list.length > 1 ? 's' : ''}</h2><div className="signals">{list.map((s) => <SignalRow key={s.id} s={s}><button type="button" onClick={() => select(s.id)}><span className="freq">{s.data.frequencies_hz?.length ? frequency(s.data.frequencies_hz[0]) : '—'}{s.data.frequencies_hz?.length > 1 && <small> +{s.data.frequencies_hz.length - 1}</small>}</span><span className="grow"><b>{s.title}</b><span>{s.summary}</span></span><span className={`status ${s.data.activity === 'active' ? 'observed' : ''}`}>{s.data.activity}</span></button></SignalRow>)}</div></section>)}</>
}

function Receivers() {
  const { data } = useGet<Card[]>('signals', { staleTime: Infinity })
  const [khz, setKhz] = useState('')
  const [mode, setMode] = useState<Mode>('am')
  const [mine, setMine] = useState(own)
  const [text, setText] = useState('')
  const [type, setType] = useState<'kiwi' | 'websdr'>('kiwi')
  const hz = Number(khz.replace(',', '.')) * 1000
  const keep = (list: Receiver[]) => { save(list); setMine(list) }
  const url = clean(text.trim())
  return (
    <>
      <h2>Tune to anything</h2>
      <form className="tune" onSubmit={(e) => { e.preventDefault(); if (reaches(hz)) tune({ id: null, title: 'Your frequency', hz, options: [], mode, receiver: 'twente' }) }}>
        <label className="field"><span>Frequency in kHz</span><input inputMode="decimal" value={khz} onChange={(e) => setKhz(e.target.value)} placeholder="4625" /></label>
        <label className="field"><span>Mode</span><select value={mode} onChange={(e) => setMode(e.target.value as Mode)}><option value="am">AM, broadcasters</option><option value="usb">USB, military, aircraft, ships</option><option value="lsb">LSB, amateurs below 10 MHz</option><option value="cw">CW, Morse</option></select></label>
        <Button type="submit" kind="primary" icon="play" disabled={!reaches(hz)}>Listen live</Button>
      </form>
      {khz && !reaches(hz) && <p className="how">Open receivers here reach from 5 to 30 000 kHz.</p>}
      <Note>These are other people's receivers, shared for free, and often have few places. Listen a while, then leave room for the next.</Note>
      <h2>Your own choice of receiver</h2>
      <p className="how">Find one near what you want to hear in a directory below, and add its address here. It then appears in the receiver's list.</p>
      <form className="tune" onSubmit={(e) => { e.preventDefault(); if (url) { keep([...mine.filter((r) => r.url !== url), { id: `own:${url}`, name: new URL(url).hostname, place: 'added by you', type, url, low: 0, high: 30e6 }]); setText('') } }}>
        <label className="field grow"><span>Address</span><input value={text} onChange={(e) => setText(e.target.value)} placeholder="http://example.org:8073" /></label>
        <label className="field"><span>Type</span><select value={type} onChange={(e) => setType(e.target.value as 'kiwi')}><option value="kiwi">KiwiSDR</option><option value="websdr">WebSDR</option></select></label>
        <Button type="submit" disabled={!url}>Add receiver</Button>
      </form>
      {mine.map((r) => <p key={r.id}>{r.url} <button type="button" className="textual" onClick={() => keep(mine.filter((m) => m.id !== r.id))}>Remove</button></p>)}
      <h2>Directories</h2>
      <div className="shelves links-out">
        {data?.filter((s) => s.data.signal_kind === 'receiver').map((s) => <div key={s.id}><b>{s.title}</b><span>{s.summary}</span><p><Out href={s.data.listen_url ?? s.url!}>Open</Out> <button type="button" className="textual" onClick={() => select(s.id)}>About it</button></p></div>)}
        {[['WebSDR directory', 'Receivers all over the world, listed by the WebSDR project.', 'http://www.websdr.org/'], ['KiwiSDR map', 'Hundreds of small shortwave receivers. Pick one near what you want to hear.', 'http://rx.linkfanel.net/'], ['SatNOGS observations', 'Recordings and waterfalls from satellites, made by volunteer ground stations.', 'https://network.satnogs.org/observations/']].map(([t, d, u]) => <div key={u}><b>{t}</b><span>{d}</span><p><Out href={u}>Open</Out></p></div>)}
      </div>
    </>
  )
}

function BandList() {
  const { data, error } = useGet<Card[]>('bands', { staleTime: Infinity })
  if (error) return <Failed error={error} />
  if (!data) return <Loading />
  return <div className="signals">{data.map((b) => <button key={b.id} type="button" onClick={() => select(b.id)}><span className="freq">{frequency(b.data.low_hz)}<small> – {frequency(b.data.high_hz)}</small></span><span className="grow"><b>{b.title}</b><span>{b.summary}</span></span><span className="swatch" style={{ '--c': SERVICES[b.data.service] } as React.CSSProperties}>{label(b.data.service)}</span></button>)}</div>
}
