// Moves thousands of satellites without holding up the picture.
import { gstime, propagate, type SatRec } from 'satellite.js'
import { record, type ElementRow } from '../lib/orbit'

let satellites: SatRec[] = []

self.onmessage = (event: MessageEvent<{ rows?: ElementRow[]; time?: number; reuse?: Float32Array }>) => {
  const { rows, time } = event.data
  if (rows) satellites = rows.map(record)
  if (time === undefined) return
  const at = new Date(time)
  const turn = gstime(at)
  const cos = Math.cos(turn)
  const sin = Math.sin(turn)
  const reuse = event.data.reuse
  const out = reuse && reuse.length === satellites.length * 3 ? reuse : new Float32Array(satellites.length * 3)
  for (let i = 0; i < satellites.length; i++) {
    const p = propagate(satellites[i], at)?.position
    if (p && Number.isFinite(p.x)) {
      out[i * 3] = (p.x * cos + p.y * sin) * 1000
      out[i * 3 + 1] = (p.y * cos - p.x * sin) * 1000
      out[i * 3 + 2] = p.z * 1000
    } else {
      out[i * 3] = NaN
    }
  }
  self.postMessage({ time, positions: out }, { transfer: [out.buffer] })
}
