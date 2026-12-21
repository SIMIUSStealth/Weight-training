import { describe, it, expect } from 'vitest'
import {
  fourWeekCompare,
  lifetimeStats,
  longestWeekStreak,
  muscleSetTotals,
  strengthGains,
  urgencies,
  weeklyVolumeSeries,
} from './insights'
import { effectiveDef, getExercise } from './exercises'
import { liftStatus } from './metrics'
import { defaultWeeklyPlan } from './plan'
import { computeRecommendation } from './progression'
import type { DayPlan, SessionLog, SetLog } from '../storage/types'

const reps = (...rs: number[]): SetLog[] => rs.map((r) => ({ reps: r, done: true }))

function sess(
  id: string,
  when: Date,
  exerciseId: string,
  weightKg: number,
  sets: SetLog[],
  extra: Partial<SessionLog> = {},
): SessionLog {
  const iso = when.toISOString()
  return {
    id,
    startedAt: iso,
    completedAt: iso,
    exercises: [{ exerciseId, weightKg, sets }],
    ...extra,
  }
}

function daysAgo(n: number, from: Date): Date {
  const d = new Date(from)
  d.setDate(d.getDate() - n)
  return d
}

const NOW = new Date('2026-07-02T12:00:00') // a Thursday

describe('lifetimeStats', () => {
  it('sums workouts (split-aware), sets, volume, and PRs', () => {
    const a = sess('a', daysAgo(3, NOW), 'floor-press', 8, reps(10, 10), {
      groupId: 'g1',
      prs: [{ exerciseId: 'floor-press', kind: 'reps', value: 10 }],
    })
    const b = sess('b', daysAgo(3, NOW), 'biceps-curl', 8, reps(10), { groupId: 'g1' })
    const stats = lifetimeStats([a, b])
    expect(stats.workouts).toBe(1) // same group
    expect(stats.sets).toBe(3)
    expect(stats.volumeKg).toBe(8 * 10 * 3)
    expect(stats.prs).toBe(1)
  })
})

describe('lifetimeStats records', () => {
  it('counts one per lift per session, however many are stored', () => {
    const old = sess('a', daysAgo(3, NOW), 'bench-press', 60, reps(7), {
      prs: [
        { exerciseId: 'bench-press', kind: 'reps', weightKg: 60, value: 7 },
        { exerciseId: 'bench-press', kind: 'onerm', weightKg: 60, reps: 7, value: 74 },
        { exerciseId: 'cable-row', kind: 'reps', weightKg: 40, value: 9 },
      ],
    })
    expect(lifetimeStats([old]).prs).toBe(2)
    expect(old.prs).toHaveLength(3) // what is stored stays as it is
  })
})

describe('fourWeekCompare', () => {
  it('compares the last 4 complete weeks with the 4 before', () => {
    const recent = sess('r', daysAgo(5, NOW), 'floor-press', 10, reps(10)) // Sat of last week
    const prev = sess('p', daysAgo(35, NOW), 'floor-press', 10, reps(20))
    expect(fourWeekCompare([recent, prev], NOW)).toEqual({
      volumeKg: 100,
      prevVolumeKg: 200,
      workouts: 1,
      prevWorkouts: 1,
    })
  })

  it('leaves the current week out, and does not depend on the hour', () => {
    const days = Array.from({ length: 70 }, (_, i) =>
      sess(`d${i}`, daysAgo(i, NOW), 'floor-press', 10, reps(10)),
    )
    const expected = { volumeKg: 2800, prevVolumeKg: 2800, workouts: 28, prevWorkouts: 28 }
    for (const [d, h] of [[29, 0], [29, 23], [2, 9], [5, 23]] as const) {
      const now = new Date(2026, d === 29 ? 5 : 6, d, h, 30) // Mon 29 Jun … Sun 5 Jul
      expect(fourWeekCompare(days, now)).toEqual(expected)
    }
  })

  it('counts a split once, in the week it was started', () => {
    const a = sess('a', new Date(2026, 4, 31, 18), 'floor-press', 10, reps(10), { groupId: 'g' })
    const b = sess('b', new Date(2026, 5, 1, 18), 'floor-press', 10, reps(10), { groupId: 'g' })
    expect(fourWeekCompare([a, b], NOW)).toEqual({
      volumeKg: 100, // Monday's part was lifted in the recent weeks…
      prevVolumeKg: 100,
      workouts: 0, // …but the workout is the earlier week's
      prevWorkouts: 1,
    })
  })
})

describe('weeklyVolumeSeries', () => {
  it('buckets volume into the trailing weeks, current week last', () => {
    const thisWeek = sess('t', daysAgo(1, NOW), 'floor-press', 10, reps(10)) // 100
    const twoWeeksAgo = sess('o', daysAgo(15, NOW), 'floor-press', 10, reps(8)) // 80
    const series = weeklyVolumeSeries([thisWeek, twoWeeksAgo], 4, NOW)
    expect(series).toHaveLength(4)
    expect(series[series.length - 1].volumeKg).toBe(100) // current week
    expect(series[series.length - 1].workouts).toBe(1)
    const filled = series.filter((w) => w.volumeKg > 0)
    expect(filled.map((w) => w.volumeKg).sort((a, b) => a - b)).toEqual([80, 100])
  })

  it('drops sessions older than the window', () => {
    const ancient = sess('a', daysAgo(90, NOW), 'floor-press', 10, reps(10))
    const series = weeklyVolumeSeries([ancient], 4, NOW)
    expect(series.every((w) => w.volumeKg === 0)).toBe(true)
  })
})

describe('muscleSetTotals', () => {
  it('counts done sets per muscle in the fixed order', () => {
    const a = sess('a', daysAgo(2, NOW), 'floor-press', 8, reps(10, 10)) // Chest ×2
    const b = sess('b', daysAgo(1, NOW), 'biceps-curl', 8, [
      { reps: 10, done: true },
      { reps: 8, done: false }, // not counted
    ])
    const totals = muscleSetTotals([a, b])
    expect(totals.find((t) => t.muscle === 'Chest')!.sets).toBe(2)
    expect(totals.find((t) => t.muscle === 'Arms')!.sets).toBe(1)
    expect(totals.find((t) => t.muscle === 'Core')!.sets).toBe(0)
    expect(totals[0].muscle).toBe('Chest') // fixed order preserved
  })
})

describe('strengthGains', () => {
  it('compares first-session est. 1RM to the recent best', () => {
    const s1 = sess('1', daysAgo(30, NOW), 'floor-press', 8, reps(8))
    const s2 = sess('2', daysAgo(3, NOW), 'floor-press', 9, reps(10))
    const [g] = strengthGains([s1, s2], ['floor-press'])
    expect(g.exerciseId).toBe('floor-press')
    expect(g.recentRM).toBeGreaterThan(g.firstRM)
    expect(g.pct).toBeGreaterThan(0)
  })

  it('needs at least two sessions', () => {
    const s1 = sess('1', daysAgo(3, NOW), 'floor-press', 8, reps(8))
    expect(strengthGains([s1], ['floor-press'])).toEqual([])
  })
})

describe('longestWeekStreak', () => {
  const monPlan: DayPlan[] = [
    { blocks: ['pair-1'] },
    ...Array.from({ length: 6 }, () => ({ blocks: [] as never[] })),
  ]
  function monday(weeksAgo: number): Date {
    const d = new Date(NOW)
    d.setHours(12, 0, 0, 0)
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7) - 7 * weeksAgo)
    return d
  }
  it('finds the best historical run even if the current streak is broken', () => {
    const s = (w: number) =>
      sess(`w${w}`, monday(w), 'floor-press', 8, reps(8), { weekday: 0 })
    // weeks 5,4,3 hit; week 2 missed; week 1 hit; current week not yet
    const hist = [s(5), s(4), s(3), s(1)]
    expect(longestWeekStreak(monPlan, hist, NOW)).toBe(3)
    expect(longestWeekStreak(defaultWeeklyPlan().map(() => ({ blocks: [] })), hist, NOW)).toBe(0)
  })
})

describe('urgencies', () => {
  const plan = defaultWeeklyPlan() // A/B Mon + Wed and a Friday: goal 2 a week
  const monWed = plan.map((d, i) => (i === 4 ? { blocks: [] } : d))
  const noProgress = {}
  const kinds = (out: { kind: string }[]) => out.map((u) => u.kind)
  const day = (d: number, h = 12) => new Date(2026, 6, d, h) // Jul 2026: the 6th is a Monday
  const lift = (id: string, when: Date, ex = 'floor-press') => sess(id, when, ex, 8, reps(8))

  it('says nothing to someone who has not started', () => {
    for (let d = 6; d <= 12; d++) expect(urgencies(plan, [], noProgress, [], day(d))).toEqual([])
  })

  it('never warns an on-plan Mon/Wed lifter, on any day of the week', () => {
    const all = [-14, -12, -7, -5, 0, 2, 7, 9, 14, 16].map((n) => lift(`s${n}`, day(6 + n, 18)))
    for (const p of [plan, monWed]) {
      for (let d = 6; d <= 20; d++) {
        for (const h of [1, 9, 23]) {
          const now = day(d, h)
          const past = all.filter((s) => new Date(s.completedAt!) <= now)
          expect(urgencies(p, past, noProgress, [], now)).toEqual([])
        }
      }
    }
  })

  it('judges the week against the workouts-per-week goal, not the planned days', () => {
    const lastWed = lift('w', day(1))
    // Saturday, nothing yet: two workouts, two days.
    const sat = urgencies(plan, [lastWed], noProgress, [], day(4 + 7))
    expect(kinds(sat)).toContain('tight-week')
    expect(sat[0].message).toBe('2 more workouts to reach this week’s goal of 2, with 2 days left.')
    // Sunday: out of reach, said calmly.
    const sun = urgencies(plan, [lastWed], noProgress, [], day(12))
    expect(kinds(sun)).toContain('cant-hit-week')
    expect(sun[0].message).toMatch(/still counts/)
    expect(sun[0].message).not.toMatch(/slipping|now\./)
    // One done by Sunday: one more would do it. Done today already: it can't.
    expect(kinds(urgencies(plan, [lift('m', day(7))], noProgress, [], day(12)))).toEqual(['tight-week'])
    const today = urgencies(plan, [lift('m', day(12, 9))], noProgress, [], day(12))
    expect(kinds(today)).toEqual(['cant-hit-week'])
    expect(today[0].message).toBe(
      'This week will end short of your goal of 2. A fresh week starts Monday.',
    )
  })

  it('uses the goal the lifter chose', () => {
    const s = [lift('a', day(7)), lift('b', day(9))]
    const goal = [{ from: '2026-07-06', goal: 3 }]
    expect(urgencies(plan, s, noProgress, [], day(12))).toEqual([])
    expect(kinds(urgencies(plan, s, noProgress, [], day(12), undefined, goal))).toEqual(['tight-week'])
  })

  it('counts a repeated session toward the goal', () => {
    const s = [
      sess('a', day(6), 'floor-press', 8, reps(8), { weekday: 0 }),
      sess('b', day(9), 'floor-press', 8, reps(8), { weekday: 0 }),
    ]
    expect(urgencies(plan, s, noProgress, [], day(12))).toEqual([])
  })

  it('mentions a gap only from 7 days, in measured words, with the next planned day', () => {
    const last = lift('l', new Date(2026, 5, 1, 18)) // Mon 1 Jun
    const gapAt = (n: number) =>
      urgencies(plan, [last], noProgress, [], new Date(2026, 5, 1 + n, 9)).find((u) => u.kind === 'gap')
        ?.message
    for (const n of [0, 4, 5, 6]) expect(gapAt(n)).toBeUndefined()
    expect(gapAt(7)).toBe(
      '7 days since your last workout. A break this short is unlikely to cost you strength or muscle. Next planned: today.',
    )
    expect(gapAt(13)).toMatch(/^13 days since.*Next planned: Monday\.$/)
    expect(gapAt(14)).toMatch(/^14 days off\. Any strength loss is likely small\..*2–3 reps in reserve/)
    expect(gapAt(20)).toMatch(/^20 days off\. Any/)
    expect(gapAt(21)).toMatch(/^21 days off\. You may have lost a little strength.*10% lighter/)
    expect(gapAt(22)).toMatch(/Next planned: Wednesday\.$/)
  })

  it('flags stuck lifts with the words the workout’s coach uses', () => {
    const mk = (n: number, ...rs: number[]) =>
      sess(`s${n}`, daysAgo(n, NOW), 'lat-pulldown', 50, reps(...rs))
    const progress = { 'lat-pulldown': { exerciseId: 'lat-pulldown', currentWeightKg: 50 } }
    const flat = [29, 22, 15, 8, 1].map((n) => mk(n, 10, 8, 8))
    const stalled = urgencies(plan, flat, progress, ['lat-pulldown'], NOW).filter(
      (u) => u.kind === 'stalled',
    )
    expect(stalled).toHaveLength(1)
    expect(stalled[0].exerciseId).toBe('lat-pulldown')
    const def = effectiveDef(getExercise('lat-pulldown'), 'b-pull')
    const rec = computeRecommendation(def, progress['lat-pulldown'], flat, undefined, NOW)
    expect(rec.stalled).toBe(true)
    expect(stalled[0].message).toBe(`Lat Pulldown: ${rec.coach}`)
    expect(liftStatus('lat-pulldown', flat, 'b-pull', NOW)?.message).toBe(rec.coach)

    // Three short sessions (the old rule) or steady progress: silence.
    const three = flat.slice(-3)
    const moving = [mk(29, 8, 7, 7), mk(22, 9, 7, 7), mk(15, 9, 8, 7), mk(8, 9, 8, 8), mk(1, 10, 8, 8)]
    for (const s of [three, moving]) {
      expect(kinds(urgencies(plan, s, progress, ['lat-pulldown'], NOW))).not.toContain('stalled')
    }
  })

  it('knows when a machine with its own steps has no heavier one left', () => {
    const progress = { 'lat-pulldown': { exerciseId: 'lat-pulldown', currentWeightKg: 397 } }
    const flat = [29, 22, 15, 8, 1].map((n) =>
      sess(`s${n}`, daysAgo(n, NOW), 'lat-pulldown', 397, reps(10, 10, 10)),
    )
    const steps = { loadSteps: { 'lat-pulldown': { kg: 10, from: 7 } } } // 7, 17 … 397
    const alerts = (s?: typeof steps) =>
      kinds(urgencies(plan, flat, progress, ['lat-pulldown'], NOW, undefined, undefined, s))
    expect(alerts(steps)).toContain('stalled')
    expect(alerts()).not.toContain('stalled')
  })

  it('flags a planned muscle from 14 days without a set, helpers included', () => {
    const chest = sess('c', daysAgo(2, NOW), 'bench-press', 30, reps(8))
    const calves = (n: number) => sess('b', daysAgo(n, NOW), 'machine-calf-raise', 35, reps(12))
    const forearmsOld = sess('f', daysAgo(40, NOW), 'wrist-curl', 4.5, reps(12))
    const planIds = ['bench-press', 'machine-calf-raise', 'cable-pushdown', 'pallof-press']
    const at = (n: number) =>
      urgencies(plan, [chest, calves(n), forearmsOld], noProgress, planIds, NOW).filter(
        (u) => u.kind === 'neglected',
      )
    expect(at(13)).toEqual([])
    expect(at(14).map((u) => u.message)).toEqual([
      'Calves: no sets logged for 14 days. No real loss is expected yet. Add 2–3 sets this week to keep it on track.',
    ])
    expect(at(21)[0].message).toMatch(/^Calves: no sets logged for 21 days\. Small losses/)
    // Core was never trained and forearms aren't planned; the bench press
    // works the triceps, so an old pushdown day doesn't make them neglected.
    const oldPushdown = sess('t', daysAgo(30, NOW), 'cable-pushdown', 15, reps(12))
    expect(kinds(urgencies(plan, [chest, oldPushdown], noProgress, planIds, NOW))).toEqual([])
  })

  it('a holiday is one alert, not one per muscle', () => {
    const s = [
      sess('a', daysAgo(16, NOW), 'bench-press', 30, reps(8)),
      sess('b', daysAgo(16, NOW), 'cable-row', 30, reps(8)),
      sess('c', daysAgo(30, NOW), 'machine-calf-raise', 30, reps(12)),
    ]
    const ids = ['bench-press', 'cable-row', 'machine-calf-raise']
    expect(kinds(urgencies(plan, s, noProgress, ids, NOW))).toEqual(['gap'])
  })
})

describe('strengthGains on relative lifts', () => {
  it('leaves bodyweight-relative lifts out of strength gains', () => {
    const s1 = sess('1', daysAgo(30, NOW), 'pull-up', -10, reps(6))
    const s2 = sess('2', daysAgo(3, NOW), 'pull-up', 2.5, reps(8))
    expect(strengthGains([s1, s2], ['pull-up'])).toEqual([])
  })
})
