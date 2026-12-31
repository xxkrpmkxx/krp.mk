// A small map for the big cards: where it is, or the path it takes over the ground.
import { useEffect, useRef } from 'react'
import { countries } from '../globe/countries'
import { useGet } from '../lib/api'
import { place, record, type ElementRow } from '../lib/orbit'
import type { Card } from '../lib/types'

let land: Promise<ImageBitmap> | null = null
const W = 720
const H = 360
/** The world as dots, drawn once and shared by every card. */
function dotted(color: string): Promise<ImageBitmap> {
  land ??= countries().then((all) => {
    const mask = new OffscreenCanvas(W, H)
    const m = mask.getContext('2d', { willReadFrequently: true })!
    m.beginPath()
    for (const c of all) for (const s of c.shapes) for (const ring of s.rings) ring.forEach(([x, y], i) => (i ? m.lineTo((x + 180) * 2, (90 - y) * 2) : m.moveTo((x + 180) * 2, (90 - y) * 2)))
    m.fill('evenodd')
    const pixels = m.getImageData(0, 0, W, H).data
    const out = new OffscreenCanvas(W, H)
    const g = out.getContext('2d')!
    g.fillStyle = color
    for (let y = 3; y < H; y += 6) for (let x = 3; x < W; x += 6) if (pixels[(y * W + x) * 4 + 3] > 100) g.fillRect(x - 1.3, y - 1.3, 2.6, 2.6)
    return createImageBitmap(out)
  })
  return land
}

export const hasPlace = (c: Card) => c.lat !== null || (c.kind === 'satellite' && !!c.data.has_elements)

export function Locator({ card, color }: { card: Card; color: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const { data: rows } = useGet<ElementRow[]>(card.kind === 'satellite' ? 'satellites/elements' : null, { staleTime: Infinity })
  useEffect(() => {
    let gone = false
    void dotted('#3d6c74').then((world) => {
      const g = canvas.current?.getContext('2d')
      if (gone || !g) return
      g.clearRect(0, 0, W, H)
      g.drawImage(world, 0, 0)
      let at = card.lat !== null ? { lat: card.lat, lon: card.lon! } : null
      const row = rows?.find((r) => `sat:${r[0]}` === card.id)
      if (row) {
        const sat = record(row)
        const now = Date.now()
        const turn = ((2 * Math.PI) / sat.no) * 60_000
        g.strokeStyle = color
        g.lineWidth = 2.5
        g.beginPath()
        let last: number | null = null
        for (let i = 0; i <= 400; i++) {
          const p = place(sat, new Date(now + (i / 200 - 1) * turn))
          if (!p) continue
          const [x, y] = [(p.lon + 180) * 2, (90 - p.lat) * 2]
          if (last === null || Math.abs(x - last) > W / 2) g.moveTo(x, y)
          else g.lineTo(x, y)
          last = x
        }
        g.stroke()
        at = place(sat, new Date(now))
      }
      if (at) {
        const [x, y] = [(at.lon + 180) * 2, (90 - at.lat) * 2]
        g.fillStyle = '#fff'
        g.beginPath(); g.arc(x, y, 5.5, 0, 7); g.fill()
        g.strokeStyle = color
        g.lineWidth = 2.5
        g.beginPath(); g.arc(x, y, 14, 0, 7); g.stroke()
      }
    }, () => {})
    return () => void (gone = true)
  }, [card, color, rows])
  return <canvas ref={canvas} className="locator" width={W} height={H} role="img" aria-label={card.kind === 'satellite' ? 'Calculated path over the ground: the last turn and the next' : `Where it is on the map`} />
}
