import { useMemo, useState } from 'react'
import {
  effectiveDef,
  getExercise,
  repTarget,
  setScheme,
  slotOptions,
  type ExerciseDef,
} from '../program/exercises'
import { getWeeklyPlan, planSlotFor } from '../program/plan'
import { WeightStepButton, WeightStepSheet } from '../ui/WeightStep'
import { computeRecommendation, defaultProgress, isLoaded } from '../program/progression'
import { getGuide } from '../program/guides'
import { liftStatus, strengthTrend, type LiftStatus, type StrengthTrend } from '../program/metrics'
import { collectBests } from '../program/records'
import { setKg } from '../program/sets'
import {
  formatKg,
  formatLoad,
  formatLoadShort,
  isRelativeLoad,
  isTopRung,
  ladderFor,
  nextRung,
  prevRung,
  incrementsFor,
} from '../program/ladder'
import { exerciseSeries, exerciseUsage, formatSeconds, relativeDay } from '../program/analytics'
import { useStore } from '../store/useStore'
import { LineChart, type TimePoint } from '../ui/charts'
import { Coach, GuideLink, Modal, MuscleChip, WeightPad } from '../ui/components'
import { Disclosure } from '../ui/Disclosure'
import {
  effortLabel,
  formatCount,
  formatEstimate,
  formatLoadChange,
  trendOnly,
} from '../ui/format'
import { Calculator, ChevronLeft, ChevronRight, Minus, Plus, Trophy } from '../ui/icons'
import type { ExerciseLog, SessionLog, SetLog } from '../storage/types'

const HISTORY_PREVIEW = 6

export function ExerciseDetail({ exerciseId }: { exerciseId: string }) {
  const sessions = useStore((s) => s.sessions)
  const progress = useStore((s) => s.progress)
  const settings = useStore((s) => s.settings)
  const setExerciseWeight = useStore((s) => s.setExerciseWeight)
  const setTimeTarget = useStore((s) => s.setTimeTarget)
  const swapExercise = useStore((s) => s.swapExercise)
  const openOverlay = useStore((s) => s.openOverlay)
  const closeOverlay = useStore((s) => s.closeOverlay)

  const [swapTo, setSwapTo] = useState<ExerciseDef | null>(null)
  const [stepping, setStepping] = useState(false)
  const [typing, setTyping] = useState(false)
  const [allHistory, setAllHistory] = useState(false)

  // Shown, coached and swapped as the week runs it: the slot of the first day
  // that has it (Session A's 3 × 8 chest press), else its home slot.
  const slot = planSlotFor(exerciseId, getWeeklyPlan(settings.weeklyPlan), settings.program)
  const def = effectiveDef(getExercise(exerciseId), slot?.id)
  const p = progress[exerciseId] ?? defaultProgress(def)
  const options = slot ? slotOptions(slot.id) : []
  const increments = useMemo(
    () => incrementsFor(def, settings),
    [def, settings],
  )
  const ladder = ladderFor(def.equipment, increments)
  const loaded = isLoaded(def)

  // These walk the full session history — recompute only when the data does,
  // not on every stepper tap.
  const rec = useMemo(
    () => computeRecommendation(def, p, sessions, increments),
    [def, p, sessions, increments],
  )
  const history = useMemo(() => liftHistory(exerciseId, sessions), [exerciseId, sessions])
  const usage = useMemo(() => exerciseUsage(sessions), [sessions])
  const status = useMemo(
    () => liftStatus(exerciseId, sessions, slot?.id, undefined, increments),
    [exerciseId, sessions, slot?.id, increments],
  )
  const { main, more } = useMemo(() => liftCharts(def, sessions, history), [def, sessions, history])

  const bests = useMemo(() => collectBests(exerciseId, sessions), [exerciseId, sessions])
  const hasBests =
    def.kind === 'time' ? bests.longestHold > 0 : bests.best1RM > 0 || !!bests.topSet

  const isTime = def.kind === 'time'
  // Unloaded time = a hold whose target climbs; loaded time = kettlebell work.
  const isHold = isTime && !loaded
  const bestLabel = (() => {
    if (isTime) return `${formatSeconds(bests.longestHold)} ${isHold ? 'hold' : 'set'}`
    if (bests.best1RM > 0) {
      const set = `${bests.best1RMReps} × ${formatKg(bests.best1RMWeightKg ?? 0)}`
      return trendOnly(def) ? set : `${set} · est. max ${formatEstimate(bests.best1RM)}`
    }
    const top = bests.topSet
    return top ? `${top.reps} reps @ ${formatLoad(def.equipment, top.weightKg)}` : ''
  })()

  return (
    <div className="overlay">
      <div className="overlay-head tall-taps">
        <div className="row" style={{ gap: 10 }}>
          <button className="icon-btn" onClick={closeOverlay} aria-label="back">
            <ChevronLeft size={20} />
          </button>
          <div className="grow">
            <div style={{ fontWeight: 800, fontSize: 17 }}>{def.name}</div>
          </div>
          <MuscleChip muscle={def.muscle} />
        </div>
      </div>

      <div className="overlay-body">
        <StatusCard
          status={status}
          started={history.length > 0}
          justLeveledUp={rec.justLeveledUp}
          load={loaded ? formatLoad(def.equipment, p.currentWeightKg) : ''}
          last={history[0]}
          targetSeconds={isTime ? (p.targetSeconds ?? def.startSeconds ?? 30) : undefined}
          sets={def.sets}
        />

        {/* current setting + adjust */}
        <div className="card">
          <div className="row between wrap">
            <div>
              <div className="tiny muted">
                {isHold
                  ? 'TARGET HOLD'
                  : !loaded
                    ? 'BODYWEIGHT'
                    : def.equipment === 'kettlebell'
                      ? 'KETTLEBELL'
                      : 'CURRENT LOAD'}
              </div>
              <div className="display" style={{ fontSize: 32, fontWeight: 800 }}>
                {isHold
                  ? formatSeconds(p.targetSeconds ?? def.startSeconds ?? 0)
                  : formatLoad(def.equipment, p.currentWeightKg)}
              </div>
              <div className="tiny muted">
                {def.sets} ×{' '}
                {isHold
                  ? 'hold'
                  : isTime
                    ? formatSeconds(p.targetSeconds ?? def.startSeconds ?? 30)
                    : repTarget(def)}
                {def.perArm ? ' · each side' : ''}
              </div>
            </div>
            {loaded && (
              <div className="stepper">
                <button
                  aria-label="lighter"
                  disabled={prevRung(p.currentWeightKg, ladder) === p.currentWeightKg}
                  onClick={() =>
                    setExerciseWeight(exerciseId, prevRung(p.currentWeightKg, ladder))
                  }
                >
                  <Minus size={20} />
                </button>
                <button aria-label="type a weight" onClick={() => setTyping(true)}>
                  <Calculator size={20} />
                </button>
                <button
                  aria-label="heavier"
                  disabled={isTopRung(p.currentWeightKg, ladder)}
                  onClick={() =>
                    setExerciseWeight(exerciseId, nextRung(p.currentWeightKg, ladder))
                  }
                >
                  <Plus size={20} />
                </button>
              </div>
            )}
            {isHold && (
              <div className="stepper">
                <button
                  aria-label="less"
                  onClick={() =>
                    setTimeTarget(
                      exerciseId,
                      Math.max(10, (p.targetSeconds ?? 30) - 10),
                    )
                  }
                >
                  <Minus size={20} />
                </button>
                <div className="val" style={{ minWidth: 40, fontSize: 14 }}>
                  sec
                </div>
                <button
                  aria-label="more"
                  onClick={() => setTimeTarget(exerciseId, (p.targetSeconds ?? 30) + 10)}
                >
                  <Plus size={20} />
                </button>
              </div>
            )}
          </div>
          <WeightStepButton def={def} onClick={() => setStepping(true)} />
          {def.holdNote && (
            <div className="tiny muted" style={{ marginTop: 8 }}>
              {def.holdNote}
            </div>
          )}
        </div>

        {/* the one chart that answers "is this going up?" */}
        {main ? (
          <div className="card">
            <div className="card-title">{main.title}</div>
            <div className="small muted" style={{ margin: '2px 0 10px' }}>
              {main.sub}
            </div>
            <LineChart
              key={exerciseId}
              points={main.points}
              label={main.title}
              formatY={main.formatY}
              formatTick={main.formatTick}
              minStep={main.minStep}
            />
            {main.note && (
              <p className="fine" style={{ margin: '10px 0 0' }}>
                {main.note}
              </p>
            )}
            {more.length > 0 && (
              <Disclosure title="More charts" sub={more.map((m) => m.title).join(', ')}>
                {more.map((m) => (
                  <div key={m.title} style={{ marginTop: 8, marginBottom: 14 }}>
                    <div className="small" style={{ fontWeight: 700 }}>
                      {m.title}
                    </div>
                    <div className="small muted" style={{ margin: '2px 0 8px' }}>
                      {m.sub}
                    </div>
                    <LineChart
                      points={m.points}
                      label={m.title}
                      height={140}
                      formatY={m.formatY}
                      formatTick={m.formatTick}
                    />
                  </div>
                ))}
              </Disclosure>
            )}
          </div>
        ) : history.length === 1 ? (
          <Coach tone="info">One session logged. Your chart starts with the next one.</Coach>
        ) : null}

        {/* the status line above already says the lift's own message */}
        {rec.coach && status?.state !== 'stuck' && rec.coach !== status?.message && !rec.justLeveledUp && (
          <Coach tone={rec.stalled ? 'stall' : 'info'}>
            {rec.coach}
          </Coach>
        )}
        {rec.effortNote && <Coach tone="info">{rec.effortNote}</Coach>}

        {hasBests && (
          <div className="card" style={{ padding: '12px 16px' }}>
            <div className="row between">
              <span className="row tiny muted" style={{ gap: 6, fontWeight: 700 }}>
                <Trophy size={14} /> ALL-TIME BEST
              </span>
              <span className="small" style={{ fontWeight: 700 }}>
                {bestLabel}
              </span>
            </div>
          </div>
        )}

        {/* swap to a variation */}
        {slot && options.length > 1 && (
          <>
            <div className="eyebrow">Swap · {slot.label}</div>
            {(rec.stalled || (loaded && rec.atTopRung)) && (
              <Coach tone="info">
                Tapped out? Swapping for a variation restarts progress — exactly
                what the plan suggests every 8–12 weeks.
              </Coach>
            )}
            <div className="card" style={{ padding: '4px 16px' }}>
              {options.map((opt) => {
                const isCurrent = opt.id === exerciseId
                const times = usage.get(opt.id)?.count ?? 0
                return (
                  <button
                    key={opt.id}
                    className="list-row"
                    style={{
                      width: '100%',
                      background: 'none',
                      border: 0,
                      color: 'inherit',
                      textAlign: 'left',
                    }}
                    disabled={isCurrent}
                    onClick={() => setSwapTo(opt)}
                  >
                    <div className="grow">
                      <div style={{ fontWeight: 700 }}>
                        {opt.name}
                        {isCurrent && (
                          <span className="chip" style={{ marginLeft: 8 }}>
                            current
                          </span>
                        )}
                      </div>
                      <div className="tiny muted">
                        {setScheme(slot ? effectiveDef(opt, slot.id) : opt)}
                        {times > 0 && !isCurrent ? ` · done ${times}×` : ''}
                      </div>
                    </div>
                    {!isCurrent && <ChevronRight size={18} className="faint" />}
                  </button>
                )
              })}
            </div>
          </>
        )}

        {/* history */}
        {history.length > 0 && (
          <>
            <div className="eyebrow">History</div>
            <div className="card">
              {(allHistory ? history : history.slice(0, HISTORY_PREVIEW)).map((h) => (
                <div className="list-row" key={h.id} style={{ alignItems: 'flex-start' }}>
                  <div className="grow">
                    <div className="row between" style={{ alignItems: 'baseline' }}>
                      <span style={{ fontWeight: 700 }}>
                        {new Date(h.date).toLocaleDateString(undefined, {
                          weekday: 'short',
                          day: 'numeric',
                          month: 'short',
                        })}
                      </span>
                      <span style={{ fontWeight: 800 }}>
                        {isHold ? formatSeconds(h.best) : formatLoad(def.equipment, h.weightKg)}
                      </span>
                    </div>
                    <div className="row between tiny muted" style={{ marginTop: 1 }}>
                      <span>{Date.now() - Date.parse(h.date) < 6 * 86_400_000 && relativeDay(h.date)}</span>
                      <span>
                        {isTime ? `${formatSeconds(h.total)} in all` : `${h.total} reps`}
                        {h.others > 0 ? ` + ${h.others} at other loads` : ''}
                      </span>
                    </div>
                    <div className="row wrap" style={{ gap: 6, marginTop: 8 }}>
                      {h.sets.map((x, j) => {
                        const effort = effortLabel(x.rir)
                        return (
                          <span key={j} className="chip set-chip">
                            <b>
                              {isTime
                                ? formatSeconds(x.seconds ?? 0)
                                : `${x.reps ?? 0}${def.perArm ? '/side' : ''}`}
                              {loaded && x.weightKg != null && x.weightKg !== h.weightKg
                                ? ` × ${formatLoad(def.equipment, x.weightKg)}`
                                : ''}
                            </b>
                            {effort}
                          </span>
                        )
                      })}
                    </div>
                    {h.note && (
                      <div className="tiny muted" style={{ marginTop: 6, fontStyle: 'italic' }}>
                        {h.note}
                      </div>
                    )}
                  </div>
                </div>
              ))}
              {history.length > HISTORY_PREVIEW && (
                <button
                  className="btn btn-ghost btn-block"
                  onClick={() => setAllHistory(!allHistory)}
                >
                  {allHistory ? 'Show fewer' : `Show all ${history.length} sessions`}
                </button>
              )}
            </div>
          </>
        )}

        {/* form */}
        <div className="eyebrow">Form</div>
        {getGuide(def.id) && (
          <p className="small muted" style={{ margin: '0 2px 10px' }}>
            {getGuide(def.id)!.about}
          </p>
        )}
        <div className="coach">
          <span>{def.formCue}</span>
        </div>
        <GuideLink exerciseId={def.id} />
      </div>

      {typing && (
        <WeightPad
          equipment={def.equipment}
          weightKg={p.currentWeightKg}
          onClose={() => setTyping(false)}
          onSet={(kg) => {
            setExerciseWeight(exerciseId, kg)
            setTyping(false)
          }}
        />
      )}
      {stepping && <WeightStepSheet def={def} onClose={() => setStepping(false)} />}
      {swapTo && slot && (
        <Modal title={`Swap to ${swapTo.name}?`} onClose={() => setSwapTo(null)}>
          <p className="small muted" style={{ marginTop: 0 }}>
            Replaces <strong>{def.name}</strong> in your{' '}
            <strong>{slot.label}</strong> slot from your next session.{' '}
            {usage.has(swapTo.id) ? 'You pick up where you left off, at ' : 'It starts at '}
            {swapTo.kind === 'time' && swapTo.equipment === 'none'
              ? formatSeconds(progress[swapTo.id]?.targetSeconds ?? swapTo.startSeconds ?? 30)
              : formatLoad(
                  swapTo.equipment,
                  progress[swapTo.id]?.currentWeightKg ?? swapTo.startWeightKg,
                )}
            .{' '}
            Your {def.name} history stays untouched.
          </p>
          <button
            className="btn btn-primary btn-block"
            onClick={() => {
              const id = swapTo.id
              swapExercise(slot.id, id)
              setSwapTo(null)
              openOverlay({ name: 'exercise', exerciseId: id })
            }}
          >
            Swap to {swapTo.name}
          </button>
        </Modal>
      )}
    </div>
  )
}

// ---------- the state it's in ----------

const STATE_TITLE: Record<LiftStatus['state'], string> = {
  new: 'Getting started',
  moving: 'Moving',
  stuck: 'Stuck',
  rebuilding: 'Rebuilding after a break',
}

/** One line on where the lift stands, before anything else on the page. */
function StatusCard({
  status,
  started,
  justLeveledUp,
  load,
  last,
  targetSeconds,
  sets,
}: {
  status: LiftStatus | null
  started: boolean
  justLeveledUp: boolean
  load: string
  last?: HistoryRow
  targetSeconds?: number
  sets: number
}) {
  let title: string
  let sub: string | undefined
  let progress: number | undefined
  if (!started) {
    title = 'Not started yet'
    sub = 'Your first session sets the baseline.'
  } else if (targetSeconds != null) {
    title = justLeveledUp ? 'Just moved up' : 'Moving'
    sub = `Hold ${formatSeconds(targetSeconds)} on all ${sets} sets for the next step. Best last time: ${formatSeconds(last?.best ?? 0)}.`
  } else if (justLeveledUp) {
    title = `Just moved up to ${load}`
    sub = `Expect fewer reps at first.${status ? ` ${status.goalTotal} in total is the next step.` : ''}`
  } else if (status) {
    title =
      status.state === 'stuck'
        ? `Stuck${load ? ` at ${load}` : ''}`
        : STATE_TITLE[status.state]
    sub = `${status.lastTotal} of ${status.goalTotal} reps to the next step`
    progress = status.goalTotal > 0 ? Math.min(1, status.lastTotal / status.goalTotal) : undefined
  } else {
    title = 'In progress'
  }
  return (
    <div className="card">
      <div className="card-title">{title}</div>
      {sub && (
        <div className="small muted" style={{ marginTop: 2 }}>
          {sub}
        </div>
      )}
      {progress != null && (
        <div className="bar" style={{ marginTop: 10 }}>
          <span style={{ width: `${progress * 100}%` }} />
        </div>
      )}
      {!justLeveledUp && (status?.state === 'stuck' || status?.state === 'rebuilding') && (
        <div className="small" style={{ marginTop: 10, lineHeight: 1.45 }}>
          {status.message}
        </div>
      )}
    </div>
  )
}

// ---------- the sessions behind it ----------

interface HistoryRow {
  id: string
  /** ISO date-time of the session. */
  date: string
  /** The working load; sets at another load carry their own. */
  weightKg: number
  sets: SetLog[]
  /** Best and total at the working load: a drop set is neither. */
  best: number
  total: number
  /** Reps (or seconds) done at any other load. */
  others: number
  note?: string
}

/** Every session of a lift, newest first. */
function liftHistory(exerciseId: string, sessions: SessionLog[]): HistoryRow[] {
  const rows: HistoryRow[] = []
  for (const s of sessions) {
    if (!s.completedAt) continue
    const log: ExerciseLog | undefined = s.exercises.find((e) => e.exerciseId === exerciseId)
    const sets = log?.sets.filter((x) => x.done) ?? []
    if (!log || !sets.length) continue
    const value = (x: SetLog) => x.reps ?? x.seconds ?? 0
    const working = sets.filter((x) => Math.abs(setKg(log, x) - log.weightKg) < 1e-9).map(value)
    const total = working.reduce((a, b) => a + b, 0)
    rows.push({
      id: s.id,
      date: s.completedAt,
      weightKg: log.weightKg,
      sets,
      best: Math.max(0, ...working),
      total,
      others: sets.reduce((n, x) => n + value(x), 0) - total,
      note: log.note?.trim() || undefined,
    })
  }
  return rows.sort((a, b) => (a.date < b.date ? 1 : -1))
}

// ---------- the charts ----------

interface LiftChart {
  title: string
  sub: string
  points: TimePoint[]
  formatY: (v: number) => string
  formatTick: (v: number) => string
  minStep?: number
  note?: string
}

/** What the trend says, in words: "Up 14% over 12 weeks." */
function trendLine(def: ExerciseDef, t: StrengthTrend): string {
  if (t.verdict === 'early' && t.needed === 0) return 'Not trained lately, so there is no current verdict.'
  if (t.verdict === 'early') {
    return `Too early for a verdict: ${t.needed} more session${t.needed === 1 ? '' : 's'}.`
  }
  const over = t.weeks ? ` over ${t.weeks} week${t.weeks === 1 ? '' : 's'}` : ''
  if (t.basis === 'load' && t.from != null && t.to != null) {
    const change = formatLoadChange(def, t.from, t.to)
    return t.verdict === 'steady' ? `Steady${over}: ${change}.` : `${change}${over}.`
  }
  if (t.verdict === 'steady') return `Steady${over}, within normal day-to-day variation.`
  return `${t.verdict === 'up' ? 'Up' : 'Down'} ${Math.abs(Math.round(t.pct ?? 0))}%${over}.`
}

/** The main chart (null until there are two sessions to join) and the rest. */
function liftCharts(
  def: ExerciseDef,
  sessions: SessionLog[],
  history: HistoryRow[],
): { main: LiftChart | null; more: LiftChart[] } {
  const seconds = (v: number) => formatSeconds(Math.round(v))
  const byDate = [...history].reverse()
  const points = (pick: (h: HistoryRow) => number) =>
    byDate.map((h) => ({ t: Date.parse(h.date), y: pick(h) }))
  const isTime = def.kind === 'time'
  const relative = isRelativeLoad(def.equipment) || def.equipment === 'none'

  const top: LiftChart = {
    title: isTime ? 'Longest set' : 'Top set',
    sub: isTime ? 'Your best set each session.' : 'Most reps in one set at the working weight.',
    points: points((h) => h.best),
    formatY: isTime ? seconds : (v) => `${Math.round(v)} reps`,
    formatTick: isTime ? seconds : (v) => String(Math.round(v)),
  }
  const series = exerciseSeries(def.id, sessions)
  const work: LiftChart = {
    title: isTime ? 'Total time' : relative ? 'Total reps' : 'Work per session',
    sub: isTime || relative ? 'All sets added up.' : 'Weight × reps, all sets. It dips after each step up.',
    points: series.map((s) => ({ t: Date.parse(s.date), y: s.load })),
    formatY: isTime ? seconds : relative ? (v) => `${Math.round(v)} reps` : (v) => `${formatCount(v)} kg`,
    formatTick: isTime ? seconds : formatCount,
  }

  let main: LiftChart = isTime ? top : work
  let more: LiftChart[] = isTime ? [work] : [top]
  const trend = !isTime && def.equipment !== 'none' ? strengthTrend(def.id, sessions) : null
  if (trend && trend.points.length > 1) {
    more = [work, top]
    if (trend.basis === 'load') {
      const ys = trend.points.map((p) => p.y)
      const [first, now] = [ys[0], ys[ys.length - 1]]
      // The verdict looks back 12 weeks at most; the load itself is exact, so
      // the whole journey can be told as it was.
      const sinceStart =
        trend.from != null && trend.from !== first
          ? ` Since you started: ${formatLoadChange(def, first, now)}.`
          : ''
      main = {
        title: ys.every((y) => y >= 0)
          ? 'Added weight'
          : ys.every((y) => y <= 0)
            ? 'Help from the machine'
            : 'From help to added weight',
        sub: `${trendLine(def, trend)}${sinceStart}`,
        points: trend.points,
        formatY: (v) => formatLoad(def.equipment, v),
        formatTick: (v) => formatLoadShort(def.equipment, v).replace('kg', ''),
        note: ys.some((y) => y < 0) ? 'Higher on the chart means less help.' : undefined,
      }
    } else if (trendOnly(def)) {
      const base = trend.from ?? trend.points[0].y
      const pct = (v: number) => {
        const n = Math.round(v)
        return `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)}%`
      }
      main = {
        title: 'Strength, change in %',
        sub: trendLine(def, trend),
        points: trend.points.map((p) => ({ t: p.t, y: (p.y / base - 1) * 100 })),
        formatY: pct,
        formatTick: pct,
        note: `0% is ${trend.from != null ? `where you were ${trend.weeks} weeks earlier` : 'your first session'}. A leg press max in kg would be a poor guess, so only the change is shown.`,
      }
    } else {
      main = {
        title: 'Estimated one-rep max',
        sub: trendLine(def, trend),
        points: trend.points,
        formatY: formatEstimate,
        formatTick: (v) => String(Math.round(v)),
        note: 'From each session’s best set. A training guide, not a tested max.',
      }
    }
  }
  return {
    main: main.points.length > 1 ? main : null,
    more: main.points.length > 1 ? more.filter((m) => m.points.length > 1) : [],
  }
}
