import { get } from '../lib/api'

export interface Country {
  iso: string | null; name: string; short: string; rank: number; label: [number, number]; continent: string
  /** Outer ring first, then holes, with the box around it. */
  shapes: { box: [number, number, number, number]; rings: [number, number][][] }[]
}

let loading: Promise<Country[]> | null = null

export function countries(): Promise<Country[]> {
  loading ??= get<{ features: { properties: Omit<Country, 'shapes'>; geometry: { type: string; coordinates: unknown } }[] }>('geo/countries').then((world) =>
    world.features.map(({ properties, geometry }) => ({
      ...properties,
      shapes: ((geometry.type === 'MultiPolygon' ? geometry.coordinates : [geometry.coordinates]) as [number, number][][][]).map((rings) => {
        let [w, s, e, n] = [180, 90, -180, -90]
        for (const [x, y] of rings[0]) {
          w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y)
        }
        return { box: [w, s, e, n] as [number, number, number, number], rings }
      }),
    })),
  )
  loading.catch(() => (loading = null))
  return loading
}

const inside = (x: number, y: number, ring: [number, number][]) => {
  let hit = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit
  }
  return hit
}

export function countryAt(all: Country[], lat: number, lon: number): Country | null {
  return all.find((c) => c.shapes.some(({ box, rings }) =>
    lon >= box[0] && lon <= box[2] && lat >= box[1] && lat <= box[3] && inside(lon, lat, rings[0]) && !rings.slice(1).some((h) => inside(lon, lat, h)))) ?? null
}
