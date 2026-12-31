// The drawn maps: borders painted at whatever zoom is asked for, with nothing fetched.
import { Credit, Event, GeographicTilingScheme, type ImageryProvider, Math as CesiumMath, Rectangle } from 'cesium'
import type { Country } from './countries'

interface Look { sea: string; land: string; dots: string | null; border: string; glow: string; grid: string; gridStrong: string }

export const LOOKS: Record<'tactical' | 'scientific' | 'borders', Look> = {
  tactical: { sea: '#071018', land: '#12232b', dots: null, border: 'rgba(120,226,222,.75)', glow: 'rgba(60,180,190,.16)', grid: 'rgba(110,190,205,.07)', gridStrong: 'rgba(110,190,205,.16)' },
  borders: { sea: '', land: '', dots: null, border: 'rgba(235,245,248,.42)', glow: '', grid: '', gridStrong: '' },
  scientific: { sea: '#27506b', land: '#d3cfbb', dots: null, border: 'rgba(40,50,48,.85)', glow: 'rgba(255,255,255,.12)', grid: 'rgba(230,245,255,.16)', gridStrong: 'rgba(230,245,255,.42)' },
}

const SIZE = 512

export function drawnMap(countries: Country[], look: Look): ImageryProvider {
  const scheme = new GeographicTilingScheme()
  let dots: CanvasPattern | null = null

  const draw = (x: number, y: number, level: number) => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = SIZE
    const g = canvas.getContext('2d')!
    const r = scheme.tileXYToRectangle(x, y, level)
    const [west, south, east, north] = [r.west, r.south, r.east, r.north].map(CesiumMath.toDegrees)
    const sx = SIZE / (east - west)
    const sy = SIZE / (north - south)
    if (look.sea) {
      g.fillStyle = look.sea
      g.fillRect(0, 0, SIZE, SIZE)
    }

    // Lines of latitude and longitude, closer together further in.
    const step = level < 2 ? 15 : level < 4 ? 5 : level < 6 ? 1 : 0.25
    for (const [strong, style] of look.grid ? ([[false, look.grid], [true, look.gridStrong]] as const) : []) {
      g.strokeStyle = style
      g.lineWidth = 1
      g.beginPath()
      for (let lon = Math.ceil(west / step) * step; lon <= east; lon += step) {
        if ((Math.abs(lon % 90) < 1e-6) === strong) { g.moveTo((lon - west) * sx, 0); g.lineTo((lon - west) * sx, SIZE) }
      }
      for (let lat = Math.ceil(south / step) * step; lat <= north; lat += step) {
        if ((Math.abs(lat) < 1e-6) === strong) { g.moveTo(0, (north - lat) * sy); g.lineTo(SIZE, (north - lat) * sy) }
      }
      g.stroke()
    }

    const land = new Path2D()
    const edge = 4 / sx
    for (const c of countries) {
      for (const { box, rings } of c.shapes) {
        if (box[2] < west - edge || box[0] > east + edge || box[3] < south - edge || box[1] > north + edge) continue
        for (const ring of rings) {
          ring.forEach(([lon, lat], i) => {
            const px = (lon - west) * sx
            const py = (north - lat) * sy
            if (i) land.lineTo(px, py)
            else land.moveTo(px, py)
          })
          land.closePath()
        }
      }
    }
    g.lineJoin = 'round'
    if (look.land) {
      g.strokeStyle = look.glow
      for (const width of [9, 5]) {
        g.lineWidth = width
        g.stroke(land)
      }
      g.fillStyle = look.land
      g.fill(land, 'evenodd')
    }
    if (look.dots) {
      dots ??= dotPattern(g, look.dots)
      g.fillStyle = dots!
      g.fill(land, 'evenodd')
    }
    g.strokeStyle = look.border
    g.lineWidth = level < 2 ? 0.8 : 1.2
    g.stroke(land)
    return canvas
  }

  return {
    rectangle: Rectangle.MAX_VALUE, tileWidth: SIZE, tileHeight: SIZE, maximumLevel: 7, minimumLevel: 0, tilingScheme: scheme,
    errorEvent: new Event(), credit: new Credit('Borders: Natural Earth (public domain)'), hasAlphaChannel: !look.sea,
    getTileCredits: () => [], pickFeatures: () => undefined, requestImage: (x: number, y: number, level: number) => Promise.resolve(draw(x, y, level)),
  } as unknown as ImageryProvider
}

function dotPattern(g: CanvasRenderingContext2D, color: string) {
  const c = document.createElement('canvas')
  // A divisor of the tile size, so that the dots line up across tiles.
  c.width = c.height = 8
  const p = c.getContext('2d')!
  p.fillStyle = color
  p.beginPath()
  p.arc(4, 4, 1.3, 0, Math.PI * 2)
  p.fill()
  return g.createPattern(c, 'repeat')
}
