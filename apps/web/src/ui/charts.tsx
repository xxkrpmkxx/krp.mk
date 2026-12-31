import { useState } from 'react'

interface Bar { key: string; value: number; label: string; part?: number }

/** Thin bars on one axis, with the value under the pointer spelled out. */
export function Bars({ bars, height = 92, color, partColor, max, unit, title, ticks }: { bars: Bar[]; height?: number; color: (b: Bar) => string; partColor?: string; max?: number; unit: string; title: string; ticks: [number, string][] }) {
  const [at, setAt] = useState<number | null>(null)
  const top = max ?? Math.max(1, ...bars.map((b) => b.value))
  const w = 100 / bars.length
  const shown = at === null ? null : bars[at]
  return (
    <figure className="chart">
      <figcaption>{shown ? <><b>{shown.value}</b> {unit}{shown.part !== undefined ? `, of which ${shown.part} in ransomware` : ''} · {shown.label}</> : title}</figcaption>
      <svg viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" style={{ height }} role="img" aria-label={`${title}. ${bars.length} bars, highest ${top}.`} onMouseLeave={() => setAt(null)}
        onMouseMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt(Math.min(bars.length - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * bars.length)))) }}>
        <line x1="0" x2="100" y1={height - 0.5} y2={height - 0.5} className="axis" />
        {bars.map((b, i) => {
          const h = (b.value / top) * (height - 6)
          const p = ((b.part ?? 0) / top) * (height - 6)
          return <g key={b.key} opacity={at === null || at === i ? 1 : 0.45}><rect x={i * w + w * 0.14} width={w * 0.72} y={height - 1 - h} height={h} fill={color(b)} />{p > 0 && <rect x={i * w + w * 0.14} width={w * 0.72} y={height - 1 - p} height={p} fill={partColor} />}</g>
        })}
      </svg>
      <div className="ticks">{ticks.map(([x, t]) => <span key={t} style={{ left: `${x}%` }}>{t}</span>)}</div>
    </figure>
  )
}

export function KpChart({ series }: { series: [string, number][] }) {
  const days = series.map(([t], i) => [i, t] as const).filter(([, t]) => t.slice(11, 13) === '00')
  return <Bars title="K index, every three hours (0–9)" unit="K index" max={9} bars={series.map(([t, v]) => ({ key: t, value: v, label: `${t.slice(0, 10)} ${t.slice(11, 16)} UTC` }))} color={(b) => (b.value >= 5 ? 'var(--amber)' : 'var(--cyan)')} ticks={days.map(([i, t]) => [(i / series.length) * 100, t.slice(8, 10) + '/' + t.slice(5, 7)])} />
}
