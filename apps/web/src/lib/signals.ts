// Made-up signals for showing what modulation looks like. Nothing here is received.
export interface Demo { id: string; name: string; text: string; make: (n: number, rate: number) => Float32Array }

const TAU = Math.PI * 2
/** The same "random" bits every time, so the picture holds still. */
const bits = (i: number, spread = 1) => ((Math.imul(i + 11, 2654435761) >>> 0) / 2 ** 32) * spread
const tone = (t: number) => 0.6 * Math.sin(TAU * 90 * t) + 0.4 * Math.sin(TAU * 210 * t)

const build = (sample: (t: number, i: number) => number) => (n: number, rate: number) => Float32Array.from({ length: n }, (_, i) => sample(i / rate, i))
/** A carrier whose frequency changes has to keep its phase, or it would click. */
const swept = (frequency: (t: number) => number) => (n: number, rate: number) => {
  let phase = 0
  return Float32Array.from({ length: n }, (_, i) => Math.sin((phase += (TAU * frequency(i / rate)) / rate)))
}
const C = 1500

export const DEMOS: Demo[] = [
  { id: 'am', name: 'AM', text: 'The strength of the wave follows the sound. Simple to receive, and the carrier in the middle costs most of the power. Used by shortwave stations and aircraft.', make: build((t) => 0.55 * (1 + 0.85 * tone(t)) * Math.sin(TAU * C * t)) },
  { id: 'fm', name: 'FM', text: 'The frequency follows the sound while the strength stays put, so most crackle is ignored. It takes more room.', make: swept((t) => C + 620 * tone(t)) },
  { id: 'ssb', name: 'SSB', text: 'AM with the carrier and one of its two mirror halves removed. All the power goes into the voice, so it reaches far.', make: build((t) => 0.6 * Math.sin(TAU * (C + 90) * t) + 0.4 * Math.sin(TAU * (C + 210) * t) + 0.3 * Math.sin(TAU * (C + 520) * t) * (Math.sin(TAU * 3 * t) > 0 ? 1 : 0)) },
  { id: 'cw', name: 'CW', text: 'A bare carrier switched on and off: Morse code. It can be made out far below where speech drowns.', make: build((t) => ('101110100011101010001011101000'[Math.floor(t * 34) % 30] === '1' ? Math.sin(TAU * C * t) : 0)) },
  { id: 'fsk', name: 'FSK', text: 'Two frequencies, one for 0 and one for 1. Sturdy and simple; pagers, telemetry and Bluetooth are built on it.', make: swept((t) => C + (bits(Math.floor(t * 60)) > 0.5 ? 380 : -380)) },
  { id: 'psk', name: 'PSK', text: 'The wave keeps its frequency but jumps in phase, and the jump is the message. Common from satellites.', make: build((t) => Math.sin(TAU * C * t + Math.floor(bits(Math.floor(t * 180), 4)) * (Math.PI / 2))) },
  { id: 'qam', name: 'QAM', text: 'Phase and strength both carry data, so each step holds many bits. Fast, but it needs a clean signal.', make: build((t) => { const s = Math.floor(t * 180); const i = Math.floor(bits(s, 4)) * 2 - 3; const q = Math.floor(bits(s + 999, 4)) * 2 - 3; return (i * Math.cos(TAU * C * t) + q * Math.sin(TAU * C * t)) / 4.3 }) },
  { id: 'ofdm', name: 'OFDM', text: 'Many slow carriers side by side instead of one fast one, so echoes do little harm. Wi-Fi, 4G, 5G and digital television use it.', make: build((t) => { let v = 0; const s = Math.floor(t * 40); for (let k = 0; k < 24; k++) v += Math.cos(TAU * (C - 960 + k * 80) * t + Math.floor(bits(s * 31 + k, 4)) * (Math.PI / 2)); return v / 11 }) },
  { id: 'lora', name: 'LoRa', text: 'Each symbol is a sweep up through the whole channel, starting at a different place. Slow, but it can be read from under the noise.', make: swept((t) => { const s = Math.floor(t * 6); const p = (t * 6 - s + bits(s)) % 1; return C - 700 + 1400 * p }) },
]

/** Strengths in decibels for one window, by the usual fast transform. */
export function spectrum(samples: Float32Array, start: number, size: number): Float32Array {
  const re = new Float32Array(size)
  const im = new Float32Array(size)
  for (let i = 0; i < size; i++) re[i] = (samples[start + i] ?? 0) * (0.5 - 0.5 * Math.cos((TAU * i) / (size - 1)))
  for (let i = 1, j = 0; i < size; i++) {
    let bit = size >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) [re[i], re[j]] = [re[j], re[i]]
  }
  for (let len = 2; len <= size; len <<= 1) {
    for (let i = 0; i < size; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const a = (-TAU * k) / len
        const x = re[i + k + len / 2] * Math.cos(a) - im[i + k + len / 2] * Math.sin(a)
        const y = re[i + k + len / 2] * Math.sin(a) + im[i + k + len / 2] * Math.cos(a)
        re[i + k + len / 2] = re[i + k] - x
        im[i + k + len / 2] = im[i + k] - y
        re[i + k] += x
        im[i + k] += y
      }
    }
  }
  return Float32Array.from({ length: size / 2 }, (_, i) => 20 * Math.log10(Math.hypot(re[i], im[i]) / (size / 4) + 1e-6))
}
