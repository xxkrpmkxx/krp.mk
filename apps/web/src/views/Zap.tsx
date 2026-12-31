import { useEffect, useMemo, useRef, useState } from 'react'
import { useGet } from '../lib/api'
import { frequency, when } from '../lib/format'
import { address, RECEIVERS } from '../lib/receivers'
import { select, set } from '../lib/store'
import type { Card } from '../lib/types'
import { isLive, liveSignals, shuffle, THEMES, videoAddress, withTuning, type Channel, type Theme } from '../lib/zap'
import { Button, Failed, Loading, Out } from '../ui/parts'
import { ReceiverFrame } from '../ui/Receiver'

/** One channel at a time, like an old television: press Next and see what's out there. */
export function Zap() {
  const { data: made, error, refetch } = useGet<Channel[]>('zap', { staleTime: Infinity })
  const { data: signals } = useGet<Card[]>('signals', { staleTime: Infinity })
  const [theme, setTheme] = useState<Theme>('all')
  const [round, setRound] = useState(0)
  const [at, setAt] = useState(-1)
  const list = useMemo(() => (made && signals ? shuffle([...liveSignals(signals), ...withTuning(made)], theme) : []), [made, signals, theme, round])
  const channel = list[at]
  const start = (t: Theme) => { set({ playing: null, tuned: null }); setTheme(t); setRound((r) => r + 1); setAt(0) }
  const next = () => (at + 1 < list.length ? setAt(at + 1) : start(theme))
  const back = () => setAt(Math.max(0, at - 1))
  const keys = useRef({ next, back })
  keys.current = { next, back }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]') || (e.target as HTMLElement).matches('input, textarea, select')) return
      const act = { ArrowRight: 'next', ArrowDown: 'next', PageDown: 'next', ArrowLeft: 'back', ArrowUp: 'back', PageUp: 'back' }[e.key] as 'next' | 'back' | undefined
      if (act) { e.preventDefault(); keys.current[act]() }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])
  if (error) return <Failed error={error} retry={() => void refetch()} />
  if (!made || !signals) return <Loading />
  return (
    <div className="zap">
      <div className="zap-top" role="group" aria-label="What to zap through">{THEMES.map(([id, name]) => <button key={id} type="button" aria-pressed={at >= 0 && theme === id} onClick={() => start(id)}>{name}</button>)}</div>
      <div className="zap-stage">
        {channel ? <Stage key={`${round}:${channel.id}`} c={channel} /> : (
          <div className="zap-start">
            <h1>What's out there?</h1>
            <p>Secret radio signals, sounds from the deep, cameras in space and on mountain tops. Press Next until you get stuck.</p>
            <Button kind="primary" icon="zap" onClick={() => start('all')}>Start zapping</Button>
            <Button onClick={() => start('spooky')}>Only the spooky ones</Button>
          </div>
        )}
      </div>
      {channel && (
        <div className="zap-bar">
          <Button disabled={at === 0} onClick={back}>Back</Button>
          <div className="about" aria-live="polite">
            <div className="tags"><span className={`status ${isLive(channel) ? 'live' : ''}`}>{{ live: 'live', video: 'live', sound: 'recorded', satellite: 'recorded', picture: 'latest picture', page: 'own page', station: 'live' }[channel.kind]}</span><span className="place">{[channel.tuned && frequency(channel.tuned.hz), channel.place, channel.when && (channel.when.length > 4 ? when(channel.when) : channel.when)].filter(Boolean).join(' · ')}</span></div>
            <h2>{channel.title}</h2>
            <p>{channel.text}</p>
            <p className="how">{channel.kind === 'live' && `Shortwave comes and goes. ${channel.tuned!.hz < 7e6 ? 'This one is best after dark. ' : ''}`}{channel.credit && `${channel.credit}${channel.license ? `, ${channel.license}` : ''}. `}{channel.page && <Out href={channel.page}>Source</Out>}{channel.signal && <> <button type="button" className="textual" onClick={() => select(channel.signal!)}>The whole story</button></>}</p>
          </div>
          <Button kind="primary" className="zap-next" title="Right arrow" onClick={next}>Next</Button>
        </div>
      )}
    </div>
  )
}

/** Waits a moment first, so that zapping past doesn't knock on every door. */
function Stage({ c }: { c: Channel }) {
  const [here, setHere] = useState(false)
  useEffect(() => { const t = setTimeout(() => setHere(true), 400); return () => clearTimeout(t) }, [])
  if (!here) return <div className="big"><h2>{c.title}</h2></div>
  if (c.kind === 'live') return <ReceiverFrame receiver={RECEIVERS[0]} src={address(RECEIVERS[0], c.tuned!.hz, c.tuned!.mode)} />
  // YouTube refuses to play without knowing which site shows it.
  if (c.kind === 'video') return <iframe src={videoAddress(c)} title={c.title} allow="autoplay; encrypted-media; picture-in-picture; fullscreen" sandbox="allow-scripts allow-same-origin allow-popups allow-presentation" referrerPolicy="strict-origin-when-cross-origin" />
  if (c.kind === 'picture') return <Picture c={c} />
  if (c.kind === 'page') return <div className="big"><h2>{c.title}</h2><p>This camera only shows its pictures on its own page.</p><a className="button primary" href={c.page} target="_blank" rel="noopener noreferrer">Open the camera</a></div>
  if (c.kind === 'satellite') return <SatelliteSound c={c} />
  return <Sound src={c.src!} title={c.title} />
}

function Picture({ c }: { c: Channel }) {
  const [turn, setTurn] = useState(() => Date.now())
  const [failed, setFailed] = useState(false)
  useEffect(() => { const t = setInterval(() => setTurn(Date.now()), c.refresh! * 1000); return () => clearInterval(t) }, [c.refresh])
  return failed ? <p>The camera doesn't answer right now. Zap on.</p> : <img src={`${c.src}?t=${turn}`} alt={c.title} onError={() => setFailed(true)} />
}

function SatelliteSound({ c }: { c: Channel }) {
  const { data, error } = useGet<{ audio: string; start: string }[]>(`satellites/${c.norad}/recordings`, { staleTime: 3_600_000 })
  const pick = useMemo(() => data?.[Math.floor(Math.random() * data.length)], [data])
  if (error || (data && !pick)) return <p>No recording to be had right now. Zap on.</p>
  return pick ? <Sound src={pick.audio} title={c.title} note={`Recorded ${when(pick.start)}`} /> : <p>Looking for the latest pass…</p>
}

/** Plays it over and over and draws what is heard. */
function Sound({ src, title, note }: { src: string; title: string; note?: string }) {
  const audio = useRef<HTMLAudioElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [state, setState] = useState<'loading' | 'playing' | 'paused' | 'failed'>('loading')
  // Servers that don't allow the sound to be read still let it play, only without the picture.
  const [readable, setReadable] = useState(true)
  useEffect(() => {
    const el = audio.current!
    void el.play().catch((e: Error) => e.name === 'NotAllowedError' && setState('paused'))
    if (!readable) return
    const context = new AudioContext()
    const analyser = context.createAnalyser()
    analyser.fftSize = 1024
    context.createMediaElementSource(el).connect(analyser).connect(context.destination)
    void context.resume()
    const g = canvas.current!.getContext('2d')!
    const wave = new Uint8Array(analyser.fftSize)
    let raf = 0
    const draw = () => {
      raf = requestAnimationFrame(draw)
      const { clientWidth: w, clientHeight: h } = canvas.current!
      if (canvas.current!.width !== w || canvas.current!.height !== h) { canvas.current!.width = w; canvas.current!.height = h }
      analyser.getByteTimeDomainData(wave)
      // Older traces fade, as on a screen with afterglow.
      g.fillStyle = 'rgba(0,0,0,.14)'
      g.fillRect(0, 0, w, h)
      g.strokeStyle = '#7cf29a'
      g.lineWidth = 2
      g.beginPath()
      for (let i = 0; i < wave.length; i++) g.lineTo((i / (wave.length - 1)) * w, h / 2 + ((wave[i] - 128) / 128) * h * 0.42)
      g.stroke()
    }
    draw()
    return () => { cancelAnimationFrame(raf); el.pause(); void context.close() }
  }, [readable, src])
  return (
    <>
      <canvas ref={canvas} aria-hidden="true" />
      <audio key={String(readable)} ref={audio} src={src} crossOrigin={readable ? 'anonymous' : undefined} loop onPlaying={() => setState('playing')} onPause={() => setState('paused')} onError={() => (readable ? setReadable(false) : setState('failed'))} />
      <div className="big" style={{ alignSelf: 'end' }}>
        {state === 'failed' ? <p>This recording can't be played right now. Zap on.</p> : state === 'loading' ? <p>Listening…</p> : <Button icon={state === 'playing' ? 'pause' : 'play'} aria-label={`${state === 'playing' ? 'Pause' : 'Play'} ${title}`} onClick={() => void (state === 'playing' ? audio.current?.pause() : audio.current?.play())}>{state === 'playing' ? 'Pause' : 'Play'}</Button>}
        {note && <p>{note}</p>}
      </div>
    </>
  )
}
