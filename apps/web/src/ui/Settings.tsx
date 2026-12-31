import { useState } from 'react'
import { globe } from '../globe/instance'
import { useGet } from '../lib/api'
import { coordinates } from '../lib/format'
import { set, useStore } from '../lib/store'
import { Button, Dialog, Note, Switch, Tabs } from './parts'

export function Settings() {
  const s = useStore((s) => s)
  const { data } = useGet<{ omarchy: Record<string, string> | null }>('theme')
  const [lat, setLat] = useState(s.observer ? String(s.observer.lat) : '')
  const [lon, setLon] = useState(s.observer ? String(s.observer.lon) : '')
  const close = () => set({ settings: false })
  const valid = lat.trim() !== '' && lon.trim() !== '' && Math.abs(Number(lat)) <= 90 && Math.abs(Number(lon)) <= 180
  const middle = () => { const v = globe()?.view(); if (v) { setLat(v.lat.toFixed(2)); setLon(v.lon.toFixed(2)) } }
  return (
    <Dialog title="Settings" onClose={close}>
      <h2>Settings</h2>
      <h3>Colours</h3>
      <Tabs label="Colours" value={s.theme} options={data?.omarchy ? [['krpmk', 'KRP.MK'], ['omarchy', 'Follow Omarchy']] as const : [['krpmk', 'KRP.MK']] as const} onChange={(theme) => set({ theme })} />
      <Switch label="Stars" on={s.effects} onChange={(effects) => set({ effects })} />
      <h3>Where you watch from</h3>
      <p>Used to work out when satellites pass over you. It's saved in this browser only and never sent anywhere. A place to the nearest tenth of a degree is enough.</p>
      <form className="two" onSubmit={(e) => { e.preventDefault(); if (valid) { set({ observer: { lat: Number(lat), lon: Number(lon) } }); close() } }}>
        <label className="field"><span>Latitude</span><input inputMode="decimal" value={lat} onChange={(e) => setLat(e.target.value)} placeholder="59.3" /></label>
        <label className="field"><span>Longitude</span><input inputMode="decimal" value={lon} onChange={(e) => setLon(e.target.value)} placeholder="18.1" /></label>
        <div className="actions"><Button icon="target" onClick={middle}>Middle of the map</Button><Button type="submit" kind="primary" disabled={!valid}>Save place</Button>{s.observer && <Button onClick={() => { set({ observer: null }); setLat(''); setLon('') }}>Forget it</Button>}</div>
      </form>
      {s.observer && <p className="hint">Saved: {coordinates(s.observer.lat, s.observer.lon)}</p>}
      <Note>There is no telemetry. This app talks to the sources you see under Sources, to NASA if you choose today's satellite picture, to the services listed under a place you watch, and to a radio station when you press Listen.</Note>
      <div className="actions end"><Button onClick={close}>Close</Button></div>
    </Dialog>
  )
}

const KEYS = [['1 – 9, 0', 'Change view'], ['Ctrl K or /', 'Search and commands'], ['S', 'Surprise me'], ['Space', 'Pause or run time'], ['N', 'Back to now'], ['L', 'Left panel'], ['F', 'Right panel'], ['T', 'Timeline'], ['Arrows, + −', 'Move the globe, when it has focus'], ['Esc', 'Close'], ['?', 'This list']]
export const Help = () => (
  <Dialog title="Keyboard shortcuts" onClose={() => set({ help: false })}><h2>Keyboard shortcuts</h2><dl className="keys">{KEYS.map(([k, t]) => <div key={k}><dt>{k}</dt><dd>{t}</dd></div>)}</dl><div className="actions end"><Button onClick={() => set({ help: false })}>Close</Button></div></Dialog>
)
