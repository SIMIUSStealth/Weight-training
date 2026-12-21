// Derived stats for the tracking screens — pure functions over the session log.

import { getExercise, MUSCLE_ORDER, type BlockId, type Muscle } from './exercises'
import { isRelativeLoad } from './ladder'
import { consistency, volumeLevel } from './metrics'
import { mondayIndex, trainingDayCount } from './plan'
import { epley1RM, tracksOneRM } from './records'
import { setKg } from './sets'
import {
  addWeeks,
  calendarDays,
  groupKey,
  localDateKey,
  startOfWeek,
  trainedAt,
  workoutDates,
  workoutsByWeek,
} from './weeks'
import { DEFAULT_SETTINGS, type DayPlan, type SessionLog } from '../storage/types'

export { groupKey, startOfWeek }

export interface ExercisePoint {
  /** ISO date-time the session was started. */
  date: string
  weightKg: number
  /** Best set: reps, or seconds for the plank. */
  best: number
  /** Sum across sets: reps, or seconds for the plank. */
  total: number
  /**
   * Rough work done: weight × total reps for absolute loads, total reps for
   * bodyweight lifts (assisted loads are negative), total seconds for time.
   */
  load: number
  /** Per-set values (reps, or seconds for the plank). */
  sets: number[]
  /** The load each of those sets was done at (kg). */
  loads: number[]
  /** Best estimated 1RM of the session (kg) — 0 where it isn't tracked. */
  oneRM: number
  /** The note left on the exercise that day. */
  note?: string
  isTime: boolean
}

/** One chronological (oldest-first) point per completed session for an exercise. */
export function exerciseSeries(
  exerciseId: string,
  sessions: SessionLog[],
): ExercisePoint[] {
  const def = getExercise(exerciseId)
  const isTime = def.kind === 'time'
  const repsOnly = def.equipment === 'none' || isRelativeLoad(def.equipment)
  const oneRM = tracksOneRM(def)
  return sessions
    .filter((s) => s.completedAt)
    .sort((a, b) => trainedAt(a).getTime() - trainedAt(b).getTime())
    .map((s): ExercisePoint | null => {
      const log = s.exercises.find((e) => e.exerciseId === exerciseId)
      if (!log) return null
      const done = log.sets.filter((x) => x.done)
      if (!done.length) return null
      const vals = done.map((x) => (isTime ? x.seconds ?? 0 : x.reps ?? 0))
      const loads = done.map((x) => setKg(log, x))
      const total = vals.reduce((a, b) => a + b, 0)
      const best = Math.max(...vals)
      const load =
        isTime || repsOnly ? total : vals.reduce((sum, v, i) => sum + v * loads[i], 0)
      return {
        date: trainedAt(s).toISOString(),
        weightKg: log.weightKg,
        best,
        total,
        load,
        sets: vals,
        loads,
        oneRM: oneRM ? Math.max(...vals.map((v, i) => epley1RM(loads[i], v))) : 0,
        note: log.note?.trim() || undefined,
        isTime,
      }
    })
    .filter((p): p is ExercisePoint => p !== null)
}

// ---------- session-level summaries ----------

/** Whole local-calendar days between an ISO timestamp and now (0 = today). */
function calendarDaysAgo(iso: string): number {
  return calendarDays(new Date(iso), new Date())
}

export interface OverviewStats {
  /** Distinct logical workouts (split parts count as one). */
  totalWorkouts: number
  /** Distinct logical workouts of this week, by the day each was started. */
  thisWeek: number
  /** ISO date-time the latest session was started. */
  lastSessionAt: string | null
  daysSinceLast: number | null
}

export function overview(sessions: SessionLog[]): OverviewStats {
  const completed = sessions.filter((s) => s.completedAt)
  const allGroups = new Set(completed.map(groupKey))
  const last = Math.max(...completed.map((s) => trainedAt(s).getTime()))
  const lastSessionAt = completed.length ? new Date(last).toISOString() : null
  const daysSinceLast = lastSessionAt ? calendarDaysAgo(lastSessionAt) : null
  return {
    totalWorkouts: allGroups.size,
    thisWeek: workoutsByWeek(sessions).get(localDateKey(startOfWeek(new Date()))) ?? 0,
    lastSessionAt,
    daysSinceLast,
  }
}

// ---------- how often each exercise gets done ----------

export interface ExerciseUsage {
  /** Workouts it was trained in (at least one set done; split parts count once). */
  count: number
  /** ISO date-time the most recent of those was started. */
  lastAt: string
}

/** How many finished workouts each exercise was done in, and when last. */
export function exerciseUsage(sessions: SessionLog[]): Map<string, ExerciseUsage> {
  const groups = new Map<string, Set<string>>()
  const out = new Map<string, ExerciseUsage>()
  for (const s of sessions) {
    if (!s.completedAt) continue
    const at = trainedAt(s).toISOString()
    for (const ex of s.exercises) {
      if (!ex.sets.some((x) => x.done)) continue
      const seen = groups.get(ex.exerciseId) ?? new Set<string>()
      groups.set(ex.exerciseId, seen)
      const prev = out.get(ex.exerciseId)
      const isNew = !seen.has(groupKey(s))
      seen.add(groupKey(s))
      out.set(ex.exerciseId, {
        count: (prev?.count ?? 0) + (isNew ? 1 : 0),
        lastAt: prev && prev.lastAt > at ? prev.lastAt : at,
      })
    }
  }
  return out
}

export interface PopularityRow extends Partial<ExerciseUsage> {
  exerciseId: string
  count: number
}

/**
 * Exercises ranked by how often they're done. 'most': highest count first,
 * ties to the most recently done. 'least': never-done first, then lowest
 * count, ties to the longest ago. Name breaks any remaining tie.
 */
export function popularity(
  exerciseIds: readonly string[],
  usage: Map<string, ExerciseUsage>,
  order: 'most' | 'least' = 'most',
): PopularityRow[] {
  const rows: PopularityRow[] = [...new Set(exerciseIds)].map((id) => ({
    exerciseId: id,
    count: usage.get(id)?.count ?? 0,
    lastAt: usage.get(id)?.lastAt,
  }))
  const dir = order === 'most' ? -1 : 1
  return rows.sort((a, b) => {
    if (a.count !== b.count) return dir * (a.count - b.count)
    const la = a.lastAt ?? ''
    const lb = b.lastAt ?? ''
    if (la !== lb) return dir * (la < lb ? -1 : 1)
    return getExercise(a.exerciseId).name.localeCompare(getExercise(b.exerciseId).name)
  })
}

// ---------- weekly training volume per muscle ----------

export interface MuscleVolume {
  muscle: Muscle
  /** Hard (completed) sets this week. */
  sets: number
  /** Distinct logical workouts that trained this muscle this week (split parts count once). */
  days: number
}

export type VolumeBand = 'low' | 'good' | 'high'

/** Weekly sets in three bands — the same limits as metrics.ts volumeLevel. */
export function volumeBand(sets: number): VolumeBand {
  const level = volumeLevel(sets)
  return level === 'low' ? 'low' : level === 'very-high' ? 'high' : 'good'
}

/** Completed sets and frequency per muscle for the current (Mon-based) week. */
export function weeklyVolume(sessions: SessionLog[]): MuscleVolume[] {
  const weekStart = startOfWeek(new Date())
  const acc = new Map<Muscle, { sets: number; days: Set<string> }>()
  for (const m of MUSCLE_ORDER) acc.set(m, { sets: 0, days: new Set() })

  for (const s of sessions) {
    if (!s.completedAt || trainedAt(s) < weekStart) continue
    // Frequency counts logical workouts (groupKey), so split parts count once
    // and the tally is timezone-safe — consistent with overview() and the
    // "a split still counts as one workout" promise.
    const workout = groupKey(s)
    for (const ex of s.exercises) {
      const done = ex.sets.filter((x) => x.done).length
      if (!done) continue
      const rec = acc.get(getExercise(ex.exerciseId).muscle)!
      rec.sets += done
      rec.days.add(workout)
    }
  }

  return MUSCLE_ORDER.map((muscle) => ({
    muscle,
    sets: acc.get(muscle)!.sets,
    days: acc.get(muscle)!.days.size,
  }))
}

// ---------- weekly-plan day status ----------

export type DayStatus = 'rest' | 'todo' | 'inprogress' | 'done'

export interface WeekDayView {
  weekday: number
  blocks: BlockId[]
  status: DayStatus
}

/**
 * Plan days done in a week. A workout counts in the week it was started: a
 * split day's later part, or one that ran past midnight on Sunday, never
 * marks the same day of the NEXT week as done.
 */
export function completedWeekdaysInWeek(
  sessions: SessionLog[],
  weekStart: Date,
): Set<number> {
  const weekEnd = addWeeks(weekStart, 1)
  const dates = workoutDates(sessions)
  const days = new Set<number>()
  for (const s of sessions) {
    if (!s.completedAt) continue
    const when = dates.get(groupKey(s))!
    if (when < weekStart || when >= weekEnd) continue
    // Sessions logged before the weekly-plan feature carry no weekday tag —
    // fall back to the local calendar day they were trained on, so a user's
    // pre-existing history still marks days done.
    days.add(s.weekday ?? mondayIndex(when))
  }
  return days
}

function completedWeekdaysThisWeek(sessions: SessionLog[]): Set<number> {
  return completedWeekdaysInWeek(sessions, startOfWeek(new Date()))
}

/**
 * Consecutive weeks at the plan's default workouts-per-week goal.
 * @deprecated Use consistency() from metrics.ts, which also knows the goal the
 * lifter chose.
 */
export function weekStreak(
  plan: DayPlan[],
  sessions: SessionLog[],
  now: Date = new Date(),
): number {
  if (!trainingDayCount(plan)) return 0
  return consistency({ ...DEFAULT_SETTINGS, weeklyPlan: plan }, sessions, now).streak
}

/** Per-weekday view for the current week: blocks + status. */
export function weekStatuses(
  plan: DayPlan[],
  sessions: SessionLog[],
  active: SessionLog | null,
): WeekDayView[] {
  const done = completedWeekdaysThisWeek(sessions)
  return plan.map((day, weekday) => {
    let status: DayStatus
    // An active session outranks everything — even a day whose blocks were
    // toggled off mid-workout must keep showing (and resuming) its session.
    if (active && active.weekday === weekday) status = 'inprogress'
    else if (!day.blocks.length) status = 'rest'
    else if (done.has(weekday)) status = 'done'
    else status = 'todo'
    return { weekday, blocks: day.blocks, status }
  })
}

/** Distinct planned days completed this week (toward the weekly target). */
export function doneDaysThisWeek(sessions: SessionLog[]): number {
  return completedWeekdaysThisWeek(sessions).size
}

/**
 * What to say once every planned day is done: the week and its streak are only
 * won at the goal, which can be set higher than the plan.
 */
export function planDoneLine(planned: number, thisWeek: number, goal: number): string {
  const left = goal - thisWeek
  if (left <= 0) return `Week complete — all ${planned} days done. Rest and grow; the streak is yours. 💪`
  const days = planned === 1 ? 'Your planned day is' : `All ${planned} planned days are`
  const more = left === 1 ? '1 more workout this week reaches' : `${left} more workouts this week reach`
  return `${days} done. ${more} your goal of ${goal}.`
}

/** Format seconds as e.g. "1:05" or "45s". */
export function formatSeconds(total: number): string {
  if (total < 60) return `${total}s`
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

/** A date as the app writes it: "16 Dec", with the year once it isn't this one. */
export function formatDay(
  t: Date | number | string,
  parts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' },
): string {
  const d = new Date(t)
  const thisYear = d.getFullYear() === new Date().getFullYear()
  return d.toLocaleDateString(undefined, thisYear ? parts : { ...parts, year: 'numeric' })
}

/** A short relative-date label, e.g. "today", "2d ago", "3 Jun", "3 Jun 2025". */
export function relativeDay(iso: string): string {
  const days = calendarDaysAgo(iso)
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 7) return `${days}d ago`
  return formatDay(iso)
}

// ---------- a workout left open ----------

export interface StaleWorkout {
  setsDone: number
  /** Every set of the workout is ticked. */
  allDone: boolean
  /** When the last set was ticked (unknown for sets logged before stamps). */
  lastSetAt?: string
}

/** How long after its last set an open workout counts as left behind. */
const STALE_MS = 45 * 60_000

/**
 * An open workout that looks finished: sets were logged and either all of
 * them are ticked, or nothing has been logged for a good while (or, with no
 * time stamps to go by, it was started hours ago). Null when it's still live.
 */
export function staleWorkout(active: SessionLog | null, now = Date.now()): StaleWorkout | null {
  if (!active) return null
  let setsDone = 0
  let total = 0
  let last = 0
  for (const e of active.exercises) {
    for (const s of e.sets) {
      total += 1
      if (!s.done) continue
      setsDone += 1
      const t = s.at ? Date.parse(s.at) : NaN
      if (t > last) last = t
    }
  }
  if (!setsDone) return null
  const allDone = setsDone === total
  const idle = last ? now - last > STALE_MS : now - Date.parse(active.startedAt) > 4 * 3_600_000
  if (!allDone && !idle) return null
  return { setsDone, allDone, lastSetAt: last ? new Date(last).toISOString() : undefined }
}
