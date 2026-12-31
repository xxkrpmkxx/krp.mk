import { Component, useEffect, useRef, type ReactNode } from 'react'
import { LAYER } from '../globe/palette'
import { ago, flag, when } from '../lib/format'
import { select, useStore } from '../lib/store'
import type { Brief, Card, Status } from '../lib/types'

const PATHS: Record<string, string> = {
  scan: 'M3 17V9M7 17v-4M11 17V5M15 17v-6M19 17V8M3 20.500h18',
  places: 'M12 21s-6.500-5.700-6.500-11a6.500 6.500 0 0 1 13 0C18.500 15.300 12 21 12 21M12 7.800a2.300 2.300 0 1 0 0 4.600 2.300 2.300 0 0 0 0-4.600',
  back: 'M14.500 5l-7 7 7 7', timeline: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16M12 8v4.500l3 1.800',
  zap: 'M4 7h16v12H4zM8 3l4 4 4-4M11 10l-2 3.500h3l-1 3 4-4.500h-3l1-2z',
  world: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M3 12h18M12 3c3 3 3.6 6 3.6 9s-.6 6-3.6 9c-3-3-3.6-6-3.6-9S9 6 12 3',
  space: 'M12 9.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6M4.4 16.6C2.3 14 5 8.700 10 5.900s9.300-2.600 9.800.2-3 8-8.200 10.700-6 1.200-7.200-.2M19 17.500v3M17.500 19h3',
  radio: 'M12 11a1.500 1.500 0 1 0 0 3 1.500 1.500 0 0 0 0-3M12 14v7M8.500 16a5 5 0 0 1 0-7M15.500 9a5 5 0 0 1 0 7M5.600 18.900a9 9 0 0 1 0-12.800M18.400 6.100a9 9 0 0 1 0 12.800',
  cyber: 'M12 3l7.500 3v5.500c0 4.500-3.100 7.900-7.500 9.500-4.400-1.600-7.500-5-7.500-9.500V6zM9 11.800l2.200 2.200L15.200 10',
  discover: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M15.800 8.200l-2.200 5.400-5.400 2.200 2.200-5.400z',
  lab: 'M9.500 3h5M10.500 3v6.200L5 18.500A1.700 1.700 0 0 0 6.500 21h11a1.700 1.700 0 0 0 1.500-2.500L13.500 9.200V3M7.600 15h8.800',
  sources: 'M12 4c4.400 0 7 1.300 7 3s-2.600 3-7 3-7-1.300-7-3 2.600-3 7-3M5 7v5c0 1.700 2.600 3 7 3s7-1.300 7-3V7M5 12v5c0 1.700 2.600 3 7 3s7-1.300 7-3v-5',
  search: 'M10.500 4a6.500 6.500 0 1 0 0 13 6.500 6.500 0 0 0 0-13M15.500 15.500L20.500 20.500', close: 'M6 6l12 12M18 6L6 18', play: 'M7 4.500v15l12-7.500z', pause: 'M8 5v14M16 5v14', stop: 'M6 6h12v12H6z',
  star: 'M12 3.500l2.600 5.400 5.900.8-4.300 4.100 1 5.900L12 16.900l-5.200 2.800 1-5.900L3.500 9.700l5.900-.8z', link: 'M13.500 5H19v5.500M19 5l-8.500 8.500M17 14v5H5V7h5', dice: 'M5 5h14v14H5zM9 9h.01M15 9h.01M12 12h.01M9 15h.01M15 15h.01',
  chevron: 'M9 5l7 7-7 7', target: 'M12 6.500a5.500 5.500 0 1 0 0 11 5.500 5.500 0 0 0 0-11M12 3v5M12 16v5M3 12h5M16 12h5', settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.800v4.400M9 14.800v4.400', plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14', refresh: 'M19.500 12a7.500 7.500 0 1 1-2.200-5.300L19.500 9M19.500 4v5h-5', trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13', layers: 'M12 4l9 5-9 5-9-5zM3 14l9 5 9-5', help: 'M9 9a3 3 0 1 1 4.500 2.600c-1 .6-1.500 1.200-1.500 2.400M12 17.500h.01',
  export: 'M12 15V4M8 8l4-4 4 4M5 14v6h14v-6', home: 'M4 11l8-7 8 7M6.500 9.500V20h11V9.500', left: 'M4 5h16v14H4zM9.500 5v14', right: 'M4 5h16v14H4zM14.500 5v14', check: 'M5 12.500l4.500 4.500L19 7',
}
export const Icon = ({ name, size = 16 }: { name: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[name] ?? ''} /></svg>
)

export const KINDS: Record<string, { name: string; color: string }> = {
  satellite: { name: 'Satellite', color: '#5cc8ff' }, quake: { name: 'Earthquake', color: LAYER.quake.color }, natural: { name: 'Natural event', color: LAYER.natural.color },
  incident: { name: 'Cyber incident', color: LAYER.incident.color }, signal: { name: 'Signal', color: LAYER.signal.color }, station: { name: 'Radio station', color: LAYER.station.color },
  cve: { name: 'Exploited flaw', color: '#ff8fa0' }, advisory: { name: 'Official warning', color: '#f0a35e' }, news: { name: 'Headline', color: '#93a4ae' }, spaceweather: { name: 'Space weather', color: '#ffe08a' },
  plane: { name: 'Aircraft', color: LAYER.plane.color }, ship: { name: 'Ship', color: LAYER.ship.color }, train: { name: 'Train', color: LAYER.train.color }, jamming: { name: 'GPS trouble', color: LAYER.jamming.color }, outage: { name: 'Internet outage', color: LAYER.outage.color }, fire: { name: 'Heat', color: LAYER.fire.color },
  band: { name: 'Frequency band', color: '#a9b8ff' }, item: { name: 'Your source', color: '#5cc8ff' }, country: { name: 'Country', color: '#7cf29a' },
}
export const Kind = ({ kind }: { kind: string }) => <span className="kind" style={{ '--c': KINDS[kind]?.color } as React.CSSProperties}>{KINDS[kind]?.name ?? kind}</span>

const STATUS: Record<Status, string> = {
  observed: 'Measured by instruments', calculated: 'Computed from published data', reported: 'Stated by a third party', documented: 'Reference material, not a live observation',
  historical: 'Put together afterwards from past sources', demo: 'Synthetic example, not real data',
}
export const StatusTag = ({ status }: { status: Status }) => <span className={`status ${status}`} title={STATUS[status]}>{status}</span>

export function Button({ icon, children, kind = '', className = '', ...rest }: { icon?: string; kind?: string } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" className={`button ${kind} ${children ? '' : 'only'} ${className}`} {...rest}>{icon && <Icon name={icon} />}{children && <span>{children}</span>}</button>
}

export function Switch({ on, onChange, label, children }: { on: boolean; onChange: (on: boolean) => void; label: string; children?: ReactNode }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} className="switch-row" onClick={() => onChange(!on)}>
      {children ?? <span className="grow">{label}</span>}<span className="switch" aria-hidden="true" />
    </button>
  )
}

export function Tabs<T extends string>({ value, options, onChange, label }: { value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="tabs" role="group" aria-label={label}>
      {options.map(([id, name]) => <button key={id} type="button" aria-pressed={id === value} onClick={() => onChange(id)}>{name}</button>)}
    </div>
  )
}

export const Note = ({ children, tone = '' }: { children: ReactNode; tone?: '' | 'warn' | 'bad' }) => <p className={`note ${tone}`}>{children}</p>
export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => <div className="empty"><strong>{title}</strong>{children && <p>{children}</p>}</div>
export const Loading = ({ rows = 5 }: { rows?: number }) => <div className="loading" role="status" aria-label="Loading">{Array.from({ length: rows }, (_, i) => <i key={i} />)}</div>
export const Failed = ({ error, retry }: { error: Error; retry?: () => void }) => (
  <div className="empty"><strong>Couldn't load this</strong><p>{error instanceof TypeError ? 'The local server isn’t answering. Start KRP.MK again from the app launcher.' : error.message}</p>{retry && <Button icon="refresh" onClick={retry}>Try again</Button>}</div>
)

/** Something unexpected in one record stops that panel, not the app. */
export class Contained extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError = (error: Error) => ({ error })
  render = () => (this.state.error ? <Failed error={new Error(`Something here couldn't be shown: ${this.state.error.message}`)} retry={() => this.setState({ error: null })} /> : this.props.children)
}

/** A line that opens something, used in every list. */
export function Row({ item, follow, meta }: { item: Brief; follow?: boolean; meta?: ReactNode }) {
  const chosen = useStore((s) => s.selected === item.id)
  return (
    <button type="button" className={`row ${chosen ? 'chosen' : ''}`} onClick={() => select(item.id, { follow })}>
      <i className="dot" style={{ background: KINDS[item.kind]?.color }} aria-hidden="true" />
      <span className="grow"><span className="row-title">{item.title}</span><span className="row-meta">{meta ?? <>{KINDS[item.kind]?.name}{item.country ? ` · ${flag(item.country)} ${item.country}` : ''}</>}</span></span>
      <Icon name="chevron" size={13} />
    </button>
  )
}

export const FeedMeta = ({ card }: { card: Card }) => (
  <span title={when(card.event_time ?? card.published)}>
    {KINDS[card.kind]?.name} · {ago(card.event_time ?? card.published)}{card.data.publisher ? ` · ${card.data.publisher}` : card.country_name ? ` · ${card.country_name}` : ''}
  </span>
)

/** A dialog that keeps the focus, closes on Escape and gives the focus back. */
export function Dialog({ title, onClose, children, className = '' }: { title: string; onClose: () => void; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current!
    const before = document.activeElement as HTMLElement | null
    if (!d.open) d.showModal()
    d.querySelector<HTMLElement>('[data-first]')?.focus()
    return () => {
      d.close()
      before?.focus?.()
    }
  }, [])
  return (
    <dialog ref={ref} className={`dialog ${className}`} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose() }} onClick={(e) => e.target === ref.current && onClose()}>
      <div className="dialog-body">{children}</div>
    </dialog>
  )
}

export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  const known = rows.filter(([, v]) => v !== null && v !== undefined && v !== '')
  return known.length ? <dl className="facts">{known.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl> : null
}
export const Out = ({ href, children }: { href: string; children: ReactNode }) => <a href={href} target="_blank" rel="noopener noreferrer" className="out">{children}<Icon name="link" size={12} /></a>
