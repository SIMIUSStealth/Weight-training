import { describe, expect, it } from 'vitest'
import { loadChanges } from './revise'
import type { ExerciseProgress } from '../storage/types'

const row = (exerciseId: string, currentWeightKg: number, targetSeconds?: number): ExerciseProgress => ({
  exerciseId,
  currentWeightKg,
  targetSeconds,
})
const byId = (...rows: ExerciseProgress[]) => Object.fromEntries(rows.map((r) => [r.exerciseId, r]))

describe('loadChanges', () => {
  it('says each load that moves in a sentence, as that lift writes it', () => {
    const now = byId(row('lat-pulldown', 50), row('pull-up', 2.5), row('plank', 0, 40), row('bench-press', 60))
    expect(loadChanges([row('lat-pulldown', 45)], now, false)).toBe('Lat Pulldown goes back to 45 kg.')
    expect(
      loadChanges([row('pull-up', 0), row('plank', 0, 30), row('bench-press', 60)], now, false),
    ).toBe('Pull-up goes back to bodyweight. Plank goes back to 30s.')
    expect(loadChanges([row('bench-press', 60)], now, false)).toBe('')
  })

  it('an edit can raise a load; a delete only ever puts one back', () => {
    const now = byId(row('pull-up', -14))
    expect(loadChanges([row('pull-up', -12)], now, true)).toBe('Pull-up goes up to 12 kg assist.')
    expect(loadChanges([row('pull-up', -12)], now, false)).toBe('Pull-up goes back to 12 kg assist.')
  })
})
