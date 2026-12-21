// The workout in progress — pure questions about it: is it worth reopening at
// launch, can another day replace it, what is left when Finish is tapped.

import { staleWorkout } from './analytics'
import { blockFor, slotFor } from './exercises'
import type { ExerciseLog, SessionLog, WorkoutPlace } from '../storage/types'

/** A set logged this recently means you are still at the gym. */
const REOPEN_MS = 45 * 60_000

const started = (e: ExerciseLog) => e.sets.some((s) => s.done)

/** Sets ticked off so far. */
export function setsLogged(session: SessionLog): number {
  return session.exercises.reduce((n, e) => n + e.sets.filter((s) => s.done).length, 0)
}

/**
 * Whether to open the workout by itself at launch: a set was logged in the
 * last 45 minutes and the workout doesn't look finished or left behind.
 */
export function shouldReopen(active: SessionLog | null, now = Date.now()): boolean {
  if (!active || staleWorkout(active, now)) return false
  return active.exercises.some((e) =>
    e.sets.some((s) => s.done && !!s.at && now - Date.parse(s.at) <= REOPEN_MS),
  )
}

/** Where a workout begins: its first exercise, no rest running. */
export function firstPlace(session: SessionLog): WorkoutPlace {
  return {
    sessionId: session.id,
    exerciseId: session.exercises[0].exerciseId,
    restEndsAt: null,
  }
}

/** The saved place, if it belongs to this workout — else none. */
export function placeFor(
  place: WorkoutPlace | null,
  active: SessionLog | null,
): WorkoutPlace | null {
  return place && active && place.sessionId === active.id ? place : null
}

/**
 * The later part of a split workout, with nothing logged in it. Part 1 is
 * already saved, so starting another day may replace it.
 */
export function isUntouchedLeftover(active: SessionLog | null): boolean {
  return !!active && (active.part ?? 1) > 1 && !active.exercises.some(started)
}

/** Whether an exercise is optional where it sits in this workout. */
function isOptional(e: ExerciseLog): boolean {
  return !!(slotFor(e.exerciseId, e.slot)?.optional || blockFor(e.exerciseId, e.slot)?.optional)
}

export interface WhatsLeft {
  /** Exercises with at least one set logged. */
  performed: number
  /** Exercises with none. */
  untouched: number
  /** Sets not logged, across the whole workout. */
  setsLeft: number
  /** Something is untouched, and all of it is optional. */
  onlyOptional: boolean
}

/** What finishing now would leave undone. */
export function whatsLeft(session: SessionLog): WhatsLeft {
  const untouched = session.exercises.filter((e) => !started(e))
  return {
    performed: session.exercises.length - untouched.length,
    untouched: untouched.length,
    setsLeft: session.exercises.reduce((n, e) => n + e.sets.filter((s) => !s.done).length, 0),
    onlyOptional: untouched.length > 0 && untouched.every(isOptional),
  }
}
