import { useEffect, useRef, useState } from 'react'
import { select, set, useStore, type Playing } from '../lib/store'
import { Button, Icon } from './parts'

export const play = (playing: Playing) => set({ playing, tuned: null })

/** Sound only ever starts because somebody pressed Listen. */
export function Player() {
  const playing = useStore((s) => s.playing)
  const audio = useRef<HTMLAudioElement>(null)
  const [state, setState] = useState<'connecting' | 'playing' | 'paused' | 'failed'>('connecting')
  const [volume, setVolume] = useState(() => Number(localStorage.getItem('krpmk.volume') ?? 0.8))
  const start = () => {
    setState('connecting')
    audio.current?.play().catch((e: Error) => e.name !== 'AbortError' && setState('failed'))
  }
  useEffect(() => {
    if (playing && audio.current) {
      audio.current.src = playing.stream
      start()
    }
  }, [playing])
  useEffect(() => {
    if (audio.current) audio.current.volume = volume
    localStorage.setItem('krpmk.volume', String(volume))
  }, [volume, playing])
  if (!playing) return null
  const stop = () => {
    // Pausing alone keeps the connection to the broadcaster open.
    audio.current?.removeAttribute('src')
    audio.current?.load()
    set({ playing: null })
  }
  return (
    <div className="player" role="region" aria-label="Radio player">
      <audio ref={audio} onPlaying={() => setState('playing')} onWaiting={() => setState('connecting')} onPause={() => setState('paused')} onError={() => audio.current?.getAttribute('src') && setState('failed')} />
      <Button icon={state === 'playing' ? 'pause' : 'play'} kind="primary" aria-label={state === 'playing' ? 'Pause' : 'Play'} onClick={() => (state === 'playing' ? audio.current?.pause() : start())} />
      <button type="button" className="player-name" onClick={() => select(playing.id)}><b>{playing.title}</b><span role="status">{{ connecting: 'Connecting…', playing: playing.place || 'Playing', paused: 'Paused', failed: 'This stream can’t be played right now' }[state]}</span></button>
      <label className="volume"><Icon name="radio" /><input type="range" min={0} max={1} step={0.02} value={volume} aria-label="Volume" onChange={(e) => setVolume(Number(e.target.value))} /></label>
      <Button icon="close" kind="ghost" aria-label="Stop and close" onClick={stop} />
    </div>
  )
}
