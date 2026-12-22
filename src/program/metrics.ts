// The training metrics the app coaches from — each one answers a question and
// drives a decision. Pure functions; everything date-dependent takes `now`.

import { AB_BLOCKS, effectiveDef, getExercise, type ExerciseDef } from './exercises'
import {
  DEFAULT_INCREMENTS,
  formatLoad,
  incrementsFor,
  isRelativeLoad,
  ladderFor,
  nextRung,
  type Increments,
  type StepSettings,
} from './ladder'
import { muscleShares } from './muscle-map'
import { dayEntries, getWeeklyPlan, trainingDayCount } from './plan'
import { MAX_E1RM_REPS, epley1RM, tracksOneRM } from './records'
import { setKg, workingSets } from './sets'
import {
  addWeeks,
  calendarDays,
  localDateKey,
  startOfWeek,
  trainedAt,
  workoutsByWeek,
} from './weeks'
import type { DayPlan, ExerciseLog, GoalEntry, SessionLog, Settings } from '../storage/types'

/** Finished sessions, oldest first. */
function chronological(sessions: SessionLog[]): SessionLog[] {
  return sessions
    .filter((s) => s.completedAt)
    .sort((a, b) => (a.completedAt! < b.completedAt! ? -1 : 1))
}

function median(values: number[]): number {
  const v = [...values].sort((a, b) => a - b)
  const mid = v.length >> 1
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2
}

// ---------- 1. Is this lift moving? ----------

export type LiftState = 'new' | 'moving' | 'stuck' | 'rebuilding'

export interface LiftStatus {
  exerciseId: string
  state: LiftState
  /** Consecutive most-recent sessions at the current working load. */
  sessionsAtLoad: number
  /** Sessions since the last progress (heavier load or a new best rep total). */
  sinceProgress: number
  /** Whole days since that progress. */
  daysSinceProgress: number
  /** Total reps over the scheme's working sets last time, and what levels it up. */
  lastTotal: number
  goalTotal: number
  /** The working load all of this is about: last session's (kg). */
  weightKg: number
  /** A step up, or a new best at the load, within the last few sessions. */
  progressed: boolean
  /** Whether that total earns a heavier step: not unloaded, nor at the top. */
  canClimb: boolean
  /** What to do about a stuck lift, from the effort logged. */
  advice?: 'push-harder' | 'ease-off' | 'log-effort' | 'change-it'
  message?: string
}

/**
 * How far the last session was from a step up. It can be all the way without
 * one having come: done on a day that asks for more (3 × 12), it is enough for
 * the day that asks for less (3 × 10).
 */
export function towardStep(
  s: Pick<LiftStatus, 'lastTotal' | 'goalTotal'>,
  def: { sets: number; repMax: number },
): string {
  return s.lastTotal >= s.goalTotal
    ? `Enough last time for ${def.sets} × ${def.repMax}. Do that again and it moves up`
    : `${s.lastTotal} of ${s.goalTotal} reps to the next step`
}

/**
 * STUCK = 5+ sessions at the load, no new best TOTAL reps (scheme's sets at the
 * working load, drop sets excluded) in the last 4, and 21+ days since that best.
 * A 14+ day break makes the next two sessions 'rebuilding'.
 */
export function liftStatus(
  exerciseId: string,
  sessions: SessionLog[],
  slotId?: string,
  now: Date = new Date(),
  increments?: Increments,
): LiftStatus | null {
  return liftStatusFor(effectiveDef(getExercise(exerciseId), slotId), sessions, now, increments)
}

const STUCK_SESSIONS_AT_LOAD = 5
const STUCK_SINCE_BEST = 4
const STUCK_DAYS = 21
/** Stuck this long, more of the same isn't the answer. */
const CHANGE_IT_SESSIONS = 8
/** Days without any workout that count as a break… */
const BREAK_DAYS = 14
/** …or without this lift, while training went on (one missed week isn't one). */
const LIFT_BREAK_DAYS = 28
const REBUILD_SESSIONS = 2
/** From here a break costs some strength: start lighter. */
const LONG_BREAK_DAYS = 21

interface LiftSession {
  at: Date
  log: ExerciseLog
  /** Reps of the sets at the working load or heavier, best first. */
  reps: number[]
  /** Working sets its own slot asks for. */
  sets: number
}

const sumBest = (reps: number[], n: number) => reps.slice(0, n).reduce((a, b) => a + b, 0)

/** How to do the first session after a break, in terms of what the lift has. */
function breakAdvice(def: ExerciseDef, kg: number, long: boolean): string {
  const last = formatLoad(def.equipment, kg)
  if (last === 'Bodyweight') {
    return long
      ? 'First session after a long break. Do fewer reps than last time and build back up.'
      : 'First session after a break. Stop 2–3 reps short of failure.'
  }
  if (!long) {
    return `First session after a break. Start with your last load, ${last}, and leave 2–3 reps in reserve.`
  }
  const start = !isRelativeLoad(def.equipment)
    ? `about 10% lighter than your last ${last}`
    : kg < 0
      ? `with a little more help than last time (${last})`
      : `with less added weight than last time (${last})`
  return `First session after a long break. Start ${start} and build back up.`
}

/** The same, for an exercise already resolved to its slot's scheme. */
export function liftStatusFor(
  def: ExerciseDef,
  sessions: SessionLog[],
  now: Date = new Date(),
  increments: Increments = DEFAULT_INCREMENTS,
): LiftStatus | null {
  if (def.kind !== 'reps' || def.equipment === 'unknown') return null
  const completed = chronological(sessions)
  const lifts: LiftSession[] = []
  for (const s of completed) {
    const log = s.exercises.find((e) => e.exerciseId === def.id && e.sets.some((x) => x.done))
    if (!log) continue
    lifts.push({
      at: trainedAt(s),
      log,
      reps: workingSets(log).map((x) => x.reps ?? 0).sort((a, b) => b - a),
      sets: log.slot ? effectiveDef(getExercise(def.id), log.slot).sets : def.sets,
    })
  }
  if (!lifts.length) return null
  const last = lifts[lifts.length - 1]
  const kg = last.log.weightKg
  const sameLoad = (l: LiftSession) => Math.abs(l.log.weightKg - kg) < 1e-9

  // The run of sessions at this load, and what came just before it.
  let start = lifts.length - 1
  while (start > 0 && sameLoad(lifts[start - 1])) start--
  const run = lifts.slice(start)
  const before = lifts[start - 1]

  // Was there a break between two dates of this lift?
  const trained = completed.map(trainedAt)
  const isBreak = (from: Date, to: Date): boolean => {
    const days = calendarDays(from, to)
    if (days < BREAK_DAYS) return false
    if (days >= LIFT_BREAK_DAYS) return true
    let prev = from
    for (const t of trained) {
      if (t <= from || t >= to) continue
      if (calendarDays(prev, t) >= BREAK_DAYS) return true
      prev = t
    }
    return calendarDays(prev, to) >= BREAK_DAYS
  }

  // Sessions since the last break (Infinity without one); 0 = on a break now,
  // so the next session is the first one back.
  let sinceBreak = Infinity
  if (isBreak(last.at, now)) sinceBreak = 0
  else {
    for (let back = 1; back <= REBUILD_SESSIONS && back < lifts.length; back++) {
      const i = lifts.length - back
      if (isBreak(lifts[i - 1].at, lifts[i].at)) {
        sinceBreak = back
        break
      }
    }
  }

  // The last progress: the session that opened the load, or the latest to beat
  // every earlier one there over the sets its slot asks for (so a 2-set
  // finisher isn't measured against 3 sets). Getting reps back after a break
  // is progress too.
  let progressAt = 0
  let from = 0
  const beatsAll = (i: number, first: number) => {
    const mine = sumBest(run[i].reps, run[i].sets)
    for (let j = first; j < i; j++) if (sumBest(run[j].reps, run[i].sets) >= mine) return false
    return true
  }
  for (let i = 1; i < run.length; i++) {
    if (isBreak(run[i - 1].at, run[i].at)) from = i
    if (beatsAll(i, 0) || (from > 0 && i > from && beatsAll(i, from))) progressAt = i
  }

  // Reps beyond the top of the range don't earn the step for another set, so
  // the count toward it only fills up when every set is there.
  const lastTotal = sumBest(last.reps.map((r) => Math.min(r, def.repMax)), def.sets)
  const goalTotal = def.sets * def.repMax
  const ownDef = last.log.slot ? effectiveDef(getExercise(def.id), last.log.slot) : def
  const canClimb = def.equipment !== 'none' && nextRung(kg, ladderFor(def.equipment, increments)) > kg + 1e-9
  const steppingUp =
    !!last.log.leveledUp ||
    (canClimb && last.reps.filter((r) => r >= ownDef.repMax).length >= ownDef.sets)

  const out: LiftStatus = {
    exerciseId: def.id,
    state: 'moving',
    sessionsAtLoad: run.length,
    sinceProgress: run.length - 1 - progressAt,
    daysSinceProgress: Math.max(0, calendarDays(run[progressAt].at, now)),
    lastTotal,
    goalTotal,
    weightKg: kg,
    canClimb,
    progressed:
      steppingUp ||
      (run.length - 1 - progressAt < STUCK_SINCE_BEST &&
        (progressAt > 0 || (!!before && kg > before.log.weightKg + 1e-9))),
  }
  if (canClimb && lastTotal < goalTotal) {
    out.message = `${towardStep(out, def)}.`
  }
  // On a break now, whatever the last session did: the next is the first back.
  if (sinceBreak === 0) {
    const message = breakAdvice(def, kg, calendarDays(last.at, now) >= LONG_BREAK_DAYS)
    return { ...out, state: 'rebuilding', message }
  }
  if (steppingUp) return { ...out, message: undefined }

  if (lifts.length < 3) {
    const wentUp = run.length === 1 && !!before && kg > before.log.weightKg
    return { ...out, state: wentUp ? 'moving' : 'new' }
  }

  if (sinceBreak <= REBUILD_SESSIONS) {
    return {
      ...out,
      state: 'rebuilding',
      message:
        'Just back from a break. Leave 2–3 reps in reserve; the reps usually return within a few sessions.',
    }
  }

  if (
    run.length < STUCK_SESSIONS_AT_LOAD ||
    out.sinceProgress < STUCK_SINCE_BEST ||
    out.daysSinceProgress < STUCK_DAYS
  ) {
    return out
  }

  // Stuck. What to do depends on how hard the sets have been.
  const rirs = run
    .slice(-3)
    .flatMap((l) => workingSets(l.log))
    .map((s) => s.rir)
    .filter((r): r is number => r != null)
  const easy = rirs.filter((r) => r >= 2).length
  const load = formatLoad(def.equipment, kg)
  const flat = `No new best in ${out.sinceProgress} sessions at ${load === 'Bodyweight' ? 'bodyweight' : load}.`
  const stuck = (advice: NonNullable<LiftStatus['advice']>, todo: string): LiftStatus => ({
    ...out,
    state: 'stuck',
    advice,
    message: todo,
  })
  if (!canClimb && lastTotal >= goalTotal) {
    return stuck(
      'change-it',
      `You’ve reached ${def.sets} × ${def.repMax} and there is no heavier step. Make it harder: a tougher variation, more range, or a slower lowering.`,
    )
  }
  if (out.sinceProgress >= CHANGE_IT_SESSIONS) {
    return stuck('change-it', `${flat} Try a similar exercise or another rep range for 6–8 weeks.`)
  }
  if (rirs.length < 3) {
    return stuck(
      'log-effort',
      `${flat} Log how many reps you had left, to see whether to push harder or ease off.`,
    )
  }
  if (easy > rirs.length / 2) {
    return stuck(
      'push-harder',
      `${flat} Most sets had 2 or more reps left: take them to 1–2 short of failure.`,
    )
  }
  const week = load === 'Bodyweight' ? 'one easier week with fewer reps' : 'one lighter week'
  return stuck(
    'ease-off',
    `${flat} Your sets are already hard: take ${week}, then build back up.`,
  )
}

/**
 * Whether timed work is getting longer (or heavier): 'up' with a level-up or a
 * new best in the last 4 sessions, 'down' when the best of the last 3 is under
 * that of the 3 before by more than a tenth, or at a lighter load.
 */
export function timedTrend(exerciseId: string, sessions: SessionLog[]): 'up' | 'down' | 'flat' {
  const done = chronological(sessions).flatMap((s) => {
    const log = s.exercises.find((e) => e.exerciseId === exerciseId && e.sets.some((x) => x.done))
    if (!log) return []
    const best = Math.max(...workingSets(log).map((x) => x.seconds ?? 0))
    return [{ kg: log.weightKg, best, leveledUp: !!log.leveledUp }]
  })
  type Point = (typeof done)[number]
  const top = (some: Point[]) =>
    some.reduce((a, b) => (b.kg > a.kg || (b.kg === a.kg && b.best > a.best) ? b : a))
  if (done.length >= 4) {
    const now = top(done.slice(-3))
    const then = top(done.slice(-6, -3))
    if (now.kg < then.kg || (now.kg === then.kg && now.best < then.best * 0.9)) return 'down'
  }
  const beaten = (i: number) => {
    const old = top(done.slice(0, i))
    return done[i].kg > old.kg || (done[i].kg === old.kg && done[i].best > old.best)
  }
  for (let i = done.length - 1; i >= Math.max(0, done.length - 4); i--) {
    if (done[i].leveledUp || (i > 0 && beaten(i))) return 'up'
  }
  return 'flat'
}

/** The lift of a session that is fewest reps short of its next step, if any. */
export function closestLift(
  session: SessionLog,
  sessions: SessionLog[],
  steps: StepSettings,
  now: Date = new Date(),
): LiftStatus | null {
  let best: LiftStatus | null = null
  const left = (s: LiftStatus) => s.goalTotal - s.lastTotal
  for (const log of session.exercises) {
    if (log.leveledUp || !log.sets.some((s) => s.done)) continue
    const increments = incrementsFor(getExercise(log.exerciseId), steps)
    const st = liftStatus(log.exerciseId, sessions, log.slot, now, increments)
    if (!st?.canClimb || left(st) <= 0 || (best && left(st) >= left(best))) continue
    best = st
  }
  return best
}

// ---------- 2. Am I getting stronger? ----------

export interface StrengthTrend {
  exerciseId: string
  /**
   * 'e1rm' = estimated 1RM, kg. 'load' = the load itself, for assisted/belt
   * lifts (negative = assistance) where a 1RM means nothing.
   */
  basis: 'e1rm' | 'load'
  /** One point per session, oldest first: time in ms and value in kg. */
  points: { t: number; y: number }[]
  /** Median of the 3 baseline sessions and of the last 3. */
  from?: number
  to?: number
  /** Whole weeks between the two medians. */
  weeks?: number
  /** Percent change (e1rm basis only). */
  pct?: number
  /** Within normal day-to-day variation = 'steady'. 'early' = not enough data. */
  verdict: 'up' | 'steady' | 'down' | 'early'
  /** Sessions still needed before a verdict (verdict 'early'). */
  needed: number
  /** Sessions that can't count: every set was over `maxReps`. */
  skipped: number
  /** The most reps a set can have and still say something about a max. */
  maxReps: number
}

const DAY_MS = 86_400_000
const TREND_SESSIONS = 6
const TREND_BACK_DAYS = 12 * 7
const TREND_STALE_DAYS = 8 * 7
/** Changes smaller than this are normal day-to-day variation. */
const STEADY_PCT = 5
/** A lift trained above MAX_E1RM_REPS is followed up to here, as a % only. */
const MAX_HIGH_REPS = 20

/**
 * Whether a lift's range tops out where an estimate in kg would be a guess:
 * its change still shows, the kg never do.
 */
export function isHighRep(def: ExerciseDef): boolean {
  return getExercise(def.id).repMax > MAX_E1RM_REPS
}

/**
 * Median of the last 3 sessions against the median of the 3 consecutive ones
 * centred nearest 12 weeks earlier (the first 3 when history is shorter). The
 * two never overlap, hence 6 sessions. A lift not trained for 8 weeks has no
 * current trend: 'early', with nothing "needed".
 */
export function strengthTrend(
  exerciseId: string,
  sessions: SessionLog[],
  now: Date = new Date(),
): StrengthTrend {
  const def = getExercise(exerciseId)
  const byLoad = def.kind === 'reps' && isRelativeLoad(def.equipment)
  const out: StrengthTrend = {
    exerciseId,
    basis: byLoad ? 'load' : 'e1rm',
    points: [],
    verdict: 'early',
    needed: 0,
    skipped: 0,
    maxReps: isHighRep(def) ? MAX_HIGH_REPS : MAX_E1RM_REPS,
  }
  // Holds and unloaded lifts have no load to follow, however long they're done.
  if (!byLoad && !tracksOneRM(def)) return out

  let trained: Date | undefined
  for (const s of chronological(sessions)) {
    let y: number | undefined
    let did = false
    for (const log of s.exercises) {
      if (log.exerciseId !== exerciseId) continue
      const done = log.sets.filter((x) => x.done && (x.reps ?? 0) > 0)
      if (!done.length) continue
      did = true
      if (byLoad) {
        y = Math.max(y ?? -Infinity, log.weightKg)
        continue
      }
      for (const set of done) {
        if (set.reps! > out.maxReps) continue
        const est = epley1RM(setKg(log, set), set.reps!)
        if (est > 0) y = Math.max(y ?? 0, est)
      }
    }
    if (did) trained = trainedAt(s)
    if (y !== undefined) out.points.push({ t: trainedAt(s).getTime(), y })
    else if (did) out.skipped += 1
  }

  const n = out.points.length
  const latest = out.points[n - 1]
  if (trained && calendarDays(trained, now) > TREND_STALE_DAYS) return out
  if (n < TREND_SESSIONS) return { ...out, needed: TREND_SESSIONS - n }
  // Still trained, but not with a set that counts: one would give a verdict.
  if (calendarDays(new Date(latest.t), now) > TREND_STALE_DAYS) return { ...out, needed: 1 }

  const recentAt = out.points[n - 2].t
  const target = recentAt - TREND_BACK_DAYS * DAY_MS
  let mid = 1
  for (let i = 2; i + 1 < n - 3; i++) {
    if (Math.abs(out.points[i].t - target) < Math.abs(out.points[mid].t - target)) mid = i
  }
  const medianAround = (i: number) => median(out.points.slice(i - 1, i + 2).map((p) => p.y))
  const from = medianAround(mid)
  const to = medianAround(n - 2)
  const weeks = Math.round((recentAt - out.points[mid].t) / (7 * DAY_MS))

  if (byLoad) {
    // At least one step of the ladder (less help, or more on the belt).
    const ladder = ladderFor(def.equipment)
    const climbed = (a: number, b: number) => b > a + 1e-9 && b >= nextRung(a, ladder) - 1e-9
    const verdict = climbed(from, to) ? 'up' : climbed(to, from) ? 'down' : 'steady'
    return { ...out, from, to, weeks, verdict }
  }
  // Cut to a whole percent, not rounded, so a "5%" is never called steady.
  const pct = Math.trunc(Math.round(((to - from) / from) * 1e8) / 1e6) || 0
  const verdict = pct >= STEADY_PCT ? 'up' : pct <= -STEADY_PCT ? 'down' : 'steady'
  return { ...out, from, to, weeks, pct, verdict }
}

// ---------- 3. Is each muscle getting enough work? ----------

/** Finer than Muscle: research volumes are per muscle, not per "Legs"/"Arms". */
export type MuscleGroup =
  | 'Chest' | 'Back' | 'Shoulders' | 'Biceps' | 'Triceps'
  | 'Quads' | 'Hamstrings' | 'Glutes' | 'Calves' | 'Core' | 'Forearms'

export type VolumeLevel = 'low' | 'effective' | 'high-return' | 'very-high'

export interface MuscleWork {
  muscle: MuscleGroup
  /** Average weekly sets over the last (up to 4) complete weeks; helpers count half. */
  avgSets: number
  /** Sets so far this week — progress only, never judged. */
  thisWeek: number
  /** What the weekly plan gives it. */
  planned: number
  level: VolumeLevel
  /** Exercises behind avgSets, biggest first. */
  from: { exerciseId: string; sets: number }[]
}

export interface MuscleWorkReport {
  /** Complete weeks averaged (0–4). Under 2 = too early to judge. */
  weeks: number
  muscles: MuscleWork[]
}

/** Display order. */
export const MUSCLE_GROUPS: readonly MuscleGroup[] = [
  'Chest',
  'Back',
  'Shoulders',
  'Biceps',
  'Triceps',
  'Quads',
  'Hamstrings',
  'Glutes',
  'Calves',
  'Core',
  'Forearms',
]

/** Weekly sets, helpers counted half: 4 is enough to grow, 10–20 usually grows more. */
export function volumeLevel(sets: number): VolumeLevel {
  if (sets < 4) return 'low'
  if (sets < 10) return 'effective'
  if (sets <= 20) return 'high-return'
  return 'very-high'
}

const MUSCLE_WEEKS = 4
const round1 = (n: number) => Math.round(n * 10) / 10

/**
 * Completed sets per muscle, averaged over the last (up to 4) complete weeks —
 * Monday to Sunday, none from before the week of the first workout.
 */
export function muscleWork(
  sessions: SessionLog[],
  plan: DayPlan[],
  program?: Record<string, string>,
  now: Date = new Date(),
): MuscleWorkReport {
  const thisStart = startOfWeek(now)
  const completed = sessions.filter((s) => s.completedAt)
  const firstWeek = completed.length
    ? startOfWeek(new Date(Math.min(...completed.map((s) => trainedAt(s).getTime()))))
    : thisStart
  let weeks = 0
  while (weeks < MUSCLE_WEEKS && addWeeks(thisStart, -(weeks + 1)) >= firstWeek) weeks++
  const windowStart = addWeeks(thisStart, -weeks)
  const nextStart = addWeeks(thisStart, 1)

  const past = new Map<MuscleGroup, Map<string, number>>()
  const current = new Map<MuscleGroup, number>()
  const planned = new Map<MuscleGroup, number>()
  for (const s of completed) {
    const at = trainedAt(s)
    if (at < windowStart || at >= nextStart) continue
    for (const ex of s.exercises) {
      const done = ex.sets.filter((x) => x.done).length
      if (!done) continue
      for (const [muscle, share] of muscleShares(ex.exerciseId)) {
        if (at >= thisStart) {
          current.set(muscle, (current.get(muscle) ?? 0) + done * share)
          continue
        }
        const from = past.get(muscle) ?? new Map<string, number>()
        past.set(muscle, from)
        from.set(ex.exerciseId, (from.get(ex.exerciseId) ?? 0) + done * share)
      }
    }
  }
  for (const day of plan) {
    for (const { def, slotId } of dayEntries(day, program)) {
      for (const [muscle, share] of muscleShares(def.id)) {
        const sets = effectiveDef(def, slotId).sets * share
        planned.set(muscle, (planned.get(muscle) ?? 0) + sets)
      }
    }
  }

  const muscles: MuscleWork[] = []
  for (const muscle of MUSCLE_GROUPS) {
    const from = [...(past.get(muscle) ?? [])]
    if (!from.length && !current.has(muscle) && !planned.has(muscle)) continue
    const total = from.reduce((sum, [, sets]) => sum + sets, 0)
    const avgSets = weeks ? round1(total / weeks) : 0
    muscles.push({
      muscle,
      avgSets,
      thisWeek: current.get(muscle) ?? 0,
      planned: planned.get(muscle) ?? 0,
      level: volumeLevel(avgSets),
      from: from
        .map(([exerciseId, sets]) => ({ exerciseId, sets: round1(sets / weeks) }))
        .sort((a, b) => b.sets - a.sets || a.exerciseId.localeCompare(b.exerciseId)),
    })
  }
  return { weeks, muscles }
}

// ---------- 4. Am I showing up? ----------

export interface WeekCount {
  /** ISO of the week's Monday (local). */
  weekStart: string
  workouts: number
  goal: number
  current: boolean
}

export interface Consistency {
  /** Goal for the current week. */
  goal: number
  thisWeek: number
  /** Consecutive weeks at goal (an unfinished current week never breaks it). */
  streak: number
  best: number
  /** Last 8 weeks, oldest first, the current one last. */
  weeks: WeekCount[]
  /** Average workouts over the complete weeks shown (from the first ever workout). */
  average: number
}

const WEEKS_SHOWN = 8

/**
 * Workouts per week against the goal. A workout counts once however many
 * sittings it took, in the week it was started; doing the same one twice
 * counts twice.
 */
export function consistency(
  settings: Settings,
  sessions: SessionLog[],
  now: Date = new Date(),
): Consistency {
  const counts = workoutsByWeek(sessions)
  const thisStart = startOfWeek(now)
  const week = (weekStart: Date): WeekCount => ({
    weekStart: weekStart.toISOString(),
    workouts: counts.get(localDateKey(weekStart)) ?? 0,
    goal: goalForWeek(settings, weekStart),
    current: weekStart.getTime() === thisStart.getTime(),
  })

  // Every week from the first workout's on.
  const all: WeekCount[] = []
  const first = [...counts.keys()].sort()[0]
  if (first) {
    for (let ws = parseDay(first); ws <= thisStart; ws = addWeeks(ws, 1)) all.push(week(ws))
  }
  let run = 0
  let best = 0
  for (const w of all) {
    if (w.workouts >= w.goal) run += 1
    else if (!w.current) run = 0
    best = Math.max(best, run)
  }

  const weeks: WeekCount[] = []
  for (let i = WEEKS_SHOWN - 1; i >= 0; i--) weeks.push(week(addWeeks(thisStart, -i)))
  const complete = all.slice(-WEEKS_SHOWN).filter((w) => !w.current)
  const latest = weeks[weeks.length - 1]
  return {
    goal: latest.goal,
    thisWeek: latest.workouts,
    streak: run,
    best,
    weeks,
    average: complete.length
      ? complete.reduce((sum, w) => sum + w.workouts, 0) / complete.length
      : 0,
  }
}

/** A stored day (YYYY-MM-DD, read as local) or ISO date-time. */
function parseDay(day: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(day)
}

/** The goal until one is chosen: A/B is run about twice a week; else the planned days. */
function defaultGoal(settings: Settings): number {
  const plan = getWeeklyPlan(settings.weeklyPlan)
  if (plan.some((d) => d.blocks.some((b) => AB_BLOCKS.includes(b)))) return 2
  return Math.max(1, trainingDayCount(plan))
}

/** The entry in force for a week (none = the default goal). */
function goalEntry(goals: GoalEntry[] | undefined, weekStart: Date): GoalEntry | undefined {
  const week = startOfWeek(weekStart).getTime()
  let from = -Infinity
  let entry: GoalEntry | undefined
  for (const g of goals ?? []) {
    const since = startOfWeek(parseDay(g.from)).getTime()
    if (since <= week && since >= from && g.goal >= 1) {
      from = since
      entry = g
    }
  }
  return entry
}

/** Workouts-per-week goal in force for the week starting at `weekStart`. */
export function goalForWeek(settings: Settings, weekStart: Date): number {
  return goalEntry(settings.weeklyGoals, weekStart)?.goal ?? defaultGoal(settings)
}

/** Whether the lifter chose a goal, rather than the plan setting it. */
export function choseGoal(goals: Settings['weeklyGoals']): boolean {
  return !!goals?.some((g) => !g.byPlan && g.from !== ALWAYS)
}

/** Before any workout: an entry from here covers every week without another. */
const ALWAYS = '1970-01-01'

/**
 * `weeklyGoals` after a plan edit from `before` to `after`. A new default goal
 * starts this week, and the weeks that ran on the old one keep it; a goal set
 * by hand stays in force.
 */
export function goalsAfterPlanEdit(
  before: Settings,
  after: Settings,
  now: Date = new Date(),
): GoalEntry[] | undefined {
  const was = defaultGoal(before)
  const goal = defaultGoal(after)
  if (was === goal) return after.weeklyGoals
  const thisStart = startOfWeek(now)
  const goals: GoalEntry[] = [...(after.weeklyGoals ?? [])]
  const current = goalEntry(goals, thisStart)
  if (!goalEntry(goals, parseDay(ALWAYS))) goals.unshift({ from: ALWAYS, goal: was })
  if (current && !current.byPlan) return goals
  return [
    ...goals.filter((g) => startOfWeek(parseDay(g.from)) < thisStart),
    { from: localDateKey(thisStart), goal, byPlan: true },
  ]
}

/** `weeklyGoals` after choosing `goal` from the current week on. */
export function withWeeklyGoal(
  settings: Settings,
  goal: number,
  now: Date = new Date(),
): NonNullable<Settings['weeklyGoals']> {
  const thisStart = startOfWeek(now)
  return [
    ...(settings.weeklyGoals ?? []).filter((g) => startOfWeek(parseDay(g.from)) < thisStart),
    // A calendar day, not an instant: it stays this Monday in any time zone.
    { from: localDateKey(thisStart), goal: Math.min(7, Math.max(1, Math.round(goal))) },
  ]
}
