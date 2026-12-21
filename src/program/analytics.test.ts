import { afterEach, describe, it, expect, vi } from 'vitest'
import {
  completedWeekdaysInWeek,
  overview,
  startOfWeek,
  weeklyVolume,
  volumeBand,
  weekStatuses,
  doneDaysThisWeek,
  weekStreak,
  staleWorkout,
  exerciseUsage,
  popularity,
  exerciseSeries,
  relativeDay,
  planDoneLine,
  formatDay,
} from './analytics'
import { defaultWeeklyPlan } from './plan'
import type { DayPlan, SessionLog, SetLog } from '../storage/types'

const doneSets = (n: number): SetLog[] =>
  Array.from({ length: n }, () => ({ reps: 10, done: true }) as SetLog)

function thisWeekSession(exs: { id: string; sets: number }[], i = 0): SessionLog {
  const now = new Date().toISOString()
  return {
    id: `s-${now}-${i}`,
    startedAt: now,
    completedAt: now,
    exercises: exs.map((e) => ({
      exerciseId: e.id,
      weightKg: 8,
      sets: doneSets(e.sets),
    })),
  }
}

describe('weeklyVolume', () => {
  it('sums completed sets per muscle for the current week', () => {
    const sessions = [
      thisWeekSession(
        [
          { id: 'floor-press', sets: 3 },
          { id: 'chest-flye', sets: 3 },
          { id: 'biceps-curl', sets: 3 },
        ],
        0,
      ),
      thisWeekSession([{ id: 'floor-press', sets: 3 }], 1),
    ]
    const vol = weeklyVolume(sessions)
    expect(vol.find((v) => v.muscle === 'Chest')!.sets).toBe(9) // 3+3 + 3
    expect(vol.find((v) => v.muscle === 'Arms')!.sets).toBe(3)
    // Frequency counts logical workouts: two separate sessions = trained twice.
    expect(vol.find((v) => v.muscle === 'Chest')!.days).toBe(2)
  })

  it('ignores sessions before this week', () => {
    const old: SessionLog = {
      id: 'old',
      startedAt: '2020-01-01T00:00:00Z',
      completedAt: '2020-01-01T00:00:00Z',
      exercises: [{ exerciseId: 'floor-press', weightKg: 8, sets: doneSets(3) }],
    }
    expect(weeklyVolume([old]).find((v) => v.muscle === 'Chest')!.sets).toBe(0)
  })

  it('bands weekly sets at the same limits as the volume levels', () => {
    expect(volumeBand(0)).toBe('low')
    expect(volumeBand(3.5)).toBe('low')
    expect(volumeBand(4)).toBe('good')
    expect(volumeBand(20)).toBe('good')
    expect(volumeBand(20.5)).toBe('high')
  })
})

describe('weekStatuses', () => {
  it('marks rest / todo / inprogress / done for the week', () => {
    const now = new Date().toISOString()
    const plan = defaultWeeklyPlan() // train Mon / Wed / Fri
    const active: SessionLog = {
      id: 'a',
      startedAt: now,
      weekday: 0,
      exercises: [],
    }
    const doneWed: SessionLog = {
      id: 'w',
      startedAt: now,
      completedAt: now,
      weekday: 2,
      exercises: [{ exerciseId: 'floor-press', weightKg: 8, sets: doneSets(1) }],
    }
    const st = weekStatuses(plan, [doneWed], active)
    expect(st[0].status).toBe('inprogress') // Mon active
    expect(st[1].status).toBe('rest') // Tue
    expect(st[2].status).toBe('done') // Wed completed
    expect(st[4].status).toBe('todo') // Fri planned, not done
    expect(doneDaysThisWeek([doneWed])).toBe(1)
  })

  it('an active session outranks rest — blocks toggled off mid-workout stay visible', () => {
    const now = new Date().toISOString()
    const plan = defaultWeeklyPlan()
    plan[0] = { blocks: [] } // Monday edited to rest while its session runs
    const active: SessionLog = { id: 'a', startedAt: now, weekday: 0, exercises: [] }
    expect(weekStatuses(plan, [], active)[0].status).toBe('inprogress')
  })

  it('falls back to the completion date for pre-update sessions without a weekday tag', () => {
    const now = new Date()
    const legacy: SessionLog = {
      id: 'old',
      startedAt: now.toISOString(),
      completedAt: now.toISOString(),
      exercises: [{ exerciseId: 'floor-press', weightKg: 8, sets: doneSets(1) }],
    }
    const todayIdx = (now.getDay() + 6) % 7
    const plan = defaultWeeklyPlan()
    plan[todayIdx] = { blocks: ['pair-1'] } // ensure today is a training day
    expect(doneDaysThisWeek([legacy])).toBe(1)
    expect(weekStatuses(plan, [legacy], null)[todayIdx].status).toBe('done')
  })
})

describe('the week a workout belongs to', () => {
  const at = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m) // Dec 2026: the 21st is a Monday
  const mk = (id: string, start: Date, end: Date, extra: Partial<SessionLog> = {}): SessionLog => ({
    id,
    startedAt: start.toISOString(),
    completedAt: end.toISOString(),
    exercises: [{ exerciseId: 'bench-press', weightKg: 40, sets: doneSets(1) }],
    ...extra,
  })
  const lastWeek = startOfWeek(at(18, 12))
  const thisWeek = startOfWeek(at(21, 12))

  it('a split finished the next week counts for the week it was started, only', () => {
    const parts = [
      mk('a', at(18, 18), at(18, 19), { weekday: 4, groupId: 'g', part: 1 }),
      mk('b', at(21, 18), at(21, 19), { weekday: 4, groupId: 'g', part: 2 }),
    ]
    expect([...completedWeekdaysInWeek(parts, lastWeek)]).toEqual([4])
    expect([...completedWeekdaysInWeek(parts, thisWeek)]).toEqual([]) // Friday is still to do
  })

  it('a Sunday workout that ends after midnight stays on that Sunday', () => {
    const late = [mk('s', at(20, 23, 15), at(21, 0, 10), { weekday: 6 })]
    expect([...completedWeekdaysInWeek(late, lastWeek)]).toEqual([6])
    expect([...completedWeekdaysInWeek(late, thisWeek)]).toEqual([])
    const untagged = [mk('s', at(20, 23, 15), at(21, 0, 10))]
    expect([...completedWeekdaysInWeek(untagged, lastWeek)]).toEqual([6])
  })

  it('a day done ahead of or after its weekday still marks that day', () => {
    const friOnSat = [mk('f', at(19, 10), at(19, 11), { weekday: 4 })]
    expect([...completedWeekdaysInWeek(friOnSat, lastWeek)]).toEqual([4])
  })

  it('overview counts a split started last week for last week', () => {
    vi.useFakeTimers({ now: at(21, 21) })
    try {
      const parts = [
        mk('a', at(18, 18), at(18, 19), { weekday: 4, groupId: 'g', part: 1 }),
        mk('b', at(21, 18), at(21, 19), { weekday: 4, groupId: 'g', part: 2 }),
      ]
      expect(overview(parts)).toMatchObject({ totalWorkouts: 1, thisWeek: 0, daysSinceLast: 0 })
      expect(doneDaysThisWeek(parts)).toBe(0)
      expect(weekStatuses(defaultWeeklyPlan(), parts, null)[4].status).toBe('todo')
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('weekStreak', () => {
  // A one-training-day plan (Monday) keeps the fixtures simple.
  const plan: DayPlan[] = [
    { blocks: ['pair-1'] },
    { blocks: [] },
    { blocks: [] },
    { blocks: [] },
    { blocks: [] },
    { blocks: [] },
    { blocks: [] },
  ]

  /** A completed Monday-tagged session `weeksAgo` weeks back. */
  function mondaySession(weeksAgo: number): SessionLog {
    const d = new Date()
    d.setHours(12, 0, 0, 0)
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7) - 7 * weeksAgo) // that week's Monday
    const iso = d.toISOString()
    return {
      id: `w${weeksAgo}`,
      startedAt: iso,
      completedAt: iso,
      weekday: 0,
      exercises: [{ exerciseId: 'floor-press', weightKg: 8, sets: doneSets(1) }],
    }
  }

  it('counts consecutive completed weeks, including this one once it hits target', () => {
    expect(weekStreak(plan, [mondaySession(0)])).toBe(1)
    expect(weekStreak(plan, [mondaySession(0), mondaySession(1)])).toBe(2)
  })

  it('an unfinished current week does not break the streak', () => {
    expect(weekStreak(plan, [mondaySession(1), mondaySession(2)])).toBe(2)
  })

  it('a missed week resets the streak', () => {
    // weeks 1 and 3 trained, week 2 missed → only last week counts
    expect(weekStreak(plan, [mondaySession(1), mondaySession(3)])).toBe(1)
  })

  it('no training days planned → no streak', () => {
    const rest: DayPlan[] = Array.from({ length: 7 }, () => ({ blocks: [] }))
    expect(weekStreak(rest, [mondaySession(0)])).toBe(0)
  })
})

describe('weeklyVolume frequency', () => {
  it('counts split parts as one workout', () => {
    const now = new Date().toISOString()
    const mk = (id: string): SessionLog => ({
      id,
      startedAt: now,
      completedAt: now,
      groupId: 'g1',
      weekday: 0,
      exercises: [{ exerciseId: 'floor-press', weightKg: 8, sets: doneSets(3) }],
    })
    const vol = weeklyVolume([mk('a'), mk('b')])
    const chest = vol.find((v) => v.muscle === 'Chest')!
    expect(chest.sets).toBe(6) // volume adds up
    expect(chest.days).toBe(1) // but it's one logical workout
  })
})

describe('staleWorkout', () => {
  const NOW = Date.parse('2026-11-11T20:00:00Z')
  const open = (sets: { done: boolean; at?: string }[], startedAt = '2026-11-11T19:00:00Z') => ({
    id: 'w',
    startedAt,
    exercises: [{ exerciseId: 'bench-press', weightKg: 40, sets }],
  })

  it('is not stale while training is under way', () => {
    expect(staleWorkout(null, NOW)).toBeNull()
    expect(staleWorkout(open([{ done: false }]), NOW)).toBeNull() // nothing logged yet
    const live = open([{ done: true, at: '2026-11-11T19:50:00Z' }, { done: false }])
    expect(staleWorkout(live, NOW)).toBeNull()
  })

  it('is stale once every set is ticked', () => {
    const done = open([{ done: true, at: '2026-11-11T19:58:00Z' }])
    expect(staleWorkout(done, NOW)).toEqual({
      setsDone: 1,
      allDone: true,
      lastSetAt: '2026-11-11T19:58:00.000Z',
    })
  })

  it('is stale when nothing has been logged for a good while', () => {
    const left = open([{ done: true, at: '2026-11-09T18:40:00Z' }, { done: false }], '2026-11-09T18:00:00Z')
    expect(staleWorkout(left, NOW)).toMatchObject({ allDone: false, lastSetAt: '2026-11-09T18:40:00.000Z' })
    // Sets from before time stamps: go by when the workout was started.
    const unstamped = [{ done: true }, { done: false }]
    expect(staleWorkout(open(unstamped, '2026-11-11T19:00:00Z'), NOW)).toBeNull()
    expect(staleWorkout(open(unstamped, '2026-11-11T09:00:00Z'), NOW)).toMatchObject({ setsDone: 1 })
  })
})

describe('exerciseUsage & popularity', () => {
  const session = (
    id: string,
    day: string,
    exs: { id: string; done: boolean }[],
    extra: Partial<SessionLog> = {},
  ): SessionLog => ({
    id,
    startedAt: `${day}T10:00:00.000Z`,
    completedAt: `${day}T11:00:00.000Z`,
    exercises: exs.map((e) => ({
      exerciseId: e.id,
      weightKg: 20,
      sets: [{ reps: 8, done: e.done }],
    })),
    ...extra,
  })

  const sessions: SessionLog[] = [
    session('a', '2026-01-05', [
      { id: 'pull-up', done: true },
      { id: 'biceps-curl', done: true },
    ]),
    session('b', '2026-01-07', [
      { id: 'pull-up', done: true },
      { id: 'biceps-curl', done: false }, // skipped: doesn't count
    ]),
    // two parts of one split workout count once
    session('c1', '2026-01-09', [{ id: 'pull-up', done: true }], { groupId: 'g', part: 1 }),
    session('c2', '2026-01-10', [{ id: 'pull-up', done: true }], { groupId: 'g', part: 2 }),
    // unfinished: ignored
    { ...session('d', '2026-01-12', [{ id: 'biceps-curl', done: true }]), completedAt: undefined },
  ]

  it('counts finished workouts with a set done, and when last', () => {
    const usage = exerciseUsage(sessions)
    expect(usage.get('pull-up')).toEqual({ count: 3, lastAt: '2026-01-10T10:00:00.000Z' })
    expect(usage.get('biceps-curl')).toEqual({ count: 1, lastAt: '2026-01-05T10:00:00.000Z' })
    expect(usage.has('cable-row')).toBe(false)
  })

  it('ranks most done first, or never-done first for least', () => {
    const usage = exerciseUsage(sessions)
    const ids = ['biceps-curl', 'cable-row', 'pull-up']
    expect(popularity(ids, usage, 'most').map((r) => [r.exerciseId, r.count])).toEqual([
      ['pull-up', 3],
      ['biceps-curl', 1],
      ['cable-row', 0],
    ])
    expect(popularity(ids, usage, 'least').map((r) => r.exerciseId)).toEqual([
      'cable-row',
      'biceps-curl',
      'pull-up',
    ])
  })
})

describe('every planned day done', () => {
  it('claims the streak only once the goal is reached', () => {
    expect(planDoneLine(3, 3, 3)).toContain('the streak is yours')
    expect(planDoneLine(3, 4, 3)).toContain('Week complete')
    expect(planDoneLine(3, 3, 5)).toBe(
      'All 3 planned days are done. 2 more workouts this week reach your goal of 5.',
    )
    expect(planDoneLine(1, 1, 2)).toBe(
      'Your planned day is done. 1 more workout this week reaches your goal of 2.',
    )
  })
})

describe('dates in words', () => {
  const at = (iso: string) => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(iso))
  }
  afterEach(() => vi.useRealTimers())

  it('says the year once it is not this one', () => {
    at('2026-12-21T12:00:00')
    expect(relativeDay(new Date(2025, 11, 20, 18).toISOString())).toContain('2025')
    expect(relativeDay(new Date(2026, 10, 20, 18).toISOString())).not.toContain('2026')
    expect(formatDay(new Date(2025, 11, 20), { weekday: 'short', day: 'numeric', month: 'short' })).toContain('2025')
    // Days ago in the new year: a relative day needs none, a date does.
    at('2027-01-03T12:00:00')
    expect(relativeDay(new Date(2026, 11, 31, 18).toISOString())).toBe('3d ago')
    expect(relativeDay(new Date(2026, 11, 20, 18).toISOString())).toContain('2026')
  })

  it('dates a workout that ran past midnight by the day it was started', () => {
    at('2026-12-21T12:00:00')
    const start = new Date(2026, 11, 19, 23, 30)
    const s: SessionLog = {
      id: 'late',
      startedAt: start.toISOString(),
      completedAt: new Date(2026, 11, 20, 0, 20).toISOString(),
      exercises: [{ exerciseId: 'bench-press', weightKg: 40, sets: doneSets(3) }],
    }
    const stats = overview([s])
    expect(stats.lastSessionAt).toBe(start.toISOString())
    expect(stats.daysSinceLast).toBe(2)
    expect(exerciseUsage([s]).get('bench-press')!.lastAt).toBe(start.toISOString())
    expect(exerciseSeries('bench-press', [s])[0].date).toBe(start.toISOString())
  })
})
