import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ALL_EXERCISES, effectiveDef, getExercise } from './exercises'
import { incrementsFor } from './ladder'
import {
  closestLift,
  consistency,
  goalForWeek,
  goalsAfterPlanEdit,
  isHighRep,
  liftStatus,
  liftStatusFor,
  MUSCLE_GROUPS,
  muscleWork,
  strengthTrend,
  timedTrend,
  volumeLevel,
  withWeeklyGoal,
} from './metrics'
import { MUSCLE_SHARES, muscleShares } from './muscle-map'
import { defaultWeeklyPlan } from './plan'
import { computeRecommendation } from './progression'
import {
  DEFAULT_SETTINGS,
  type DayPlan,
  type ExerciseLog,
  type SessionLog,
  type SetLog,
  type Settings,
} from '../storage/types'

// The app has no Node types; the tests run in Node.
declare const process: { env: Record<string, string | undefined> }

// Everything is in local time, so the suite holds in any time zone.
const NOW = new Date(2026, 11, 23, 12) // Wed 23 Dec 2026
const ago = (days: number, hour = 18) => new Date(2026, 11, 23 - days, hour)

let n = 0
function sess(when: Date, exercises: ExerciseLog[], extra: Partial<SessionLog> = {}): SessionLog {
  return {
    id: `s${n++}`,
    startedAt: when.toISOString(),
    completedAt: new Date(when.getTime() + 3_600_000).toISOString(),
    exercises,
    ...extra,
  }
}
const reps = (...rs: number[]): SetLog[] => rs.map((r) => ({ reps: r, done: true }))
const log = (exerciseId: string, weightKg: number, sets: SetLog[], extra = {}): ExerciseLog => ({
  exerciseId,
  weightKg,
  sets,
  ...extra,
})

describe('liftStatus', () => {
  // Lat pulldown in Session B: 3 × 8–10, 30 reps to the next step.
  const at = (kg: number, days: number, ...rs: number[]) =>
    sess(ago(days), [log('lat-pulldown', kg, reps(...rs))])
  /** Weekly sessions at 50 kg, oldest first, the last one yesterday. */
  const weekly = (...rows: number[][]) =>
    rows.map((r, i) => at(50, 1 + 7 * (rows.length - 1 - i), ...r))
  const status = (sessions: SessionLog[], now = NOW) =>
    liftStatus('lat-pulldown', sessions, 'b-pull', now)
  const flat = (count: number) => weekly(...Array(count).fill([10, 8, 8]))

  it('is null without history, or for a timed exercise', () => {
    expect(status([])).toBeNull()
    expect(status([sess(ago(1), [log('lat-pulldown', 50, [{ done: false }])])])).toBeNull()
    expect(status([{ ...at(50, 1, 8), completedAt: undefined }])).toBeNull()
    const plank = sess(ago(1), [log('plank', 0, [{ seconds: 30, done: true }])])
    expect(liftStatus('plank', [plank], undefined, NOW)).toBeNull()
  })

  it('is new under 3 sessions, then moving until there is a reason not to', () => {
    expect(status(flat(1))?.state).toBe('new')
    expect(status(flat(2))?.state).toBe('new')
    expect(status(flat(3))?.state).toBe('moving')
    expect(status(flat(4))?.state).toBe('moving')
  })

  it('calls 10/8/8 every week stuck from the 5th session', () => {
    expect(status(flat(5))).toMatchObject({
      state: 'stuck',
      sessionsAtLoad: 5,
      sinceProgress: 4,
      daysSinceProgress: 29,
      lastTotal: 26,
      goalTotal: 30,
    })
    expect(status(flat(8))).toMatchObject({ state: 'stuck', sessionsAtLoad: 8, sinceProgress: 7 })
  })

  it('counts any new best total as progress, whichever set it came from', () => {
    const s = status(weekly([9, 7, 7], [9, 7, 7], [9, 7, 7], [9, 7, 7], [10, 8, 8]))
    expect(s).toMatchObject({ state: 'moving', sinceProgress: 0, daysSinceProgress: 1, lastTotal: 26 })
    expect(s?.message).toBe('26 of 30 reps to the next step.')
    // The same total shared out differently, or a dip and a recovery, is not.
    expect(status(weekly([9, 8, 8], [10, 8, 7], [8, 8, 8], [9, 9, 7], [9, 8, 8]))?.state).toBe('stuck')
  })

  it('needs 4 sessions since the best, and 21 days', () => {
    expect(status(weekly([9, 8, 8], [10, 8, 8], [10, 8, 8], [10, 8, 8], [10, 8, 8]))?.state).toBe('moving')
    // Five sessions in 20 days, then 21.
    const quick = (first: number) => [first, 12, 8, 4, 1].map((d) => at(50, d, 10, 8, 8))
    expect(status(quick(20))?.state).toBe('moving')
    expect(status(quick(21))?.state).toBe('stuck')
  })

  it('leaves drop sets out and counts heavier ones in', () => {
    const drop = { reps: 20, done: true, weightKg: 35 }
    const withDrop = flat(5).map((s, i) =>
      i === 4 ? sess(ago(1), [log('lat-pulldown', 50, [...reps(10, 8), drop])]) : s,
    )
    expect(status(withDrop)).toMatchObject({ state: 'stuck', lastTotal: 18 })
    const heavier = [...reps(10, 9), { reps: 8, done: true, weightKg: 55 }]
    const withTop = [...flat(5).slice(0, 4), sess(ago(1), [log('lat-pulldown', 50, heavier)])]
    expect(status(withTop)).toMatchObject({ state: 'moving', lastTotal: 27, sinceProgress: 0 })
  })

  it('counts only as many sets as the scheme has', () => {
    const extra = [...flat(4), at(50, 1, 10, 8, 8, 8)]
    expect(status(extra)).toMatchObject({ state: 'stuck', lastTotal: 26 })
  })

  it('is moving the session the load goes up', () => {
    const history = flat(7)
    expect(status([...history, at(50, 0, 10, 10, 10)])).toMatchObject({
      state: 'moving',
      lastTotal: 30,
      goalTotal: 30,
      message: undefined,
    })
    // By the stamp alone, too (a session since edited), and at the new load.
    const stamped = sess(ago(0), [log('lat-pulldown', 50, reps(10, 8, 8), { leveledUp: true })])
    expect(status([...history, stamped])?.state).toBe('moving')
    expect(status([...history, at(55, 0, 8, 7, 6)])).toMatchObject({
      state: 'moving',
      sessionsAtLoad: 1,
      sinceProgress: 0,
    })
    // Even with little history.
    expect(status([at(45, 8, 9, 8, 8), at(50, 1, 8, 8, 8)])?.state).toBe('moving')
  })

  it('never shows a full count that does not level up', () => {
    expect(status([at(50, 1, 13, 12, 6)])).toMatchObject({ lastTotal: 26, goalTotal: 30 })
  })

  it('says how to handle a break: now, and for two sessions after it', () => {
    const before = flat(5).map((s) => s)
    const later = (days: number) => new Date(2026, 11, 23 + days, 18)
    const back = (days: number, ...rs: number[]) =>
      sess(later(days), [log('lat-pulldown', 50, reps(...rs))])
    expect(status(before, later(12))?.state).toBe('stuck') // 13 days since the last
    const paused = status(before, later(13))
    expect(paused?.state).toBe('rebuilding')
    expect(paused?.message).toMatch(/your last load/)
    expect(status(before, later(20))?.message).toMatch(/10% lighter/)

    const one = [...before, back(20, 9, 8, 7)]
    const two = [...one, back(27, 9, 8, 7)]
    const three = [...two, back(34, 9, 8, 7)]
    expect(status(one, later(21))?.state).toBe('rebuilding')
    expect(status(two, later(28))?.state).toBe('rebuilding')
    expect(status(three, later(35))?.state).toBe('stuck') // as flat as before it
    // Winning the reps back is progress, though the old best still stands.
    const regained = [...two, back(34, 9, 8, 8)]
    expect(status(regained, later(35))).toMatchObject({ state: 'moving', sinceProgress: 0 })
  })

  it('does not take one missed week of the lift for a break in training', () => {
    const other = (days: number) => sess(ago(days), [log('bench-press', 40, reps(8))])
    const lifts = [43, 36, 29, 15, 1].map((d) => at(50, d, 10, 8, 8)) // 14 days twice
    expect(status(lifts)?.state).toBe('rebuilding')
    expect(status([...lifts, other(22), other(8)])?.state).toBe('stuck')
    // Dropped for a month while training went on, it is one.
    const dropped = [60, 53, 46, 39, 32].map((d) => at(50, d, 10, 8, 8))
    expect(status([...dropped, ...[25, 18, 11, 4].map(other)])?.state).toBe('rebuilding')
  })

  it('measures a 2-set finisher against 2 sets, not against 3-set days', () => {
    const curl = (days: number, slot: string, ...rs: number[]) =>
      sess(ago(days), [log('biceps-curl', 10, reps(...rs), { slot })])
    const s = [
      curl(36, 'biceps', 9, 8, 8),
      curl(29, 'a-biceps', 9, 8),
      curl(22, 'a-biceps', 9, 8),
      curl(15, 'a-biceps', 9, 8),
      curl(8, 'a-biceps', 9, 8),
      curl(1, 'a-biceps', 10, 8),
    ]
    // Same verdict from either slot's page; each shows its own count.
    expect(liftStatus('biceps-curl', s, 'a-biceps', NOW)).toMatchObject({
      state: 'moving', sinceProgress: 0, lastTotal: 18, goalTotal: 24,
    })
    expect(liftStatus('biceps-curl', s, 'biceps', NOW)).toMatchObject({ state: 'moving', goalTotal: 36 })
    expect(liftStatus('biceps-curl', s.slice(0, 5), 'a-biceps', NOW)?.state).toBe('stuck')
    expect(liftStatus('biceps-curl', s.slice(0, 5), 'biceps', NOW)?.state).toBe('stuck')
  })

  describe('advice for a stuck lift', () => {
    const rated = (count: number, ...last3: (number | undefined)[][]) =>
      flat(count).map((s, i) => {
        const rirs = last3[i - (count - 3)] ?? [0, 0, 0] // older ratings must not matter
        const sets = [10, 8, 8].map((r, k) => ({ reps: r, rir: rirs[k], done: true }))
        return { ...s, exercises: [log('lat-pulldown', 50, sets)] }
      })
    const advice = (s: SessionLog[]) => status(s)?.advice

    it('mostly 2 or more left: push harder', () => {
      const s = rated(6, [3, 2, 0], [2, 2, 1], [3, 2, 2])
      expect(advice(s)).toBe('push-harder')
      expect(status(s)?.message).toBe(
        'No new best in 5 sessions at 50 kg. Most sets had 2 or more reps left: take them to 1–2 short of failure.',
      )
    })
    it('mostly 0–1 left: ease off', () => {
      expect(advice(rated(6, [2, 1, 0], [1, 1, 0], [2, 1, 0]))).toBe('ease-off')
    })
    it('fewer than 3 ratings: ask for effort', () => {
      const none = [undefined, undefined, undefined]
      expect(advice(rated(6, none, none, [3, 3, undefined]))).toBe('log-effort')
      expect(advice(rated(6, none, [3, undefined, undefined], [3, 3, undefined]))).toBe('push-harder')
    })
    it('8 sessions without progress: change it, whatever the effort', () => {
      const hard = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]
      expect(advice(rated(8, ...hard))).toBe('ease-off')
      expect(advice(rated(9, ...hard))).toBe('change-it')
    })
    it('ignores ratings of drop sets', () => {
      const s = flat(6).map((x) => ({
        ...x,
        exercises: [log('lat-pulldown', 50, [...reps(10, 8, 8), { reps: 12, rir: 0, done: true, weightKg: 35 }])],
      }))
      expect(advice(s)).toBe('log-effort')
    })
    it('judges the top rung by the machine’s own steps', () => {
      const top = [29, 22, 15, 8, 1].map((d) => at(397, d, 10, 10, 10))
      const own = incrementsFor(getExercise('lat-pulldown'), {
        loadSteps: { 'lat-pulldown': { kg: 10, from: 7 } }, // 7, 17 … 397
      })
      expect(liftStatus('lat-pulldown', top, 'b-pull', NOW, own)?.advice).toBe('change-it')
      expect(liftStatus('lat-pulldown', top, 'b-pull', NOW)?.state).toBe('moving') // 400 is next
    })
    it('nowhere heavier to go: make it harder', () => {
      const wheel = [29, 22, 15, 8, 1].map((d) => sess(ago(d), [log('ab-wheel-rollout', 0, reps(12, 12, 12))]))
      const s = liftStatus('ab-wheel-rollout', wheel, 'anti-extension', NOW)
      expect(s).toMatchObject({ state: 'stuck', advice: 'change-it', lastTotal: 36, goalTotal: 36 })
      expect(s?.message).toMatch(/harder/)
    })
  })

  it('names assisted and bodyweight loads the way the app does', () => {
    const pull = [29, 22, 15, 8, 1].map((d) => sess(ago(d), [log('pull-up', -10, reps(7, 6, 6))]))
    expect(liftStatus('pull-up', pull, 'a-pull', NOW)?.message).toMatch(/at 10 kg assist\./)
    const push = pull.map((s) => ({ ...s, exercises: [log('push-up', 0, reps(7, 6, 6))] }))
    expect(liftStatus('push-up', push, 'a-press', NOW)?.message).toMatch(/at bodyweight\./)
  })

  it('after a long break says so even when the last session earned a step up', () => {
    const earned = [at(50, 98, 10, 10, 10)]
    expect(status(earned)).toMatchObject({ state: 'rebuilding' })
    expect(status(earned)?.message).toMatch(/^First session after a long break\. Start about 10% lighter/)
    expect(status([at(50, 5, 10, 10, 10)])?.message).toBeUndefined()
  })

  it('gives break advice in terms of what the lift has', () => {
    const after = (id: string, kg: number, days: number) =>
      liftStatus(id, [sess(ago(days), [log(id, kg, reps(8, 7, 6))])], undefined, NOW)?.message
    for (const days of [15, 40]) {
      expect(after('ab-wheel-rollout', 0, days)).not.toMatch(/load|lighter|%|weight/)
      expect(after('push-up', 0, days)).not.toMatch(/load|lighter|%|weight/)
    }
    expect(after('pull-up', -10, 40)).toMatch(/a little more help than last time \(10 kg assist\)/)
    expect(after('pull-up', 5, 40)).toMatch(/less added weight/)
    expect(after('bench-press', 60, 40)).toMatch(/10% lighter than your last 60 kg/)
    expect(after('bench-press', 60, 15)).toMatch(/your last load, 60 kg/)
  })

  it('tells real progress from merely not being stuck', () => {
    const progressed = (s: SessionLog[]) => status(s)?.progressed
    expect(progressed(flat(3))).toBe(false)
    expect(progressed(weekly([9, 8, 8], [10, 8, 8], [10, 8, 8]))).toBe(true) // a new best
    expect(progressed([at(45, 15, 9, 8, 8), at(50, 8, 8, 8, 8), at(50, 1, 8, 8, 8)])).toBe(true) // a step up
    expect(progressed([at(80, 15, 9, 8, 8), at(55, 8, 9, 8, 8), at(55, 1, 9, 8, 8)])).toBe(false) // a step down
    expect(progressed(weekly([9, 8, 8], [10, 8, 8], [10, 8, 8], [9, 8, 8], [9, 8, 8], [9, 8, 8]))).toBe(false)
  })

  it('knows the load it is about, and whether there is a step above it', () => {
    expect(status(flat(3))).toMatchObject({ weightKg: 50, canClimb: true })
    const wheel = liftStatus('ab-wheel-rollout', [sess(ago(1), [log('ab-wheel-rollout', 0, reps(12, 12, 11))])], undefined, NOW)
    expect(wheel).toMatchObject({ lastTotal: 35, goalTotal: 36, canClimb: false })
    expect(wheel?.message).toBeUndefined()
    // On the heaviest step, or typed past it.
    for (const kg of [400, 410]) {
      const top = status([at(kg, 1, 10, 8, 8)])
      expect(top?.canClimb).toBe(false)
      expect(top?.message).toBeUndefined()
    }
  })

  it('gives the coach and the metric one answer, session after session', () => {
    const rows = [[8, 7, 7], [9, 7, 7], [9, 8, 7], [9, 8, 7], [9, 8, 7], [9, 7, 7], [9, 8, 7], [9, 8, 8], [10, 8, 8]]
    const all = weekly(...rows)
    const def = effectiveDef(getExercise('lat-pulldown'), 'b-pull')
    const seen = all.map((s, i) => {
      const now = new Date(new Date(s.completedAt!).getTime() + 3_600_000)
      const past = all.slice(0, i + 1)
      const progress = { exerciseId: 'lat-pulldown', currentWeightKg: 50 }
      const rec = computeRecommendation(def, progress, past, undefined, now)
      const st = liftStatusFor(def, past, now)!
      expect(rec.stalled).toBe(st.state === 'stuck')
      expect(rec.coach).toBe(st.message)
      return st.state
    })
    expect(seen).toEqual(['new', 'new', 'moving', 'moving', 'moving', 'moving', 'stuck', 'moving', 'moving'])
  })
})

describe('closestLift', () => {
  const closest = (...exercises: ExerciseLog[]) => {
    const s = sess(ago(0), exercises)
    return closestLift(s, [s], {}, NOW)
  }
  it('is the lift fewest reps from a heavier step', () => {
    const pulldown = log('lat-pulldown', 50, reps(10, 9, 9), { slot: 'b-pull' })
    const bench = log('bench-press', 40, reps(8, 8, 7))
    expect(closest(pulldown, bench)).toMatchObject({ exerciseId: 'bench-press', weightKg: 40, lastTotal: 23, goalTotal: 24 })
  })
  it('promises nothing where there is no heavier step', () => {
    expect(closest(log('ab-wheel-rollout', 0, reps(12, 12, 11)))).toBeNull()
    expect(closest(log('lat-pulldown', 400, reps(10, 10, 9), { slot: 'b-pull' }))).toBeNull()
    expect(closest(log('plank', 0, [{ seconds: 29, done: true }]))).toBeNull()
    expect(closest(log('bench-press', 40, reps(8, 8, 8), { leveledUp: true }))).toBeNull()
  })
})

describe('timedTrend', () => {
  const plank = (...rows: number[]) =>
    rows.map((s, i) => sess(ago(7 * (rows.length - i)), [log('plank', 0, [{ seconds: s, done: true }])]))
  it('is up only with a new best or a level-up in the last 4 sessions', () => {
    expect(timedTrend('plank', plank(30, 35))).toBe('up')
    expect(timedTrend('plank', plank(40))).toBe('flat')
    expect(timedTrend('plank', plank(30, 40, 40, 40, 40, 40))).toBe('flat')
    const levelled = plank(30, 30)
    levelled[1].exercises[0].leveledUp = true
    expect(timedTrend('plank', levelled)).toBe('up')
  })
  it('is down when the last three fall short of the three before', () => {
    expect(timedTrend('plank', plank(60, 60, 60, 40, 40, 40))).toBe('down')
    expect(timedTrend('plank', plank(60, 60, 60, 57, 56, 57))).toBe('flat')
    const swing = [20, 20, 20, 16, 16, 16].map((kg, i) =>
      sess(ago(7 * (6 - i)), [log('kb-swing', kg, [{ seconds: 30, done: true }])]),
    )
    expect(timedTrend('kb-swing', swing)).toBe('down')
  })
})

describe('strengthTrend', () => {
  const bench = (days: number, kg: number, ...rs: number[]) =>
    sess(ago(days), [log('bench-press', kg, reps(...rs))])
  const trend = (sessions: SessionLog[], id = 'bench-press', now = NOW) => strengthTrend(id, sessions, now)
  const weeksAgo = (w: number, kg: number, r = 10) => bench(7 * w + 1, kg, r)

  it('plots each session’s best estimate, oldest first', () => {
    const s = sess(ago(1), [
      log('bench-press', 60, [...reps(8, 6), { reps: 3, done: true, weightKg: 70 }, { reps: 12, done: false }]),
    ])
    const t = trend([s, bench(8, 60, 5)])
    expect(t.points.map((p) => +p.y.toFixed(2))).toEqual([70, 77])
    expect(t.points[1].t).toBe(Date.parse(s.startedAt)) // the day it was trained
    expect(t).toMatchObject({ basis: 'e1rm', verdict: 'early', needed: 4 })
    expect(t.pct).toBeUndefined()
  })

  it('uses sets of 1–12 reps only, and a single at its own load', () => {
    expect(trend([bench(1, 60, 13, 20)]).points).toEqual([])
    expect(trend([bench(1, 60, 20, 12)]).points[0].y).toBeCloseTo(84)
    expect(trend([bench(1, 100, 1)]).points[0].y).toBe(100)
  })

  it('follows a lift done for more than 12 reps on sets of up to 20', () => {
    const calves = [16, 16, 17, 18, 19, 20].map((r, i) =>
      sess(ago(36 - 7 * i), [log('machine-calf-raise', 40, reps(r, r - 1, r - 2))]),
    )
    expect(trend(calves, 'machine-calf-raise')).toMatchObject({ verdict: 'up', maxReps: 20, skipped: 0 })
    // 12/12/12 to 15/15/9 at the same load is not a decline.
    const shrug = [[12, 12, 12], [12, 12, 12], [12, 12, 12], [15, 15, 9], [15, 15, 9], [15, 15, 9]].map(
      (rs, i) => sess(ago(36 - 7 * i), [log('db-shrug', 20, reps(...rs))]),
    )
    expect(trend(shrug, 'db-shrug').verdict).toBe('up')
    expect(['machine-calf-raise', 'db-shrug', 'bench-press', 'lat-pulldown'].map((id) => isHighRep(getExercise(id)))).toEqual([
      true, true, false, false,
    ])
  })

  it('owns up to sessions whose every set was over the limit', () => {
    const s = [4, 3, 2, 1, 0].map((w) => weeksAgo(w, 40, w > 1 ? 10 : 15))
    expect(trend(s)).toMatchObject({ verdict: 'early', needed: 3, skipped: 2, maxReps: 12 })
    // Judged once, then only light sets for months: not "not trained lately".
    const light = [...[25, 24, 23, 22, 21, 20].map((w) => weeksAgo(w, 60, 10)), weeksAgo(0, 30, 20)]
    expect(trend(light)).toMatchObject({ verdict: 'early', needed: 1, skipped: 1 })
  })

  it('ignores reps in reserve', () => {
    const easy = sess(ago(1), [log('bench-press', 60, [{ reps: 10, rir: 3, done: true }])])
    expect(trend([easy]).points[0].y).toBeCloseTo(80)
  })

  it('needs 6 sessions, so the two medians never share one', () => {
    const s = [5, 4, 3, 2, 1, 0].map((w) => weeksAgo(w, w > 2 ? 50 : 60))
    expect(trend(s.slice(1))).toMatchObject({ verdict: 'early', needed: 1 })
    expect(trend(s)).toMatchObject({ verdict: 'up', needed: 0, pct: 20, weeks: 3 })
  })

  it('takes medians: one freak day changes nothing', () => {
    const s = [5, 4, 3, 2, 1, 0].map((w) => weeksAgo(w, w === 1 ? 90 : 60))
    expect(trend(s)).toMatchObject({ verdict: 'steady', pct: 0 })
  })

  it('compares with about 12 weeks before, not with the beginning', () => {
    // A year of history: 40 kg up to half a year ago, 60 kg since.
    const s = Array.from({ length: 52 }, (_, i) => weeksAgo(51 - i, 51 - i > 25 ? 40 : 60))
    expect(trend(s)).toMatchObject({ verdict: 'steady', weeks: 12 })
    const recent = Array.from({ length: 52 }, (_, i) => weeksAgo(51 - i, 51 - i > 8 ? 60 : 70))
    expect(trend(recent)).toMatchObject({ verdict: 'up', weeks: 12, pct: 16 })
    expect(trend(recent).from).toBeCloseTo(80)
    expect(trend(recent).to).toBeCloseTo(70 * (4 / 3))
  })

  it('reads a decline as one', () => {
    const s = [5, 4, 3, 2, 1, 0].map((w) => weeksAgo(w, 100, w > 2 ? 8 : 5))
    expect(trend(s)).toMatchObject({ verdict: 'down', pct: -7 })
  })

  it('calls less than 5% steady, and never shows 5% as steady', () => {
    const change = (to: number) => trend([5, 4, 3, 2, 1, 0].map((w) => weeksAgo(w, w > 2 ? 100 : to)))
    expect(change(104.9)).toMatchObject({ verdict: 'steady', pct: 4 })
    expect(change(105)).toMatchObject({ verdict: 'up', pct: 5 })
    expect(change(95.1)).toMatchObject({ verdict: 'steady', pct: -4 })
    expect(change(95)).toMatchObject({ verdict: 'down', pct: -5 })
  })

  it('has no verdict on a lift left for over 8 weeks', () => {
    const s = [5, 4, 3, 2, 1, 0].map((w) => bench(56 + 7 * w, w > 2 ? 50 : 60, 10))
    expect(trend(s).verdict).toBe('up')
    const old = trend(s, 'bench-press', new Date(2026, 11, 24, 12))
    expect(old).toMatchObject({ verdict: 'early', needed: 0 })
    expect(old.points).toHaveLength(6)
    expect(old.pct).toBeUndefined()
  })

  it('follows the load on assisted and belt lifts', () => {
    const pull = (...kgs: number[]) =>
      kgs.map((kg, i) => sess(ago(1 + 7 * (kgs.length - 1 - i)), [log('pull-up', kg, reps(7, 6, 15))]))
    const up = trend(pull(-14, -14, -14, -12, -12, -12), 'pull-up')
    expect(up).toMatchObject({ basis: 'load', from: -14, to: -12, verdict: 'up', weeks: 3 })
    expect(up.pct).toBeUndefined()
    expect(up.points.map((p) => p.y)).toEqual([-14, -14, -14, -12, -12, -12])
    expect(trend(pull(-2, -2, -2, 0, 2.5, 2.5), 'pull-up')).toMatchObject({ verdict: 'up', to: 2.5 })
    expect(trend(pull(2.5, 2.5, 2.5, 0, 0, 0), 'pull-up').verdict).toBe('down')
    expect(trend(pull(-10, -10, -10, -10, -8, -10), 'pull-up').verdict).toBe('steady')
    expect(trend(pull(-10, -10, -10, -9, -9, -9), 'pull-up').verdict).toBe('steady') // under a step
    expect(trend(pull(60, 60, 60, 60, 60, 60), 'pull-up').verdict).toBe('steady') // top of the ladder
  })

  it('has nothing to plot for holds and unloaded lifts, and asks for nothing', () => {
    const plank = sess(ago(1), [log('plank', 0, [{ seconds: 40, done: true }])])
    const swing = sess(ago(1), [log('kb-swing', 16, [{ seconds: 30, done: true }])])
    const wheel = sess(ago(1), [log('ab-wheel-rollout', 0, reps(10))])
    for (const [id, s] of [['plank', plank], ['kb-swing', swing], ['ab-wheel-rollout', wheel]] as const) {
      expect(trend([s], id)).toMatchObject({ points: [], verdict: 'early', needed: 0 })
    }
    expect(trend([])).toMatchObject({ points: [], verdict: 'early', needed: 6 })
  })
})

describe('the muscle map', () => {
  it('covers every exercise, retired ones included, and nothing else', () => {
    expect(Object.keys(MUSCLE_SHARES).sort()).toEqual(ALL_EXERCISES.map((e) => e.id).sort())
  })

  it('gives each exercise exactly one main muscle, and helpers half', () => {
    for (const [id, shares] of Object.entries(MUSCLE_SHARES)) {
      const values = Object.values(shares)
      expect(values.filter((v) => v === 1), id).toHaveLength(1)
      expect(values.every((v) => v === 1 || v === 0.5), id).toBe(true)
      expect(Object.keys(shares).every((m) => (MUSCLE_GROUPS as string[]).includes(m)), id).toBe(true)
    }
  })

  it('follows the evidence table', () => {
    const of = (id: string) => Object.fromEntries(muscleShares(id))
    for (const id of ['leg-press', 'back-squat']) expect(of(id)).toEqual({ Quads: 1, Glutes: 0.5 })
    for (const id of ['db-rdl', 'deadlift']) expect(of(id)).toEqual({ Hamstrings: 1, Glutes: 0.5 })
    expect(of('hip-thrust')).toEqual({ Glutes: 1, Hamstrings: 0.5 })
    for (const id of ['bench-press', 'push-up', 'dip']) {
      expect(of(id)).toEqual({ Chest: 1, Triceps: 0.5, Shoulders: 0.5 })
    }
    for (const id of ['machine-dip', 'bench-dip', 'diamond-push-up']) {
      expect(of(id)).toEqual({ Triceps: 1, Chest: 0.5 })
    }
    for (const id of ['pull-up', 'cable-row', 'lat-pulldown']) expect(of(id)).toEqual({ Back: 1, Biceps: 0.5 })
    expect(of('back-extension')).toEqual({ Core: 1, Hamstrings: 0.5, Glutes: 0.5 })
    expect(of('nope')).toEqual({})
  })
})

describe('muscleWork', () => {
  const rest: DayPlan[] = Array.from({ length: 7 }, () => ({ blocks: [] }))
  const monday = (weeks: number, hour = 18) => new Date(2026, 11, 21 - 7 * weeks, hour)
  const bench = (when: Date, sets = 4) => sess(when, [log('bench-press', 40, reps(...Array(sets).fill(8)))])
  const chest = (r: ReturnType<typeof muscleWork>) => r.muscles.find((m) => m.muscle === 'Chest')!

  it('averages the last 4 complete weeks, helpers at half', () => {
    const s = [6, 5, 4, 3, 2, 1].map((w) => bench(monday(w), w === 1 ? 8 : 4))
    const r = muscleWork([...s, bench(monday(0), 3)], rest, undefined, NOW)
    expect(r.weeks).toBe(4)
    expect(r.muscles).toEqual([
      { muscle: 'Chest', avgSets: 5, thisWeek: 3, planned: 0, level: 'effective', from: [{ exerciseId: 'bench-press', sets: 5 }] },
      { muscle: 'Shoulders', avgSets: 2.5, thisWeek: 1.5, planned: 0, level: 'low', from: [{ exerciseId: 'bench-press', sets: 2.5 }] },
      { muscle: 'Triceps', avgSets: 2.5, thisWeek: 1.5, planned: 0, level: 'low', from: [{ exerciseId: 'bench-press', sets: 2.5 }] },
    ])
  })

  it('never averages in weeks from before the first workout', () => {
    expect(muscleWork([], rest, undefined, NOW)).toEqual({ weeks: 0, muscles: [] })
    const today = muscleWork([bench(monday(0))], rest, undefined, NOW)
    expect(today.weeks).toBe(0)
    expect(chest(today)).toMatchObject({ avgSets: 0, thisWeek: 4 })
    const two = muscleWork([bench(monday(2)), bench(monday(1))], rest, undefined, NOW)
    expect(two.weeks).toBe(2)
    expect(chest(two).avgSets).toBe(4)
  })

  it('counts a missed week as zero', () => {
    const r = muscleWork([bench(monday(4)), bench(monday(1))], rest, undefined, NOW)
    expect(r.weeks).toBe(4)
    expect(chest(r).avgSets).toBe(2)
  })

  it('cuts weeks at local midnight between Sunday and Monday', () => {
    const lateSunday = bench(new Date(2026, 11, 20, 23, 30)) // ends on Monday
    const earlyMonday = bench(new Date(2026, 11, 21, 0, 10), 2)
    const r = muscleWork([lateSunday, earlyMonday], rest, undefined, NOW)
    expect(r.weeks).toBe(1)
    expect(chest(r)).toMatchObject({ avgSets: 4, thisWeek: 2 })
  })

  it('counts what the plan gives each muscle, by each slot’s sets', () => {
    const plan = rest.map((d, i): DayPlan => (i === 0 ? { blocks: ['session-a'] } : d))
    const planned = Object.fromEntries(
      muscleWork([], plan, undefined, NOW).muscles.map((m) => [m.muscle, m.planned]),
    )
    // Leg press, pull-up, DB bench, RDL, row, crunch × 3; curl, pushdown × 2.
    expect(planned).toEqual({
      Chest: 3, Back: 6, Shoulders: 1.5, Biceps: 5, Triceps: 3.5,
      Quads: 3, Hamstrings: 3, Glutes: 3, Core: 3,
    })
    const swapped = muscleWork([], plan, { 'a-hinge': 'hip-thrust' }, NOW).muscles
    expect(swapped.find((m) => m.muscle === 'Glutes')!.planned).toBe(4.5)
  })

  it('lists what is behind the number, biggest first, done sets only', () => {
    const s = sess(monday(1), [
      log('dip', 0, reps(8, 8)),
      log('bench-press', 40, reps(8, 8, 8)),
      log('push-up', 0, [{ reps: 8, done: false }]),
    ])
    expect(chest(muscleWork([s], rest, undefined, NOW)).from).toEqual([
      { exerciseId: 'bench-press', sets: 3 },
      { exerciseId: 'dip', sets: 2 },
    ])
  })

  it('has its limits at 4, 10 and 20', () => {
    const at = [0, 3.9, 4, 9.9, 10, 20, 20.1].map(volumeLevel)
    expect(at).toEqual([
      'low', 'low', 'effective', 'effective', 'high-return', 'high-return', 'very-high',
    ])
  })
})

describe('consistency', () => {
  const settings: Settings = DEFAULT_SETTINGS
  const w = (when: Date, extra: Partial<SessionLog> = {}) => sess(when, [], extra)
  /** The Monday and Wednesday, `weeks` weeks ago. */
  const monWed = (weeks: number) => [
    w(new Date(2026, 11, 21 - 7 * weeks, 18)),
    w(new Date(2026, 11, 23 - 7 * weeks, 8)),
  ]

  it('starts at nothing', () => {
    const c = consistency(settings, [], NOW)
    expect(c).toMatchObject({ goal: 2, thisWeek: 0, streak: 0, best: 0, average: 0 })
    expect(c.weeks).toHaveLength(8)
    expect(c.weeks[7]).toMatchObject({ current: true, workouts: 0 })
    expect(new Date(c.weeks[7].weekStart)).toEqual(new Date(2026, 11, 21))
    expect(new Date(c.weeks[0].weekStart)).toEqual(new Date(2026, 10, 2))
  })

  it('gives a Mon/Wed lifter on the default plan a streak', () => {
    const c = consistency(settings, [3, 2, 1, 0].flatMap(monWed), NOW)
    expect(c).toMatchObject({ goal: 2, thisWeek: 2, streak: 4, best: 4, average: 2 })
  })

  it('does not break the streak for the week still running', () => {
    const c = consistency(settings, [3, 2, 1].flatMap(monWed), NOW)
    expect(c).toMatchObject({ thisWeek: 0, streak: 3, best: 3 })
    const missed = consistency(settings, [6, 5, 4, 3, 1].flatMap(monWed), NOW)
    expect(missed).toMatchObject({ streak: 1, best: 4 })
    expect(missed.average).toBeCloseTo(10 / 6)
  })

  it('averages the complete weeks shown, at most 7', () => {
    const c = consistency(settings, [...Array(20).keys()].flatMap((i) => (i < 7 ? [monWed(i)[0]] : monWed(i))), NOW)
    expect(c.average).toBeCloseTo((6 * 1 + 2) / 7)
    expect(c.weeks.map((x) => x.workouts)).toEqual([2, 1, 1, 1, 1, 1, 1, 1])
  })

  it('counts a split once, on the day it was started, and repeats every time', () => {
    const fri = new Date(2026, 11, 18, 18)
    const split = [
      w(fri, { groupId: 'g', part: 1, weekday: 4 }),
      w(new Date(2026, 11, 21, 18), { groupId: 'g', part: 2, weekday: 4 }),
    ]
    const c = consistency(settings, split, NOW)
    expect(c.weeks.slice(-2).map((x) => x.workouts)).toEqual([1, 0])
    const twice = [w(new Date(2026, 11, 21, 18), { weekday: 0 }), w(new Date(2026, 11, 22, 18), { weekday: 0 })]
    expect(consistency(settings, twice, NOW)).toMatchObject({ thisWeek: 2, streak: 1 })
    expect(consistency(settings, [w(new Date(2026, 11, 20, 23, 30))], NOW).thisWeek).toBe(0)
    expect(consistency(settings, [{ ...w(NOW), completedAt: undefined }], NOW).thisWeek).toBe(0)
  })

  describe('the goal', () => {
    const plan = (...days: DayPlan['blocks'][]): Settings => ({
      ...settings,
      weeklyPlan: Array.from({ length: 7 }, (_, i) => ({ blocks: days[i] ?? [] })),
    })
    it('defaults to 2 with an A/B session in the plan, else to its training days', () => {
      expect(goalForWeek(settings, NOW)).toBe(2)
      expect(defaultWeeklyPlan().filter((d) => d.blocks.length)).toHaveLength(3)
      expect(goalForWeek(plan(['session-b']), NOW)).toBe(2)
      expect(goalForWeek(plan(['pair-1'], ['pair-2'], ['pair-3'], ['core']), NOW)).toBe(4)
      expect(goalForWeek(plan(), NOW)).toBe(1)
    })

    it('applies each entry from its week on, and the default before the first', () => {
      const s = { ...settings, weeklyGoals: [{ from: '2026-12-14', goal: 4 }, { from: '2026-11-30', goal: 3 }] }
      const on = (d: number, m = 11) => goalForWeek(s, new Date(2026, m, d))
      expect([on(23, 10), on(30, 10), on(7), on(14), on(21)]).toEqual([2, 3, 3, 4, 4])
      expect(consistency(s, [], NOW).weeks.map((x) => x.goal)).toEqual([2, 2, 2, 2, 3, 3, 4, 4])
    })

    it('reads an entry stored as a time, or dated mid-week, as its week', () => {
      const wed = { ...settings, weeklyGoals: [{ from: new Date(2026, 11, 16, 9).toISOString(), goal: 5 }] }
      expect(goalForWeek(wed, new Date(2026, 11, 14))).toBe(5)
      expect(goalForWeek(wed, new Date(2026, 11, 7))).toBe(2)
    })

    it('changing it leaves past weeks as they were', () => {
      const log = [3, 2, 1, 0].flatMap(monWed)
      const first = { ...settings, weeklyGoals: withWeeklyGoal(settings, 3, NOW) }
      expect(first.weeklyGoals).toEqual([{ from: '2026-12-21', goal: 3 }])
      expect(consistency(first, log, NOW)).toMatchObject({ goal: 3, thisWeek: 2, streak: 3, best: 3 })
      // Changed again the same week: one entry. The next week: another.
      const again = { ...first, weeklyGoals: withWeeklyGoal(first, 1, NOW) }
      expect(again.weeklyGoals).toEqual([{ from: '2026-12-21', goal: 1 }])
      const next = withWeeklyGoal(again, 4, new Date(2026, 11, 28, 0, 1))
      expect(next).toEqual([{ from: '2026-12-21', goal: 1 }, { from: '2026-12-28', goal: 4 }])
      expect(settings.weeklyGoals).toBeUndefined()
    })

    it('keeps to whole numbers from 1 to 7', () => {
      const set = (g: number) => withWeeklyGoal(settings, g, NOW)[0].goal
      expect([set(0), set(2.4), set(9)]).toEqual([1, 2, 7])
    })
  })

  it('a plan edit leaves past weeks on the goal they had', () => {
    const pairs = (days: number): Settings => ({
      ...settings,
      weeklyPlan: Array.from({ length: 7 }, (_, i): DayPlan => ({ blocks: i < days ? ['pair-1'] : [] })),
    })
    /** Settings after swapping one plan for another. */
    const edit = (from: Settings, to: Settings, now = NOW): Settings => {
      const next = { ...from, weeklyPlan: to.weeklyPlan }
      return { ...next, weeklyGoals: goalsAfterPlanEdit(from, next, now) }
    }
    const log = Array.from({ length: 11 }, (_, i) => monWed(i)).flat()
    const two = pairs(2)
    expect(consistency(two, log, NOW)).toMatchObject({ goal: 2, streak: 11 })
    const four = edit(two, pairs(4))
    expect(consistency(four, log, NOW)).toMatchObject({ goal: 4, streak: 10, best: 10 })
    // Changed back the same week: as if nothing happened.
    expect(consistency(edit(four, two), log, NOW)).toMatchObject({ goal: 2, streak: 11 })
    // Changed again in a later week: that week on, only.
    const later = edit(four, pairs(3), new Date(2026, 11, 30, 12))
    const on = (day: number) => goalForWeek(later, new Date(2026, 11, day, 12))
    expect([on(14), on(23), on(30)]).toEqual([2, 4, 3])

    // The same default: nothing to record.
    expect(edit(two, pairs(2)).weeklyGoals).toBeUndefined()
    // A goal set by hand stays in force; the weeks before it keep the default.
    const own = { ...two, weeklyGoals: [{ from: '2026-12-14', goal: 3 }] }
    const kept = edit(own, pairs(4))
    const keptOn = (day: number, m = 11) => goalForWeek(kept, new Date(2026, m, day, 12))
    expect([keptOn(1), keptOn(14), keptOn(23), keptOn(5, 12)]).toEqual([2, 3, 3, 3])
  })
})

// Clocks go forward and back in these; in UTC, where CI runs, they never do.
for (const zone of ['America/New_York', 'Pacific/Auckland']) {
  describe(`consistency across a year of ${zone}`, () => {
    const before = process.env.TZ
    beforeAll(() => {
      process.env.TZ = zone
    })
    afterAll(() => {
      if (before === undefined) delete process.env.TZ
      else process.env.TZ = before
    })

    it('keeps a streak across both clock changes', () => {
      const offsets = new Set([0, 6].map((m) => new Date(2026, m, 1).getTimezoneOffset()))
      expect(offsets.size).toBe(2)
      // Mon 00:05 and Sun 23:55, every week of the year.
      const year = Array.from({ length: 50 }, (_, i) => [
        sess(new Date(2026, 0, 5 + 7 * i, 0, 5), []),
        sess(new Date(2026, 0, 11 + 7 * i, 23, 55), []),
      ]).flat()
      const c = consistency(DEFAULT_SETTINGS, year, new Date(2026, 0, 11 + 7 * 49, 23, 59))
      expect(c).toMatchObject({ streak: 50, best: 50, average: 2, thisWeek: 2 })
      expect(new Set(c.weeks.map((x) => x.weekStart)).size).toBe(8)
    })
  })
}
