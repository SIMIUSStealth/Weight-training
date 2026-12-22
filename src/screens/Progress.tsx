import { useMemo, useState } from 'react'
import { ALL_EXERCISES, MUSCLE_ORDER, type ExerciseDef, type Muscle } from '../program/exercises'
import { getWeeklyPlan, planExercises } from '../program/plan'
import { exerciseSeries, formatSeconds } from '../program/analytics'
import { formatLoad } from '../program/ladder'
import { strengthTrend } from '../program/metrics'
import { useStore } from '../store/useStore'
import { Sparkline, type TimePoint } from '../ui/charts'
import { Segmented, muscleColor } from '../ui/components'
import { ChevronRight } from '../ui/icons'
import { Insights } from './Insights'
import type { SessionLog } from '../storage/types'

export function Progress() {
  const settings = useStore((s) => s.settings)

  const [pane, setPane] = useState<'exercises' | 'insights'>('exercises')

  const plan = useMemo(() => getWeeklyPlan(settings.weeklyPlan), [settings.weeklyPlan])

  // Everything the weekly plan can train — including per-day added extras —
  // so no exercise with history is unreachable from this screen.
  const byMuscle = useMemo(() => {
    const defs = planExercises(plan, settings.program)
    const map = new Map<Muscle, ExerciseDef[]>()
    for (const m of MUSCLE_ORDER) map.set(m, [])
    for (const def of defs) map.get(def.muscle)!.push(def)
    return map
  }, [plan, settings.program])

  return (
    <div className="screen fade-in">
      <div className="topbar">
        <div>
          <h1>Progress</h1>
          <div className="sub">
            {pane === 'exercises'
              ? 'Every lift climbs on its own.'
              : 'Four questions, answered from your log.'}
          </div>
        </div>
      </div>

      <div className="tall-taps" style={{ marginBottom: 16 }}>
        <Segmented
          label="Show"
          value={pane}
          onChange={setPane}
          options={[
            { value: 'exercises', label: 'Exercises' },
            { value: 'insights', label: 'Insights' },
          ]}
        />
      </div>

      {pane === 'exercises' ? (
        <ExercisesPane byMuscle={byMuscle} />
      ) : (
        <Insights plan={plan} />
      )}
    </div>
  )
}

interface LiftHistory {
  count: number
  /** What it was last time: "23 reps", "45s". */
  last: string
  /** Strength (or assistance) over time; hold time or reps where there's no load. */
  points: TimePoint[]
}

function liftHistory(def: ExerciseDef, sessions: SessionLog[]): LiftHistory {
  const series = exerciseSeries(def.id, sessions)
  const trend = def.kind === 'reps' && def.equipment !== 'none' ? strengthTrend(def.id, sessions) : null
  const last = series[series.length - 1]
  return {
    count: series.length,
    last: !last ? '' : last.isTime ? formatSeconds(last.best) : `${last.total} reps`,
    points: trend?.points.length
      ? trend.points
      : series.map((s) => ({ t: Date.parse(s.date), y: s.isTime ? s.best : s.total })),
  }
}

function ExercisesPane({ byMuscle }: { byMuscle: Map<Muscle, ExerciseDef[]> }) {
  const sessions = useStore((s) => s.sessions)
  const progress = useStore((s) => s.progress)
  const openOverlay = useStore((s) => s.openOverlay)

  // Exercises with history that the current week doesn't use — retired home
  // lifts and swapped-out variations — stay one tap away.
  const earlier = useMemo(() => {
    const inPlan = new Set([...byMuscle.values()].flat().map((d) => d.id))
    const counts = new Map<string, number>()
    for (const s of sessions) {
      if (!s.completedAt) continue
      for (const ex of s.exercises) {
        if (inPlan.has(ex.exerciseId) || !ex.sets.some((x) => x.done)) continue
        counts.set(ex.exerciseId, (counts.get(ex.exerciseId) ?? 0) + 1)
      }
    }
    return ALL_EXERCISES.filter((d) => counts.has(d.id)).map((def) => ({
      def,
      count: counts.get(def.id)!,
    }))
  }, [byMuscle, sessions])

  // One pass over history per data change, not one sort per card per render.
  const byId = useMemo(() => {
    const map = new Map<string, LiftHistory>()
    for (const defs of byMuscle.values()) {
      for (const def of defs) map.set(def.id, liftHistory(def, sessions))
    }
    return map
  }, [byMuscle, sessions])

  return (
    <>
      {MUSCLE_ORDER.filter((m) => byMuscle.get(m)!.length > 0).map((muscle) => (
        <div key={muscle}>
          <div className="eyebrow">{muscle}</div>
          {byMuscle.get(muscle)!.map((def) => {
            const { count, last, points } = byId.get(def.id)!
            const p = progress[def.id]
            const current =
              def.kind === 'time' && def.equipment === 'none'
                ? formatSeconds(p?.targetSeconds ?? def.startSeconds ?? 0)
                : def.equipment === 'none'
                  ? 'Bodyweight'
                  : formatLoad(def.equipment, p?.currentWeightKg ?? def.startWeightKg)
            return (
              <button
                key={def.id}
                className="card tap"
                onClick={() => openOverlay({ name: 'exercise', exerciseId: def.id })}
              >
                <div className="row between">
                  <div className="row" style={{ gap: 9 }}>
                    <span
                      className="dot"
                      style={{ background: muscleColor(def.muscle) }}
                    />
                    <span className="card-title">{def.name}</span>
                  </div>
                  <ChevronRight size={18} className="faint" />
                </div>
                <div className="row between" style={{ marginTop: 8 }}>
                  <div>
                    <div className="display" style={{ fontSize: 22, fontWeight: 800 }}>
                      {current}
                    </div>
                    <div className="tiny muted">
                      {count ? `${count} session${count === 1 ? '' : 's'} · last ${last}` : 'not started'}
                    </div>
                  </div>
                  <Sparkline points={points} />
                </div>
              </button>
            )
          })}
        </div>
      ))}

      {earlier.length > 0 && (
        <>
          <div className="eyebrow">Earlier exercises · history</div>
          <div className="card" style={{ padding: '4px 16px' }}>
            {earlier.map(({ def, count }) => (
              <button
                key={def.id}
                className="list-row"
                style={{ width: '100%', background: 'none', border: 0, color: 'inherit', textAlign: 'left' }}
                onClick={() => openOverlay({ name: 'exercise', exerciseId: def.id })}
              >
                <span
                  className="dot"
                  style={{ background: muscleColor(def.muscle), flexShrink: 0 }}
                />
                <div className="grow">
                  <div style={{ fontWeight: 700 }}>{def.name}</div>
                  <div className="tiny muted">
                    {count} session{count === 1 ? '' : 's'}
                    {def.retired ? ' · home program' : ' · not in your week'}
                  </div>
                </div>
                <ChevronRight size={18} className="faint" />
              </button>
            ))}
          </div>
        </>
      )}
    </>
  )
}
