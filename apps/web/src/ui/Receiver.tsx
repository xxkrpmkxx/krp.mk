import { useEffect, useRef, useState } from 'react'
import { frequency } from '../lib/format'
import { address, all, type Mode, type Receiver, type Tuned } from '../lib/receivers'
import { select, set, useStore } from '../lib/store'
import { Button, Out } from './parts'

const MODES: [Mode, string][] = [['usb', 'USB'], ['lsb', 'LSB'], ['am', 'AM'], ['cw', 'CW'], ['fm', 'FM']]

/** One sound at a time: a receiver takes over from a station. */
export const tune = (tuned: Tuned) => set({ tuned, playing: null })

/** These pages are made for a wide window. In a narrower one they are shown smaller, rather than cut off. */
const WIDE = 1150
/** Twente's page starts with a long introduction, so begin at the dial. Scroll up for the rest. */
const LONG = 2300
export function ReceiverFrame({ receiver, src }: { receiver: Receiver; src: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  const long = receiver.id === 'twente'
  useEffect(() => {
    const watch = new ResizeObserver(([e]) => e.contentRect.width > 40 && setSize({ w: e.contentRect.width, h: e.contentRect.height }))
    watch.observe(box.current!)
    return () => watch.disconnect()
  }, [])
  const scale = size ? Math.min(1, size.w / WIDE) : 1
  useEffect(() => { if (box.current) box.current.scrollTop = long ? 660 * scale : 0 }, [src, long, scale])
  const tall = long ? LONG : size ? size.h / scale : 600
  // It may run its own page and nothing else: it can't move this one or read from it.
  return (
    <div ref={box} className="receiver-frame"><div style={{ height: long ? tall * scale : '100%', overflow: 'hidden' }}>
      <iframe key={src} src={src} title={`Receiver: ${receiver.name}`} allow="autoplay" sandbox="allow-scripts allow-same-origin allow-forms allow-popups" referrerPolicy="no-referrer" style={{ width: size ? size.w / scale : '100%', height: tall, transform: `scale(${scale})`, transformOrigin: '0 0' }} />
    </div></div>
  )
}

/** Somebody else's receiver, on its own page. It stays on while you look around. */
export function ReceiverDock() {
  const t = useStore((s) => s.tuned)
  const [small, setSmall] = useState(false)
  const id = t?.title
  useEffect(() => setSmall(false), [id])
  if (!t) return null
  const list = all()
  const receiver = list.find((r) => r.id === t.receiver) ?? list[0]
  const src = address(receiver, t.hz, t.mode)
  const out = t.hz < receiver.low || t.hz > receiver.high
  return (
    <section className={`dock ${small ? 'small' : ''}`} aria-label="Live receiver">
      <header>
        <button type="button" className="player-name" disabled={!t.id} onClick={() => t.id && select(t.id)}><b>{t.title}</b><span>{frequency(t.hz)} · {receiver.name}, {receiver.place}</span></button>
        <span className="grow" />
        <Button kind="ghost" aria-expanded={!small} onClick={() => setSmall(!small)}>{small ? 'Open' : 'Make small'}</Button>
        <Button icon="close" kind="ghost" aria-label="Stop the receiver" onClick={() => set({ tuned: null })} />
      </header>
      <div className="dock-tools">
        {t.options.length > 1 && <label><span>Frequency</span><select value={t.hz} onChange={(e) => set({ tuned: { ...t, hz: Number(e.target.value) } })}>{t.options.map((hz) => <option key={hz} value={hz}>{frequency(hz)}</option>)}</select></label>}
        <label><span>Mode</span><select value={t.mode} onChange={(e) => set({ tuned: { ...t, mode: e.target.value as Mode } })}>{MODES.map(([m, name]) => <option key={m} value={m}>{name}</option>)}</select></label>
        <label><span>Receiver</span><select value={receiver.id} onChange={(e) => set({ tuned: { ...t, receiver: e.target.value } })}>{list.map((r) => <option key={r.id} value={r.id}>{r.name}, {r.place}</option>)}</select></label>
        <Out href={src}>Own window</Out>
      </div>
      <ReceiverFrame receiver={receiver} src={src} />
      <p className="how">{out ? 'This receiver doesn’t reach that frequency. Choose another. ' : ''}If it’s silent, press start in the receiver. Hear only noise? Try another receiver or frequency: low ones carry best in the dark, high ones by day. The receiver’s owner sees your address.</p>
    </section>
  )
}
