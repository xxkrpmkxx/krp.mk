import { useEffect, useMemo, useRef, useState } from 'react'
import { useInfiniteQuery } from '@tanstack/react-query'
import { globe } from '../globe/instance'
import { get, post, queries, remove, useGet } from '../lib/api'
import { flag } from '../lib/format'
import { select, set, toast, useStore } from '../lib/store'
import type { Card, CollectionInfo } from '../lib/types'
import { Button, Dialog, Empty, Failed, Icon, Kind, KINDS, Loading, StatusTag, Tabs } from '../ui/parts'
import { hasPlace, Locator } from '../ui/Locator'
import { play } from '../ui/Player'
import { tune } from '../ui/Receiver'
import { tuning } from '../lib/receivers'

export function DiscoveryCard({ card, large, note }: { card: Card; large?: boolean; note?: string }) {
  const chosen = useStore((s) => s.selected === card.id)
  // Only something with a place earns the double width, for its map.
  const map = large && hasPlace(card)
  const live = card.kind === 'signal' ? tuning(card) : null
  return (
    <article className={`card ${map ? 'large mapped' : ''} ${chosen ? 'chosen' : ''}`} style={{ '--c': KINDS[card.kind]?.color } as React.CSSProperties}>
      <div className="words">
      <div className="tags"><Kind kind={card.kind} /><StatusTag status={card.status} />{card.country && <span className="place">{flag(card.country)} {card.country_name}</span>}</div>
      <h3><button type="button" onClick={() => select(card.id)}>{card.title}</button></h3>
      {card.anniversary && <p className="anniversary">{card.anniversary}</p>}
      <p className="why-line">{card.why}</p>
      <p className="summary">{card.summary}</p>
      {note && <p className="own-note">{note}</p>}
      <footer><span className="how">{card.how}</span>
        <div className="card-actions">{live && <Button icon="play" onClick={() => tune(live)}>Listen live</Button>}{card.kind === 'station' && <Button icon="play" onClick={() => play({ id: card.id, title: card.title, stream: card.data.stream, place: card.data.place })}>Listen</Button>}<Button icon="chevron" onClick={() => select(card.id)}>Explore</Button></div>
      </footer>
      </div>
      {map && <Locator card={card} color={KINDS[card.kind].color} />}
    </article>
  )
}

const TABS = [['stream', 'For you'], ['latest', 'Latest'], ['today', 'Today in history'], ['tour', 'Around the world'], ['collections', 'Collections']] as const
type Tab = (typeof TABS)[number][0]

export function Discover() {
  const [tab, setTab] = useState<Tab>('stream')
  const seen = useRef<string[]>([])
  const surprise = async () => {
    try {
      const found = await get<Card>(`discover/surprise?avoid=${encodeURIComponent(seen.current.slice(-60).join('|'))}`)
      seen.current.push(found.id)
      select(found.id)
    } catch (error) {
      toast((error as Error).message)
    }
  }
  return (
    <div className="page discover">
      <header className="page-head">
        <div><h1>Discover</h1><p>Real things from open sources. Pick one and follow the thread.</p></div>
        <Button icon="dice" kind="primary" onClick={surprise}>Surprise me</Button>
      </header>
      <Tabs label="Discover" value={tab} options={TABS} onChange={setTab} />
      {tab === 'stream' || tab === 'latest' ? <Stream key={tab} order={tab === 'stream' ? 'ranked' : 'latest'} /> : tab === 'today' ? <Today /> : tab === 'tour' ? <Tour /> : <Collections />}
    </div>
  )
}

function Stream({ order }: { order: 'ranked' | 'latest' }) {
  const [seed, setSeed] = useState(() => Math.floor(Math.random() * 1e9))
  const end = useRef<HTMLDivElement>(null)
  const { data, error, fetchNextPage, hasNextPage, isFetchingNextPage, refetch } = useInfiniteQuery({
    queryKey: ['discover', order, seed], initialPageParam: 0, staleTime: Infinity,
    queryFn: ({ pageParam, signal }) => get<{ items: Card[]; next: number | null }>(`discover?order=${order}&seed=${seed}&offset=${pageParam}&limit=12`, signal), getNextPageParam: (p) => p.next,
  })
  useEffect(() => {
    const o = new IntersectionObserver(([e]) => e.isIntersecting && hasNextPage && !isFetchingNextPage && void fetchNextPage(), { rootMargin: '900px' })
    if (end.current) o.observe(end.current)
    return () => o.disconnect()
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, data])
  // The clock can move a card between pages, so the same one is only shown once.
  const cards = useMemo(() => [...new Map(data?.pages.flatMap((p) => p.items).map((c) => [c.id, c])).values()], [data])
  if (error) return <Failed error={error} retry={() => void refetch()} />
  if (!data) return <Loading rows={6} />
  if (!cards.length) return <Empty title="Nothing to discover yet">The sources are being read for the first time. That takes about half a minute.</Empty>
  return (
    <>
      <p className="hint row-hint">{order === 'ranked' ? <>Ordered by how unusual, new and well sourced something is, with kinds mixed. <button type="button" className="textual" onClick={() => setSeed(Math.floor(Math.random() * 1e9))}>Shuffle</button></> : 'Newest first, nothing weighted.'}</p>
      <div className="cards">{cards.map((c, i) => <DiscoveryCard key={c.id} card={c} large={order === 'ranked' && i % 5 === 0} />)}</div>
      <div ref={end} className="end">{hasNextPage ? <Loading rows={2} /> : <p>That's everything for now.</p>}</div>
    </>
  )
}

function Today() {
  const { data, error } = useGet<Card[]>('discover/today')
  if (error) return <Failed error={error} />
  if (!data) return <Loading />
  if (!data.length) return <Empty title="Nothing on this date">None of the sources dates a launch, a great earthquake or an incident to this day.</Empty>
  return <><p className="hint row-hint">Launches, great earthquakes and incidents the sources date to this day of the year.</p><div className="cards">{data.map((c) => <DiscoveryCard key={c.id} card={c} />)}</div></>
}

function Tour() {
  const { data, error, refetch } = useGet<Card[]>('discover/tour', { staleTime: Infinity })
  const [stop, setStop] = useState(0)
  if (error) return <Failed error={error} />
  if (!data) return <Loading />
  if (!data.length) return <Empty title="Nowhere to go yet">The sources are still being read.</Empty>
  const c = data[Math.min(stop, data.length - 1)]
  return (
    <div className="tour">
      <p className="hint row-hint">From west to east, one stop at a time. A new trip each time.</p>
      <ol className="stops">{data.map((s, i) => <li key={s.id}><button type="button" aria-current={i === stop ? 'step' : undefined} onClick={() => setStop(i)}><i style={{ background: KINDS[s.kind]?.color }} />{s.country_name ?? 'At sea'}</button></li>)}</ol>
      <DiscoveryCard card={c} large />
      <div className="actions"><Button disabled={stop === 0} onClick={() => setStop(stop - 1)}>Previous</Button><Button kind="primary" disabled={stop >= data.length - 1} onClick={() => setStop(stop + 1)}>Next stop</Button>
        <Button icon="target" onClick={() => { set({ view: 'world' }); select(c.id); globe()?.fly({ lat: c.lat!, lon: c.lon!, height: 3_500_000 }) }}>See it on the globe</Button><Button icon="dice" onClick={() => { setStop(0); void refetch() }}>New trip</Button></div>
    </div>
  )
}

function Collections() {
  const { data, error } = useGet<CollectionInfo[]>('collections')
  const [open, setOpen] = useState<string | null>(null)
  const [name, setName] = useState('')
  if (error) return <Failed error={error} />
  if (!data) return <Loading />
  if (open) return <Collection id={open} back={() => setOpen(null)} />
  const mine = data.filter((c) => !c.curated)
  const list = (items: CollectionInfo[]) => <div className="shelves">{items.map((c) => <button key={c.id} type="button" onClick={() => setOpen(c.id)}><b>{c.title}</b><span>{c.text || 'Yours'}</span><small>{c.count}</small></button>)}</div>
  return (
    <>
      <h2>Yours</h2>
      {mine.length ? list(mine) : <p className="hint">Nothing saved yet. Press Save on anything you find.</p>}
      <form className="inline-form" onSubmit={async (e) => { e.preventDefault(); if (!name.trim()) return; await post('collections', { title: name }); setName(''); void queries.invalidateQueries({ queryKey: ['collections'] }) }}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name a new collection" aria-label="Name a new collection" maxLength={120} /><Button type="submit" disabled={!name.trim()}>Create</Button>
      </form>
      <h2>Curated</h2>{list(data.filter((c) => c.curated))}
    </>
  )
}

function Collection({ id, back }: { id: string; back: () => void }) {
  const { data: c, error } = useGet<CollectionInfo & { items: Card[] }>(`collections/${id}`)
  const [asking, setAsking] = useState(false)
  if (error) return <Failed error={error} />
  if (!c) return <Loading />
  const hidden = c.items.filter((i) => !i.gone && i.classification !== 'public').length
  return (
    <>
      <div className="collection-head"><Button onClick={back}>All collections</Button><div className="grow"><h2>{c.title}</h2><p className="hint">{c.text} {c.items.length} {c.items.length === 1 ? 'thing' : 'things'}.</p></div>
        {!!c.items.length && <a className="button" href={`/api/collections/${id}/export`} download title={hidden ? `${hidden} from private sources will be left out` : undefined}><Icon name="export" /><span>Export to share{hidden ? `, without ${hidden} private` : ''}</span></a>}
        {!c.curated && <Button icon="trash" onClick={() => setAsking(true)}>Delete</Button>}</div>
      {!c.items.length && <Empty title="Empty so far">Open something and press Save.</Empty>}
      <div className="cards">{c.items.map((i) => i.gone ? <article key={i.id} className="card"><h3>{i.title}</h3><p>Its source no longer has it.</p>{i.note && <p className="own-note">{i.note}</p>}</article> : <DiscoveryCard key={i.id} card={i} note={i.note} />)}</div>
      {asking && <Dialog title="Delete collection" onClose={() => setAsking(false)}><h2>Delete “{c.title}”?</h2><p>The {c.items.length} saved links and your notes go with it. This can't be undone.</p><div className="actions end"><Button onClick={() => setAsking(false)}>Keep it</Button><Button kind="danger" onClick={async () => { await remove(`collections/${id}`); await queries.invalidateQueries({ queryKey: ['collections'] }); back() }}>Delete</Button></div></Dialog>}
    </>
  )
}
