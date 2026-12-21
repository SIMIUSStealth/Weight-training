// Insights: motivating aggregates and "falling behind" urgency signals.
// Pure functions; date-dependent ones accept `now` so tests are deterministic.

import { effectiveDef, getExercise, GYM_EXERCISES } from './exercises'
import {
  choseGoal,
  consistency,
  MUSCLE_GROUPS,
  strengthTrend,
  timedTrend,
  type MuscleGroup,
  type MuscleWorkReport,
} from './metrics'
import { muscleShares } from './muscle-map'
import { mondayIndex, planSlotFor, trainingDayCount, WEEKDAYS_LONG } from './plan'
import { incrementsFor, type StepSettings } from './ladder'
import { computeRecommendation } from './progression'
import { recordCount } from './records'
import { sessionVolumeKg, setVolumeKg } from './sets'
import {
  addWeeks,
  calendarDays,
  groupKey,
  localDateKey,
  startOfWeek,
  trainedAt,
  workoutsByWeek,
} from './weeks'
import {
  DEFAULT_SETTINGS,
  type DayPlan,
  type ExerciseProgress,
  type SessionLog,
  type Settings,
} from '../storage/types'

// ---------- all-time totals ----------

export interface LifetimeStats {
  /** Distinct logical workouts (split parts count once). */
  workouts: number
  /** Total completed sets. */
  sets: number
  /** Total weight moved: Σ weight × reps over weighted sets, rounded kg. */
  volumeKg: number
  /** Personal records earned, at most one per lift per session. */
  prs: number
}

export function lifetimeStats(sessions: SessionLog[]): LifetimeStats {
  const groups = new Set<string>()
  let sets = 0
  let volume = 0
  let prs = 0
  for (const s of sessions) {
    if (!s.completedAt) continue
    groups.add(groupKey(s))
    prs += recordCount(s)
    for (const ex of s.exercises) {
      for (const set of ex.sets) {
        if (!set.done) continue
        sets += 1
        volume += setVolumeKg(ex, set)
      }
    }
  }
  return { workouts: groups.size, sets, volumeKg: Math.round(volume), prs }
}

// ---------- weekly volume trend (for the momentum chart) ----------

export interface WeekVolume {
  /** ISO of the week's Monday (local). */
  weekStart: string
  volumeKg: number
  workouts: number
}

/**
 * Total weight moved per week for the last `weeks` weeks, oldest-first and
 * including the (partial) current week — one bar per week for the trend chart.
 */
export function weeklyVolumeSeries(
  sessions: SessionLog[],
  weeks = 10,
  now = new Date(),
): WeekVolume[] {
  const thisMon = startOfWeek(now)
  const counts = workoutsByWeek(sessions)
  const volumes = new Map<string, number>()
  for (const s of sessions) {
    if (!s.completedAt) continue
    const key = localDateKey(startOfWeek(trainedAt(s)))
    volumes.set(key, (volumes.get(key) ?? 0) + sessionVolumeKg(s))
  }
  const out: WeekVolume[] = []
  for (let i = weeks - 1; i >= 0; i--) {
    const ws = addWeeks(thisMon, -i)
    const key = localDateKey(ws)
    out.push({
      weekStart: ws.toISOString(),
      volumeKg: Math.round(volumes.get(key) ?? 0),
      workouts: counts.get(key) ?? 0,
    })
  }
  return out
}

// ---------- what a quiet screen shouldn't hide ----------

/** Lifts still being trained that are going down, by name. */
export function fallingLifts(sessions: SessionLog[], now = new Date()): string[] {
  const lastDone = new Map<string, number>()
  for (const s of sessions) {
    if (!s.completedAt) continue
    for (const ex of s.exercises) {
      if (!ex.sets.some((x) => x.done)) continue
      const at = trainedAt(s).getTime()
      lastDone.set(ex.exerciseId, Math.max(at, lastDone.get(ex.exerciseId) ?? at))
    }
  }
  const down = [...lastDone].filter(([id, at]) =>
    getExercise(id).kind === 'time'
      ? calendarDays(new Date(at), now) <= CURRENT_DAYS && timedTrend(id, sessions) === 'down'
      : strengthTrend(id, sessions, now).verdict === 'down',
  )
  return down
    .map(([id]) => id)
    .sort((a, b) => getExercise(a).name.localeCompare(getExercise(b).name))
}

/** Muscles the gym's exercises can train that get no sets, planned or done. */
export function untrainedMuscles(report: MuscleWorkReport): MuscleGroup[] {
  const seen = new Set(
    report.muscles.filter((m) => m.avgSets > 0 || m.planned > 0 || m.thisWeek > 0).map((m) => m.muscle),
  )
  const trainable = new Set(
    GYM_EXERCISES.filter((d) => !d.retired).flatMap((d) =>
      muscleShares(d.id).flatMap(([muscle, share]) => (share === 1 ? [muscle] : [])),
    ),
  )
  return MUSCLE_GROUPS.filter((m) => trainable.has(m) && !seen.has(m))
}

// ---------- urgency signals ----------

export interface Urgency {
  kind: 'cant-hit-week' | 'tight-week' | 'gap' | 'stalled' | 'neglected'
  message: string
  /** Set for per-exercise urgencies (stalled) so the UI can link to it. */
  exerciseId?: string
}

const GAP_ALERT_DAYS = 7
const NEGLECT_DAYS = 14
const LONG_GAP_DAYS = 21
/** A lift done this recently is still being trained, planned or not. */
const CURRENT_DAYS = 28

/** What a break means for the lifter — and what to do on the way back. */
function gapAdvice(days: number): string {
  if (days >= LONG_GAP_DAYS) {
    return `${days} days off. You may have lost a little strength, and it usually comes back faster than it was built. Start about 10% lighter and build up.`
  }
  if (days >= NEGLECT_DAYS) {
    return `${days} days off. Any strength loss is likely small. Start with your last weights and leave 2–3 reps in reserve.`
  }
  return `${days} days since your last workout. A break this short is unlikely to cost you strength or muscle.`
}

/**
 * What needs attention. `weeklyGoals` is Settings.weeklyGoals: without it the
 * week is judged against the plan's default goal. `steps` is the settings the
 * lifts climb by.
 */
export function urgencies(
  plan: DayPlan[],
  sessions: SessionLog[],
  progress: Record<string, ExerciseProgress>,
  planExerciseIds: string[],
  now = new Date(),
  program?: Record<string, string>,
  weeklyGoals?: Settings['weeklyGoals'],
  steps: StepSettings = {},
): Urgency[] {
  const out: Urgency[] = []
  const completed = sessions.filter((s) => s.completedAt)
  const todayIdx = mondayIndex(now)
  const trained = completed.map(trainedAt)
  const last = trained.length
    ? new Date(Math.max(...trained.map((d) => d.getTime())))
    : undefined
  const gapDays = last ? calendarDays(last, now) : 0

  // Can the week's goal still be met, one workout a day? Nothing to say to
  // someone who hasn't started.
  if (last && (trainingDayCount(plan) > 0 || choseGoal(weeklyGoals))) {
    const { goal, thisWeek } = consistency(
      { ...DEFAULT_SETTINGS, weeklyPlan: plan, weeklyGoals },
      sessions,
      now,
    )
    const remaining = Math.max(0, goal - thisWeek)
    // Including today, unless it has had its workout.
    const daysLeft = 7 - todayIdx - (gapDays <= 0 ? 1 : 0)
    if (remaining > daysLeft) {
      out.push({
        kind: 'cant-hit-week',
        message: `This week will end short of your goal of ${goal}. ${
          daysLeft > 0 ? 'Any workout you fit in still counts, and a' : 'A'
        } fresh week starts Monday.`,
      })
    } else if (remaining > 0 && remaining === daysLeft) {
      out.push({
        kind: 'tight-week',
        message: `${remaining} more workout${
          remaining === 1 ? '' : 's'
        } to reach this week’s goal of ${goal}, with ${daysLeft} day${
          daysLeft === 1 ? '' : 's'
        } left.`,
      })
    }
  }

  // Gap since the last workout.
  const longGap = gapDays >= GAP_ALERT_DAYS
  if (longGap) {
    let nextName = ''
    for (let i = 0; i < 7; i++) {
      const d = (todayIdx + i) % 7
      if (plan[d]?.blocks.length) {
        nextName = i === 0 ? 'today' : WEEKDAYS_LONG[d]
        break
      }
    }
    out.push({
      kind: 'gap',
      message: `${gapAdvice(gapDays)}${nextName ? ` Next planned: ${nextName}.` : ''}`,
    })
  }

  // Stuck lifts — the same answer the coach gives in the workout. The plan's,
  // and any other still being trained.
  const lifts = new Set(planExerciseIds)
  for (const s of completed) {
    if (calendarDays(trainedAt(s), now) > CURRENT_DAYS) continue
    for (const ex of s.exercises) if (ex.sets.some((x) => x.done)) lifts.add(ex.exerciseId)
  }
  for (const id of lifts) {
    const p = progress[id]
    if (!p) continue
    // Judged against the rep target the week runs it at.
    const def = effectiveDef(getExercise(id), planSlotFor(id, plan, program)?.id)
    if (def.kind !== 'reps') continue
    const rec = computeRecommendation(def, p, sessions, incrementsFor(def, steps), now)
    if (rec.stalled) {
      out.push({ kind: 'stalled', exerciseId: id, message: `${def.name}: ${rec.coach}` })
    }
  }

  // Muscles the plan trains that have had no set, not even as a helper, for a
  // while. After a general break the gap above already says it, once.
  if (!longGap) {
    const planned = new Set<MuscleGroup>()
    for (const id of planExerciseIds) {
      for (const [muscle, share] of muscleShares(id)) if (share === 1) planned.add(muscle)
    }
    const lastTrained = new Map<MuscleGroup, Date>()
    for (const s of completed) {
      const at = trainedAt(s)
      for (const ex of s.exercises) {
        if (!ex.sets.some((x) => x.done)) continue
        for (const [muscle] of muscleShares(ex.exerciseId)) {
          const seen = lastTrained.get(muscle)
          if (!seen || at > seen) lastTrained.set(muscle, at)
        }
      }
    }
    for (const muscle of MUSCLE_GROUPS) {
      const at = lastTrained.get(muscle)
      if (!planned.has(muscle) || !at) continue
      const days = calendarDays(at, now)
      if (days < NEGLECT_DAYS) continue
      out.push({
        kind: 'neglected',
        message: `${muscle}: no sets logged for ${days} days. ${
          days >= LONG_GAP_DAYS
            ? 'Small losses become more likely from here. One or two sessions a week is enough to hold it.'
            : 'No real loss is expected yet. Add 2–3 sets this week to keep it on track.'
        }`,
      })
    }
  }

  return out
}
