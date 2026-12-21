import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../storage/types'
import { defaultWeeklyPlan } from '../program/plan'
import { initialProgress } from '../program/progression'
import { hasDataToLose, type OnDevice } from './backup'

// As the first launch leaves it: the default week is stored too.
const settings = { ...DEFAULT_SETTINGS, weeklyPlan: defaultWeeklyPlan() }
const fresh = (): OnDevice => ({
  sessions: [],
  bodyStats: [],
  activeSession: null,
  settings,
  progress: Object.fromEntries(initialProgress().map((p) => [p.exerciseId, p])),
})
const session = { id: 'a', startedAt: '2026-12-21T18:00:00Z', exercises: [] }

describe('hasDataToLose', () => {
  it('is false on a fresh install, backed up or not', () => {
    expect(hasDataToLose(fresh())).toBe(false)
    const backedUp = { ...settings, lastBackupAt: '2026-12-21T18:00:00Z' }
    expect(hasDataToLose({ ...fresh(), settings: backedUp })).toBe(false)
  })

  it('is true for anything logged, open, planned, set or adjusted', () => {
    const bench = { exerciseId: 'bench-press', currentWeightKg: 62.5 }
    const cases: Partial<OnDevice>[] = [
      { sessions: [session] },
      { bodyStats: [{ date: '2026-12-21', bodyweightKg: 78 }] },
      { activeSession: session },
      { settings: { ...settings, restSeconds: 120 } },
      { settings: { ...settings, weeklyPlan: [{ blocks: ['pair-1'] }] } },
      { progress: { ...fresh().progress, 'bench-press': bench } },
    ]
    for (const c of cases) expect(hasDataToLose({ ...fresh(), ...c })).toBe(true)
  })
})
