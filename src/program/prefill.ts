// The reps a set row opens with, and a lift's recent sessions — pure logic
// behind the workout screen.

import type { ExerciseDef } from './exercises'
import { isRelativeLoad } from './ladder'
import { setKg } from './sets'
import { trainedAt } from './weeks'
import type { BodyStat, SessionLog, Settings } from '../storage/types'

/** Bodyweight to reckon with: the latest one logged, else the one in Settings. */
export function currentBodyweight(
  bodyStats: BodyStat[],
  settings: Pick<Settings, 'bodyweightKg'>,
): number | undefined {
  let latest: BodyStat | undefined
  for (const b of bodyStats) {
    if (b.bodyweightKg && (!latest || b.date > latest.date)) latest = b
  }
  return latest?.bodyweightKg ?? settings.bodyweightKg
}

/** How far below a fixed target (3 × 10) the reps at a new load may open. */
const FIXED_DROP = 3

/**
 * Reps to pre-fill a set with. At last time's load or lighter: what was done
 * last time. Heavier: what that set predicts at the new load (Epley, turned
 * round), rounded down and kept inside the rep range. A fixed target has no
 * range to drop into, so it may open a few reps short — or ticking it through
 * would log reps nobody did and level the lift up again. A load relative to
 * bodyweight counts the bodyweight too; without one, the bottom of the range.
 */
export function prefillReps({
  def,
  kg,
  lastReps,
  lastKg,
  bodyweightKg,
}: {
  def: Pick<ExerciseDef, 'equipment' | 'repMin' | 'repMax'>
  /** The set's load now. */
  kg: number
  /** That set last time, if it has ever been done. */
  lastReps?: number
  lastKg?: number
  bodyweightKg?: number
}): number {
  if (lastReps == null) return def.repMin
  if (lastKg == null || kg <= lastKg + 1e-9) return lastReps
  const relative = isRelativeLoad(def.equipment)
  if (relative && !bodyweightKg) return def.repMin
  const body = relative ? bodyweightKg! : 0
  if (lastReps <= 0 || body + lastKg <= 0) return def.repMin
  const oneRM = (body + lastKg) * (1 + lastReps / 30)
  const reps = Math.floor(30 * (oneRM / (body + kg) - 1) + 1e-9)
  const floor =
    def.repMin === def.repMax ? Math.max(1, def.repMin - FIXED_DROP) : def.repMin
  return Math.min(def.repMax, Math.max(floor, reps))
}

export interface PastLift {
  sessionId: string
  /** ISO date-time the session was started. */
  date: string
  /** The working load that day (kg). */
  weightKg: number
  /** The sets done: reps (or seconds), load, reps left if noted. */
  sets: { value: number; kg: number; rir?: number }[]
  note?: string
}

/** The last `n` finished sessions of a lift, newest first. */
export function recentSessions(
  exerciseId: string,
  kind: ExerciseDef['kind'],
  sessions: SessionLog[],
  n = 5,
): PastLift[] {
  const out: PastLift[] = []
  for (const s of sessions) {
    const log = s.exercises.find((e) => e.exerciseId === exerciseId)
    const done = log?.sets.filter((x) => x.done) ?? []
    if (!s.completedAt || !log || !done.length) continue
    out.push({
      sessionId: s.id,
      date: trainedAt(s).toISOString(),
      weightKg: log.weightKg,
      sets: done.map((x) => ({
        value: (kind === 'time' ? x.seconds : x.reps) ?? 0,
        kg: setKg(log, x),
        rir: x.rir,
      })),
      note: log.note?.trim() || undefined,
    })
  }
  return out.sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, n)
}
