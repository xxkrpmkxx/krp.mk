// Orbits from published elements with SGP4. Computed here, never fetched as positions.
import { degreesToRadians, ecfToLookAngles, eciToEcf, eciToGeodetic, gstime, jday, json2satrec, propagate, radiansToDegrees, shadowFraction, sunPos, type OMMJsonObject, type SatRec } from 'satellite.js'
import type { Category } from './store'

/** [number, name, category, orbit, has transmitter, epoch, then the elements] */
export type ElementRow = [number, string, Category, string, 0 | 1, string, ...number[]]

export interface Place { lat: number; lon: number; height: number; speed: number }
export interface Pass { start: number; peak: number; end: number; elevation: number; from: number; to: number; visible: boolean }

export function record(row: ElementRow): SatRec {
  const [id, name, , , , epoch, motion, eccentricity, inclination, node, perigee, anomaly, bstar, dot, ddot] = row
  return json2satrec({
    OBJECT_NAME: name, OBJECT_ID: '', EPOCH: epoch, MEAN_MOTION: motion, ECCENTRICITY: eccentricity, INCLINATION: inclination,
    RA_OF_ASC_NODE: node, ARG_OF_PERICENTER: perigee, MEAN_ANOMALY: anomaly, EPHEMERIS_TYPE: 0, CLASSIFICATION_TYPE: 'U',
    NORAD_CAT_ID: id, ELEMENT_SET_NO: 999, REV_AT_EPOCH: 0, BSTAR: bstar, MEAN_MOTION_DOT: dot, MEAN_MOTION_DDOT: ddot,
  } as OMMJsonObject)
}

/** Metres from the centre of the turning Earth, or null when the elements give no answer. */
export function fixed(sat: SatRec, time: Date, turn = gstime(time)): [number, number, number] | null {
  const p = propagate(sat, time)?.position
  if (!p || !Number.isFinite(p.x)) return null
  const e = eciToEcf(p, turn)
  return [e.x * 1000, e.y * 1000, e.z * 1000]
}

export function place(sat: SatRec, time: Date): Place | null {
  const state = propagate(sat, time)
  if (!state?.position || !state.velocity || !Number.isFinite(state.position.x)) return null
  const g = eciToGeodetic(state.position, gstime(time))
  const v = state.velocity
  return { lat: radiansToDegrees(g.latitude), lon: ((radiansToDegrees(g.longitude) + 540) % 360) - 180, height: g.height, speed: Math.hypot(v.x, v.y, v.z) }
}

/** One turn of the orbit, held still in space at this moment, so that it closes on itself. */
export function ring(sat: SatRec, time: Date, points = 240): [number, number, number][] {
  const turn = gstime(time)
  const period = ((2 * Math.PI) / sat.no) * 60_000
  const out: [number, number, number][] = []
  for (let i = 0; i <= points; i++) {
    const p = fixed(sat, new Date(time.getTime() + (i / points - 0.5) * period), turn)
    if (p) out.push(p)
  }
  return out
}

const sun = (time: Date) => sunPos(jday(time)).rsun

/** Times the satellite climbs above ten degrees, and whether an eye could see it then. */
export function passes(sat: SatRec, lat: number, lon: number, from: Date, hours = 48, limit = 6): Pass[] {
  const observer = { latitude: degreesToRadians(lat), longitude: degreesToRadians(lon), height: 0 }
  const look = (t: number) => {
    const time = new Date(t)
    const p = propagate(sat, time)?.position
    if (!p || !Number.isFinite(p.x)) return null
    const angles = ecfToLookAngles(observer, eciToEcf(p, gstime(time)))
    return { up: radiansToDegrees(angles.elevation), toward: radiansToDegrees(angles.azimuth), eci: p }
  }
  const darkAndLit = (t: number, eci: { x: number; y: number; z: number }) => {
    const time = new Date(t)
    const s = sun(time)
    const far = eciToEcf({ x: s.x * 149_597_870.7, y: s.y * 149_597_870.7, z: s.z * 149_597_870.7 }, gstime(time))
    return radiansToDegrees(ecfToLookAngles(observer, far).elevation) < -6 && shadowFraction(s, eci) < 0.5
  }
  const out: Pass[] = []
  let open: Pass | null = null
  const end = from.getTime() + hours * 3_600_000
  for (let t = from.getTime(); t < end && out.length < limit; t += 20_000) {
    const l = look(t)
    if (l && l.up >= 10) {
      open ??= { start: t, peak: t, end: t, elevation: 0, from: l.toward, to: l.toward, visible: false }
      open.end = t
      open.to = l.toward
      if (l.up > open.elevation) Object.assign(open, { elevation: l.up, peak: t })
      open.visible ||= darkAndLit(t, l.eci)
    } else if (open) {
      out.push(open)
      open = null
    }
  }
  return out
}

export const compass = (degrees: number) => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(degrees / 45) % 8]
