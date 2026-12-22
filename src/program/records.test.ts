import { describe, it, expect } from 'vitest'
import { bestSet, collectBests, detectPRs, epley1RM, recordCount, restampPRs, sameLifts } from './records'
import type { SessionLog, SetLog } from '../storage/types'

const reps = (...rs: number[]): SetLog[] => rs.map((r) => ({ reps: r, done: true }))
const secs = (...ss: number[]): SetLog[] => ss.map((s) => ({ seconds: s, done: true }))

function sess(
  id: string,
  when: string,
  exerciseId: string,
  weightKg: number,
  sets: SetLog[],
): SessionLog {
  return {
    id,
    startedAt: when,
    completedAt: when,
    exercises: [{ exerciseId, weightKg, sets }],
  }
}

describe('epley1RM', () => {
  it('estimates weight × (1 + reps/30)', () => {
    expect(epley1RM(10, 10)).toBeCloseTo(13.33, 2)
    expect(epley1RM(0, 10)).toBe(0)
    expect(epley1RM(10, 0)).toBe(0)
  })

  it('takes a single at its own weight', () => {
    expect(epley1RM(100, 1)).toBe(100)
    expect(epley1RM(100, 2)).toBeGreaterThan(100)
  })
})

describe('collectBests', () => {
  it('tracks best reps per weight, best est. 1RM, and longest hold', () => {
    const history = [
      sess('a', '2026-01-01T10:00:00Z', 'floor-press', 8, reps(10, 9, 8)),
      sess('b', '2026-01-03T10:00:00Z', 'floor-press', 9, reps(8, 8, 7)),
      sess('c', '2026-01-05T10:00:00Z', 'plank', 0, secs(30, 40, 35)),
    ]
    const fp = collectBests('floor-press', history)
    expect(fp.repsAtWeight.get('8.00')).toBe(10)
    expect(fp.repsAtWeight.get('9.00')).toBe(8)
    expect(fp.best1RM).toBeCloseTo(epley1RM(9, 8), 5) // 11.4 beats 10.67 @8kg
    expect(fp.best1RMWeightKg).toBe(9)
    expect(collectBests('plank', history).longestHold).toBe(40)
  })
})

describe('detectPRs', () => {
  const prior = [sess('p1', '2026-01-01T10:00:00Z', 'floor-press', 8, reps(10, 9, 9))]

  it('sets no PRs on a first-ever session (baseline, not trophies)', () => {
    const first = sess('n', '2026-01-03T10:00:00Z', 'biceps-curl', 8, reps(12, 11, 10))
    expect(detectPRs(first, prior)).toEqual([]) // no biceps history at all
  })

  it('gives one record, not two, for one better set', () => {
    // 11 @ 8 kg is the most reps there AND the best estimate: the estimate says it.
    const next = sess('n', '2026-01-03T10:00:00Z', 'floor-press', 8, reps(11, 9, 9))
    expect(detectPRs(next, prior)).toEqual([
      { exerciseId: 'floor-press', kind: 'onerm', weightKg: 8, reps: 11, value: epley1RM(8, 11) },
    ])
  })

  it('gives a rep record when the estimate stands', () => {
    const history = [
      sess('a', '2026-01-01T10:00:00Z', 'bench-press', 60, reps(8)),
      sess('b', '2026-01-03T10:00:00Z', 'bench-press', 80, reps(5)),
    ]
    const next = sess('n', '2026-01-05T10:00:00Z', 'bench-press', 60, reps(9, 9))
    expect(detectPRs(next, history)).toEqual([
      { exerciseId: 'bench-press', kind: 'reps', weightKg: 60, value: 9 },
    ])
  })

  it('gives no rep record for what a heavier set already did', () => {
    const history = [
      sess('a', '2026-01-01T10:00:00Z', 'bench-press', 60, reps(8)),
      sess('b', '2026-01-03T10:00:00Z', 'bench-press', 80, reps(10)),
    ]
    const at = (n: number, top = 8) =>
      detectPRs(
        sess('n', '2026-01-05T10:00:00Z', 'bench-press', 80, [
          { reps: top, done: true },
          { reps: n, done: true, weightKg: 60 },
        ]),
        history,
      )
    expect(at(9)).toEqual([])
    expect(at(10)).toEqual([])
    expect(at(11)).toEqual([{ exerciseId: 'bench-press', kind: 'reps', weightKg: 60, value: 11 }])
  })

  it('gives no rep record for the first time at a load', () => {
    const history = [sess('a', '2026-01-01T10:00:00Z', 'bench-press', 60, reps(10))]
    expect(detectPRs(sess('n', '2026-01-03T10:00:00Z', 'bench-press', 50, reps(12)), history)).toEqual([])
  })

  it('gives one record per lift even when it is logged twice', () => {
    const history = [sess('a', '2026-01-01T10:00:00Z', 'bench-press', 60, reps(8))]
    const next: SessionLog = {
      ...sess('n', '2026-01-03T10:00:00Z', 'bench-press', 60, reps(9)),
      exercises: [
        { exerciseId: 'bench-press', weightKg: 60, sets: reps(9) },
        { exerciseId: 'bench-press', weightKg: 70, sets: reps(8) },
      ],
    }
    expect(detectPRs(next, history)).toMatchObject([{ kind: 'onerm', weightKg: 70 }])
  })

  it('detects a 1RM PR after moving up a rung, without a bogus rep PR', () => {
    const next = sess('n', '2026-01-03T10:00:00Z', 'floor-press', 9, reps(9, 8, 8))
    const prs = detectPRs(next, prior)
    expect(prs.filter((p) => p.kind === 'reps')).toEqual([]) // no prior sets @9kg
    const onerm = prs.find((p) => p.kind === 'onerm')
    expect(onerm?.value).toBeCloseTo(epley1RM(9, 9), 5)
  })

  it('no PR when performance merely matches the best', () => {
    const next = sess('n', '2026-01-03T10:00:00Z', 'floor-press', 8, reps(10, 9, 9))
    expect(detectPRs(next, prior)).toEqual([])
  })

  it('detects a hold PR against prior plank history', () => {
    const planks = [sess('p', '2026-01-01T10:00:00Z', 'plank', 0, secs(30, 30, 30))]
    const next = sess('n', '2026-01-03T10:00:00Z', 'plank', 0, secs(30, 45, 30))
    expect(detectPRs(next, planks)).toEqual([
      { exerciseId: 'plank', kind: 'hold', value: 45 },
    ])
  })

  it('a split Part B is measured against Part A too', () => {
    const partA = sess('a', '2026-01-03T10:00:00Z', 'floor-press', 8, reps(11, 10, 10))
    const partB = sess('b', '2026-01-03T20:00:00Z', 'floor-press', 8, reps(12, 10, 10))
    expect(detectPRs(partB, [...prior, partA]).find((p) => p.kind === 'onerm')?.reps).toBe(12)
    // and Part B merely matching Part A is not a PR
    const partB2 = sess('b2', '2026-01-03T20:00:00Z', 'floor-press', 8, reps(11, 10, 10))
    expect(detectPRs(partB2, [...prior, partA])).toEqual([])
  })
})

describe('estimates only from sets of up to 12 reps', () => {
  const at = (id: string, day: number, kg: number, ...rs: number[]) =>
    sess(id, `2026-01-0${day}T10:00:00Z`, 'bench-press', kg, reps(...rs))

  it('a long set is neither the best estimate nor a new one', () => {
    const history = [at('a', 1, 60, 8), at('b', 2, 50, 20)]
    expect(collectBests('bench-press', history)).toMatchObject({
      best1RM: epley1RM(60, 8),
      best1RMReps: 8,
      topSet: { weightKg: 60, reps: 8 },
    })
    expect(detectPRs(at('c', 3, 55, 20), history)).toEqual([])
    // 60 × 9 is the best estimate, though 50 × 20 would come out higher.
    expect(detectPRs(at('c', 3, 60, 9), history)).toMatchObject([{ kind: 'onerm', reps: 9 }])
    expect(detectPRs(at('c', 3, 50, 12), [at('a', 1, 50, 11)])).toMatchObject([{ kind: 'onerm' }])
  })

  it('but it can be the most reps at a load', () => {
    expect(detectPRs(at('b', 2, 50, 20), [at('a', 1, 50, 15)])).toEqual([
      { exerciseId: 'bench-press', kind: 'reps', weightKg: 50, value: 20 },
    ])
  })
})

describe('bodyweight-relative lifts', () => {
  const history = [
    sess('a', '2026-01-01T10:00:00Z', 'pull-up', -10, reps(8, 7, 6)),
    sess('b', '2026-01-03T10:00:00Z', 'pull-up', 2.5, reps(5, 5, 4)),
  ]

  it('keeps no est. 1RM but tracks the heaviest set', () => {
    const b = collectBests('pull-up', history)
    expect(b.best1RM).toBe(0)
    expect(b.topSet).toEqual({ weightKg: 2.5, reps: 5 })
    expect(b.repsAtWeight.get((-10).toFixed(2))).toBe(8)
  })

  it('awards rep PRs at a load, never a 1RM PR', () => {
    const next = sess('c', '2026-01-05T10:00:00Z', 'pull-up', 2.5, reps(7, 6, 5))
    const prs = detectPRs(next, history)
    expect(prs.map((p) => p.kind)).toEqual(['reps'])
    expect(prs[0].value).toBe(7)
  })

  it('awards less assistance, or more on the belt', () => {
    const assisted = [history[0]] // −10 kg × 8
    const less = sess('c', '2026-01-05T10:00:00Z', 'pull-up', -8, reps(6, 5, 5))
    expect(detectPRs(less, assisted)).toEqual([
      { exerciseId: 'pull-up', kind: 'reps', weightKg: -8, value: 6 },
    ])
    const belt = sess('c', '2026-01-05T10:00:00Z', 'pull-up', 5, reps(3))
    expect(detectPRs(belt, history)).toMatchObject([{ weightKg: 5, value: 3 }])
    // More help than before, at a load never used: nothing.
    const more = sess('c', '2026-01-05T10:00:00Z', 'pull-up', -14, reps(12))
    expect(detectPRs(more, history)).toEqual([])
    // And a first session is a baseline here too.
    expect(detectPRs(less, [])).toEqual([])
  })
})

describe('records with per-set loads', () => {
  const base = sess('s1', '2026-01-01T10:00:00Z', 'bench-press', 40, reps(8, 8, 8))

  it('judges each set at the load it was done at', () => {
    // A heavier top set: no rep PR at 40 (8 again), but a new best 1RM from 50 × 5.
    const top = sess('s2', '2026-01-03T10:00:00Z', 'bench-press', 40, [
      { reps: 5, done: true, weightKg: 50 },
      { reps: 8, done: true },
      { reps: 8, done: true },
    ])
    expect(detectPRs(top, [base])).toEqual([
      { exerciseId: 'bench-press', kind: 'onerm', weightKg: 50, reps: 5, value: epley1RM(50, 5) },
    ])
    const bests = collectBests('bench-press', [base, top])
    expect(bests.repsAtWeight.get('50.00')).toBe(5)
    expect(bests.topSet).toEqual({ weightKg: 50, reps: 5 })
  })

  it('the estimate outranks a rep record at a back-off load', () => {
    const backoff = sess('s2', '2026-01-03T10:00:00Z', 'bench-press', 45, [
      { reps: 6, done: true },
      { reps: 10, done: true, weightKg: 40 },
    ])
    expect(detectPRs(backoff, [base])).toEqual([
      // Both 45 × 6 and 40 × 10 are bests; the better estimate of the two is kept.
      { exerciseId: 'bench-press', kind: 'onerm', weightKg: 45, reps: 6, value: epley1RM(45, 6) },
    ])
  })
})

describe('recordCount', () => {
  it('counts sessions stamped under the old rules once per lift', () => {
    const s = sess('a', '2026-01-01T10:00:00Z', 'bench-press', 40, reps(8))
    expect(recordCount(s)).toBe(0)
    s.prs = [
      { exerciseId: 'bench-press', kind: 'reps', weightKg: 40, value: 8 },
      { exerciseId: 'bench-press', kind: 'onerm', weightKg: 40, reps: 8, value: 50 },
      { exerciseId: 'dip', kind: 'reps', weightKg: 0, value: 8 },
    ]
    expect(recordCount(s)).toBe(2)
  })
})

describe('restampPRs', () => {
  it('re-derives stamps after history changes, returning only what changed', () => {
    const a = sess('a', '2026-01-01T10:00:00Z', 'bench-press', 40, reps(8, 8, 8))
    const b = {
      ...sess('b', '2026-01-03T10:00:00Z', 'bench-press', 40, reps(10, 9, 8)),
      prs: detectPRs(sess('b', '2026-01-03T10:00:00Z', 'bench-press', 40, reps(10, 9, 8)), [a]),
    }
    expect(b.prs).toHaveLength(1)
    expect(restampPRs([a, b])).toEqual([]) // already right
    // The first session is corrected to 11 reps: the second no longer beat it.
    const fixed = sess('a', '2026-01-01T10:00:00Z', 'bench-press', 40, reps(11, 8, 8))
    const changed = restampPRs([b, fixed])
    expect(changed.map((s) => s.id)).toEqual(['b'])
    expect(changed[0].prs).toBeUndefined()
  })

  it('one walk gives what judging each session against all before it gives', () => {
    let seed = 7
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    const lifts = ['bench-press', 'pull-up', 'plank', 'db-shrug', 'ab-wheel-rollout']
    for (let run = 0; run < 40; run++) {
      const log: SessionLog[] = Array.from({ length: 30 }, (_, i) => ({
        id: `s${i}`,
        startedAt: '2026-01-01T10:00:00Z',
        // Out of order, with ties, and some never finished.
        ...(rnd(12) ? { completedAt: `2026-01-${10 + rnd(20)}T10:00:00Z` } : {}),
        exercises: Array.from({ length: 1 + rnd(4) }, () => ({
          exerciseId: lifts[rnd(lifts.length)],
          weightKg: (rnd(9) - 3) * 2.5,
          sets: Array.from({ length: rnd(5) }, () => ({
            done: rnd(6) > 0,
            ...(rnd(9) ? { reps: rnd(18), seconds: rnd(60) } : {}),
            ...(rnd(3) ? {} : { weightKg: (rnd(9) - 3) * 2.5 }),
          })),
        })),
      }))
      const inOrder = log
        .filter((s) => s.completedAt)
        .sort((a, b) => (a.completedAt! < b.completedAt! ? -1 : 1))
      const expected = inOrder.flatMap((s, i) => {
        const prs = detectPRs(s, inOrder.slice(0, i))
        return prs.length ? [{ ...s, prs }] : []
      })
      expect(restampPRs(log)).toEqual(expected)
    }
  })

  it('leaves the stamps of an exercise it doesn’t know alone', () => {
    const prs = [{ exerciseId: 'from-the-future', kind: 'hold' as const, value: 90 }]
    const s = { ...sess('a', '2026-01-01T10:00:00Z', 'from-the-future', 0, secs(90)), prs }
    expect(restampPRs([s])).toEqual([])
  })
})

describe('sameLifts', () => {
  const s = sess('a', '2026-01-01T10:00:00Z', 'bench-press', 40, reps(8, 8))
  const withSet = (set: SetLog) => ({ ...s, exercises: [{ ...s.exercises[0], sets: [set] }] })

  it('sees past notes and effort, and nothing else', () => {
    expect(sameLifts(s, { ...s, notes: 'Good', exercises: [{ ...s.exercises[0], note: 'x' }] })).toBe(true)
    expect(sameLifts(withSet({ reps: 8, done: true }), withSet({ reps: 8, done: true, rir: 2 }))).toBe(true)
    expect(sameLifts(s, { ...s, completedAt: '2026-01-02T10:00:00Z' })).toBe(false)
    expect(sameLifts(withSet({ reps: 8, done: true }), withSet({ reps: 9, done: true }))).toBe(false)
    expect(sameLifts(withSet({ reps: 8, done: true }), withSet({ reps: 8, done: true, weightKg: 45 }))).toBe(false)
  })
})

describe('bestSet', () => {
  const best = (...sets: [reps: number, kg: number][]) =>
    bestSet(
      collectBests('bench-press', [
        {
          id: 'a',
          startedAt: '2026-01-01T10:00:00Z',
          completedAt: '2026-01-01T11:00:00Z',
          exercises: [
            {
              exerciseId: 'bench-press',
              weightKg: 16,
              sets: sets.map(([reps, weightKg]) => ({ reps, weightKg, done: true })),
            },
          ],
        },
      ]),
    )

  it('a longer set at the same weight or more is the best, without an estimate', () => {
    expect(best([12, 16], [14, 16])).toEqual({ kg: 16, reps: 14 })
    expect(best([12, 16], [13, 18])).toEqual({ kg: 18, reps: 13 })
  })

  it('a long set at less weight doesn’t replace the one with the best estimate', () => {
    expect(best([8, 50], [20, 40])).toMatchObject({ kg: 50, reps: 8 })
    expect(best([8, 50]) && best([8, 50])!.est).toBeGreaterThan(60)
  })
})
