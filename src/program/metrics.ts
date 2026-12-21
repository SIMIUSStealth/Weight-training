// The training metrics the app coaches from — each one answers a question and
// drives a decision. Pure functions; everything date-dependent takes `now`.
//
// CONTRACT STUB: signatures and definitions agreed, bodies to be written.

import type { DayPlan, SessionLog, Settings } from '../storage/types'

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
  /** What to do about a stuck lift, from the effort logged. */
  advice?: 'push-harder' | 'ease-off' | 'log-effort' | 'change-it'
  message?: string
}

/**
 * STUCK = 5+ sessions at the load, no new best TOTAL reps (scheme's sets at the
 * working load, drop sets excluded) in the last 4, and 21+ days since that best.
 * A 14+ day break makes the next two sessions 'rebuilding'.
 */
export function liftStatus(
  _exerciseId: string,
  _sessions: SessionLog[],
  _slotId?: string,
  _now: Date = new Date(),
): LiftStatus | null {
  return null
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
}

export function strengthTrend(
  exerciseId: string,
  _sessions: SessionLog[],
  _now: Date = new Date(),
): StrengthTrend {
  return { exerciseId, basis: 'e1rm', points: [], verdict: 'early', needed: 6 }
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

export function muscleWork(
  _sessions: SessionLog[],
  _plan: DayPlan[],
  _program?: Record<string, string>,
  _now: Date = new Date(),
): MuscleWorkReport {
  return { weeks: 0, muscles: [] }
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

export function consistency(
  _settings: Settings,
  _sessions: SessionLog[],
  _now: Date = new Date(),
): Consistency {
  return { goal: 2, thisWeek: 0, streak: 0, best: 0, weeks: [], average: 0 }
}

/** Workouts-per-week goal in force for the week starting at `weekStart`. */
export function goalForWeek(_settings: Settings, _weekStart: Date): number {
  return 2
}

/** `weeklyGoals` after choosing `goal` from the current week on. */
export function withWeeklyGoal(
  settings: Settings,
  _goal: number,
  _now: Date = new Date(),
): NonNullable<Settings['weeklyGoals']> {
  return settings.weeklyGoals ?? []
}
