// One clock for the whole app. Live means it follows the real time.
import { useSyncExternalStore } from 'react'

export const HOUR = 3_600_000
export const DAY = 24 * HOUR
export const PAST = 7 * DAY
export const FUTURE = 2 * DAY

let base = Date.now()
let started = performance.now()
let rate = 1
let live = true
let version = 0
const listeners = new Set<() => void>()

const changed = () => {
  version++
  listeners.forEach((l) => l())
}

export const clock = {
  now: () => (live ? Date.now() : base + (performance.now() - started) * rate),
  get rate() { return rate },
  get live() { return live },
  goLive() {
    live = true
    rate = 1
    changed()
  },
  seek(time: number) {
    base = Math.min(Date.now() + FUTURE, Math.max(Date.now() - PAST, time))
    started = performance.now()
    live = false
    changed()
  },
  setRate(next: number) {
    base = clock.now()
    started = performance.now()
    live = false
    rate = next
    changed()
  },
  /** Stop at the edges instead of running into days there is no data for. */
  clamp() {
    const now = clock.now()
    if (!live && rate !== 0 && (now >= Date.now() + FUTURE || now <= Date.now() - PAST)) {
      clock.seek(now)
      clock.setRate(0)
    }
  },
  subscribe(l: () => void) {
    listeners.add(l)
    return () => void listeners.delete(l)
  },
}

/** Re-renders when the clock is changed, not as it ticks. */
export const useClock = () => useSyncExternalStore(clock.subscribe, () => version)

// Ticks once a second, and only while something is watching.
const tickers = new Set<() => void>()
let second = 0
let timer = 0
export function useSecond() {
  return useSyncExternalStore(
    (l) => {
      tickers.add(l)
      if (!timer) timer = window.setInterval(() => {
        second++
        tickers.forEach((t) => t())
      }, 1000)
      return () => {
        tickers.delete(l)
        if (!tickers.size) {
          clearInterval(timer)
          timer = 0
        }
      }
    },
    () => second,
  )
}
