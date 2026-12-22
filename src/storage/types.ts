// Persisted data model. Everything lives on-device in IndexedDB; a single
// user, no accounts. All of it is JSON-serialisable so it can be exported and
// re-imported as a backup.

import type { BlockId } from '../program/exercises'
import type { Increments, LoadStep } from '../program/ladder'

/**
 * One weekday in the weekly plan. A day runs a set of routine blocks (the
 * pairs, isolations, leg-day extras, core); the exercises are derived from
 * those blocks' slots (using the global per-slot choice), minus any omitted
 * slots, plus any added extras. Empty = rest day.
 */
export interface DayPlan {
  blocks: BlockId[]
  /** Slot ids excluded from this day. */
  omit?: string[]
  /** Extra exercise ids added to this day (beyond the slot defaults). */
  add?: string[]
}

/** One logged set within an exercise. */
export interface SetLog {
  /** Reps achieved (reps exercises). */
  reps?: number
  /** Seconds held (the plank). */
  seconds?: number
  /**
   * Reps in reserve — how many reps were left in the tank (effort).
   * 0 = taken to failure, 1, 2, 3, 4 = "4 or more, easy". Optional. Before 4
   * was a choice, 3 was the top one and meant "3 or more".
   */
  rir?: number
  /** Whether the set was logged at all (skipped sets stay null/undefined). */
  done: boolean
  /** ISO date-time the set was ticked off (sets logged before this existed have none). */
  at?: string
  /**
   * Load this set was done at, in kg, when it differs from the exercise's
   * working load (a heavier top set, a drop set). Missing = the working load.
   */
  weightKg?: number
}

/** One exercise as performed within a session. */
export interface ExerciseLog {
  exerciseId: string
  /**
   * The routine slot it filled in this session — sets its block (straight or
   * alternating sets), its swaps and its scheme. Missing (older sessions, or
   * an exercise from outside the plan) = the exercise's home slot.
   */
  slot?: string
  /**
   * Load used this session, in kg. 0 = bodyweight / unloaded; for assisted
   * bodyweight lifts, negative = machine assistance.
   */
  weightKg: number
  sets: SetLog[]
  /** A note on how it went ("elbow niggle") — shown next time as context. */
  note?: string
  /** Did this exercise level up (weight or plank time) at session commit? */
  leveledUp?: boolean
  /** New weight/time after level-up, for the summary screen. */
  newWeightKg?: number
  newSeconds?: number
  /**
   * The exercise's progress row just before this session was finished — what
   * deleting or editing the session puts back. Missing on sessions saved
   * before this was kept.
   */
  before?: ExerciseProgress
}

/** A personal record set within a session. */
export interface PRRecord {
  exerciseId: string
  kind: 'reps' | 'onerm' | 'hold'
  /** Weight the PR was set at (reps/onerm kinds). */
  weightKg?: number
  /** Reps behind a 1RM-estimate PR. */
  reps?: number
  /** reps for 'reps', estimated 1RM kg for 'onerm', seconds for 'hold'. */
  value: number
}

/** A complete (or in-progress) training session. */
export interface SessionLog {
  id: string
  /** ISO date-time the session was started. */
  startedAt: string
  /** ISO date-time the session was completed, if finished. */
  completedAt?: string
  exercises: ExerciseLog[]
  bodyweightKg?: number
  notes?: string
  /**
   * Logical-workout id. Parts of one workout that was split across sittings
   * (Part A, Part B, …) share a groupId, so the weekly "3 workouts" count
   * treats them as one. Undefined = a standalone full session (its own group).
   */
  groupId?: string
  /** 1-based part index within the group (1 = the first sitting). */
  part?: number
  /** Which weekly-plan day this session belongs to (0 = Mon … 6 = Sun). */
  weekday?: number
  /** Personal records set by this session (stamped at commit). */
  prs?: PRRecord[]
}

/**
 * Where you are in the workout in progress — kept on the device so leaving it
 * (or iOS closing the app) comes back to the same exercise and rest. Never
 * part of a backup.
 */
export interface WorkoutPlace {
  /** The workout it belongs to; ignored for any other. */
  sessionId: string
  exerciseId: string
  /** When the current rest ends (epoch ms); null = no rest running. */
  restEndsAt: number | null
}

/** Per-exercise progression state — the current rung each exercise sits on. */
export interface ExerciseProgress {
  exerciseId: string
  /** Current load in kg on the exercise's ladder (0 = bodyweight / unloaded). */
  currentWeightKg: number
  /** Current work-time target in seconds (time exercises). */
  targetSeconds?: number
  /** Set true once the user has confirmed/adjusted the starting weight. */
  startConfirmed?: boolean
  /**
   * The finished session that left this row as it is. Missing = set by hand
   * since, or saved before this was kept: no session can take it back.
   */
  setBy?: string
  /**
   * The session that set the load until its date was moved before another's. It
   * decides again if that is put right. Gone once a workout or a hand sets one.
   */
  overruled?: string
}

/** A daily body-stats entry — the "raw materials" (Training Spec §1). */
export interface BodyStat {
  /** YYYY-MM-DD. */
  date: string
  bodyweightKg?: number
  proteinG?: number
  sleepHours?: number
  notes?: string
}

/**
 * A workouts-per-week goal and the week it starts in (its Monday). `byPlan`: not
 * chosen by hand but the plan's default when the plan was edited, so the next
 * edit may move it again.
 */
export interface GoalEntry {
  from: string
  goal: number
  byPlan?: true
}

export interface Settings {
  /** Rest timer length between sets, in seconds (spec suggests ~75). */
  restSeconds: number
  /** Play a sound/vibrate when the rest timer ends. */
  restAlert: boolean
  /** Target bodyweight for protein guidance, in kg (optional). */
  bodyweightKg?: number
  /** ISO time of the last backup (export/share), for the weekly reminder. */
  lastBackupAt?: string
  /**
   * Chosen exercise per slot (slotId -> exerciseId). Missing slots use the
   * slot's base exercise. Lives here so it rides along in backups.
   */
  program?: Record<string, string>
  /** The weekly plan — 7 days, Mon..Sun. Missing = the default gym week. */
  weeklyPlan?: DayPlan[]
  /**
   * Workouts-per-week goal, oldest first, each in force from its week on — so
   * changing it never rewrites past weeks. Missing = the default goal.
   */
  weeklyGoals?: GoalEntry[]
  /** Your gym's weight steps (dumbbell rack, barbell, machines/cables). */
  increments?: Partial<Increments>
  /**
   * Machine and cable exercises whose stack has its own steps, by exercise id.
   * Missing (or invalid) = the gym's step above. Read through incrementsFor.
   */
  loadSteps?: Record<string, LoadStep>
  /** Keep the screen on while a workout is open. Missing = on. */
  keepAwake?: boolean
  /** Schema version, for future migrations. */
  version: number
}

/**
 * Settings schema version. 2 = the gym routine (block-based weekly plan); a
 * v1 plan (muscle-group days, home program) is replaced on load. 3 = the A/B
 * program: Monday runs Session A and Wednesday Session B.
 */
export const SETTINGS_VERSION = 3

export const DEFAULT_SETTINGS: Settings = {
  restSeconds: 90,
  restAlert: true,
  version: SETTINGS_VERSION,
}

/** The full export/backup envelope. */
export interface BackupFile {
  app: 'iron-ladder'
  version: number
  exportedAt: string
  sessions: SessionLog[]
  progress: ExerciseProgress[]
  bodyStats: BodyStat[]
  settings: Settings
  /** The workout that was open. Missing = none (or a backup from before this was kept). */
  activeSession?: SessionLog
}
