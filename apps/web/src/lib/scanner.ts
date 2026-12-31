import type { Mode } from './receivers'
import { BANDS, dial, find, power, stops, type Band, type Found } from './scan'

export type State = 'off' | 'connecting' | 'on' | 'failed'
/** How long to gather a band's spectrum before trusting it. */
const SETTLE = 2600

/** Holds the connection to the receiver, the sound, and where the scan has got to. */
export class Scanner {
  state: State = 'off'
  problem = ''
  receiver = ''
  band: Band = BANDS[0]
  everywhere = false
  found: Found[] = []
  khz = 0
  mode: Mode = 'am'
  auto = false
  dwell = 8
  level = -127
  low = 0
  span = 0
  line: Float32Array | null = null
  onLine: ((line: Uint8Array, low: number, span: number) => void) | null = null
  private ws: WebSocket | null = null
  private context: AudioContext | null = null
  private gain: GainNode | null = null
  private rate = 12_000
  private at = 0
  private since = 0
  private timer = 0
  private listeners = new Set<() => void>()
  version = 0

  subscribe = (l: () => void) => { this.listeners.add(l); return () => void this.listeners.delete(l) }
  snapshot = () => this.version
  private tell() { this.version++; for (const l of this.listeners) l() }

  start(address: string, band: Band, volume: number) {
    this.stop()
    this.state = 'connecting'
    this.problem = ''
    this.context = new AudioContext()
    this.gain = this.context.createGain()
    this.gain.gain.value = volume
    this.gain.connect(this.context.destination)
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/scanner`)
    this.ws = ws
    ws.binaryType = 'arraybuffer'
    ws.onopen = () => { ws.send(JSON.stringify({ address })); this.look(band) }
    ws.onmessage = (e) => this.ws === ws && (typeof e.data === 'string' ? this.word(JSON.parse(e.data)) : this.data(e.data))
    ws.onclose = (e) => {
      if (this.ws !== ws) return
      this.fail(this.problem || (e.code === 4409 ? 'The scanner was started in another window' : 'The connection was closed'))
    }
    this.auto = true
    this.tell()
  }

  stop() {
    const ws = this.ws
    this.ws = null
    ws?.close()
    clearTimeout(this.timer)
    void this.context?.close()
    this.context = null
    this.auto = false
    this.state = 'off'
    this.found = []
    this.line = null
    this.tell()
  }

  private fail(problem: string) {
    this.stop()
    this.state = 'failed'
    this.problem = problem
    this.tell()
  }

  private say(what: object) { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(what)) }

  private word(m: { type: string; name?: string; rate?: number; message?: string }) {
    if (m.type === 'connected') { this.receiver = m.name!; this.state = 'on' }
    if (m.type === 'rate') this.rate = m.rate!
    if (m.type === 'error') this.problem = m.message!
    this.tell()
  }

  /** Move to a band and see what's there. */
  look(band: Band) {
    this.band = band
    this.found = []
    this.line = null
    this.since = 0
    this.khz = 0
    clearTimeout(this.timer)
    this.say({ low: band.low, high: band.high })
    this.tell()
  }

  tune(khz: number, mode: Mode = this.band.mode) {
    this.khz = khz
    this.mode = mode
    // What is already on its way belongs to the last station.
    this.at = 0
    this.say({ hz: Math.round((mode === this.band.mode ? dial(khz, this.band) : khz) * 1000), mode })
    this.wait()
    this.tell()
  }

  private wait() {
    clearTimeout(this.timer)
    if (this.auto) this.timer = window.setTimeout(() => this.next(), this.dwell * 1000)
  }

  hold() { this.auto = false; clearTimeout(this.timer); this.tell() }
  go() { this.auto = true; this.next() }
  setDwell(seconds: number) { this.dwell = seconds; this.wait(); this.tell() }
  setVolume(volume: number) { if (this.gain) this.gain.gain.value = volume }

  next(step: 1 | -1 = 1) {
    if (this.state !== 'on') return
    this.refresh()
    const list = this.found
    const beyond = step > 0 ? list.find((f) => f.khz > this.khz + 0.5) : list.findLast((f) => f.khz < this.khz - 0.5)
    if (beyond) return this.tune(beyond.khz)
    if (this.everywhere) return this.look(BANDS[(BANDS.indexOf(this.band) + step + BANDS.length) % BANDS.length])
    const round = step > 0 ? list[0] : list.at(-1)
    if (round) this.tune(round.khz)
    else this.wait()
  }

  private refresh() { if (this.line) this.found = stops(find(this.line, this.low, this.span, this.band), this.band) }

  private data(buffer: ArrayBuffer) {
    const view = new DataView(buffer)
    if (view.getUint8(0) === 65) {
      this.level = view.getFloat32(4, true)
      return this.play(new Int16Array(buffer, 8))
    }
    const low = view.getFloat32(4, true)
    const span = view.getFloat32(8, true)
    const bytes = new Uint8Array(buffer, 12)
    // The first lines after a move still show the place before.
    if (low > this.band.low + 1 || low + span < this.band.high - 1 || (span > 940 * 2 && span > (this.band.high - this.band.low) * 4)) return
    if (!this.line || low !== this.low || span !== this.span) {
      this.line = Float32Array.from(bytes, power)
      this.low = low
      this.span = span
      this.since = performance.now()
    } else for (let i = 0; i < bytes.length; i++) this.line[i] += (power(bytes[i]) - this.line[i]) * 0.08
    this.onLine?.(bytes, low, span)
    if (this.since && performance.now() - this.since > SETTLE) {
      this.since = 0
      this.refresh()
      if (!this.khz && this.auto) this.found.length || !this.everywhere ? this.next() : (this.timer = window.setTimeout(() => this.next(), 800))
      this.tell()
    }
  }

  private play(pcm: Int16Array) {
    const c = this.context
    if (!c || !this.gain || !pcm.length) return
    const buffer = c.createBuffer(1, pcm.length, this.rate)
    const out = buffer.getChannelData(0)
    for (let i = 0; i < pcm.length; i++) out[i] = pcm[i] / 32768
    const source = c.createBufferSource()
    source.buffer = buffer
    source.connect(this.gain)
    // A little in hand evens out the network. Too far behind, and it starts afresh.
    if (this.at < c.currentTime || this.at > c.currentTime + 1.5) this.at = c.currentTime + 0.25
    source.start(this.at)
    this.at += buffer.duration
  }
}
