import { useEffect, useSyncExternalStore } from 'react'
import { followEvents, get, queries, useGet } from './lib/api'
import { clock, useSecond } from './lib/clock'
import { ago } from './lib/format'
import { getState, select, set, toast, useStore, VIEWS, type View } from './lib/store'
import type { Card, SystemStatus } from './lib/types'
import { Detail } from './ui/Detail'
import { Palette } from './ui/Palette'
import { Player } from './ui/Player'
import { Zap } from './views/Zap'
import { Places } from './views/Places'
import { Scan } from './views/Scan'
import { ReceiverDock } from './ui/Receiver'
import { Button, Contained, Icon } from './ui/parts'
import { Help, Settings } from './ui/Settings'
import { Cyber } from './views/Cyber'
import { Discover } from './views/Discover'
import { GlobeView } from './views/Globe'
import { Lab } from './views/Lab'
import { Radio } from './views/Radio'
import { Sources } from './views/Sources'
import { Chips, IntelFeed, LayerPanel, MapButtons, Timeline } from './views/World'

const TITLES: Record<View, string> = { places: 'Places', world: 'World', zap: 'Zap', scan: 'Scan', space: 'Space', radio: 'Radio', cyber: 'Cyber', discover: 'Discover', lab: 'Lab', sources: 'Sources' }

const GROUPS: View[][] = [['world', 'places', 'space'], ['zap', 'scan', 'radio'], ['cyber', 'discover', 'lab', 'sources']]

function useKeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        return set({ palette: !getState().palette })
      }
      const target = e.target as HTMLElement
      if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]') || target.matches('input, textarea, select')) return
      const digit = e.key === '0' ? 10 : Number(e.key)
      if (e.key.trim() && digit >= 1 && digit <= VIEWS.length) return set({ view: VIEWS[digit - 1] })
      const s = getState()
      // Space presses the button that has focus, as it does everywhere.
      const onControl = target.matches('button, a, summary, [role=slider]')
      const actions: Record<string, () => void> = {
        '/': () => set({ palette: true }), '?': () => set({ help: true }), Escape: () => (s.selected ? select(null) : set({ drawer: null })), n: () => clock.goLive(), l: () => toggle('left'), f: () => toggle('right'), t: () => set({ timeline: !s.timeline }),
        s: () => void get<Card>('discover/surprise').then((c) => select(c.id), (error: Error) => toast(error.message)), ...(onControl ? {} : { ' ': () => clock.setRate(clock.rate === 0 ? 1 : 0) }),
      }
      const action = actions[e.key.length === 1 ? e.key.toLowerCase() : e.key]
      if (action) {
        e.preventDefault()
        action()
      }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])
}

function useTheme() {
  const theme = useStore((s) => s.theme)
  const { data } = useGet<{ omarchy: Record<string, string> | null }>(theme === 'omarchy' ? 'theme' : null, { staleTime: 0 })
  useEffect(() => {
    const root = document.documentElement.style
    const colors = theme === 'omarchy' ? data?.omarchy : null
    const names = { '--bg': 'background', '--ink': 'foreground', '--cyan': 'accent', '--green': 'green', '--amber': 'yellow', '--red': 'red' }
    for (const [name, key] of Object.entries(names)) {
      if (colors?.[key]) root.setProperty(name, colors[key])
      else root.removeProperty(name)
    }
    // Everything else is mixed from these, so a light theme comes out light.
    const light = colors ? parseInt(colors.background.slice(1, 3), 16) * 0.3 + parseInt(colors.background.slice(3, 5), 16) * 0.59 + parseInt(colors.background.slice(5, 7), 16) * 0.11 > 140 : false
    document.documentElement.dataset.light = String(light)
    root.colorScheme = light ? 'light' : 'dark'
  }, [theme, data])
  useEffect(() => {
    // The desktop's theme may have changed while another window was in front.
    const again = () => getState().theme === 'omarchy' && void queries.invalidateQueries({ queryKey: ['theme'] })
    addEventListener('focus', again)
    return () => removeEventListener('focus', again)
  }, [])
}

function Clock() {
  useSecond()
  return <time className="utc" title="Coordinated Universal Time"><small>UTC</small>{new Date().toISOString().slice(11, 19)}</time>
}

function StatusLine() {
  const { data: s, error } = useGet<SystemStatus>('status')
  if (error) return <div className="statusline bad" role="status"><i />The local server isn't answering</div>
  if (!s) return <div className="statusline"><i />Starting</div>
  const { active, failing, syncing, waiting } = s.sources
  return (
    <button type="button" className={`statusline ${failing.length ? 'warn' : 'good'}`} onClick={() => set({ view: 'sources' })} title={failing.length ? `Not up to date: ${failing.join(', ')}` : 'All active sources are working'}>
      <i /><span>{active} sources{failing.length ? `, ${failing.length} with trouble` : ''}</span>
      <span>{syncing.length ? `Reading ${syncing[0]}${syncing.length > 1 ? ` and ${syncing.length - 1} more` : ''}` : waiting ? `${waiting} waiting` : `Read ${ago(s.last_sync)}`}</span>
    </button>
  )
}

/** Drag, or arrow keys, to change how wide a panel is. */
function Grip({ side }: { side: 'left' | 'right' }) {
  const width = useStore((s) => (side === 'left' ? s.leftWidth : s.rightWidth))
  const [min, max] = side === 'left' ? [210, 420] : [300, 640]
  const to = (w: number) => set({ [side === 'left' ? 'leftWidth' : 'rightWidth']: Math.round(Math.min(max, Math.max(min, w))) })
  return <div className={`grip ${side}`} role="separator" aria-orientation="vertical" aria-label={`Width of the ${side} panel`} aria-valuenow={width} aria-valuemin={min} aria-valuemax={max} tabIndex={0}
    onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); e.preventDefault() }} onPointerMove={(e) => e.buttons === 1 && to(side === 'left' ? e.clientX : innerWidth - e.clientX)}
    onKeyDown={(e) => { const step = { ArrowLeft: -20, ArrowRight: 20 }[e.key]; if (step) to(width + (side === 'left' ? step : -step)) }} />
}

const narrow = matchMedia('(max-width: 900px)')
/** Half a screen has no room for panels beside the map, so there they open over it, one at a time. */
const useNarrow = () => useSyncExternalStore((l) => { narrow.addEventListener('change', l); return () => narrow.removeEventListener('change', l) }, () => narrow.matches)

export function toggle(side: 'left' | 'right') {
  const s = getState()
  if (narrow.matches) set({ drawer: s.drawer === side ? null : side })
  else set({ [side]: !s[side] })
}

export function App() {
  useKeys()
  useTheme()
  const s = useStore((s) => s)
  useEffect(() => followEvents(() => void queries.invalidateQueries({ queryKey: ['satellites/elements'] })), [])
  const map = s.view === 'world' || s.view === 'space'
  const slim = useNarrow()
  const left = map && (slim ? s.drawer === 'left' : s.left)
  const feed = slim ? s.drawer === 'right' : s.right
  const right = !!s.selected || (map && feed)
  const page = { places: <Places />, zap: <Zap />, scan: <Scan />, radio: <Radio />, cyber: <Cyber />, discover: <Discover />, lab: <Lab />, sources: <Sources /> }[s.view as 'radio']
  useEffect(() => void (document.title = `${TITLES[s.view]} · KRP.MK`), [s.view])
  return (
    <div className={`app ${map ? 'on-map' : 'on-page'} ${s.effects ? 'effects' : ''} ${right ? 'has-right' : ''}`} style={{ '--left': left ? `${s.leftWidth}px` : '0px', '--right': right ? `${s.rightWidth}px` : '0px' } as React.CSSProperties}>
      <nav className="rail" aria-label="Views">
        <a className="brand" href="#/world" aria-label="KRP.MK, to the world" onClick={(e) => { e.preventDefault(); set({ view: 'world' }) }}>KRP<br />.MK</a>
        {GROUPS.map((group) => <div key={group[0]}>{group.map((v) => <button key={v} type="button" aria-current={s.view === v ? 'page' : undefined} onClick={() => set({ view: v, ...(v === 'places' ? { place: null } : {}) })}><Icon name={v} size={20} /><span>{TITLES[v]}</span></button>)}</div>)}
      </nav>
      <header className="top">
        <strong className="where">{TITLES[s.view]}</strong>
        <button type="button" className="search" onClick={() => set({ palette: true })}><Icon name="search" /><span>Search or command</span><kbd>Ctrl K</kbd></button>
        <Clock />
        <Button icon="settings" kind="ghost" aria-label="Settings" onClick={() => set({ settings: true })} />
      </header>
      <main>
        <GlobeView hidden={!map} />
        {map && <>
          {left && <aside className="panel left" aria-label="Layers"><LayerPanel /><Grip side="left" /></aside>}
          <div className="map-tools"><Button icon="layers" kind={left ? 'on' : ''} aria-pressed={left} title="L" onClick={() => toggle('left')}>{s.view === 'space' ? 'Satellites' : 'Layers'}</Button>{s.view === 'world' && !left && <Chips />}</div>
          {!right && <Button icon="right" className="open-feed" title="F" onClick={() => toggle('right')}>Feed</Button>}
          <MapButtons />
          {s.timeline ? <Timeline /> : <Button icon="timeline" className="open-time" title="T" onClick={() => set({ timeline: true })}>Time</Button>}
        </>}
        {!map && <div className={`page-scroll ${s.view === 'zap' || s.view === 'scan' || s.place ? 'bare' : ''}`} key={s.view}><Contained>{page}</Contained></div>}
        {right && <aside className="panel right" aria-label={s.selected ? 'Details' : 'Intel feed'}><Contained key={s.selected}>{s.selected ? <Detail id={s.selected} /> : <IntelFeed />}</Contained><Grip side="right" /></aside>}
      </main>
      <ReceiverDock />
      <footer className="bottom"><StatusLine /><Player /><span className="grow" /><button type="button" className="statusline" onClick={() => set({ help: true })}>Shortcuts <kbd>?</kbd></button></footer>
      {s.palette && <Palette />}{s.settings && <Settings />}{s.help && <Help />}
      <div className="toasts" role="status">{s.toast && <div>{s.toast}</div>}</div>
    </div>
  )
}
