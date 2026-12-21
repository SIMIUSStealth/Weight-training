import { describe, expect, it } from 'vitest'
import { effortLabel, formatDecimal, formatTotal, recordLabel, topRecords } from './format'
import type { SessionLog } from '../storage/types'

const pullUps = (weightKg: number, reps: number): SessionLog => ({
  id: `s${weightKg}`,
  dayId: 'chest-back',
  startedAt: '2026-01-05T09:00:00.000Z',
  completedAt: '2026-01-05T10:00:00.000Z',
  exercises: [{ exerciseId: 'pull-up', weightKg, sets: [{ done: true, reps }] }],
}) as unknown as SessionLog

const record = (weightKg: number, value: number) => ({
  exerciseId: 'pull-up',
  kind: 'reps' as const,
  weightKg,
  value,
})

describe('recordLabel', () => {
  it('names less assistance as the record, not the reps', () => {
    expect(recordLabel(record(-6, 5), [pullUps(-10, 8)])).toBe(
      '5 reps at 6 kg assist — your least assistance yet',
    )
  })
  it('names the first set without assistance, and more on the belt', () => {
    expect(recordLabel(record(0, 5), [pullUps(-4, 8)])).toContain('first without assistance')
    expect(recordLabel(record(5, 5), [pullUps(2.5, 8)])).toContain('most weight you have added')
  })
  it('keeps the rep wording at a load done before', () => {
    expect(recordLabel(record(-10, 9), [pullUps(-10, 8)])).toBe(
      '9 reps at 10 kg assist — most ever at this load',
    )
  })
})

describe('numbers', () => {
  it('uses a comma for decimals and never for thousands', () => {
    expect(formatDecimal(7.54)).toBe('7,5')
    expect(formatTotal(9223)).toBe('9\u00a0223')
    expect(formatTotal(67_240)).toBe('67,2k')
  })
  it('keeps one record per lift, strength first', () => {
    const rm = { exerciseId: 'pull-up', kind: 'onerm' as const, weightKg: 5, reps: 5, value: 6 }
    expect(topRecords([record(5, 5), rm])).toEqual([rm])
  })
})

describe('effortLabel', () => {
  it('reads as the effort chips do: only four is "or more"', () => {
    expect([undefined, 0, 1, 2, 3, 4].map(effortLabel)).toEqual([
      null,
      'to failure',
      '1 left',
      '2 left',
      '3 left',
      '4+ left',
    ])
  })
})
