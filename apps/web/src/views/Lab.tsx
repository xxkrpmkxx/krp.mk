import { useEffect, useRef, useState } from 'react'
import { DEMOS, spectrum } from '../lib/signals'
import { Button, Note, StatusTag } from '../ui/parts'

const RATE = 8000
const SIZE = 256

export function Lab() {
  const [id, setId] = useState('am')
  const demo = DEMOS.find((d) => d.id === id)!
  const wave = useRef<HTMLCanvasElement>(null)
  const fall = useRef<HTMLCanvasElement>(null)
  const sound = useRef<AudioContext | null>(null)
  useEffect(() => {
    const samples = demo.make(RATE * 2, RATE)
    const w = wave.current!
    const g = w.getContext('2d')!
    const css = getComputedStyle(document.documentElement)
    g.clearRect(0, 0, w.width, w.height)
    g.strokeStyle = css.getPropertyValue('--green')
    g.lineWidth = 2
    g.beginPath()
    // Sampled much finer than the sound, or the curve would look like a saw.
    const fine = demo.make(3600, 60_000)
    const count = 1800
    for (let i = 0; i < count; i++) g.lineTo((i / (count - 1)) * w.width, w.height / 2 - fine[i + 1200] * w.height * 0.42)
    g.stroke()

    const f = fall.current!
    const p = f.getContext('2d')!
    const image = p.createImageData(f.width, f.height)
    // 0 to 3 kHz across, time downwards.
    const top = Math.floor((3000 / RATE) * SIZE)
    for (let y = 0; y < f.height; y++) {
      const line = spectrum(samples, Math.floor((y / f.height) * (samples.length - SIZE)), SIZE)
      for (let x = 0; x < f.width; x++) {
        const v = Math.max(0, Math.min(1, (line[Math.floor((x / f.width) * top)] + 62) / 58))
        const at = (y * f.width + x) * 4
        // One hue, darker to lighter.
        image.data.set([6 + 190 * v ** 3, 14 + 225 * v ** 1.3, 22 + 205 * v ** 1.1, 255], at)
      }
    }
    p.putImageData(image, 0, 0)
  }, [demo])
  useEffect(() => () => void sound.current?.close(), [])
  const listen = () => {
    void sound.current?.close()
    const context = (sound.current = new AudioContext())
    const samples = demo.make(RATE * 2, RATE)
    const buffer = context.createBuffer(1, samples.length, RATE)
    buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0)
    const source = context.createBufferSource()
    const quiet = context.createGain()
    quiet.gain.value = 0.12
    source.buffer = buffer
    source.connect(quiet).connect(context.destination)
    source.start()
  }
  return (
    <div className="page">
      <header className="page-head"><div><h1>Lab</h1><p>See how information is laid onto a radio wave.</p></div></header>
      <section className="demos">
        <div className="demo-list" role="group" aria-label="Kinds of modulation">{DEMOS.map((d) => <button key={d.id} type="button" aria-pressed={d.id === id} onClick={() => setId(d.id)}>{d.name}</button>)}</div>
        <div className="demo-view">
          <div className="demo-head"><h2>{demo.name}</h2><StatusTag status="demo" /><span className="grow" /><Button icon="play" onClick={listen}>Hear it</Button></div>
          <p>{demo.text}</p>
          <h3>The wave</h3><canvas ref={wave} width={1100} height={150} role="img" aria-label={`Demonstration waveform of ${demo.name}`} />
          <h3>Waterfall</h3><canvas ref={fall} width={550} height={220} role="img" aria-label={`Demonstration waterfall of ${demo.name}: frequency across, time downwards`} />
          <div className="axis-text"><span>0 kHz</span><span>Frequency, time running down</span><span>3 kHz</span></div>
          <Note>Generated on your computer to explain the idea. No receiver is involved.</Note>
        </div>
      </section>
      <section><h2>Your own receiver</h2><p className="measure">This version doesn't talk to radio hardware yet. RTL-SDR, live spectrum and I/Q files are planned for the next phase. Nothing here transmits, and nothing you measure will be shared by itself.</p></section>
    </div>
  )
}
