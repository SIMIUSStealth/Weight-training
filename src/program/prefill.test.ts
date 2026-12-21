import { describe, expect, it } from 'vitest'
import { currentBodyweight, prefillReps, recentSessions } from './prefill'
import type { SessionLog } from '../storage/types'

const bar = { equipment: 'barbell', repMin: 5, repMax: 10 } as const
const assisted = { equipment: 'assisted', repMin: 5, repMax: 8 } as const

describe('prefillReps', () => {
  it('barbell: predicts the reps at a heavier load', () => {
    // 10 at 70 kg ≈ 93,3 kg for one → 7,3 at 75 kg
    expect(prefillReps({ def: bar, kg: 75, lastReps: 10, lastKg: 70 })).toBe(7)
  })

  it('stays inside the rep range', () => {
    expect(prefillReps({ def: bar, kg: 100, lastReps: 10, lastKg: 70 })).toBe(5)
    expect(prefillReps({ def: bar, kg: 71, lastReps: 20, lastKg: 70 })).toBe(10)
    expect(prefillReps({ def: bar, kg: 75, lastReps: 0, lastKg: 70 })).toBe(5)
  })

  it('a fixed target opens short of it at a new load, by three reps at most', () => {
    const fixed = { ...bar, repMin: 10 }
    expect(prefillReps({ def: fixed, kg: 75, lastReps: 10, lastKg: 70 })).toBe(7)
    expect(prefillReps({ def: fixed, kg: 100, lastReps: 10, lastKg: 70 })).toBe(7)
    expect(prefillReps({ def: fixed, kg: 70, lastReps: 10, lastKg: 70 })).toBe(10)
  })

  it('same or lighter load: last time’s reps, whatever they were', () => {
    expect(prefillReps({ def: bar, kg: 70, lastReps: 12, lastKg: 70 })).toBe(12)
    expect(prefillReps({ def: bar, kg: 60, lastReps: 3, lastKg: 70 })).toBe(3)
  })

  it('never done: the bottom of the range', () => {
    expect(prefillReps({ def: bar, kg: 70 })).toBe(5)
  })

  it('assisted: counts bodyweight, and without one opens at the bottom', () => {
    const set = { def: assisted, kg: -8, lastReps: 8, lastKg: -10 }
    // 70 kg × 8 ≈ 88,7 kg for one → 6,9 at 72 kg
    expect(prefillReps({ ...set, bodyweightKg: 80 })).toBe(6)
    expect(prefillReps(set)).toBe(5)
    expect(prefillReps({ ...set, kg: -10 })).toBe(8) // same help: as last time
  })

  it('belt: from bodyweight to added weight', () => {
    const belt = { ...assisted, equipment: 'bodyweight' as const }
    expect(prefillReps({ def: belt, kg: 2.5, lastReps: 8, lastKg: 0, bodyweightKg: 80 })).toBe(6)
  })
})

describe('currentBodyweight', () => {
  it('takes the latest one logged, else the one in Settings', () => {
    const stats = [
      { date: '2026-12-01', bodyweightKg: 78 },
      { date: '2026-12-10', bodyweightKg: 79 },
      { date: '2026-12-12', proteinG: 140 },
    ]
    expect(currentBodyweight(stats, { bodyweightKg: 70 })).toBe(79)
    expect(currentBodyweight([], { bodyweightKg: 70 })).toBe(70)
    expect(currentBodyweight([], {})).toBeUndefined()
  })
})

describe('recentSessions', () => {
  const session = (day: number, extra: Partial<SessionLog> = {}): SessionLog => ({
    id: `s${day}`,
    startedAt: `2026-12-0${day}T18:00:00Z`,
    completedAt: `2026-12-0${day}T19:00:00Z`,
    exercises: [
      {
        exerciseId: 'bench-press',
        weightKg: 40,
        note: ' elbow ',
        sets: [{ done: true, reps: 8, rir: 1 }, { done: true, reps: 5, weightKg: 45 }, { done: false }],
      },
    ],
    ...extra,
  })

  it('gives the last five, newest first, with loads, effort and note', () => {
    const all = [1, 2, 3, 4, 5, 6].map((d) => session(d))
    const got = recentSessions('bench-press', 'reps', [...all, session(7, { completedAt: undefined })])
    expect(got.map((p) => p.sessionId)).toEqual(['s6', 's5', 's4', 's3', 's2'])
    expect(got[0]).toMatchObject({
      weightKg: 40,
      note: 'elbow',
      sets: [
        { value: 8, kg: 40, rir: 1 },
        { value: 5, kg: 45 },
      ],
    })
    expect(recentSessions('back-squat', 'reps', all)).toEqual([])
  })
})
