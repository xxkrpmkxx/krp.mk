import { useState } from 'react'
import { patch, post, queries, remove, useGet } from '../lib/api'
import { ago, number, span, when } from '../lib/format'
import { toast } from '../lib/store'
import type { Card, Source } from '../lib/types'
import { Button, Dialog, Empty, Facts, Failed, Loading, Note, Out, Switch, Tabs } from '../ui/parts'

const HEALTH: Record<Source['health'], string> = { ok: 'Working', off: 'Off', syncing: 'Reading', failing: 'Not working', stale: 'Showing older data', waiting: 'Waiting' }
const act = async (work: () => Promise<unknown>, done?: string) => {
  try {
    await work()
    if (done) toast(done)
  } catch (error) {
    toast((error as Error).message)
  }
  void queries.invalidateQueries({ predicate: (q) => /^(sources|status|layer\/item|feed)/.test(String(q.queryKey[0])) })
}

export function Sources() {
  const { data, error, refetch } = useGet<Source[]>('sources')
  const [adding, setAdding] = useState(false)
  if (error) return <Failed error={error} retry={() => void refetch()} />
  const areas = Map.groupBy(data ?? [], (s) => s.area)
  return (
    <div className="page">
      <header className="page-head"><div><h1>Sources</h1><p>Where everything here comes from, and under what terms. Add your own beside them.</p></div><Button icon="plus" kind="primary" onClick={() => setAdding(true)}>Add source</Button></header>
      {!data && <Loading />}
      {data && !areas.has('Yours') && <Empty title="No sources of your own yet">Add a feed, an API or a file. It stays on this computer unless you choose otherwise.</Empty>}
      {['Yours', ...[...areas.keys()].filter((a) => a !== 'Yours')].filter((a) => areas.has(a)).map((a) => <section key={a}><h2>{a}</h2><div className="source-list">{areas.get(a)!.map((s) => <SourceItem key={s.id} s={s} />)}</div></section>)}
      {adding && <AddSource onClose={() => setAdding(false)} />}
    </div>
  )
}

function SourceItem({ s }: { s: Source }) {
  const [asking, setAsking] = useState(false)
  const file = !s.urls.length
  return (
    <details className={`source ${s.health}`}>
      <summary>
        <span className="health" title={s.error ?? undefined}><i />{HEALTH[s.health]}</span>
        <span className="grow"><b>{s.name}</b><span>{s.description}</span></span>
        <span className="source-numbers">{number(s.records)}<small>{s.last_success ? (file ? 'bundled or imported' : `read ${ago(s.last_success)}`) : 'never read'}</small></span>
      </summary>
      <div className="source-body">
        {s.error && s.enabled && <Note tone="bad"><strong>Last try failed.</strong> {s.error}{s.next_due && ` It will try again ${ago(new Date(s.next_due * 1000).toISOString())}.`} {s.last_success ? 'What was read before is still shown.' : ''}</Note>}
        <Note><strong>What's missing.</strong> {s.coverage}</Note>
        <Facts rows={[['Credit', s.attribution], ['Licence', <>{s.license}{s.terms_url && <> · <Out href={s.terms_url}>terms</Out></>}</>], ['Asked every', s.interval ? span(s.interval) : null], ['Last asked', s.last_attempt && when(s.last_attempt)], ['Last read', s.last_success && when(s.last_success)], ['Kept as', s.classification === 'private' ? 'Private: only on this computer, never exported' : 'Public'], ['Key', s.has_key ? 'Saved on this computer' : null], ['Connects to', s.urls.length ? [...new Set(s.urls.map((u) => new URL(u).hostname))].join(', ') : 'Nothing'], ['Connector', `${s.id}, version ${s.version}`]]} />
        <div className="actions">
          {!file && <Switch label="Use this source" on={s.enabled} onChange={(enabled) => act(() => patch(`sources/${s.id}`, { enabled }))} />}
          {!file && s.enabled && <Button icon="refresh" disabled={s.health === 'syncing'} onClick={() => act(() => post(`sources/${s.id}/sync`), 'Reading now')}>Read now</Button>}
          {s.homepage && /^https?:/.test(s.homepage) && <a className="button" href={s.homepage} target="_blank" rel="noopener noreferrer">Website</a>}
          {!s.builtin && <Button icon="trash" onClick={() => setAsking(true)}>Remove</Button>}
        </div>
      </div>
      {asking && <Dialog title="Remove source" onClose={() => setAsking(false)}><h2>Remove “{s.name}”?</h2><p>Its {number(s.records)} records and any saved key are deleted from this computer. The source itself isn't touched.</p><div className="actions end"><Button onClick={() => setAsking(false)}>Keep it</Button><Button kind="danger" onClick={() => act(() => remove(`sources/${s.id}`), 'Removed')}>Remove</Button></div></Dialog>}
    </details>
  )
}

type Kind = 'rss' | 'json' | 'csv' | 'geojson'
interface Preview { ok: boolean; error: string | null; fields: string[]; mapping: Record<string, string>; count: number; located: number; dated: number; items: Card[]; sample: Record<string, string> }
const TYPES: [Kind, string, string][] = [['rss', 'Feed', 'RSS or Atom'], ['json', 'JSON', 'An API or a file'], ['geojson', 'GeoJSON', 'Points on a map'], ['csv', 'CSV', 'A table']]
const FIELDS = [['title', 'Title'], ['summary', 'Text'], ['url', 'Link'], ['time', 'Time'], ['lat', 'Latitude'], ['lon', 'Longitude'], ['id', 'Unique id']] as const
const EVERY = [[900, '15 minutes'], [3600, 'Hour'], [21600, '6 hours'], [86400, 'Day']] as const

function AddSource({ onClose }: { onClose: () => void }) {
  const [type, setType] = useState<Kind>('rss')
  const [from, setFrom] = useState<'address' | 'file'>('address')
  const [url, setUrl] = useState('')
  const [file, setFile] = useState<{ name: string; text: string } | null>(null)
  const [name, setName] = useState('')
  const [interval, setInterval] = useState(3600)
  const [path, setPath] = useState('')
  const [mapping, setMapping] = useState<Record<string, string>>({})
  const [license, setLicense] = useState('')
  const [views, setViews] = useState(['feed', 'world', 'discover'])
  const [share, setShare] = useState(false)
  const [local, setLocal] = useState(false)
  const [header, setHeader] = useState('')
  const [key, setKey] = useState('')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const asFile = from === 'file'
  const stale = () => { setPreview(null); setError(null) }
  const suggested = name || (asFile ? file?.name.replace(/\.\w+$/, '') : URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, '') : '') || ''
  const body = (map = mapping) => ({ config: { name: suggested || 'New source', type, url: asFile ? null : url, interval, items_path: path, mapping: map, license, views, private: !share, own_network: local }, header: header || null, key: key || null, content: asFile ? file?.text : null })
  const run = async (work: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try { await work() } catch (e) { setError((e as Error).message) }
    setBusy(false)
  }
  const test = (map = mapping) => run(async () => setPreview(await post<Preview>('sources/test', body(map))))
  const ready = asFile ? !!file : !!url.trim()
  return (
    <Dialog title="Add source" className="wide" onClose={onClose}>
      <h2>Add a source</h2>
      <form onSubmit={(e) => { e.preventDefault(); if (ready) void test() }}>
        <fieldset><legend>What is it?</legend><div className="types">{TYPES.map(([t, n, d]) => <button key={t} type="button" aria-pressed={type === t} onClick={() => { setType(t); setMapping({}); stale() }}><b>{n}</b><span>{d}</span></button>)}</div></fieldset>
        <Tabs label="Where from" value={from} options={[['address', 'From an address'], ['file', 'From a file']] as const} onChange={(f) => { setFrom(f); stale() }} />
        {asFile ? <label className="field"><span>File, up to 20 MB</span><input type="file" accept=".xml,.rss,.atom,.json,.geojson,.csv,.txt" onChange={async (e) => { const f = e.target.files?.[0]; stale(); if (!f) return setFile(null); if (f.size > 20_000_000) return setError('The file is larger than 20 MB'); setFile({ name: f.name, text: await f.text() }) }} /></label>
          : <label className="field"><span>Address</span><input type="url" data-first value={url} placeholder="https://" onChange={(e) => { setUrl(e.target.value); stale() }} /></label>}
        {!asFile && <details className="term"><summary>Sign-in and network</summary><div className="two"><label className="field"><span>Header</span><input value={header} placeholder="Authorization" onChange={(e) => { setHeader(e.target.value); stale() }} /></label><label className="field"><span>Key</span><input type="password" autoComplete="off" value={key} onChange={(e) => { setKey(e.target.value); stale() }} /></label></div><p className="hint">The key is kept in a file only your user can read, and never shown again. Use sources you have the right to use.</p>
          <label className="check"><input type="checkbox" checked={local} onChange={(e) => { setLocal(e.target.checked); stale() }} />It's on my own network or this computer</label></details>}
        {type === 'json' && <label className="field"><span>Where the list is, if it isn't found by itself</span><input value={path} placeholder="data.items" onChange={(e) => { setPath(e.target.value); stale() }} /></label>}
        <div className="actions"><Button type="submit" disabled={!ready || busy} kind={preview?.ok ? '' : 'primary'}>{busy && !preview ? 'Reading…' : 'Test and preview'}</Button></div>
      </form>
      {error && <Note tone="bad">{error}</Note>}
      {preview && (
        <>
          {preview.error && <Note tone={preview.ok ? 'warn' : 'bad'}>{preview.error}</Note>}
          {type !== 'rss' && preview.fields.length > 0 && (
            <fieldset><legend>Which field is what?</legend><div className="mapping">{FIELDS.map(([f, n]) => <label key={f} className="field"><span>{n}</span><select value={preview.mapping[f] ?? ''} onChange={(e) => { const next = { ...preview.mapping, [f]: e.target.value }; setMapping(next); void test(next) }}><option value="">None</option>{preview.mapping[f] && !preview.fields.includes(preview.mapping[f]) && <option>{preview.mapping[f]}</option>}{preview.fields.map((x) => <option key={x} value={x}>{x}{preview.sample?.[x] ? ` (${preview.sample[x].slice(0, 28)})` : ''}</option>)}</select></label>)}</div></fieldset>
          )}
          {preview.ok && (
            <>
              <h3>{number(preview.count)} records{preview.located ? `, ${number(preview.located)} with a place` : ', none with a place'}{preview.dated < preview.count ? `, ${number(preview.count - preview.dated)} without a date` : ''}</h3>
              <ul className="preview">{preview.items.map((i) => <li key={i.id}><b>{i.title}</b><span>{i.published ? when(i.published) : 'No date'}{i.lat !== null ? ` · ${i.lat!.toFixed(2)}, ${i.lon!.toFixed(2)}` : ''}</span><p>{i.summary}</p></li>)}</ul>
              <div className="two"><label className="field"><span>Name</span><input value={name} placeholder={suggested} maxLength={80} onChange={(e) => setName(e.target.value)} /></label>{!asFile && <label className="field"><span>Read it every</span><select value={interval} onChange={(e) => setInterval(Number(e.target.value))}>{EVERY.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>}<label className="field"><span>Licence, if you know it</span><input value={license} maxLength={200} onChange={(e) => setLicense(e.target.value)} /></label></div>
              <fieldset className="checks"><legend>Show it in</legend>{[['feed', 'Intel feed'], ['world', 'The globe'], ['discover', 'Discover']].map(([v, t]) => <label key={v} className="check"><input type="checkbox" checked={views.includes(v)} onChange={(e) => setViews(e.target.checked ? [...views, v] : views.filter((x) => x !== v))} />{t}</label>)}</fieldset>
              <label className="check"><input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} />It's public and I have the right to pass it on, so it may be in collections I export</label>
              <div className="actions end"><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={busy || !preview.count} onClick={() => run(async () => { await post('sources', body()); toast(`${suggested} added`); void queries.invalidateQueries(); onClose() })}>{busy ? 'Adding…' : 'Add source'}</Button></div>
            </>
          )}
        </>
      )}
    </Dialog>
  )
}
