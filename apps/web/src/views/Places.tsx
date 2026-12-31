import { useEffect, useMemo, useRef, useState } from 'react'
import { get, patch, post, put, queries, remove, useGet } from '../lib/api'
import { ago, number, when } from '../lib/format'
import { select, set, toast, useStore } from '../lib/store'
import type { Card } from '../lib/types'
import { videoAddress, type Channel } from '../lib/zap'
import { play } from '../ui/Player'
import { Button, Dialog, Empty, Failed, Icon, Loading, Out, Switch } from '../ui/parts'

interface Town { id: string; name: string; also?: string | null; region: string | null; country: string; country_name?: string | null; population?: number | null; lat: number; lon: number; timezone: string | null }
interface Alarm { serious: boolean; crime: boolean; words: string[] }
interface Today { counts: { kind: string; name: string; count: number; usual: number | null; unusual: boolean }[]; serious: { title: string; url: string | null; at: string; sources: number }[] }
interface Watched extends Town { seen: string; keep: boolean; off: string[]; alarm: Alarm; fresh: number; latest: string | null }
interface Reader { id: string; name: string; camera: boolean; trust: Trust | null; homepage: string; terms: string; on: boolean; needs_key: string | null; key_help: string; has_key: boolean; read: string | null; error: string | null; count: number }
interface Camera { id: string; name: string; image?: string; video?: string; page?: string; km: number; source: string; credit: string }
interface Page extends Watched { sources: Reader[]; cameras: Camera[]; near: Record<'station' | 'signal' | 'quake' | 'natural', (Card & { km: number })[]>; channels: { where: string; name: string; text: string }[]; links: { name: string; url: string }[] }
type Trust = 'official' | 'media' | 'talk'
interface Item { id: string; source: string; source_name: string; kind: string; trust: Trust; title: string; text: string; url: string | null; by: string | null; at: string; first_seen: string; crime: number; also: Item[] }
interface Plane { flight: string | null; type: string | null; lat: number; lon: number; track: number | null; height: number | null; ground: boolean; speed: number | null; military: boolean; emergency: boolean; km: number }
interface Ship { id: number; name: string | null; type: string; lat: number; lon: number; course: number | null; knots: number | null; to: string | null; at: string | null; km: number }
interface Train { number: string; kind: string | null; to: string | null; lat: number; lon: number; course: number | null; speed: number | null; at: string; km: number }
interface Sky { trains?: Train[] | null; at: string; planes: Plane[] | null; ships: Ship[] | null; weather: { temperature: number; code: number; wind: number; gusts: number; day: boolean; timezone: string } | null }

const refresh = () => void queries.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith('places') || String(q.queryKey[0]).startsWith('live') })
const open = (id: string | null) => set({ view: 'places', place: id, selected: null })
const fail = (e: Error) => toast(e.message)

export function Places() {
  const place = useStore((s) => s.place)
  return place ? <PlacePage key={place} id={place} /> : <Overview />
}

function Overview() {
  const { data, error } = useGet<Watched[]>('places', { staleTime: 0 })
  return (
    <div className="page places">
      <div className={`hero ${data?.length ? 'has' : ''}`}>
        <h1>Monitor this place</h1>
        <p>Name a town. Police reports, local news, forums, posts, cameras, radio and aircraft around it end up in one place, and keep coming.</p>
        <Search />
      </div>
      {error && <Failed error={error} />}
      {!!data?.length && <ul className="towns">{data.map((p) => (
        <li key={p.id}><button type="button" onClick={() => open(p.id)}>
          <span className="town-top"><b>{p.name}</b>{p.fresh > 0 && <em>{p.fresh > 99 ? '99+' : p.fresh} new</em>}</span>
          <small>{[p.region, p.country].filter(Boolean).join(', ')} · <LocalTime zone={p.timezone} /></small>
          <span className="town-latest">{p.latest ?? 'Reading the first reports…'}</span>
        </button></li>
      ))}</ul>}
    </div>
  )
}

function Search() {
  const [words, setWords] = useState('')
  const [found, setFound] = useState<Town[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  useEffect(() => {
    setProblem('')
    if (words.trim().length < 2) return setFound(null)
    const stop = new AbortController()
    const t = setTimeout(() => {
      setBusy(true)
      get<Town[]>(`places/search?q=${encodeURIComponent(words.trim())}`, stop.signal).then(setFound, (e: Error) => e.name !== 'AbortError' && setProblem(e.message)).finally(() => setBusy(false))
    }, 350)
    return () => { clearTimeout(t); stop.abort() }
  }, [words])
  const watch = (t: Town) => void post<Watched>('places', { id: t.id }).then((p) => { refresh(); open(p.id) }, fail)
  return (
    <form className="town-search" role="search" onSubmit={(e) => { e.preventDefault(); if (found?.[0]) watch(found[0]) }}>
      <Icon name="search" size={20} /><input autoFocus value={words} onChange={(e) => setWords(e.target.value)} placeholder="Stockholm, London, Tokyo…" aria-label="Town or city" autoComplete="off" />
      {busy && <span className="spin" role="status" aria-label="Searching" />}
      {(found || problem) && <ul>{problem ? <li className="none">{problem}</li> : found!.length ? found!.map((t) => <li key={t.id}><button type="button" onClick={() => watch(t)}><b>{t.name}</b><span className="grow">{[t.region, t.country_name].filter(Boolean).join(', ')}</span>{t.population && <small>{number(t.population)} people</small>}</button></li>) : <li className="none">No town by that name. Streets and people can't be watched.</li>}</ul>}
    </form>
  )
}

function LocalTime({ zone }: { zone: string | null }) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 10_000); return () => clearInterval(t) }, [])
  return zone ? <time>{now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: zone })} there</time> : null
}

const SKY: [number, string][] = [[0, 'Clear'], [2, 'Some clouds'], [3, 'Overcast'], [48, 'Fog'], [57, 'Drizzle'], [67, 'Rain'], [77, 'Snow'], [82, 'Showers'], [86, 'Snow showers'], [99, 'Thunder']]

function PlacePage({ id }: { id: string }) {
  const { data: p, error } = useGet<Page>(`places/${id}`, { staleTime: 0 })
  const { data: sky } = useSky(id)
  const [setup, setSetup] = useState(false)
  // What was new when the page was opened stays marked until it is left.
  const [since, setSince] = useState<string | null>(null)
  useEffect(() => {
    if (!p || since) return
    setSince(p.seen)
    void patch(`places/${id}`, { seen: true }).then(() => queries.invalidateQueries({ queryKey: ['places'] }))
  }, [p, since, id])
  if (error && !p) return <div className="page"><Failed error={error} /><Button onClick={() => open(null)}>All places</Button></div>
  if (!p) return <div className="page"><Loading rows={8} /></div>
  const w = sky?.weather
  const asked = p.sources.filter((s) => s.on && (!s.needs_key || s.has_key))
  const broken = asked.filter((s) => s.error)
  return (
    <div className="town">
      <header className="town-head">
        <Button kind="ghost" icon="back" aria-label="All places" onClick={() => open(null)} />
        <div className="grow"><h1>{p.name}</h1><p>{[p.region !== p.name ? p.region : null, p.country_name].filter(Boolean).join(', ')} · <LocalTime zone={p.timezone} />{w && <> · {Math.round(w.temperature)}° {SKY.find(([c]) => w.code <= c)?.[1].toLowerCase()}, wind {Math.round(w.wind)} m/s</>}</p></div>
        <Button icon="target" onClick={() => set({ view: 'world', place: null, focus: { lat: p.lat, lon: p.lon } })}>On the globe</Button>
        <Button icon="settings" onClick={() => setSetup(true)}>{broken.length ? `Sources, ${broken.length} silent` : `${asked.length} sources`}</Button>
      </header>
      <div className="town-body">
        <Feed p={p} since={since} />
        <div className="town-side">
          <CameraWall p={p} setup={() => setSetup(true)} />
          <Radar p={p} sky={sky} />
          <Sea p={p} sky={sky} />
          <Rails p={p} sky={sky} />
          <Listen p={p} />
          <section className="tile"><h2>Look further</h2><div className="outs">{p.links.map((l) => <a key={l.url} className="button" href={l.url} target="_blank" rel="noopener noreferrer">{l.name}<Icon name="link" size={12} /></a>)}</div><p className="how">These open in your browser. Reddit and X don't let programs read them without a key of your own.</p></section>
        </div>
      </div>
      {setup && <Setup p={p} onClose={() => setSetup(false)} />}
    </div>
  )
}

const GROUPS = [['', 'Happening'], ['crime', 'Crime'], ['official', 'Official'], ['media', 'News'], ['talk', 'Talk']] as const
const TRUST: Record<Trust, string> = { official: 'Official', media: 'News', talk: 'Unconfirmed' }

/** The day so far, and whether it is an ordinary one. */
function Now({ p }: { p: Page }) {
  const { data } = useGet<Today>(`places/${p.id}/today`, { staleTime: 0 })
  if (!data?.counts.length) return null
  const odd = data.counts.filter((c) => c.unusual)
  return (
    <section className={`today ${odd.length ? 'odd' : ''}`} aria-label="The last 24 hours">
      <h3>The last 24 hours{odd.length > 0 && <em>More {odd.map((c) => c.name).join(' and ')} than usual</em>}</h3>
      <ul>{data.counts.map((c) => <li key={c.kind} className={c.unusual ? 'odd' : ''}><b>{number(c.count)}</b><span>{c.name}</span>{c.usual !== null && <small>usually {c.usual < 1 ? 'less than 1' : number(Math.round(c.usual))}</small>}</li>)}</ul>
      {!!data.serious.length && <ol>{data.serious.map((s) => <li key={s.title}>{s.url ? <a href={s.url} target="_blank" rel="noopener noreferrer">{s.title}</a> : s.title}{s.sources > 1 && <small>{s.sources} sources</small>}</li>)}</ol>}
    </section>
  )
}

function Also({ i, zone }: { i: Item; zone: string | null }) {
  const sure = i.trust !== 'talk'
  const talk = i.also.filter((a) => a.trust === 'talk').length
  const more = i.also.length - talk
  return (
    <details className="also"><summary>{[more && `${more} more ${more === 1 ? 'report' : 'reports'}`, talk && `${talk} unconfirmed ${talk === 1 ? 'post' : 'posts'}`].filter(Boolean).join(' and ')}, probably about this</summary>
      {!sure && <p className="hint">No official source or paper among these.</p>}
      <ul>{i.also.map((a) => <li key={a.source + a.id}><time>{new Date(a.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: zone ?? undefined })}</time><span className="grow">{a.url ? <a href={a.url} target="_blank" rel="noopener noreferrer">{a.title}</a> : a.title}<small>{a.source_name}{a.by && ` · ${a.by}`}</small></span><span className={`trust ${a.trust}`}>{TRUST[a.trust]}</span></li>)}</ul>
    </details>
  )
}

function Alarms({ p, change }: { p: Page; change: (body: object) => void }) {
  const a = p.alarm
  const input = useRef<HTMLInputElement>(null)
  const save = (more: Partial<Alarm>) => change({ alarm: { ...a, ...more } })
  return (
    <section className="alarms"><h3>Alarms on the desktop</h3>
      <Switch label="Serious events" on={a.serious} onChange={(serious) => save({ serious })}><span className="grow"><b>Serious events</b><small>Shootings, murders, explosions, terror and public warnings, from the police, authorities or papers.</small></span></Switch>
      <Switch label="Every police report and crime story" on={a.crime} onChange={(crime) => save({ crime })}><span className="grow"><b>Every police report and crime story</b><small>Can be many in a big city.</small></span></Switch>
      <form className="key-row" onSubmit={(e) => { e.preventDefault(); const w = input.current!.value.trim(); if (w.length < 3) return toast('Three letters or more'); if (!a.words.includes(w)) save({ words: [...a.words, w].slice(-12) }); input.current!.value = '' }}><input ref={input} maxLength={40} placeholder="A word of your own, like a street or a district" aria-label="Word to be told about" /><Button type="submit">Add</Button></form>
      {!!a.words.length && <p className="alarm-words">{a.words.map((w) => <button key={w} type="button" className="chip" aria-label={`Remove ${w}`} onClick={() => save({ words: a.words.filter((x) => x !== w) })}>{w}<Icon name="close" size={11} /></button>)}</p>}
      <p className="hint">Your own words also match forums and posts, which are marked as unconfirmed. <button type="button" className="textual" onClick={() => void post(`places/${p.id}/alarm`).then(() => toast('Sent. Look at the corner of your screen.'), fail)}>Show me a test</button></p>
    </section>
  )
}

function Feed({ p, since }: { p: Page; since: string | null }) {
  const [group, setGroup] = useState<(typeof GROUPS)[number][0]>('')
  const [more, setMore] = useState<Item[]>([])
  const { data, error } = useGet<Item[]>(`places/${p.id}/feed?group=${group}`, { staleTime: 0 })
  useEffect(() => setMore([]), [group])
  const items = useMemo(() => { const seen = new Set<string>(); return [...(data ?? []), ...more].filter((i) => { const says = i.trust === 'talk' ? i.title.toLowerCase().slice(0, 90) : i.source + i.id; return !seen.has(says) && seen.add(says) }) }, [data, more])
  const waiting = p.sources.some((s) => s.on && !s.camera && !s.needs_key && !s.read && !s.error)
  const older = () => void get<Item[]>(`places/${p.id}/feed?group=${group}&before=${encodeURIComponent(items.at(-1)!.at)}`).then((m) => (m.length ? setMore((o) => [...o, ...m]) : toast('That is all there is')), fail)
  let day = ''
  return (
    <section className="town-feed" aria-label={`Feed for ${p.name}`}>
      <div className="feed-tabs" role="group" aria-label="What to show">{GROUPS.map(([g, name]) => <button key={g} type="button" aria-pressed={g === group} onClick={() => setGroup(g)}>{name}</button>)}</div>
      {!group && <Now p={p} />}
      {group === 'talk' && <p className="hint">What people write. Nobody has checked it, and it may be wrong about who did what.</p>}
      {error && <Failed error={error} />}
      {!data && !error && <Loading rows={8} />}
      {data && !items.length && <Empty title={waiting ? 'Reading the first reports…' : 'Nothing here'}>{waiting ? 'This takes about half a minute.' : 'The sources have said nothing of this kind lately.'}</Empty>}
      <ol>{items.map((i) => {
        const its = new Date(i.at).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: p.timezone ?? undefined })
        const head = its !== day ? (day = its) : null
        return (
          <li key={i.source + i.id}>
            {head && <h3>{head}</h3>}
            <article className={`report-item ${i.trust} ${since && i.first_seen > since ? 'fresh' : ''}`}>
              <time title={when(i.at)}>{new Date(i.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: p.timezone ?? undefined })}</time>
              <div><p className="report-by"><b>{i.source_name}</b>{i.by && ` · ${i.by}`}<span className={`trust ${i.trust}`}>{TRUST[i.trust]}</span></p>
                <h4>{i.url ? <a href={i.url} target="_blank" rel="noopener noreferrer">{i.title}</a> : i.title}</h4>{i.text && i.text !== i.title && <p className="report-text">{i.text}</p>}{!!i.also?.length && <Also i={i} zone={p.timezone} />}</div>
            </article>
          </li>
        )
      })}</ol>
      {items.reduce((n, i) => n + 1 + (i.also?.length ?? 0), 0) >= 55 && <div className="end"><Button onClick={older}>Older</Button></div>}
    </section>
  )
}

/** A camera in use by its owner sends a sign on a flat ground instead of a picture. */
function isSign(img: HTMLImageElement) {
  const c = document.createElement('canvas')
  c.width = c.height = 16
  const g = c.getContext('2d', { willReadFrequently: true })!
  g.drawImage(img, 0, 0, 16, 16)
  const d = g.getImageData(0, 0, 16, 3).data
  // An even middle grey. A night sky is even as well, but never this light.
  let grey = 0
  for (let i = 0; i < d.length; i += 4) if ([d[i], d[i + 1], d[i + 2]].every((v) => Math.abs(v - 128) < 5)) grey++
  return grey > 34
}

function CameraWall({ p, setup }: { p: Page; setup: () => void }) {
  const [turn, setTurn] = useState(() => Date.now())
  const [big, setBig] = useState<string | null>(null)
  const [all, setAll] = useState(false)
  const [gone, setGone] = useState<string[]>([])
  const [video, setVideo] = useState<Channel | null>(null)
  const [wide, setWide] = useState(false)
  const { data: zap } = useGet<Channel[]>('zap', { staleTime: Infinity })
  useEffect(() => { const t = setInterval(() => document.hidden || setTurn(Date.now()), 30_000); return () => clearInterval(t) }, [])
  const pictures = p.cameras.filter((c) => c.image && !gone.includes(c.id))
  const pages = p.cameras.filter((c) => !c.image)
  const live = (zap ?? []).filter((c) => c.kind === 'video' && [p.name, p.also].some((n) => n && `${c.title} ${c.place}`.includes(n)))
  const chosen = pictures.find((c) => c.id === big) ?? pictures[0]
  const locked = p.sources.filter((s) => s.camera && s.needs_key && !s.has_key)
  const lost = (id: string) => setGone((g) => (g.includes(id) ? g : [...g, id]))
  const step = (by: number) => setBig(pictures[(pictures.indexOf(chosen) + by + pictures.length) % pictures.length].id)
  const src = (c: Camera) => `/api/places/${p.id}/camera/${c.id}?t=${turn}`
  return (
    <section className="tile cams"><h2>Cameras{pictures.length > 0 && <small>{pictures.length} with a live picture</small>}</h2>
      {live.map((c) => video?.id === c.id
        ? <iframe key={c.id} className="cam-video" src={videoAddress(c)} title={c.title} allow="autoplay; encrypted-media; picture-in-picture; fullscreen" sandbox="allow-scripts allow-same-origin allow-popups allow-presentation" referrerPolicy="strict-origin-when-cross-origin" />
        : <Button key={c.id} icon="play" onClick={() => setVideo(c)}>{c.title}, live video</Button>)}
      {chosen && <figure className="cam-big">{big && chosen.video ? <video key={chosen.id} src={chosen.video} autoPlay muted loop playsInline controls /> : <img key={chosen.id} src={src(chosen)} alt={`Camera: ${chosen.name}`} onLoad={(e) => isSign(e.currentTarget) && lost(chosen.id)} onError={() => lost(chosen.id)} />}<Button className="larger" icon="plus" onClick={() => setWide(true)}>Larger</Button><figcaption><b>{chosen.name}</b><span>{chosen.km} km from the centre · {chosen.credit}</span></figcaption></figure>}
      {wide && chosen && <Dialog title={chosen.name} onClose={() => setWide(false)} className="theatre"><div onKeyDown={(e) => { if (e.key === 'ArrowRight') step(1); else if (e.key === 'ArrowLeft') step(-1); else return; e.preventDefault() }}>
        <div className="theatre-view">{chosen.video ? <video key={chosen.id} src={chosen.video} autoPlay muted loop playsInline controls /> : <img src={src(chosen)} alt={`Camera: ${chosen.name}`} />}</div>
        <div className="theatre-row"><span className="grow"><b>{chosen.name}</b><small>{chosen.km} km from the centre · {chosen.credit} · {chosen.video ? 'short clip, renewed every few minutes' : 'a new picture every half minute, when the camera has one'}</small></span><Button icon="back" onClick={() => step(-1)}>Previous</Button><Button kind="primary" data-first onClick={() => step(1)}>Next camera</Button><Button icon="close" aria-label="Close" onClick={() => setWide(false)} /></div>
      </div></Dialog>}
      {pictures.length > 1 && <div className="cam-grid">{pictures.slice(0, all ? 60 : 8).map((c) => <button key={c.id} type="button" title={c.name} aria-label={`Show ${c.name}`} aria-pressed={c.id === chosen?.id} onClick={() => setBig(c.id)}><img loading="lazy" src={src(c)} alt="" onLoad={(e) => isSign(e.currentTarget) && lost(c.id)} onError={() => lost(c.id)} /></button>)}</div>}
      {pictures.length > 8 && <button type="button" className="textual" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${pictures.length}`}</button>}
      {!!pages.length && <p className="cam-pages">On their own pages: {pages.map((c) => <Out key={c.id} href={c.page!}>{c.name}</Out>)}</p>}
      {!!locked.length && <div className="unlock"><Icon name="plus" /><p>{pictures.length ? 'More cameras' : 'Cameras here'} need a free key: {locked.map((l) => l.name).join(' and ')}.</p><Button onClick={setup}>Add key</Button></div>}
    </section>
  )
}

/** Asked again while the page is in front, and not otherwise. */
function useSky(id: string) {
  const [data, setData] = useState<Sky | null>(null)
  useEffect(() => {
    let gone = false
    const read = () => { if (!document.hidden) get<Sky>(`places/${id}/sky`).then((s) => gone || setData(s), () => {}) }
    read()
    const t = setInterval(read, 15_000)
    return () => { gone = true; clearInterval(t) }
  }, [id])
  return { data }
}

const RANGE = 55
function Radar({ p, sky }: { p: Page; sky: Sky | null }) {
  const planes = (sky?.planes ?? []).filter((a) => !a.ground && a.km <= RANGE).sort((a, b) => Number(b.emergency) - Number(a.emergency) || Number(b.military) - Number(a.military) || a.km - b.km)
  const at = (a: Plane) => [((a.lon - p.lon) * 111.3 * Math.cos((p.lat * Math.PI) / 180) * 100) / RANGE, (-(a.lat - p.lat) * 111.3 * 100) / RANGE]
  return (
    <section className="tile"><h2>In the air now<small>{sky ? (sky.planes ? `${planes.length} aircraft within ${RANGE} km` : 'No answer right now') : 'Looking…'}</small></h2>
      <div className="radar-row">
        <div className="radar"><i className="sweep" /><svg viewBox="-104 -104 208 208" role="img" aria-label={`${planes.length} aircraft around ${p.name}. The nearest are in the list.`}>
          {[33, 66, 100].map((r) => <circle key={r} r={r} />)}<path d="M-100 0H100M0-100V100" /><text x="3" y="-91">N</text><text x="3" y="97">{RANGE} km</text>
          {planes.map((a, i) => { const [x, y] = at(a); return <g key={a.flight ?? i} transform={`translate(${x} ${y})`} className={a.emergency ? 'emergency' : a.military ? 'military' : ''}><path className="plane" transform={`rotate(${a.track ?? 0})`} d="M0-5L3.500 4 0 2-3.500 4z" />{i < 7 && a.flight && <text x="6" y="2.500">{a.flight}</text>}</g> })}
        </svg></div>
        <ul className="planes">{planes.slice(0, 7).map((a, i) => <li key={a.flight ?? i}><b>{a.flight ?? 'No call sign'}</b><span>{[a.type, a.height !== null ? `${number(Math.round(a.height / 10) * 10)} m` : null, a.speed !== null ? `${a.speed} km/h` : null].filter(Boolean).join(' · ')}</span>{(a.military || a.emergency) && <em>{a.emergency ? 'emergency code' : 'military'}</em>}</li>)}{sky?.planes && !planes.length && <li>Empty sky.</li>}</ul>
      </div>
      <p className="how">What aircraft send out themselves, from <Out href="https://adsb.lol/">adsb.lol</Out> (ODbL). Some are missing. Weather: <Out href="https://open-meteo.com/">Open-Meteo</Out> (CC BY 4.0).</p>
    </section>
  )
}

const SEA = 40
function Sea({ p, sky }: { p: Page; sky: Sky | null }) {
  const ships = sky?.ships
  if (!sky || ships?.length === 0) return null // inland, there is nothing to say
  const under = (s: Ship) => (s.knots ?? 0) >= 0.7
  const moving = (ships ?? []).filter(under)
  const listed = [...moving, ...(ships ?? []).filter((s) => !under(s))].slice(0, 7)
  const at = (s: Ship) => `translate(${((s.lon - p.lon) * 111.3 * Math.cos((p.lat * Math.PI) / 180) * 100) / SEA} ${(-(s.lat - p.lat) * 111.3 * 100) / SEA})`
  const look = (s: Ship) => (s.type === 'Military' ? 'military' : s.type === 'Search and rescue' || s.type === 'Law enforcement' ? 'rescue' : '')
  return (
    <section className="tile"><h2>On the water now<small>{ships ? `${ships.length} ships within ${SEA} km, ${moving.length} moving` : 'No answer right now'}</small></h2>
      {ships && <div className="radar-row">
        <div className="radar sea"><svg viewBox="-104 -104 208 208" role="img" aria-label={`${ships.length} ships around ${p.name}. The nearest that move are in the list.`}>
          {[33, 66, 100].map((r) => <circle key={r} r={r} />)}<path d="M-100 0H100M0-100V100" /><text x="3" y="-91">N</text><text x="3" y="97">{SEA} km</text>
          {[...ships].reverse().map((s) => <g key={s.id} transform={at(s)} className={look(s)}>{under(s) && s.course !== null ? <path className="ship" transform={`rotate(${s.course})`} d="M0-5.500L2.600-1.500V4.500H-2.600V-1.500z" /> : <circle className="moored" r="1.300" />}</g>)}
        </svg></div>
        <ul className="planes ships">{listed.map((s) => <li key={s.id}><b>{s.name ?? 'No name'}</b><span>{[s.type, under(s) ? `${number(Math.round(s.knots!))} knots` : 'still', s.to && `to ${s.to}`].filter(Boolean).join(' · ')}</span></li>)}</ul>
      </div>}
      <p className="how">What ships send out themselves; the destination is typed in by the crew. Private boats are left out. From <Out href="https://openwaters.io/ais/">Open Waters AIS</Out> and <Out href="https://www.aishub.net/">AISHub</Out>, around Finland <Out href="https://www.digitraffic.fi/">Fintraffic / digitraffic.fi</Out> (CC BY 4.0). Not for navigation.</p>
    </section>
  )
}

const RAIL = 50
function Rails({ p, sky }: { p: Page; sky: Sky | null }) {
  const trains = sky?.trains
  if (!sky || trains === undefined) return null // another country, or no key
  const at = (t: Train) => `translate(${((t.lon - p.lon) * 111.3 * Math.cos((p.lat * Math.PI) / 180) * 100) / RAIL} ${(-(t.lat - p.lat) * 111.3 * 100) / RAIL})`
  return (
    <section className="tile"><h2>On the rails now<small>{trains ? `${trains.length} ${trains.length === 1 ? 'train' : 'trains'} within ${RAIL} km` : 'No answer right now'}</small></h2>
      {!!trains?.length && <div className="radar-row">
        <div className="radar rails"><svg viewBox="-104 -104 208 208" role="img" aria-label={`${trains.length} trains around ${p.name}. The nearest are in the list.`}>
          {[33, 66, 100].map((r) => <circle key={r} r={r} />)}<path d="M-100 0H100M0-100V100" /><text x="3" y="-91">N</text><text x="3" y="97">{RAIL} km</text>
          {trains.map((t, i) => <g key={t.number} transform={at(t)}><path className="train" transform={`rotate(${t.course ?? 0})`} d="M-1.800-3.500L0-5.500 1.800-3.500V4.500H-1.800z" />{i < 7 && t.km > 6 && <text x="5" y="2.500">{t.number}</text>}</g>)}
        </svg></div>
        <ul className="planes ships">{trains.slice(0, 7).map((t) => <li key={t.number}><b>{t.to ? `To ${t.to}` : `Train ${t.number}`}</b><span>{[t.kind, t.to ? t.number : 'not in the public timetable', t.speed !== null && `${t.speed} km/h`].filter(Boolean).join(' · ')}</span></li>)}</ul>
      </div>}
      <p className="how">Positions trains sent in the last ten minutes, from <Out href="https://data.trafikverket.se/">Trafikverket</Out>. Trams, the metro and some local trains are not among them.</p>
    </section>
  )
}

function Listen({ p }: { p: Page }) {
  const playing = useStore((s) => s.playing?.id)
  const ground = [...p.near.quake, ...p.near.natural, ...p.near.signal]
  return (
    <section className="tile"><h2>On the air</h2>
      {!!p.near.station.length && <><h3>Radio from here</h3><ul className="local-radio">{p.near.station.slice(0, 8).map((s) => <li key={s.id}><Button icon={playing === s.id ? 'stop' : 'play'} aria-label={`${playing === s.id ? 'Stop' : 'Listen to'} ${s.title}`} onClick={() => (playing === s.id ? set({ playing: null }) : play({ id: s.id, title: s.title, stream: s.data.stream, place: p.name }))} /><button type="button" className="grow" onClick={() => select(s.id)}>{s.title}</button></li>)}</ul></>}
      {!!ground.length && <><h3>Around here</h3><ul className="around">{ground.map((g) => <li key={g.id}><button type="button" onClick={() => select(g.id)}>{g.title}</button><small>{g.km} km away{g.event_time ? `, ${ago(g.event_time)}` : ''}</small></li>)}</ul></>}
      <h3>Open channels</h3>
      <ul className="channels">{p.channels.map((c) => <li key={c.where}><code>{c.where}</code><span><b>{c.name}</b> {c.text}</span></li>)}</ul>
      <p className="how">To hear these you need a receiver of your own near {p.name}; the shared ones under Scan reach up to 30 MHz. What you may listen to depends on the country.</p>
      <Button icon="scan" onClick={() => set({ view: 'scan', place: null })}>Scan shortwave</Button>
    </section>
  )
}

function Setup({ p, onClose }: { p: Page; onClose: () => void }) {
  const change = (body: object) => void patch(`places/${p.id}`, body).then(refresh, fail)
  const [sure, setSure] = useState(false)
  return (
    <Dialog title={`Watching ${p.name}`} onClose={onClose} className="wide">
      <h2>Watching {p.name}</h2>
      <Switch label="Keep collecting when the window is closed" on={p.keep} onChange={(keep) => change({ keep })}><span className="grow"><b>Keep collecting when the window is closed</b><small>As long as the computer is on and KRP.MK has been opened since it started.</small></span></Switch>
      <Alarms p={p} change={change} />
      <h3>Sources</h3>
      <ul className="readers">{p.sources.map((s) => (
        <li key={s.id}>
          <Switch label={s.name} on={s.on} onChange={(on) => change({ off: on ? p.off.filter((o) => o !== s.id) : [...p.off, s.id] })}><span className="grow"><b>{s.name}</b><small>{!s.on ? 'Off' : s.needs_key && !s.has_key ? 'Needs a key of your own' : s.error ? `${s.error}${s.read ? `. Last read ${ago(s.read)}` : ''}` : s.read ? `${s.count} ${s.camera ? 'cameras' : 'kept'}, read ${ago(s.read)}` : 'Waiting for its turn'}</small></span></Switch>
          {s.on && s.needs_key && <KeyForm s={s} />}
        </li>
      ))}</ul>
      <p className="hint">Keys are kept in a file only you can read, and are only ever sent to their own source. Posts and forum titles are thrown away after 14 days, the rest after 90.</p>
      <div className="actions end">
        {sure ? <><span>Throw away everything collected about {p.name}?</span><Button kind="danger" onClick={() => void remove(`places/${p.id}`).then(() => { onClose(); open(null); refresh() }, fail)}>Stop watching</Button><Button onClick={() => setSure(false)}>Keep it</Button></> : <><Button icon="trash" onClick={() => setSure(true)}>Stop watching</Button><Button kind="primary" onClick={onClose}>Done</Button></>}
      </div>
    </Dialog>
  )
}

export function KeyForm({ s }: { s: Pick<Reader, 'id' | 'name' | 'needs_key' | 'key_help' | 'homepage' | 'has_key'> }) {
  const input = useRef<HTMLInputElement>(null)
  const save = (value: string | null) => void put(`places/key/${s.id}`, { value }).then(() => { if (input.current) input.current.value = ''; toast(value ? 'Key saved. Reading now.' : 'Key removed'); refresh() }, fail)
  return s.has_key ? <p className="key-row"><Icon name="check" />Key saved <button type="button" className="textual" onClick={() => save(null)}>Remove it</button></p> : (
    <form className="key-row" onSubmit={(e) => { e.preventDefault(); const v = input.current!.value.trim(); if (v) save(v) }}><input ref={input} type="password" autoComplete="off" placeholder={s.needs_key!} aria-label={`${s.name}: ${s.needs_key}`} /><Button type="submit">Save</Button><small>{s.key_help} <Out href={s.homepage}>Open</Out></small></form>
  )
}
