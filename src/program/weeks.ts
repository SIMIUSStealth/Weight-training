// Calendar maths shared by everything that counts by day or week: local time,
// Monday-first weeks, and which day a workout belongs to. Dates are stepped by
// calendar day, never by 24 h, so a clock change can't move a week's edge.

import type { SessionLog } from '../storage/types'

/** Local midnight of a date. */
export function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

/** Local midnight of the Monday of `d`'s week. */
export function startOfWeek(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7))
}

/** The Monday `n` weeks after (or, negative, before) a week's Monday. */
export function addWeeks(weekStart: Date, n: number): Date {
  return new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + 7 * n)
}

/** Whole calendar days from one date to another (0 = same local day). */
export function calendarDays(from: Date, to: Date): number {
  return Math.round((startOfDay(to).getTime() - startOfDay(from).getTime()) / 86_400_000)
}

const two = (n: number) => String(n).padStart(2, '0')

/** A date's local calendar day, YYYY-MM-DD. */
export function localDateKey(d: Date): string {
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
}

/** The logical-workout key — parts of a split day share it. */
export function groupKey(s: SessionLog): string {
  return s.groupId ?? s.id
}

/**
 * When a session was trained: its start, so one ending past midnight keeps its
 * day. Every screen that dates a session goes by this, never by `completedAt`.
 */
export function trainedAt(s: SessionLog): Date {
  const start = Date.parse(s.startedAt)
  return new Date(Number.isNaN(start) ? Date.parse(s.completedAt ?? '') : start)
}

/**
 * Every finished workout, once each (split parts are one), with the date it
 * counts on: the start of its first part, whenever the rest was finished.
 */
export function workoutDates(sessions: SessionLog[]): Map<string, Date> {
  const out = new Map<string, Date>()
  for (const s of sessions) {
    if (!s.completedAt) continue
    const at = trainedAt(s)
    const key = groupKey(s)
    const seen = out.get(key)
    if (!seen || at < seen) out.set(key, at)
  }
  return out
}

/** Monday of the week the first finished workout counts in; null before there is one. */
export function firstWeek(sessions: SessionLog[]): Date | null {
  let first: Date | null = null
  for (const at of workoutDates(sessions).values()) if (!first || at < first) first = at
  return first && startOfWeek(first)
}

/** Finished workouts per week, keyed by the Monday's localDateKey. */
export function workoutsByWeek(sessions: SessionLog[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const at of workoutDates(sessions).values()) {
    const key = localDateKey(startOfWeek(at))
    out.set(key, (out.get(key) ?? 0) + 1)
  }
  return out
}
