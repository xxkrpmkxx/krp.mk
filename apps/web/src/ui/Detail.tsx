// The panel about one thing: what it is, why it is interesting, how we know, and where to go next.
import { useEffect, useMemo, useState } from 'react'
import { CATEGORY } from '../globe/palette'
import { entityPath, post, put, queries, remove, useGet } from '../lib/api'
import { clock, useSecond } from '../lib/clock'
import { ago, coordinates, flag, frequency, label, number, span, wavelength, when } from '../lib/format'
import { terms } from '../lib/glossary'
import { compass, passes, place, record, type ElementRow } from '../lib/orbit'
import { getState, select, set, toast, useStore, visited } from '../lib/store'
import type { Card, CollectionInfo, Data, Detail as DetailType, Group } from '../lib/types'
import { globe } from '../globe/instance'
import { tuning } from '../lib/receivers'
import { tune } from './Receiver'
import { play } from './Player'
import { Button, Empty, Facts, Failed, Icon, Kind, Loading, Note, Out, Row, StatusTag } from './parts'
import { KpChart } from './charts'

export function Detail({ id }: { id: string }) {
  const trail = useStore((s) => s.trail)
  return (
    <div className="detail">
      <header className="detail-bar">
        {trail.length > 1 ? (
          <nav className="trail" aria-label="Your trail">
            {trail.map((c, i) => <button key={c.id} type="button" aria-current={i === trail.length - 1 ? 'page' : undefined} onClick={() => select(c.id, { follow: true })} title={c.title}>{c.title}</button>)}
          </nav>
        ) : <span className="overline grow">Details</span>}
        <Button icon="close" kind="ghost" aria-label="Close details" onClick={() => select(null)} />
      </header>
      <div className="detail-scroll" key={id}>{id.startsWith('country:') ? <CountryDetail iso={id.slice(8)} /> : <EntityDetail id={id} />}</div>
    </div>
  )
}

function EntityDetail({ id }: { id: string }) {
  const { data: e, error, refetch } = useGet<DetailType>(entityPath(id), { every: id.startsWith('live:') ? 60_000 : undefined })
  const { data: groups } = useGet<Group[]>(`related/${entityPath(id).slice(7)}`, { staleTime: 600_000 })
  useEffect(() => {
    if (e) visited({ id: e.id, title: e.title, kind: e.kind })
  }, [e])
  if (error) return <Failed error={error} retry={() => void refetch()} />
  if (!e) return <Loading rows={7} />
  const live = e.kind === 'signal' ? tuning(e) : null
  const words = terms(`${e.title} ${e.summary} ${JSON.stringify(e.data).slice(0, 4000)}`)
  return (
    <article>
      <div className="tags"><Kind kind={e.kind} /><StatusTag status={e.status} />{e.classification === 'private' && <span className="status private">private</span>}{e.confidence === 'unverified' && <span className="status warn">unverified</span>}</div>
      <h2>{e.title}</h2>
      <p className="lede" lang={e.data.language?.length === 2 ? e.data.language : undefined}>{e.summary}</p>
      <div className="why"><span className="overline">Why it's interesting</span><p>{e.why}</p></div>
      <div className="actions">
        {e.kind === 'station' && <Button icon="play" kind="primary" onClick={() => play({ id: e.id, title: e.title, stream: e.data.stream, place: e.data.place })}>Listen</Button>}
        {live && <Button icon="play" kind="primary" onClick={() => tune(live)}>Listen live</Button>}
        {(e.lat !== null || (e.kind === 'satellite' && e.data.has_elements)) && <Button icon="target" onClick={() => show(e)}>Show on globe</Button>}
        {!id.startsWith('live:') && <Save e={e} />}
        {e.url && <a className="button" href={e.url} target="_blank" rel="noopener noreferrer"><Icon name="link" /><span>Original</span></a>}
      </div>
      <Body e={e} />
      {!!groups?.length && (
        <section>
          <h3>Follow the thread</h3>
          {groups.map((g) => <div key={g.reason} className="thread"><p className="overline">{g.reason}</p>{g.items.map((i) => <Row key={i.id} item={i} follow />)}</div>)}
        </section>
      )}
      {!!words.length && <section><h3>Words used here</h3>{words.map(([key, g]) => <details key={key} className="term"><summary>{g.word}</summary><p>{g.text}</p></details>)}</section>}
      <section className="provenance">
        <h3>How we know</h3>
        <p>{e.how}</p>
        <Facts rows={[
          ['Happened', e.event_time && e.kind !== 'satellite' ? when(e.event_time) : null], ['Published', e.published ? when(e.published) : null],
          ['First read here', when(e.fetched)], ['Last changed here', e.updated !== e.fetched ? when(e.updated) : null],
          ['Place', e.lat !== null && e.lon !== null ? `${coordinates(e.lat, e.lon)} · ${e.precision === 'country' ? 'country only' : e.precision ?? 'precision unknown'}` : null],
          ['Record', <code key="c">{e.id.length > 60 ? `${e.id.slice(0, 58)}…` : e.id}</code>],
        ]} />
        {e.provenance.map((p) => <p key={p.id} className="credit"><strong>{p.attribution}</strong><br />{p.license}{p.terms_url && <> · <Out href={p.terms_url}>terms</Out></>}</p>)}
        {!!e.revisions.length && <details className="term"><summary>Changed {e.revisions.length} time{e.revisions.length > 1 ? 's' : ''} since it was first read</summary>{e.revisions.map((r) => <p key={r.at}><strong>Until {when(r.at)}</strong><br />{r.title}<br />{r.summary}</p>)}</details>}
      </section>
    </article>
  )
}

function show(e: { id: string; kind: string; lat: number | null; lon: number | null }) {
  const view = getState().view
  if (e.kind === 'satellite') {
    if (view !== 'space' && view !== 'world') set({ view: 'space' })
    globe()?.flyToSatellite(e.id)
  } else if (e.lat !== null && e.lon !== null) {
    if (view !== 'space' && view !== 'world') set({ view: 'world' })
    globe()?.fly({ lat: e.lat, lon: e.lon, height: 3_500_000 })
  }
}

function Save({ e }: { e: DetailType }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [note, setNote] = useState(e.saved_in[0]?.note ?? '')
  const { data } = useGet<CollectionInfo[]>(open ? 'collections' : null)
  const mine = (data ?? []).filter((c) => !c.curated)
  const refresh = () => void queries.invalidateQueries({ predicate: (q) => /^(collections|entity)/.test(String(q.queryKey[0])) })
  const attempt = async (work: () => Promise<unknown>, done: string) => {
    try {
      await work()
      refresh()
      toast(done)
    } catch (error) {
      toast((error as Error).message)
    }
  }
  const saved = new Set(e.saved_in.map((s) => s.collection))
  return (
    <>
      <Button icon="star" kind={saved.size ? 'on' : ''} aria-expanded={open} onClick={() => setOpen(!open)}>{saved.size ? 'Saved' : 'Save'}</Button>
      {open && (
        <div className="save">
          <label className="field"><span>Note, kept on this computer</span><textarea rows={2} value={note} onChange={(ev) => setNote(ev.target.value)} /></label>
          {mine.map((c) => (
            <div key={c.id} className="save-row"><span className="grow">{c.title}</span>
              {saved.has(c.id) && <Button kind="ghost" onClick={() => attempt(() => remove(`collections/${c.id}/items?entity=${encodeURIComponent(e.id)}`), 'Removed')}>Remove</Button>}
              <Button onClick={() => attempt(() => put(`collections/${c.id}/items`, { entity: e.id, note }), `Saved in ${c.title}`)}>{saved.has(c.id) ? 'Update note' : 'Save here'}</Button>
            </div>
          ))}
          <form className="save-row" onSubmit={(ev) => {
            ev.preventDefault()
            if (name.trim()) void attempt(async () => { const c = await post<{ id: string }>('collections', { title: name }); await put(`collections/${c.id}/items`, { entity: e.id, note }); setName('') }, `Saved in ${name}`)
          }}>
            <input className="grow" value={name} onChange={(ev) => setName(ev.target.value)} placeholder="New collection" aria-label="New collection" maxLength={120} /><Button type="submit" disabled={!name.trim()}>Create</Button>
          </form>
        </div>
      )}
    </>
  )
}

interface Recording { id: number; start: string; station: string; mode: string | null; what: string | null; hz: number | null; audio: string; url: string }

/** Asked for only when wanted: volunteers run the network. */
function Recordings({ norad }: { norad: number }) {
  const [wanted, setWanted] = useState(false)
  const { data, error, refetch } = useGet<Recording[]>(wanted ? `satellites/${norad}/recordings` : null, { staleTime: 3_600_000 })
  return (
    <section><h3>Hear it</h3>
      {!wanted ? <><p className="how">Volunteers with antennas record satellites as they pass. Recorded, not live. Most of it is data that sounds like tones or hiss.</p><Button icon="play" onClick={() => setWanted(true)}>Find recordings</Button></>
        : error ? <Failed error={error} retry={() => void refetch()} /> : !data ? <Loading rows={2} /> : !data.length ? <p>No good recordings lately.</p> : <>
          <div className="stations">{data.map((r) => <div key={r.id} className="station"><Button icon="play" kind="round" aria-label={`Listen to the recording from ${when(r.start)}`} onClick={() => play({ id: `sat:${norad}`, title: r.what || r.mode || 'Satellite recording', stream: r.audio, place: `Recorded ${when(r.start)}` })} /><a href={r.url} target="_blank" rel="noopener noreferrer"><b>{r.what || r.mode || 'Recording'}</b><span>{when(r.start)} · {r.station}{r.hz ? ` · ${frequency(r.hz)}` : ''}</span></a></div>)}</div>
          <p className="how">Recordings: SatNOGS Network, CC BY-SA 4.0.</p></>}
    </section>
  )
}

function Body({ e }: { e: DetailType }) {
  const d = e.data
  switch (e.kind) {
    case 'satellite': return <><Satellite e={e} />{d.norad && d.transmitters?.length > 0 && <Recordings norad={d.norad} />}</>
    case 'quake': return <section><h3>Measurements</h3><Facts rows={[['Magnitude', d.magnitude.toFixed(1)], ['Depth', d.depth_km !== null ? `${d.depth_km.toFixed(0)} km` : null], ['Reviewed', d.review === 'reviewed' ? 'By a seismologist' : 'Not yet, automatic'], ['Felt reports', d.felt], ['Tsunami information', d.tsunami ? 'Yes, see the original' : 'None'], ['Impact estimate', d.alert && label(d.alert)]]} /></section>
    case 'plane': case 'ship': case 'train': case 'jamming': case 'outage': case 'fire': return <section><h3>{e.kind === 'jamming' || e.kind === 'outage' || e.kind === 'fire' ? 'Measured' : 'Right now'}</h3><Facts rows={d.facts} /></section>
    case 'natural': return <section><h3>Event</h3><Facts rows={[['Type', d.category_name], ['First reported', when(d.first_seen)], ['Size', d.magnitude ? `${number(d.magnitude)} ${d.unit}` : null], ['Positions', d.track?.length]]} />{d.links?.map((l: string) => <p key={l}><Out href={l}>{new URL(l).hostname}</Out></p>)}</section>
    case 'cve': return (
      <section><h3>The flaw</h3><Facts rows={[['Vendor', d.vendor], ['Product', d.product], ['Listed by CISA', when(e.published)], ['Used in ransomware', d.ransomware ? 'Known' : 'Not known'], ['Weakness', d.cwes?.join(', ')], ['Deadline for US agencies', d.due]]} />
        <h3>What to do</h3><p>{d.action}</p>
        <p className="links"><Out href={`https://nvd.nist.gov/vuln/detail/${d.cves[0]}`}>NVD</Out>{[...new Set<string>(d.links)].slice(0, 4).map((l) => <Out key={l} href={l}>{new URL(l).hostname}</Out>)}</p></section>
    )
    case 'incident': return <Incident d={d} />
    case 'signal': return (
      <section><h3>On the air</h3>
        <Facts rows={[['Frequency', d.frequencies_hz?.length ? d.frequencies_hz.map(frequency).join(', ') : null], ['Wavelength', d.frequencies_hz?.length ? wavelength(d.frequencies_hz[0]) : null], ['Mode', d.mode], ['Activity', label(d.activity)], ['Site', d.location_name], ['Started', d.started], ['Ended', d.ended]]} />
        {d.facts?.length > 0 && <><h3>Documented</h3><ul>{d.facts.map((f: string) => <li key={f}>{f}</li>)}</ul></>}
        {d.unverified?.length > 0 && <div className="theories"><h3>Unproven</h3><ul>{d.unverified.map((f: string) => <li key={f}>{f}</li>)}</ul></div>}
        {!tuning(e) && d.signal_kind !== 'receiver' && <p className="how">{d.activity === 'historic' ? 'It no longer transmits, so there is nothing live to hear.' : 'No open shortwave receiver reaches this frequency, so it can’t be heard live here.'}</p>}
        {d.norad_id && <Recordings norad={d.norad_id} />}
        {d.listen_url && <p><Out href={d.listen_url}>More about listening</Out></p>}
        <SourceList sources={d.sources} />
      </section>
    )
    case 'band': return <section><h3>In this band</h3><Facts rows={[['From', frequency(d.low_hz)], ['To', frequency(d.high_hz)], ['Wavelength', `${wavelength(d.high_hz)} – ${wavelength(d.low_hz)}`], ['Used for', label(d.service)], ['Applies in', d.region], ['Modes', d.modes?.join(', ')]]} />{d.note && <Note>{d.note}</Note>}<SourceList sources={[d.source]} /></section>
    case 'station': return <section><h3>Station</h3><Facts rows={[['From', d.place], ['Language', label(d.language)], ['Plays', d.tags?.join(', ')], ['Stream', `${d.codec ?? ''}${d.bitrate ? ` ${d.bitrate} kbit/s` : ''}`], ['Last checked', when(d.last_check)]]} /><Note>Listening connects your computer straight to the broadcaster, who then sees your IP address.</Note></section>
    case 'spaceweather': return d.series ? <section><h3>Past week</h3><KpChart series={d.series} /></section> : null
    case 'advisory': return d.cves?.length ? <section><h3>Mentions</h3><p className="chips">{d.cves.map((c: string) => <span key={c} className="chip">{c}</span>)}</p></section> : null
    default: return null
  }
}

const SourceList = ({ sources }: { sources: { title: string; url: string; publisher?: string }[] }) => (
  <><h3>Based on</h3><ul className="sources">{sources.map((s) => <li key={s.url}><Out href={s.url}>{s.title}</Out>{s.publisher && <small>{s.publisher}</small>}</li>)}</ul></>
)

function Incident({ d }: { d: Data }) {
  return (
    <section>
      <h3>What happened</h3>
      <Facts rows={[['Organisation', d.organisation], ['Sector', label(d.sector)], ['Type', d.type === 'outage' ? 'Outage, not an attack' : label(d.type)], ['Date', d.event_date ? d.event_date + (d.event_end && d.event_end !== d.event_date ? ` to ${d.event_end}` : '') : 'Not established'], ['Discovered', d.discovered_date],
        ['Countries', d.countries?.length ? d.countries.map((c: string) => `${flag(c)} ${c}`).join('  ') : 'Worldwide']]} />
      {d.date_note && <Note>{d.date_note}</Note>}
      {d.consequences?.length > 0 && <><h3>Consequences</h3><ul>{d.consequences.map((c: string) => <li key={c}>{c}</li>)}</ul></>}
      {d.technical && <><h3>How it was possible</h3><p>{d.technical}</p></>}
      {d.attack_techniques?.length > 0 && <p className="chips">{d.attack_techniques.map((t: { id: string; name: string }) => <a key={t.id} className="chip" target="_blank" rel="noopener noreferrer" href={`https://attack.mitre.org/techniques/${t.id.replace('.', '/')}/`}>{t.id} {t.name}</a>)}</p>}
      {d.attribution ? <><h3>Who was behind it</h3><Note tone={d.attribution.confidence === 'disputed' ? 'warn' : ''}><strong>{label(d.attribution.confidence)}.</strong> {d.attribution.claim}<br />According to {d.attribution.by}. <Out href={d.attribution.source_url}>Source</Out></Note></> : d.type !== 'outage' && d.type !== 'vulnerability' && <Note>No attribution is recorded here.</Note>}
      {d.mitigations?.length > 0 && <><h3>What helps</h3><ul>{d.mitigations.map((m: string) => <li key={m}>{m}</li>)}</ul></>}
      {d.known_at?.length > 0 && <><h3>What was known, and when</h3><ol className="known">{d.known_at.map((k: { date: string; text: string; source_url: string }) => <li key={k.date + k.text}><time>{k.date}</time><span>{k.text} <Out href={k.source_url}>Source</Out></span></li>)}</ol></>}
      <SourceList sources={d.sources} />
    </section>
  )
}

function Satellite({ e }: { e: DetailType }) {
  const d = e.data
  const observer = useStore((s) => s.observer)
  const { data: rows } = useGet<ElementRow[]>(d.has_elements ? 'satellites/elements' : null, { staleTime: Infinity })
  const row = useMemo(() => rows?.find((r) => r[0] === d.norad) ?? null, [rows, d.norad])
  const next = useMemo(() => (row && observer && d.orbit !== 'GEO' ? passes(record(row), observer.lat, observer.lon, new Date()) : []), [row, observer, d.orbit])
  const age = d.epoch ? (clock.now() - Date.parse(d.epoch)) / 86_400_000 : 0
  return (
    <>
      {row && <Position row={row} />}
      {age > 7 && <Note tone="warn">These elements are {Math.round(age)} days old. The real position may differ by a lot.</Note>}
      <section>
        <h3>Satellite</h3>
        <Facts rows={[['NORAD number', d.norad], ['International designator', d.designator], ['Category', <span key="c" className="swatch" style={{ '--c': CATEGORY[d.category as keyof typeof CATEGORY]?.color } as React.CSSProperties}>{d.category_name}</span>], ['Also called', d.names], ['Operator', d.operator], ['Country', d.countries], ['Launched', d.launched], ['Re-entered', d.decayed],
          ['Orbit', d.orbit && `${d.orbit}, ${number(d.perigee_km)}–${number(d.apogee_km)} km`], ['One turn takes', d.period_min && (d.period_min > 180 ? `${(d.period_min / 60).toFixed(1)} h` : `${d.period_min} min`)], ['Tilt to the equator', d.inclination !== undefined ? `${d.inclination}°` : null], ['Elements from', d.epoch && `${when(d.epoch)} (${ago(d.epoch)})`]]} />
        {d.website && <p><Out href={d.website}>Mission website</Out></p>}
      </section>
      {d.has_elements && (
        <section>
          <h3>Next passes for you</h3>
          {d.orbit === 'GEO' ? <p>It stays in one place in the sky, so it never passes.</p> : !observer ? <><p>Choose where you are watching from. It stays on this computer.</p><Button icon="target" onClick={() => set({ settings: true })}>Set your place</Button></> : next.length ? (
            <table className="passes"><thead><tr><th>Starts</th><th>Lasts</th><th>Highest</th><th>Path</th><th>By eye</th></tr></thead><tbody>
              {next.map((p) => <tr key={p.start}><td>{new Date(p.start).toLocaleString('sv-SE', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</td><td>{span((p.end - p.start) / 1000)}</td><td>{p.elevation.toFixed(0)}°</td><td>{compass(p.from)} → {compass(p.to)}</td><td>{p.visible ? 'Possibly' : 'No'}</td></tr>)}
            </tbody></table>
          ) : <p>None above 10° in the next 48 hours.</p>}
          {next.length > 0 && <p className="hint">Your local time. “Possibly” means it is sunlit while your sky is dark; many satellites are too faint to see.</p>}
        </section>
      )}
      <section>
        <h3>Documented frequencies</h3>
        {d.transmitters.length ? (
          <>
            <p className="hint">From SatNOGS. A listed frequency doesn't mean it's transmitting now.</p>
            <ul className="tx">{(d.transmitters as DetailTx[]).slice(0, 24).map((t, i) => <li key={i} className={t.status === 'active' ? '' : 'faded'}><strong>{frequency(t.low)}</strong><span>{t.description}{t.mode ? ` · ${t.mode}` : ''}{t.baud ? ` · ${t.baud} baud` : ''}</span><small>{t.status}{t.unconfirmed ? ', unconfirmed' : ''}{t.updated ? ` · updated ${t.updated.slice(0, 10)}` : ''}</small></li>)}</ul>
            {d.transmitters.length > 24 && <p className="hint">And {d.transmitters.length - 24} more at SatNOGS.</p>}
          </>
        ) : <p>None in the sources used here.</p>}
        <p className="links"><Out href={`https://network.satnogs.org/observations/?norad=${d.norad}`}>Open observations at SatNOGS</Out></p>
      </section>
    </>
  )
}
type DetailTx = { low: number; description: string; mode: string | null; baud: number | null; status: string; updated: string | null; unconfirmed: boolean }

function Position({ row }: { row: ElementRow }) {
  useSecond()
  const sat = useMemo(() => record(row), [row])
  const p = place(sat, new Date(clock.now()))
  return (
    <section className="position">
      <div className="overline">Calculated position{clock.live ? ' now' : ` at ${new Date(clock.now()).toISOString().slice(0, 16).replace('T', ' ')} UTC`}</div>
      {p ? <div className="readouts"><div><b>{coordinates(p.lat, p.lon)}</b><span>Above</span></div><div><b>{number(Math.round(p.height))} km</b><span>Height</span></div><div><b>{p.speed.toFixed(2)} km/s</b><span>Speed</span></div></div> : <p>The elements give no position for this time.</p>}
    </section>
  )
}

interface Profile { name: string; region: string; population: number; population_year: number; iso: string; counts: Record<string, number>; coverage: string; cert: { name: string; url: string } | null; incident_years: [string, number][]; label: [number, number]; incidents: Card[]; advisories: Card[]; stations: Card[]; signals: Card[]; satellites: Card[]; quakes: Card[]; natural: Card[] }

function CountryDetail({ iso }: { iso: string }) {
  const { data: c, error } = useGet<Profile>(`country/${iso}`)
  useEffect(() => {
    if (c) visited({ id: `country:${iso}`, title: c.name, kind: 'country' })
  }, [c, iso])
  if (error) return <Failed error={error} />
  if (!c) return <Loading rows={7} />
  const lists: [string, Card[], string?][] = [
    ['Cyber incidents', c.incidents], ['Latest official warnings', c.advisories], ['Notable signals', c.signals], ['Radio stations', c.stations, 'The most liked in Radio Browser.'], ['Satellites', c.satellites, 'Those SatNOGS links to this country.'], ['Earthquakes this week', c.quakes], ['Open natural events', c.natural],
  ]
  return (
    <article>
      <div className="tags"><Kind kind="country" /></div>
      <h2>{flag(iso)} {c.name}</h2>
      <p className="lede">{c.region}. About {number(c.population)} people ({c.population_year}).</p>
      <div className="actions"><Button icon="target" onClick={() => show({ id: `country:${iso}`, kind: 'country', lat: c.label[1], lon: c.label[0] })}>Show on globe</Button>
        {!!c.counts.station && <Button icon="radio" onClick={() => { sessionStorage.setItem('stations.country', iso); set({ view: 'radio' }) }}>All {c.counts.station} stations</Button>}</div>
      <Note>{c.coverage}</Note>
      {c.incident_years.length > 1 && <Facts rows={c.incident_years.map(([y, n]) => [y, `${n} incident${n > 1 ? 's' : ''}`])} />}
      <section><h3>National cyber authority</h3>{c.cert ? <p><Out href={c.cert.url}>{c.cert.name}</Out></p> : <p>Not in this app's list. <Out href="https://www.first.org/members/teams/">Look it up at FIRST</Out></p>}</section>
      {lists.filter(([, items]) => items.length).map(([title, items, hint]) => <section key={title}><h3>{title}</h3>{hint && <p className="hint">{hint}</p>}{items.slice(0, 8).map((i) => <Row key={i.id} item={i} follow meta={<>{i.event_time ?? i.published ? ago(i.event_time ?? i.published) : i.summary}</>} />)}</section>)}
      {!lists.some(([, items]) => items.length) && <Empty title="Nothing here yet">None of the active sources has anything placed in {c.name}.</Empty>}
    </article>
  )
}
