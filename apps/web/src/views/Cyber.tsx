import { useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query'
import { get, useGet } from '../lib/api'
import { flag, label, number } from '../lib/format'
import { select } from '../lib/store'
import type { Card } from '../lib/types'
import { Bars } from '../ui/charts'
import { Empty, Failed, FeedMeta, Loading, Note, Out, Row, Tabs } from '../ui/parts'

interface Overview { incidents: number; types: [string, number][]; sectors: [string, number][]; countries: string[]; kev_months: { month: string; n: number; ransomware: number }[]; kev: number; kev_ransomware: number; kev_week: number }
const TABS = [['board', 'Board'], ['archive', 'Incident archive'], ['machine', 'Time machine']] as const
const KINDS = [['advisory,cve,news,incident', 'Everything'], ['advisory', 'Official warnings'], ['cve', 'Exploited flaws'], ['news', 'Headlines'], ['incident', 'Incidents']] as const

export function Cyber() {
  const [tab, setTab] = useState<(typeof TABS)[number][0]>('board')
  const { data: o } = useGet<Overview>('cyber/overview')
  const months = (o?.kev_months ?? []).slice(-24)
  return (
    <div className="page">
      <header className="page-head"><div><h1>Cyber intelligence</h1><p>What has been openly reported, by whom, and what helps against it.</p></div></header>
      {o && (
        <div className="cyber-top">
          <div className="stat"><b>{o.kev_week}</b><span>flaws CISA listed as exploited in the past 7 days</span></div>
          <div className="stat"><b>{number(o.kev)}</b><span>on the list in all, {number(o.kev_ransomware)} known in ransomware</span></div>
          <div className="stat"><b>{o.incidents}</b><span>incidents in the hand-checked archive</span></div>
          {months.length > 0 && <div className="grow chart-box"><Bars title="Flaws CISA listed as exploited, by month" unit="flaws" bars={months.map((m) => ({ key: m.month, value: m.n, part: m.ransomware ?? 0, label: m.month }))} color={() => 'var(--cyan-dim)'} partColor="var(--red)" ticks={months.map((m, i) => [i, m.month] as const).filter(([i]) => i % 6 === 0).map(([i, m]) => [(i / months.length) * 100, m])} /><p className="key"><i style={{ background: 'var(--cyan-dim)' }} />All <i style={{ background: 'var(--red)' }} />Known in ransomware</p></div>}
        </div>
      )}
      <Tabs label="Cyber" value={tab} options={TABS} onChange={setTab} />
      {tab === 'board' ? <Board o={o} /> : tab === 'archive' ? <Archive o={o} /> : <TimeMachine />}
    </div>
  )
}

function useFeed(query: string) {
  return useInfiniteQuery({
    queryKey: [`feed-${query}`], initialPageParam: 0, placeholderData: keepPreviousData,
    queryFn: ({ pageParam, signal }) => get<{ items: Card[]; total: number; next: number | null }>(`feed?${query}&offset=${pageParam}&limit=80`, signal), getNextPageParam: (p) => p.next,
  })
}

function Board({ o }: { o?: Overview }) {
  const [kinds, setKinds] = useState<string>(KINDS[0][0])
  const [q, setQ] = useState('')
  const [country, setCountry] = useState('')
  const [since, setSince] = useState('')
  const query = new URLSearchParams({ kinds, q, country, since }).toString()
  const { data, error, fetchNextPage, hasNextPage, isFetchingNextPage, refetch } = useFeed(query)
  const items = data?.pages.flatMap((p) => p.items) ?? []
  const box = useRef<HTMLDivElement>(null)
  const rows = useVirtualizer({ count: items.length, getScrollElement: () => box.current, estimateSize: () => 92, overscan: 8, getItemKey: (i) => items[i].id, onChange: (v) => { const last = v.getVirtualItems().at(-1); if (last && last.index > items.length - 12 && hasNextPage && !isFetchingNextPage) void fetchNextPage() } })
  return (
    <>
      <div className="filters">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search reports" aria-label="Search reports" />
        <label>Show<select value={kinds} onChange={(e) => setKinds(e.target.value)}>{KINDS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
        <label>Country<select value={country} onChange={(e) => setCountry(e.target.value)}><option value="">Any</option>{[...new Set(['SE', 'FR', 'US', ...(o?.countries ?? [])])].sort().map((c) => <option key={c} value={c}>{flag(c)} {c}</option>)}</select></label>
        <label>Since<input type="date" value={since} onChange={(e) => setSince(e.target.value)} /></label>
        <span className="hint">{data ? `${number(data.pages[0].total)} reports` : ''}</span>
      </div>
      {error ? <Failed error={error} retry={() => void refetch()} /> : !data ? <Loading rows={8} /> : !items.length ? <Empty title="No reports match">Try fewer filters. Few reports from a place doesn't mean nothing happens there.</Empty> : (
        <div className="board" ref={box}><div style={{ height: rows.getTotalSize() }}>
          {rows.getVirtualItems().map((v) => {
            const c = items[v.index]
            return <button key={v.key} type="button" className="report" style={{ transform: `translateY(${v.start}px)` }} onClick={() => select(c.id)} lang={c.data.language}><FeedMeta card={c} /><b>{c.title}</b><p>{c.summary}</p></button>
          })}
        </div></div>
      )}
    </>
  )
}

function Archive({ o }: { o?: Overview }) {
  const [type, setType] = useState('')
  const [sector, setSector] = useState('')
  const { data, error } = useGet<{ items: Card[] }>(`feed?kinds=incident&limit=200&type=${type}&sector=${sector}`, { keep: true })
  if (error) return <Failed error={error} />
  return (
    <>
      <Note>A small, hand-picked selection with sources, not a complete history. A mark on the map shows where the affected organisation is, never where an attacker is.</Note>
      <div className="filters"><label>Type<select value={type} onChange={(e) => setType(e.target.value)}><option value="">Any</option>{o?.types.map(([t, n]) => <option key={t} value={t}>{label(t)} ({n})</option>)}</select></label>
        <label>Sector<select value={sector} onChange={(e) => setSector(e.target.value)}><option value="">Any</option>{o?.sectors.map(([t, n]) => <option key={t} value={t}>{label(t)} ({n})</option>)}</select></label></div>
      {!data ? <Loading /> : !data.items.length ? <Empty title="No incident matches both" /> : (
        <ol className="archive">{data.items.map((i) => <li key={i.id}><time>{i.data.event_date ?? (i.published ? `Reported ${i.published.slice(0, 10)}` : 'Date unknown')}</time><button type="button" onClick={() => select(i.id)}><b>{i.title}</b><span>{(i.data.countries?.length ? i.data.countries.map((c: string) => flag(c)).join(' ') : 'Worldwide')} · {i.data.type === 'outage' ? 'Outage, not an attack' : label(i.data.type)} · {label(i.data.sector)}</span><p>{i.data.consequences?.[0]}</p></button></li>)}</ol>
      )}
    </>
  )
}

interface Machine { date: string; note: string; kev: number | null; incidents: { id: string; title: string; country: string | null; event_time: string | null; then: { date: string; text: string; source_url: string }[]; later: number; now: string }[] }
const day = (n: number) => new Date(n * 86_400_000).toISOString().slice(0, 10)
const FIRST = Math.floor(Date.UTC(2015, 11, 1) / 86_400_000)
const LANDMARKS = [['2017-05-13', 'WannaCry'], ['2021-07-03', 'Coop and Kaseya'], ['2022-02-25', 'Viasat'], ['2026-10-13', 'French supermarkets']] as const

function TimeMachine() {
  const [at, setAt] = useState('2021-07-03')
  const [today, setToday] = useState(false)
  const { data, error } = useGet<Machine>(`timemachine?date=${at}`, { keep: true, staleTime: 600_000 })
  const last = Math.floor(Date.now() / 86_400_000)
  return (
    <>
      <div className="machine">
        <input type="date" value={at} min={day(FIRST)} max={day(last)} aria-label="Go back to" onChange={(e) => e.target.value && setAt(e.target.value)} />
        <input type="range" min={FIRST} max={last} value={Math.floor(Date.parse(at) / 86_400_000)} aria-label="Date" aria-valuetext={at} onChange={(e) => setAt(day(Number(e.target.value)))} />
        <Tabs label="Point of view" value={today ? 'now' : 'then'} options={[['then', 'Known then'], ['now', 'Known today']] as const} onChange={(v) => setToday(v === 'now')} />
      </div>
      <p className="hint">Try {LANDMARKS.map(([d, t]) => <button key={d} type="button" className="textual" onClick={() => setAt(d)}>{t}</button>)}</p>
      {error ? <Failed error={error} /> : !data ? <Loading /> : (
        <>
          <Note>{data.note}{data.kev !== null && ` CISA had listed ${number(data.kev)} exploited flaws by then.`}</Note>
          {!data.incidents.length && <Empty title="Nothing in the archive yet on this day" />}
          <div className="moments">{data.incidents.map((i) => (
            <article key={i.id}><Row item={{ ...i, kind: 'incident', summary: '', status: 'historical', lat: null, lon: null }} meta={i.event_time ?? 'Date not established'} />
              {today ? <p>{i.now}</p> : <ol className="known">{i.then.map((k) => <li key={k.date + k.text}><time>{k.date}</time><span>{k.text} <Out href={k.source_url}>Source</Out></span></li>)}</ol>}
              {!today && i.later > 0 && <p className="hint">More became known later.</p>}</article>
          ))}</div>
        </>
      )}
    </>
  )
}
