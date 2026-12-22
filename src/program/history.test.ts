import { describe, expect, it } from 'vitest'
import {
  calendarWeeks,
  localDateKey,
  monthRecap,
  monthSessions,
  moveSessionToDay,
  sessionDurationMin,
} from './history'
import type { SessionLog } from '../storage/types'

// Built from local-time parts, so the tests hold in any time zone.
const local = (y: number, m: number, d: number, h = 18, min = 0) =>
  new Date(y, m, d, h, min).toISOString()

function sess(id: string, completedAt: string, extra: Partial<SessionLog> = {}): SessionLog {
  return {
    id,
    startedAt: new Date(Date.parse(completedAt) - 50 * 60_000).toISOString(),
    completedAt,
    exercises: [
      {
        exerciseId: 'bench-press',
        weightKg: 40,
        sets: [
          { reps: 8, done: true },
          { reps: 5, done: true, weightKg: 50 },
          { done: false },
        ],
      },
    ],
    ...extra,
  }
}

describe('sessionDurationMin', () => {
  it('is the minutes between start and finish', () => {
    expect(sessionDurationMin(sess('a', local(2026, 10, 9)))).toBe(50)
  })

  it('is unknown for a session left open for days, or one not finished', () => {
    const stale = sess('a', local(2026, 10, 11), { startedAt: local(2026, 10, 9, 6) })
    expect(sessionDurationMin(stale)).toBeNull()
    expect(sessionDurationMin({ ...sess('b', local(2026, 10, 9)), completedAt: undefined })).toBeNull()
  })
})

describe('a month of history', () => {
  const sessions = [
    sess('oct', local(2026, 9, 30)),
    sess('nov-a', local(2026, 10, 9), { groupId: 'g', part: 1 }),
    sess('nov-b', local(2026, 10, 9, 20), { groupId: 'g', part: 2, prs: [{ exerciseId: 'bench-press', kind: 'reps', value: 8 }] }),
    sess('nov-c', local(2026, 10, 11)),
    { ...sess('open', local(2026, 10, 12)), completedAt: undefined },
  ]

  it('lists the month newest first', () => {
    expect(monthSessions(sessions, 2026, 10).map((s) => s.id)).toEqual(['nov-c', 'nov-b', 'nov-a'])
    expect(monthSessions(sessions, 2026, 11)).toEqual([])
  })

  it('recaps it: split parts are one workout, each day opens its latest session', () => {
    const r = monthRecap(sessions, 2026, 10)
    expect(r.workouts).toBe(2)
    expect(r.sets).toBe(6)
    expect(r.volumeKg).toBe(3 * (8 * 40 + 5 * 50))
    expect(r.prs).toBe(1)
    expect([...r.days.keys()].sort((a, b) => a - b)).toEqual([9, 11])
    expect(r.days.get(9)!.id).toBe('nov-b')
  })
})

describe('a workout that runs past midnight', () => {
  // Trained on the last evening of November, finished on 1 December.
  const late = sess('late', local(2026, 11, 1, 0, 20))

  it('belongs to the month and day it was started', () => {
    expect(monthSessions([late], 2026, 10).map((s) => s.id)).toEqual(['late'])
    expect([...monthRecap([late], 2026, 10).days.keys()]).toEqual([30])
    expect(monthSessions([late], 2026, 11)).toEqual([])
  })

  it('moves by the day it was started, both ways', () => {
    expect(moveSessionToDay(late, '2026-11-30')).toBe(late)
    const moved = moveSessionToDay(late, '2026-11-16')
    expect(localDateKey(new Date(moved.startedAt))).toBe('2026-11-16')
    expect(localDateKey(new Date(moved.completedAt!))).toBe('2026-11-17')
    expect(sessionDurationMin(moved)).toBe(50)
  })
})

describe('a split over the end of a month', () => {
  const parts = [
    sess('one', local(2026, 10, 30), { groupId: 'g', part: 1 }),
    sess('two', local(2026, 11, 1), { groupId: 'g', part: 2 }),
  ]

  it('is one workout, in the month it was started; each sitting keeps its day', () => {
    expect(monthRecap(parts, 2026, 10).workouts).toBe(1)
    const dec = monthRecap(parts, 2026, 11)
    expect(dec.workouts).toBe(0)
    expect([...dec.days.keys()]).toEqual([1])
    expect(dec.sets).toBe(2)
  })
})

describe('calendarWeeks', () => {
  it('lays a month out Monday-first with padding', () => {
    // November 2026 starts on a Sunday and has 30 days.
    const weeks = calendarWeeks(2026, 10)
    expect(weeks[0]).toEqual([null, null, null, null, null, null, 1])
    expect(weeks[1][0]).toBe(2)
    expect(weeks.at(-1)).toEqual([30, null, null, null, null, null, null])
    expect(weeks.every((w) => w.length === 7)).toBe(true)
    // February 2027 starts on a Monday: exactly four rows.
    expect(calendarWeeks(2027, 1)).toHaveLength(4)
  })
})

describe('moveSessionToDay', () => {
  const today = new Date(2026, 10, 20, 12)

  it('shifts start, finish and set stamps together, keeping the time of day', () => {
    const s = sess('a', local(2026, 10, 11, 20, 7))
    s.exercises[0].sets[0].at = local(2026, 10, 11, 19, 40)
    const moved = moveSessionToDay(s, '2026-11-09', today)
    expect(localDateKey(new Date(moved.completedAt!))).toBe('2026-11-09')
    expect(new Date(moved.completedAt!).getHours()).toBe(20)
    expect(new Date(moved.completedAt!).getMinutes()).toBe(7)
    expect(sessionDurationMin(moved)).toBe(50)
    expect(localDateKey(new Date(moved.exercises[0].sets[0].at!))).toBe('2026-11-09')
    expect(moved.exercises[0].sets[1].at).toBeUndefined()
  })

  it('leaves the session alone for the same day or a bad date', () => {
    const s = sess('a', local(2026, 10, 11))
    expect(moveSessionToDay(s, '2026-11-11', today)).toBe(s)
    expect(moveSessionToDay(s, 'yesterday', today)).toBe(s)
  })

  it('ignores a day after today, and a year still being typed', () => {
    const s = sess('a', local(2026, 10, 11))
    expect(moveSessionToDay(s, '2026-11-21', today)).toBe(s)
    expect(moveSessionToDay(s, '2062-11-11', today)).toBe(s)
    expect(moveSessionToDay(s, '0002-11-09', today)).toBe(s)
    expect(moveSessionToDay(s, '2026-11-20', today)).not.toBe(s) // today itself
  })
})
