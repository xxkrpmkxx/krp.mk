import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useGet } from '../lib/api'
import { all, type Mode } from '../lib/receivers'
import { BANDS, who, type Planned } from '../lib/scan'
import { Scanner } from '../lib/scanner'
import { select, set } from '../lib/store'
import type { Card } from '../lib/types'
import { Button, Icon, Out } from '../ui/parts'

const text = (khz: number) => khz.toLocaleString('en', { minimumFractionDigits: khz % 1 ? 1 : 0, maximumFractionDigits: 1 }).replace(',', ' ')

export function Scan() {
  const [s] = useState(() => new Scanner())
  useSyncExternalStore(s.subscribe, s.snapshot)
  const kiwis = useMemo(() => all().filter((r) => r.type === 'kiwi'), [])
  const [receiver, setReceiver] = useState(kiwis[0])
  const [volume, setVolume] = useState(() => Number(localStorage.getItem('krpmk.volume') ?? 0.8))
  const running = s.state === 'on' || s.state === 'connecting'
  const { data: plan } = useGet<Planned[]>(running ? `on-air?low=${s.band.low}&high=${s.band.high}` : null, { staleTime: 60_000 })
  const { data: signals } = useGet<Card[]>('signals', { staleTime: Infinity })
  useEffect(() => { ;(window as unknown as { krpmkScanner: Scanner }).krpmkScanner = s; return () => s.stop() }, [s])
  useEffect(() => { s.setVolume(volume); localStorage.setItem('krpmk.volume', String(volume)) }, [s, volume])
  useEffect(() => {
    // Before the app's own shortcuts, where the space bar stops the clock.
    const onKey = (e: KeyboardEvent) => {
      if (s.state !== 'on' || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]') || (e.target as HTMLElement).matches('input, textarea, select')) return
      const act = { ArrowRight: () => s.next(), ArrowLeft: () => s.next(-1), ' ': () => (s.auto ? s.hold() : s.go()) }[e.key]
      if (!act || (e.key === ' ' && (e.target as HTMLElement).matches('button, a'))) return
      e.preventDefault()
      e.stopPropagation()
      act()
    }
    addEventListener('keydown', onKey, true)
    return () => removeEventListener('keydown', onKey, true)
  }, [s])
  const begin = (id: string) => {
    set({ playing: null, tuned: null })
    const band = BANDS.find((b) => b.id === id) ?? BANDS[0]
    s.everywhere = id === 'all'
    if (s.state === 'on') { s.look(band); s.auto = true } else s.start(receiver.url, band, volume)
  }
  const names = useMemo(() => new Map(s.found.map((f) => [f.khz, who(f.khz, plan ?? [])])), [s.found, plan])
  const known = signals?.find((c) => s.khz && c.data.activity !== 'historic' && c.data.frequencies_hz?.some((hz: number) => Math.abs(hz / 1000 - s.khz) < 3))
  const here = names.get(s.khz) ?? who(s.khz, plan ?? [])
  const faint = s.found.find((f) => f.khz === s.khz && f.fixed && f.over < 12)
  const chosen = s.everywhere ? 'all' : s.band.id
  return (
    <div className="zap scan">
      <div className="zap-top" role="group" aria-label="What to scan">
        <button type="button" aria-pressed={running && chosen === 'all'} onClick={() => begin('all')}>Everything</button>
        {BANDS.map((b) => <button key={b.id} type="button" title={`${text(b.low)}–${text(b.high)} kHz. ${b.hint}`} aria-pressed={running && chosen === b.id} onClick={() => begin(b.id)}>{b.name}</button>)}
      </div>
      {!running ? (
        <div className="zap-stage"><div className="zap-start">
          <h1>{s.state === 'failed' ? 'The receiver is gone' : 'Scan the airwaves'}</h1>
          <p>{s.state === 'failed' ? s.problem : 'A real antenna, far away, listens through the band and stops at everything it finds. You hear it as it happens.'}</p>
          <Button kind="primary" icon="radio" onClick={() => begin('all')}>{s.state === 'failed' ? 'Try again' : 'Start scanning'}</Button>
          <label className="pick"><span>Antenna</span><select value={receiver.id} onChange={(e) => setReceiver(kiwis.find((k) => k.id === e.target.value)!)}>{kiwis.map((k) => <option key={k.id} value={k.id}>{k.name}, {k.place}</option>)}</select></label>
          <p className="small">It belongs to somebody who shares it for free. Stop when you're done, so that others get a turn.</p>
        </div></div>
      ) : (
        <>
          <div className="scan-main">
            <div className="scan-view"><Spectrum s={s} names={names} />{(s.state === 'connecting' || !s.line) && <p className="scan-wait">{s.state === 'connecting' ? 'Connecting to the antenna…' : 'Moving the dial…'}</p>}</div>
            <ol className="scan-list" aria-label="Found on this band">
              {!s.found.length && <li className="none">{s.line ? 'Nothing stands out of the noise right now. Try another band, or click in the picture.' : ''}</li>}
              {s.found.map((f) => <li key={f.khz}><button type="button" aria-current={f.khz === s.khz} onClick={() => { s.hold(); s.tune(f.khz) }}><b>{text(f.khz)}</b><span className="grow">{names.get(f.khz)?.[0]?.station ?? 'Unknown'}{f.fixed && f.over < 12 ? ' (faint)' : ''}</span><i style={{ width: Math.min(44, f.over) }} /></button></li>)}
            </ol>
          </div>
          <div className="zap-bar">
            <div className="about" aria-live="polite">
              <div className="tags"><span className="status live">live</span><span className="place">{s.band.name} · {receiver.name}, {receiver.place} · {s.level.toFixed(0)} dBm</span></div>
              <h2>{s.khz ? <><span className="dial">{text(s.khz)} kHz</span> {known?.title ?? here[0]?.station ?? 'Unknown signal'}</> : 'Looking through the band…'}</h2>
              <p>{!s.khz ? s.band.hint : faint ? 'This is its frequency, but nothing rises above the noise here right now. Listen closely, or come back after dark.' : here.length ? `Probably ${here.map((h) => `${h.station} (${[h.language, h.country].filter(Boolean).join(', ')}${h.until ? `, until ${h.until} UTC` : ''})`).join(' or ')}.` : s.band.id === 'medium' ? 'The schedule has few medium wave stations, so listen for a name.' : 'Nobody in the schedule. You may have found something.'}{known && <> <button type="button" className="textual" onClick={() => select(known.id)}>The whole story</button></>}</p>
              <p className="how">Who it may be comes from the <Out href="http://www.eibispace.de/">EiBi schedule</Out>, not from the signal itself.</p>
            </div>
            <div className="scan-tools">
              <label><span>Stay</span><select value={s.dwell} onChange={(e) => s.setDwell(Number(e.target.value))}>{[4, 8, 15, 30].map((n) => <option key={n} value={n}>{n} s</option>)}</select></label>
              <label><span>Mode</span><select value={s.mode} disabled={!s.khz} onChange={(e) => { s.hold(); s.tune(s.khz, e.target.value as Mode) }}>{['am', 'usb', 'lsb', 'cw', 'fm'].map((m) => <option key={m} value={m}>{m.toUpperCase()}</option>)}</select></label>
              <label className="volume"><Icon name="radio" /><input type="range" min={0} max={1} step={0.02} value={volume} aria-label="Volume" onChange={(e) => setVolume(Number(e.target.value))} /></label>
              <button type="button" className="textual" onClick={() => s.stop()}>Stop</button>
            </div>
            <Button onClick={() => s.next(-1)}>Back</Button>
            <Button icon={s.auto ? 'pause' : 'play'} kind={s.auto ? '' : 'primary'} title="Space bar" onClick={() => (s.auto ? s.hold() : s.go())}>{s.auto ? 'Stay here' : 'Scan on'}</Button>
            <Button kind={s.auto ? 'primary' : ''} className="zap-next" title="Right arrow" onClick={() => s.next()}>Next</Button>
          </div>
        </>
      )}
    </div>
  )
}

const COLOURS = (() => {
  // Night blue through turquoise to white: brighter is always stronger.
  const stops: [number, [number, number, number]][] = [[0, [2, 6, 12]], [0.3, [10, 44, 74]], [0.55, [22, 128, 138]], [0.8, [124, 242, 154]], [1, [255, 255, 240]]]
  return Array.from({ length: 256 }, (_, i) => {
    const t = i / 255
    const k = Math.max(1, stops.findIndex((s) => s[0] >= t))
    const [[a, from], [b, to]] = [stops[k - 1], stops[k]]
    return from.map((v, j) => Math.round(v + ((to[j] - v) * (t - a)) / (b - a)))
  })
})()

/** The band from left to right, the strength as a line, and time running down below it. Click to listen. */
function Spectrum({ s, names }: { s: Scanner; names: Map<number, Planned[]> }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const labels = useRef(names)
  labels.current = names
  useEffect(() => {
    const el = canvas.current!
    const g = el.getContext('2d')!
    const fall = document.createElement('canvas')
    fall.height = 400
    let where = ''
    let floor = -110
    const paint = (line: Uint8Array, low: number, span: number) => {
      const { clientWidth: w, clientHeight: h } = el
      const ratio = devicePixelRatio
      if (el.width !== Math.round(w * ratio) || el.height !== Math.round(h * ratio)) { el.width = Math.round(w * ratio); el.height = Math.round(h * ratio) }
      g.setTransform(ratio, 0, 0, ratio, 0, 0)
      const f = fall.getContext('2d')!
      if (where !== `${low}:${span}:${line.length}`) { fall.width = line.length; where = `${low}:${span}:${line.length}` }
      floor = [...s.line!].sort((a, b) => a - b)[line.length >> 1]
      const row = f.createImageData(line.length, 1)
      for (let i = 0; i < line.length; i++) {
        const c = COLOURS[Math.max(0, Math.min(255, Math.round((line[i] - 255 - floor + 4) * 5)))]
        row.data.set([c[0], c[1], c[2], 255], i * 4)
      }
      f.drawImage(fall, 0, 1)
      f.putImageData(row, 0, 0)
      const top = Math.round(h * 0.42)
      const { low: from, high: to } = s.band
      const x = (khz: number) => ((khz - from) / (to - from)) * w
      const [a, b] = [((from - low) / span) * line.length, ((to - low) / span) * line.length]
      g.fillStyle = '#03070b'
      g.fillRect(0, 0, w, h)
      g.imageSmoothingEnabled = false
      g.drawImage(fall, a, 0, b - a, (h - top) / 2, 0, top, w, h - top)
      g.strokeStyle = '#56d4d8'
      g.lineWidth = 1.2
      g.beginPath()
      for (let i = Math.floor(a); i <= b; i++) g.lineTo(x(low + ((i + 0.5) / line.length) * span), top - 6 - Math.max(0, Math.min(1, (s.line![i] - floor + 3) / 65)) * (top - 44))
      g.stroke()
      g.font = '11px "IBM Plex Mono"'
      g.fillStyle = '#7d9298'
      const step = [10, 20, 50, 100, 200].find((n) => ((to - from) / n) * 62 < w) ?? 500
      for (let k = Math.ceil(from / step) * step; k < to; k += step) { g.fillRect(x(k), top - 5, 1, 5); g.fillText(String(k), x(k) + 3, h - 6) }
      g.font = '12px "IBM Plex Sans Condensed"'
      const taken: [number, number][] = []
      for (const found of [...s.found].sort((p, q) => q.over - p.over)) {
        const name = labels.current.get(found.khz)?.[0]?.station
        if (!name) continue
        const wide = g.measureText(name).width
        const at = Math.max(2, Math.min(w - wide - 2, x(found.khz) - wide / 2))
        if (taken.some(([l, r]) => at < r + 8 && at + wide > l - 8)) continue
        taken.push([at, at + wide])
        g.fillStyle = found.khz === s.khz ? '#7cf29a' : '#c9d8dc'
        g.fillText(name, at, 16)
        g.fillStyle = '#ffffff22'
        g.fillRect(x(found.khz), 22, 1, top - 26)
      }
      if (s.khz) { g.fillStyle = '#7cf29a'; g.fillRect(x(s.khz) - 1, 22, 2, h - 22) }
    }
    s.onLine = paint
    return () => { s.onLine = null }
  }, [s])
  return <canvas ref={canvas} role="img" aria-label="Spectrum of the band. Every signal is also in the list." onClick={(e) => {
    const box = e.currentTarget.getBoundingClientRect()
    const khz = s.band.low + ((e.clientX - box.left) / box.width) * (s.band.high - s.band.low)
    // A click close to a signal means that signal.
    const near = s.found.filter((f) => Math.abs(f.khz - khz) < ((s.band.high - s.band.low) / box.width) * 12).sort((a, b) => Math.abs(a.khz - khz) - Math.abs(b.khz - khz))[0]
    s.hold()
    s.tune(near?.khz ?? Math.round(khz * 2) / 2)
  }} />
}
