// Hand-rolled SVG charts — no charting dependency, tiny and crisp on mobile.
// Drawn at the width they're given (not scaled), so text stays its real size.

import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { shortDate } from './format'

/** One value at a moment in time (ms). */
export interface TimePoint {
  t: number
  y: number
}

/** Bad data can't be drawn, and must not take the screen down with it. */
const drawable = (p: TimePoint) => Number.isFinite(p.y) && !Number.isNaN(new Date(p.t).getTime())

/** The rendered width of an element, kept up to date. */
function useWidth(initial: number): [RefObject<HTMLDivElement>, number] {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(initial)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const read = () => el.clientWidth > 0 && setWidth(el.clientWidth)
    read()
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, width]
}

/**
 * A word-sized trend: the line and where it is now, nothing else. Spaced by
 * date, so a holiday shows as one. Decorative — the number beside it speaks.
 */
export function Sparkline({
  points: all,
  color = 'var(--accent-ink)',
  width = 110,
  height = 36,
}: {
  points: TimePoint[]
  color?: string
  width?: number
  height?: number
}) {
  const points = all.filter(drawable)
  if (points.length === 0) return null
  const pad = 5
  const ys = points.map((p) => p.y)
  const min = Math.min(...ys)
  const max = Math.max(...ys)
  const t0 = points[0].t
  const t1 = points[points.length - 1].t
  const at = points.map((p) => ({
    x: t1 > t0 ? pad + ((p.t - t0) / (t1 - t0)) * (width - pad * 2) : width - pad,
    y: max > min ? height - pad - ((p.y - min) / (max - min)) * (height - pad * 2) : height / 2,
  }))
  const end = at[at.length - 1]
  return (
    <svg width={width} height={height} aria-hidden="true" style={{ display: 'block' }}>
      {at.length > 1 && (
        <polyline
          points={at.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}
          fill="none"
          stroke={color}
          strokeWidth={2}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      )}
      <circle cx={end.x} cy={end.y} r={4.5} fill="var(--surface)" />
      <circle cx={end.x} cy={end.y} r={3} fill={color} />
    </svg>
  )
}

/** Rounded top, square baseline — a single path so the fill is one shape. */
function barPath(x: number, y: number, w: number, h: number): string {
  const r = Math.min(4, w / 2, h)
  const f = (n: number) => n.toFixed(1)
  return (
    `M${f(x)},${f(y + h)}L${f(x)},${f(y + r)}Q${f(x)},${f(y)} ${f(x + r)},${f(y)}` +
    `L${f(x + w - r)},${f(y)}Q${f(x + w)},${f(y)} ${f(x + w)},${f(y + r)}` +
    `L${f(x + w)},${f(y + h)}Z`
  )
}

export interface Column {
  label: string
  value: number
  /** Draw this column in the accent hue; the rest recede in gray. */
  highlight?: boolean
}

/**
 * A small column chart for a single trend series (e.g. weekly volume). One
 * column at a time carries its value and label: the highlighted one, or the
 * one you tap or slide to.
 */
export function BarChart({
  columns,
  label,
  height = 132,
  color = 'var(--accent)',
  formatValue = (v: number) => String(Math.round(v)),
}: {
  columns: Column[]
  /** What the columns are, for a screen reader. */
  label: string
  height?: number
  color?: string
  formatValue?: (v: number) => string
}) {
  const [ref, W] = useWidth(320)
  const [picked, setPicked] = useState<number | null>(null)
  if (columns.length === 0) return <div className="center-empty small">No data yet.</div>

  const padT = 20 // room for the value label above a column
  const padB = 20 // room for the x-axis labels
  const max = Math.max(1, ...columns.map((c) => c.value))
  const plotH = height - padT - padB
  const baseY = padT + plotH
  const band = W / columns.length
  const barW = Math.max(4, Math.min(24, band - 6)) // ≤24px, ≥6px of air between bars

  const hi = columns.findIndex((c) => c.highlight)
  const last = columns.length - 1
  const active = picked ?? (hi >= 0 ? hi : last)
  const anchor = (i: number) => (i <= 1 ? 'start' : i >= last - 1 ? 'end' : 'middle')
  const anchorX = (i: number) => {
    const cx = band * i + band / 2
    return i <= 1 ? cx - barW / 2 : i >= last - 1 ? cx + barW / 2 : cx
  }
  const pick = (e: React.PointerEvent<SVGSVGElement>) => {
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left
    setPicked(Math.max(0, Math.min(last, Math.floor(x / band))))
  }
  const summary = columns.map((c) => `${c.label} ${formatValue(c.value)}`).join(', ')

  return (
    <div ref={ref}>
      <svg
        className="chart-hit"
        width={W}
        height={height}
        role="img"
        aria-label={`${label}: ${summary}`}
        onPointerDown={pick}
        onPointerMove={pick}
        onPointerLeave={(e) => e.pointerType === 'mouse' && setPicked(null)}
      >
        <line x1={0} x2={W} y1={baseY} y2={baseY} stroke="var(--border-strong)" strokeWidth={1} />
        {columns.map((c, i) => {
          const h = (c.value / max) * plotH
          const y = baseY - h
          return (
            <g key={i}>
              {h > 0.5 && (
                <path
                  d={barPath(band * i + band / 2 - barW / 2, y, barW, h)}
                  fill={i === active ? color : 'var(--border-strong)'}
                />
              )}
              {i === active && (
                <text
                  x={anchorX(i)}
                  y={y - 6}
                  className="chart-text strong"
                  textAnchor={anchor(i)}
                >
                  {formatValue(c.value)}
                </text>
              )}
            </g>
          )
        })}
        <text x={anchorX(active)} y={height - 5} className="chart-text" textAnchor={anchor(active)}>
          {columns[active].label}
        </text>
        {active > 3 && (
          <text x={anchorX(0)} y={height - 5} className="chart-text">
            {columns[0].label}
          </text>
        )}
      </svg>
    </div>
  )
}

export interface GoalWeek {
  /** ISO of the week's Monday. */
  weekStart: string
  workouts: number
  goal: number
  current: boolean
  /** Before the first workout ever — left blank rather than shown as a miss. */
  before?: boolean
}

/** Workouts per week as bars against the goal each week had. */
export function WeekBars({ weeks, height = 124 }: { weeks: GoalWeek[]; height?: number }) {
  const [ref, W] = useWidth(320)
  if (!weeks.length) return null
  const padT = 18
  const padB = 20
  const padR = 46 // the goal's name, at the end of its line
  const plotW = W - padR
  const plotH = height - padT - padB
  const baseY = padT + plotH
  const max = Math.max(1, ...weeks.map((w) => Math.max(w.workouts, w.goal)))
  const band = plotW / weeks.length
  const barW = Math.min(24, band - 8)
  const yAt = (v: number) => baseY - (v / max) * plotH
  // The goal as it stood week by week — one step per change.
  const goalLine = weeks
    .map((w, i) => `${i ? 'L' : 'M'}${band * i},${yAt(w.goal)}L${band * (i + 1)},${yAt(w.goal)}`)
    .join('')
  const goal = weeks[weeks.length - 1].goal
  const summary = weeks
    .filter((w) => !w.before)
    .map((w) => `${w.current ? 'this week' : shortDate(w.weekStart)} ${w.workouts} of ${w.goal}`)
    .join(', ')
  return (
    <div ref={ref}>
      <svg
        width={W}
        height={height}
        role="img"
        aria-label={`Workouts each week against your goal: ${summary}`}
        style={{ display: 'block' }}
      >
        <line x1={0} x2={plotW} y1={baseY} y2={baseY} stroke="var(--border-strong)" />
        {weeks.map((w, i) => {
          if (w.before) return null
          const cx = band * i + band / 2
          const y = yAt(w.workouts)
          return (
            <g key={w.weekStart}>
              {w.workouts > 0 && (
                <path
                  d={barPath(cx - barW / 2, y, barW, baseY - y)}
                  fill={w.workouts >= w.goal ? 'var(--accent)' : 'var(--border-strong)'}
                />
              )}
            </g>
          )
        })}
        <path
          d={goalLine}
          fill="none"
          stroke="var(--muted)"
          strokeWidth={1.5}
          strokeDasharray="6 4"
        />
        <text x={plotW + 6} y={yAt(goal) + 4} className="chart-text">
          goal {goal}
        </text>
        {weeks.map((w, i) =>
          w.before ? null : (
            <text
              key={w.weekStart}
              x={band * i + band / 2}
              y={Math.min(yAt(w.workouts), baseY) - 6}
              className="chart-text strong halo"
              textAnchor="middle"
            >
              {w.workouts}
            </text>
          ),
        )}
        <text x={2} y={height - 5} className="chart-text">
          {shortDate(weeks[0].weekStart)}
        </text>
        <text x={plotW} y={height - 5} className="chart-text" textAnchor="end">
          this week
        </text>
      </svg>
    </div>
  )
}

/** Clean tick values covering lo…hi: whole-number-ish steps, 2–4 intervals. */
export function niceTicks(lo: number, hi: number, minStep = 1): number[] {
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || !(minStep > 0)) return []
  if (hi - lo < minStep) {
    const mid = (hi + lo) / 2
    lo = mid - minStep
    hi = mid + minStep
  }
  const raw = (hi - lo) / 3
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = Math.max(
    minStep,
    [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw - 1e-9) ?? 10 * mag,
  )
  const out: number[] = []
  const from = Math.floor(lo / step + 1e-9)
  // Never more than a few: the limit is for numbers too big to add a step to.
  for (let i = 0; i < 10; i++) {
    const v = (from + i) * step
    out.push(Math.round(v * 1000) / 1000)
    if (v >= hi - 1e-9) break
  }
  return out
}

const DAY = 86_400_000

/** Labels along the time axis: month starts on a long span, else both ends. */
export function timeTicks(t0: number, t1: number): { t: number; label: string }[] {
  if (!drawable({ t: t0, y: 0 }) || !drawable({ t: t1, y: 0 })) return []
  if (t1 - t0 < 62 * DAY) {
    return t1 - t0 < DAY
      ? [{ t: t0, label: shortDate(t0) }]
      : [t0, t1].map((t) => ({ t, label: shortDate(t) }))
  }
  const months: Date[] = []
  const d = new Date(t0)
  d.setHours(0, 0, 0, 0)
  d.setDate(1)
  d.setMonth(d.getMonth() + 1)
  while (d.getTime() <= t1) {
    months.push(new Date(d))
    d.setMonth(d.getMonth() + 1)
  }
  const every = Math.ceil(months.length / 5)
  return months
    .filter((_, i) => i % every === 0)
    .map((m) => ({
      t: m.getTime(),
      label: m.toLocaleDateString(undefined, {
        month: 'short',
        ...(months.length > 11 ? { year: '2-digit' } : {}),
      }),
    }))
}

/**
 * One series over real time. The readout above the plot shows the latest value
 * until you tap or drag across it; the axis starts where the data does, so the
 * line is never filled down to a baseline that isn't zero.
 */
export function LineChart({
  points: all,
  label,
  color = 'var(--accent-ink)',
  height = 170,
  formatY = (v: number) => String(Math.round(v)),
  formatTick = formatY,
  minStep = 1,
}: {
  points: TimePoint[]
  /** What the line is, e.g. "Estimated 1RM". */
  label: string
  color?: string
  height?: number
  /** The value in the readout, with its unit. */
  formatY?: (v: number) => string
  /** The same on the axis, where the unit can go. */
  formatTick?: (v: number) => string
  /** Smallest gap between axis ticks. */
  minStep?: number
}) {
  const [ref, W] = useWidth(320)
  const [picked, setPicked] = useState<number | null>(null)
  const points = all.filter(drawable)
  if (points.length === 0) return <div className="center-empty small">No data yet.</div>

  const ys = points.map((p) => p.y)
  const ticks = niceTicks(Math.min(...ys), Math.max(...ys), minStep)
  const tickLabels = ticks.map(formatTick)
  const lo = ticks[0]
  const hi = ticks[ticks.length - 1]
  const last = points.length - 1
  const t0 = points[0].t
  const t1 = points[last].t

  // "%" and "+" are wider than digits
  const labelW = (l: string) => [...l].reduce((w, c) => w + (c === '%' || c === '+' ? 10.5 : 7.2), 0)
  const padL = Math.max(...tickLabels.map(labelW)) + 10
  const padR = 8
  const padT = 8
  const padB = 22
  const plotW = Math.max(40, W - padL - padR)
  const plotH = height - padT - padB
  const xAt = (t: number) => padL + (t1 > t0 ? ((t - t0) / (t1 - t0)) * plotW : plotW / 2)
  const yAt = (v: number) => padT + (1 - (v - lo) / (hi - lo)) * plotH

  const active = Math.min(picked ?? last, last)
  const sel = points[active]
  const pick = (e: React.PointerEvent<SVGSVGElement>) => {
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left
    let best = 0
    points.forEach((p, i) => {
      if (Math.abs(xAt(p.t) - x) < Math.abs(xAt(points[best].t) - x)) best = i
    })
    setPicked(best)
  }
  const onKey = (e: React.KeyboardEvent) => {
    const to =
      e.key === 'ArrowLeft' ? active - 1
      : e.key === 'ArrowRight' ? active + 1
      : e.key === 'Home' ? 0
      : e.key === 'End' ? last
      : null
    if (to == null) return
    e.preventDefault()
    setPicked(Math.max(0, Math.min(last, to)))
  }
  const say = (p: TimePoint) => `${formatY(p.y)} on ${shortDate(p.t)}`
  const summary =
    points.length === 1
      ? `${label}: ${say(points[0])}.`
      : `${label}, ${points.length} sessions: from ${say(points[0])} to ${say(points[last])}. ` +
        `Best ${formatY(Math.max(...ys))}.`

  return (
    <div
      ref={ref}
      className="line-chart"
      {...(points.length > 1
        ? {
            role: 'slider',
            tabIndex: 0,
            'aria-valuemin': 1,
            'aria-valuemax': points.length,
            'aria-valuenow': active + 1,
            'aria-valuetext': say(sel),
            onKeyDown: onKey,
          }
        : { role: 'img' })}
      aria-label={summary}
    >
      <div className="chart-readout" aria-hidden="true">
        <b>{formatY(sel.y)}</b>
        <span>{active === last ? `latest, ${shortDate(sel.t)}` : shortDate(sel.t)}</span>
      </div>
      <svg
        className="chart-hit"
        width={W}
        height={height}
        aria-hidden="true"
        onPointerDown={pick}
        onPointerMove={pick}
        onPointerLeave={(e) => e.pointerType === 'mouse' && setPicked(null)}
      >
        {ticks.map((v, i) => (
          <g key={v}>
            <line x1={padL} x2={W - padR} y1={yAt(v)} y2={yAt(v)} stroke="var(--border)" />
            {tickLabels[i] !== tickLabels[i - 1] && (
              <text x={padL - 8} y={yAt(v) + 4} className="chart-text" textAnchor="end">
                {tickLabels[i]}
              </text>
            )}
          </g>
        ))}
        {timeTicks(t0, t1).map((tick, i, all) => {
          const x = xAt(tick.t)
          const ends = t1 - t0 < 62 * DAY && all.length === 2
          return (
            <text
              key={tick.t}
              x={x}
              y={height - 5}
              className="chart-text"
              textAnchor={ends ? (i === 0 ? 'start' : 'end') : x > W - 24 ? 'end' : 'middle'}
            >
              {tick.label}
            </text>
          )
        })}
        {points.length > 1 && (
          <line
            x1={xAt(sel.t)}
            x2={xAt(sel.t)}
            y1={padT}
            y2={padT + plotH}
            stroke={picked == null ? 'none' : 'var(--faint)'}
          />
        )}
        <polyline
          points={points.map((p) => `${xAt(p.t).toFixed(1)},${yAt(p.y).toFixed(1)}`).join(' ')}
          fill="none"
          stroke={color}
          strokeWidth={2}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {plotW / points.length > 10 &&
          points.map((p, i) => <circle key={i} cx={xAt(p.t)} cy={yAt(p.y)} r={2.5} fill={color} />)}
        <circle cx={xAt(sel.t)} cy={yAt(sel.y)} r={7} fill="var(--surface)" />
        <circle cx={xAt(sel.t)} cy={yAt(sel.y)} r={5} fill={color} />
      </svg>
    </div>
  )
}
