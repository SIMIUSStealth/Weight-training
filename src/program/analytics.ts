// Derived stats for the tracking screens — pure functions over the session log.

import { getExercise, MUSCLE_ORDER, type BlockId, type Muscle } from './exercises'
import { isRelativeLoad } from './ladder'
import { mondayIndex } from './plan'
import { epley1RM, tracksOneRM } from './records'
import { setKg } from './sets'
import type { DayPlan, SessionLog } from '../storage/types'

export interface ExercisePoint {
  /** ISO date-time of the session. */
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
    .sort((a, b) => (a.completedAt! < b.completedAt! ? -1 : 1))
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
        date: s.completedAt!,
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

/** Local midnight of the Monday of `d`'s week. */
export function startOfWeek(d: Date): Date {
  const x = new Date(d)
  x.setHours(0, 0, 0, 0)
  x.setDate(x.getDate() - mondayIndex(x))
  return x
}

/** Whole local-calendar days between an ISO timestamp and now (0 = today). */
function calendarDaysAgo(iso: string): number {
  const then = new Date(iso)
  then.setHours(0, 0, 0, 0)
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  return Math.round((today.getTime() - then.getTime()) / 86_400_000)
}

export interface OverviewStats {
  /** Distinct logical workouts (split parts count as one). */
  totalWorkouts: number
  /** Distinct logical workouts trained this week (toward the base of 3). */
  thisWeek: number
  lastSessionAt: string | null
  daysSinceLast: number | null
}

/** The logical-workout key — parts of a split day share it. */
export function groupKey(s: SessionLog): string {
  return s.groupId ?? s.id
}

export function overview(sessions: SessionLog[]): OverviewStats {
  const completed = sessions
    .filter((s) => s.completedAt)
    .sort((a, b) => (a.completedAt! < b.completedAt! ? 1 : -1))
  const weekStart = startOfWeek(new Date())
  const allGroups = new Set(completed.map(groupKey))
  const weekGroups = new Set(
    completed
      .filter((s) => new Date(s.completedAt!) >= weekStart)
      .map(groupKey),
  )
  const lastSessionAt = completed[0]?.completedAt ?? null
  const daysSinceLast = lastSessionAt ? calendarDaysAgo(lastSessionAt) : null
  return {
    totalWorkouts: allGroups.size,
    thisWeek: weekGroups.size,
    lastSessionAt,
    daysSinceLast,
  }
}

// ---------- how often each exercise gets done ----------

export interface ExerciseUsage {
  /** Workouts it was trained in (at least one set done; split parts count once). */
  count: number
  /** ISO date-time of the most recent of those. */
  lastAt: string
}

/** How many finished workouts each exercise was done in, and when last. */
export function exerciseUsage(sessions: SessionLog[]): Map<string, ExerciseUsage> {
  const groups = new Map<string, Set<string>>()
  const out = new Map<string, ExerciseUsage>()
  for (const s of sessions) {
    if (!s.completedAt) continue
    for (const ex of s.exercises) {
      if (!ex.sets.some((x) => x.done)) continue
      const seen = groups.get(ex.exerciseId) ?? new Set<string>()
      groups.set(ex.exerciseId, seen)
      const prev = out.get(ex.exerciseId)
      const isNew = !seen.has(groupKey(s))
      seen.add(groupKey(s))
      out.set(ex.exerciseId, {
        count: (prev?.count ?? 0) + (isNew ? 1 : 0),
        lastAt: prev && prev.lastAt > s.completedAt ? prev.lastAt : s.completedAt,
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

/** Rough hypertrophy landmark on weekly hard sets per muscle. */
export function volumeBand(sets: number): VolumeBand {
  if (sets === 0) return 'low'
  if (sets < 6) return 'low'
  if (sets > 22) return 'high'
  return 'good'
}

/** Completed sets and frequency per muscle for the current (Mon-based) week. */
export function weeklyVolume(sessions: SessionLog[]): MuscleVolume[] {
  const weekStart = startOfWeek(new Date())
  const acc = new Map<Muscle, { sets: number; days: Set<string> }>()
  for (const m of MUSCLE_ORDER) acc.set(m, { sets: 0, days: new Set() })

  for (const s of sessions) {
    if (!s.completedAt || new Date(s.completedAt) < weekStart) continue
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

export function completedWeekdaysInWeek(
  sessions: SessionLog[],
  weekStart: Date,
): Set<number> {
  const weekEnd = new Date(weekStart)
  weekEnd.setDate(weekEnd.getDate() + 7)
  const days = new Set<number>()
  for (const s of sessions) {
    if (!s.completedAt) continue
    const when = new Date(s.completedAt)
    if (when < weekStart || when >= weekEnd) continue
    // Sessions logged before the weekly-plan feature carry no weekday tag —
    // fall back to the local calendar day they were completed on, so a user's
    // pre-existing history still marks days done.
    const weekday = s.weekday ?? mondayIndex(when)
    days.add(weekday)
  }
  return days
}

function completedWeekdaysThisWeek(sessions: SessionLog[]): Set<number> {
  return completedWeekdaysInWeek(sessions, startOfWeek(new Date()))
}

/**
 * Consecutive weeks the plan's training-day target was met. The current week
 * counts as soon as it hits the target; an unfinished current week doesn't
 * break the streak (it's still in play). Historical weeks are measured against
 * the CURRENT plan's target — a deliberate simplification.
 */
export function weekStreak(plan: DayPlan[], sessions: SessionLog[]): number {
  const target = plan.filter((d) => d.blocks.length > 0).length
  if (!target) return 0
  const thisStart = startOfWeek(new Date())
  let streak =
    completedWeekdaysInWeek(sessions, thisStart).size >= target ? 1 : 0
  for (let i = 1; i <= 520; i++) {
    const ws = new Date(thisStart)
    ws.setDate(ws.getDate() - 7 * i)
    if (completedWeekdaysInWeek(sessions, ws).size >= target) streak++
    else break
  }
  return streak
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

/** Format seconds as e.g. "1:05" or "45s". */
export function formatSeconds(total: number): string {
  if (total < 60) return `${total}s`
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

/** A short relative-date label, e.g. "today", "2d ago", "3 Jun". */
export function relativeDay(iso: string): string {
  const days = calendarDaysAgo(iso)
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 7) return `${days}d ago`
  return new Date(iso).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
  })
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
