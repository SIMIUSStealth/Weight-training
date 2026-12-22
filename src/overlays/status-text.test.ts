import { describe, expect, it } from 'vitest'
import { effectiveDef, getExercise } from '../program/exercises'
import { liftStatusFor, strengthTrend, timedTrend } from '../program/metrics'
import { computeRecommendation, defaultProgress } from '../program/progression'
import { statusText } from './status-text'
import type { ExerciseProgress, SessionLog, SetLog } from '../storage/types'

const NOW = new Date(2026, 11, 23, 12)
const reps = (...rs: number[]): SetLog[] => rs.map((r) => ({ reps: r, done: true }))
const secs = (...ss: number[]): SetLog[] => ss.map((s) => ({ seconds: s, done: true }))

/** Weekly sessions of one lift, the last `gap` days before NOW. */
function weekly(id: string, rows: [number, SetLog[]][], gap = 1): SessionLog[] {
  return rows.map(([weightKg, sets], i) => {
    const iso = new Date(2026, 11, 23 - gap - 7 * (rows.length - 1 - i), 18).toISOString()
    return { id: `s${i}`, startedAt: iso, completedAt: iso, exercises: [{ exerciseId: id, weightKg, sets }] }
  })
}

function text(id: string, sessions: SessionLog[], progress: Partial<ExerciseProgress> = {}, slot?: string) {
  const def = effectiveDef(getExercise(id), slot)
  const p = { ...defaultProgress(def), ...progress }
  const rec = computeRecommendation(def, p, sessions, undefined, NOW)
  const trend =
    def.kind === 'time' ? timedTrend(id, sessions) : strengthTrend(id, sessions, NOW).verdict
  return statusText(def, rec, liftStatusFor(def, sessions, NOW), trend, 40)
}

const flat = (count: number, kg = 50) =>
  weekly('lat-pulldown', Array.from({ length: count }, () => [kg, reps(10, 8, 8)]))

describe('the status card', () => {
  it('names the load a stuck lift is stuck at, with the advice', () => {
    expect(text('lat-pulldown', flat(6), { currentWeightKg: 50 }, 'b-pull')).toMatchObject({
      title: 'Stuck at 50 kg',
      sub: '26 of 30 reps to the next step',
      advice: expect.stringMatching(/^No new best in 5 sessions at 50 kg\./),
    })
  })

  it('enough reps for this target on a day that asked for more: says so, not “30 of 30”', () => {
    expect(
      text('lat-pulldown', weekly('lat-pulldown', [[50, reps(11, 10, 10)]]), { currentWeightKg: 50 }, 'b-pull').sub,
    ).toBe('Enough last time for 3 × 10. Do that again and it moves up')
  })

  it('is not stuck at a load that was never trained', () => {
    const eased = text('lat-pulldown', flat(6), { currentWeightKg: 45 }, 'b-pull')
    expect(eased).toEqual({ title: 'Changed to 45 kg', sub: 'Last time: 26 of 30 reps at 50 kg.' })
  })

  it('promises no next step where there is none', () => {
    const wheel = text('ab-wheel-rollout', weekly('ab-wheel-rollout', [[0, reps(12, 12, 11)]]))
    expect(wheel.sub).toBe('35 of 36 reps last time')
    expect(wheel.progress).toBeUndefined()
    const top = text('lat-pulldown', flat(3, 400), { currentWeightKg: 400 }, 'b-pull')
    expect(top.sub).toBe('26 of 30 reps last time')
  })

  it('says Moving only with progress, and says so when a lift is down', () => {
    const at = { currentWeightKg: 50 }
    const up = weekly('lat-pulldown', [[50, reps(8, 8, 8)], [50, reps(9, 8, 8)], [50, reps(10, 8, 8)]])
    expect(text('lat-pulldown', up, at, 'b-pull').title).toBe('Moving')
    expect(text('lat-pulldown', flat(3), at, 'b-pull').title).toBe('No new best lately')
    const falling = weekly('bench-press', [80, 80, 80, 60, 55, 55].map((kg) => [kg, reps(8, 7, 7)]))
    expect(text('bench-press', falling, { currentWeightKg: 55 }).title).toBe('Down from before')
  })

  it('does the same for timed work', () => {
    const plank = (...s: number[]) =>
      text('plank', weekly('plank', s.map((x) => [0, secs(x, x, x)])), { targetSeconds: 60 })
    expect(plank(60, 60, 60, 40, 40, 40).title).toBe('Down from before')
    expect(plank(40, 40, 40, 40, 40).title).toBe('No new best lately')
    expect(plank(40, 45)).toEqual({
      title: 'Moving',
      sub: 'Hold 1:00 on all 3 sets for the next step. Best last time: 40s.',
    })
  })

  it('after a break talks about the break, not the step up before it', () => {
    const s = (gap: number) => weekly('lat-pulldown', [[50, reps(10, 10, 10)]], gap)
    expect(text('lat-pulldown', s(2), { currentWeightKg: 55 }, 'b-pull').title).toBe('Just moved up to 55 kg')
    const back = text('lat-pulldown', s(98), { currentWeightKg: 55 }, 'b-pull')
    expect(back.title).toBe('Rebuilding after a break')
    expect(back.advice).toMatch(/10% lighter than your last 50 kg/)
    // Still set to the load it was done at: no talk of moving up beside that.
    expect(text('lat-pulldown', s(98), { currentWeightKg: 50 }, 'b-pull').sub).toBe('30 of 30 reps last time')
  })
})
