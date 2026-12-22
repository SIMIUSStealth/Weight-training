// Personal records — pure functions over the session log.
//
// At most ONE per lift per session — the most telling that applies:
//  1. 'onerm': a new best estimated 1RM (Epley). Only for absolute loads (bar,
//     dumbbell, stack): a 1RM of "+5 kg on a dip belt" means nothing. Lifts
//     relative to bodyweight have the load itself instead — less assistance or
//     more on the belt than ever — stored as a 'reps' record at that load.
//     Only sets of up to 12 reps are estimated from, as in the strength trend.
//  2. 'reps':  more reps at a load than ever before at that load, unless an
//     equal or heavier set already had as many (60 × 9 is no record once you
//     have done 80 × 10). The first time at a load is not a rep record.
//  'hold': the longest single hold (time exercises).
//
// A PR requires prior history of the same kind — a first-ever session sets the
// baseline quietly instead of raining trophies on day one.

import { EXERCISES_BY_ID, getExercise, type ExerciseDef } from './exercises'
import { isRelativeLoad } from './ladder'
import { setKg } from './sets'
import type { ExerciseLog, PRRecord, SessionLog } from '../storage/types'

/** Epley estimate: weight × (1 + reps/30) — a single is its own 1RM. */
export function epley1RM(weightKg: number, reps: number): number {
  if (weightKg <= 0 || reps <= 0) return 0
  if (reps === 1) return weightKg
  return weightKg * (1 + reps / 30)
}

/** Beyond this many reps an estimated 1RM is mostly the formula talking. */
export const MAX_E1RM_REPS = 12

/** Whether an estimated 1RM is meaningful for this exercise. */
export function tracksOneRM(def: ExerciseDef): boolean {
  return (
    def.kind === 'reps' &&
    def.equipment !== 'none' &&
    def.equipment !== 'unknown' &&
    !isRelativeLoad(def.equipment)
  )
}

export interface ExerciseBests {
  /** Best single-set reps per exact weight (kg key as string to avoid float keys). */
  repsAtWeight: Map<string, number>
  /** Best estimated 1RM (sets of up to MAX_E1RM_REPS) and the set that produced it. */
  best1RM: number
  best1RMWeightKg?: number
  best1RMReps?: number
  /** Heaviest set ever (most reps at that load) — the bodyweight-lift "best". */
  topSet?: { weightKg: number; reps: number }
  /** Longest single hold in seconds (time exercises). */
  longestHold: number
}

const weightKey = (kg: number) => kg.toFixed(2)

const noBests = (): ExerciseBests => ({ repsAtWeight: new Map(), best1RM: 0, longestHold: 0 })

/** Count one log of the exercise into its bests. */
function addToBests(bests: ExerciseBests, def: ExerciseDef, log: ExerciseLog): void {
  const oneRM = tracksOneRM(def)
  for (const set of log.sets) {
    if (!set.done) continue
    if (def.kind === 'time') {
      bests.longestHold = Math.max(bests.longestHold, set.seconds ?? 0)
    } else if ((set.reps ?? 0) > 0) {
      const kg = setKg(log, set)
      const key = weightKey(kg)
      const prev = bests.repsAtWeight.get(key) ?? 0
      if (set.reps! > prev) bests.repsAtWeight.set(key, set.reps!)
      const top = bests.topSet
      if (
        !top ||
        kg > top.weightKg + 1e-9 ||
        (Math.abs(kg - top.weightKg) < 1e-9 && set.reps! > top.reps)
      ) {
        bests.topSet = { weightKg: kg, reps: set.reps! }
      }
      const est = oneRM && set.reps! <= MAX_E1RM_REPS ? epley1RM(kg, set.reps!) : 0
      if (est > bests.best1RM) {
        bests.best1RM = est
        bests.best1RMWeightKg = kg
        bests.best1RMReps = set.reps!
      }
    }
  }
}

/** All-time bests for one exercise across completed sessions. */
export function collectBests(
  exerciseId: string,
  sessions: SessionLog[],
): ExerciseBests {
  const bests = noBests()
  const def = getExercise(exerciseId)
  for (const s of sessions) {
    if (!s.completedAt) continue
    for (const log of s.exercises) if (log.exerciseId === exerciseId) addToBests(bests, def, log)
  }
  return bests
}

/**
 * The set to show as the all-time best: the one behind the best estimate, unless
 * a longer one (over MAX_E1RM_REPS, so without an estimate) beat it outright —
 * no less weight and more reps.
 */
export function bestSet(bests: ExerciseBests): { kg: number; reps: number; est?: number } | null {
  if (!bests.best1RM) return null
  let top: { kg: number; reps: number; est?: number } = {
    kg: bests.best1RMWeightKg!,
    reps: bests.best1RMReps!,
    est: bests.best1RM,
  }
  const longer = [...bests.repsAtWeight].map(([key, reps]) => ({ kg: Number(key), reps }))
  for (const set of longer) if (set.kg >= top.kg - 1e-9 && set.reps > top.reps) top = set
  return top
}

/** The record a rep lift set in this session, if any. */
function repsRecord(
  def: ExerciseDef,
  sets: { kg: number; reps: number }[],
  bests: ExerciseBests,
): PRRecord | null {
  const heaviest = sets.reduce((a, b) =>
    b.kg > a.kg + 1e-9 || (Math.abs(b.kg - a.kg) < 1e-9 && b.reps > a.reps) ? b : a,
  )
  if (tracksOneRM(def)) {
    let top = { kg: 0, reps: 0, est: 0 }
    for (const { kg, reps } of sets) {
      if (reps > MAX_E1RM_REPS) continue
      const est = epley1RM(kg, reps)
      if (est > top.est) top = { kg, reps, est }
    }
    if (bests.best1RM > 0 && top.est > bests.best1RM + 1e-9) {
      return {
        exerciseId: def.id,
        kind: 'onerm',
        weightKg: top.kg,
        reps: top.reps,
        value: top.est,
      }
    }
  } else if (bests.topSet && heaviest.kg > bests.topSet.weightKg + 1e-9) {
    return { exerciseId: def.id, kind: 'reps', weightKg: heaviest.kg, value: heaviest.reps }
  }

  // Heaviest first, so the one kept is the most telling.
  const earlier = [...bests.repsAtWeight].map(([key, reps]) => ({ kg: Number(key), reps }))
  for (const { kg, reps } of [...sets].sort((a, b) => b.kg - a.kg || b.reps - a.reps)) {
    if (!bests.repsAtWeight.has(weightKey(kg))) continue
    const matched =
      earlier.some((e) => e.kg >= kg - 0.005 && e.reps >= reps) ||
      sets.some((o) => o.kg > kg + 1e-9 && o.reps >= reps)
    if (!matched) return { exerciseId: def.id, kind: 'reps', weightKg: kg, value: reps }
  }
  return null
}

/** PRs set by `finished` measured against `prior` completed sessions only — one per lift. */
export function detectPRs(finished: SessionLog, prior: SessionLog[]): PRRecord[] {
  return recordsOver(finished, (exerciseId) => collectBests(exerciseId, prior))
}

/** PRs set by `finished` over the bests that stood before it. */
function recordsOver(
  finished: SessionLog,
  bestsOf: (exerciseId: string) => ExerciseBests,
): PRRecord[] {
  const out: PRRecord[] = []
  for (const exerciseId of new Set(finished.exercises.map((e) => e.exerciseId))) {
    if (!EXERCISES_BY_ID[exerciseId]) continue // what counts as a record is unknown too
    const def = getExercise(exerciseId)
    const done = finished.exercises
      .filter((e) => e.exerciseId === exerciseId)
      .flatMap((log) =>
        log.sets
          .filter((s) => s.done)
          .map((s) => ({ kg: setKg(log, s), reps: s.reps ?? 0, seconds: s.seconds ?? 0 })),
      )
    if (!done.length) continue
    const bests = bestsOf(exerciseId)

    if (def.kind === 'time') {
      const best = Math.max(...done.map((s) => s.seconds))
      if (bests.longestHold > 0 && best > bests.longestHold) {
        out.push({ exerciseId, kind: 'hold', value: best })
      }
      continue
    }
    const sets = done.filter((s) => s.reps > 0)
    const record = sets.length ? repsRecord(def, sets, bests) : null
    if (record) out.push(record)
  }
  return out
}

/**
 * Records a session is credited with: one per lift. Sessions stamped before
 * that was the rule can carry two for the same set; they are left as stored
 * and counted once.
 */
export function recordCount(session: SessionLog): number {
  return new Set((session.prs ?? []).map((p) => p.exerciseId)).size
}

/** Whether two versions of a session agree on all that records are made of. */
export function sameLifts(a: SessionLog, b: SessionLog): boolean {
  const lifts = (s: SessionLog) =>
    JSON.stringify([
      s.completedAt,
      s.exercises.map((e) => [
        e.exerciseId,
        e.weightKg,
        e.sets.map((x) => [x.done, x.reps, x.seconds, x.weightKg]),
      ]),
    ])
  return lifts(a) === lifts(b)
}

/**
 * Re-derive every session's PR stamps from the log as it stands — after a
 * past session is edited, re-dated or deleted, what counted as a record at
 * the time may no longer be one (and a later session may now hold it).
 * Returns only the sessions whose stamps changed.
 */
export function restampPRs(sessions: SessionLog[]): SessionLog[] {
  const completed = sessions
    .filter((s) => s.completedAt)
    .sort((a, b) => (a.completedAt! < b.completedAt! ? -1 : 1))
  const changed: SessionLog[] = []
  // One walk through the log, keeping the bests so far.
  const bests = new Map<string, ExerciseBests>()
  for (const s of completed) {
    const prs = [
      ...recordsOver(s, (exerciseId) => bests.get(exerciseId) ?? noBests()),
      // Judged by the version that knows the exercise.
      ...(s.prs ?? []).filter((p) => !EXERCISES_BY_ID[p.exerciseId]),
    ]
    for (const log of s.exercises) {
      const sofar = bests.get(log.exerciseId) ?? noBests()
      bests.set(log.exerciseId, sofar)
      addToBests(sofar, getExercise(log.exerciseId), log)
    }
    if (JSON.stringify(prs) === JSON.stringify(s.prs ?? [])) continue
    const { prs: _old, ...rest } = s
    changed.push(prs.length ? { ...rest, prs } : rest)
  }
  return changed
}
