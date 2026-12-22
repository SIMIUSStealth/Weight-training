import { describe, expect, it } from 'vitest'
import { getExercise } from './exercises'
import {
  LOAD_STEP_OPTIONS,
  incrementsFor,
  isTopRung,
  ladderFor,
  nextRung,
  prevRung,
  resolveIncrements,
  warmupSets,
  withLoadStep,
  type StepSettings,
} from './ladder'
import { applyProgression, computeRecommendation, defaultProgress } from './progression'
import type { ExerciseLog } from '../storage/types'

const row = getExercise('cable-row')
const press = getExercise('leg-press')
const ladder = (def: typeof row, settings: StepSettings) =>
  ladderFor(def.equipment, incrementsFor(def, settings))
const own = (step: unknown, more: StepSettings = {}): StepSettings => ({
  ...more,
  loadSteps: { 'cable-row': step as never },
})

describe('a machine’s own weight step', () => {
  it('is the gym’s steps when nothing is set', () => {
    for (const increments of [undefined, { machine: 2.5 }, { machine: 5, barbell: 5 }]) {
      expect(incrementsFor(row, { increments })).toEqual(resolveIncrements(increments))
      expect(incrementsFor(row, { increments, loadSteps: {} })).toEqual(resolveIncrements(increments))
    }
    expect(ladder(row, {})).toEqual(ladderFor('cable'))
  })

  it('replaces the gym’s step for that exercise only', () => {
    const settings = own({ kg: 7 }, { increments: { machine: 2.5 } })
    expect(ladder(row, settings).slice(0, 4)).toEqual([7, 14, 21, 28])
    expect(ladder(press, settings).slice(0, 2)).toEqual([2.5, 5])
  })

  it('offers steps that make clean ladders', () => {
    for (const kg of LOAD_STEP_OPTIONS) {
      const l = ladder(row, own({ kg }))
      expect(l[0]).toBe(kg)
      expect(l[9]).toBe(kg * 10)
    }
  })

  it('can start at a weight other than one step', () => {
    const l = ladder(row, own({ kg: 5, from: 7 }))
    expect(l.slice(0, 4)).toEqual([7, 12, 17, 22])
    expect(isTopRung(397, l)).toBe(true)
  })

  it('falls back to the gym default on anything invalid', () => {
    const gym = ladder(row, { increments: { machine: 2.5 } })
    for (const bad of [null, 7, 'x', {}, { kg: 0 }, { kg: -5 }, { kg: 3 }, { kg: NaN }, { kg: '5' }]) {
      expect(ladder(row, own(bad, { increments: { machine: 2.5 } }))).toEqual(gym)
    }
    expect(ladder(row, { loadSteps: null as never })).toEqual(ladder(row, {}))
    // A bad start loses only the start.
    for (const from of [0, -5, NaN, 500, '7', null]) {
      expect(ladder(row, own({ kg: 10, from })).slice(0, 2)).toEqual([10, 20])
    }
  })

  it('is for machines and cables only', () => {
    for (const id of ['bench-press', 'db-bench-press', 'pull-up', 'push-up']) {
      const def = getExercise(id)
      const loadSteps = { [id]: { kg: 7, from: 3 } }
      expect(ladder(def, { loadSteps })).toEqual(ladder(def, {}))
    }
  })

  it('keeps an off-ladder load until it changes, then snaps to a real weight', () => {
    const increments = incrementsFor(row, own({ kg: 7 }))
    const l = ladderFor(row.equipment, increments)
    expect(nextRung(40, l)).toBe(42)
    expect(prevRung(40, l)).toBe(35)

    const progress = { ...defaultProgress(row), currentWeightKg: 40 }
    expect(computeRecommendation(row, progress, [], increments).weightKg).toBe(40)
    const log = (...reps: number[]): ExerciseLog => ({
      exerciseId: row.id,
      weightKg: 40,
      sets: reps.map((r) => ({ reps: r, done: true })),
    })
    const short = applyProgression(row, progress, log(8, 7, 6), increments)
    expect(short.progress.currentWeightKg).toBe(40)
    const top = applyProgression(row, progress, log(8, 8, 8), increments)
    expect(top).toMatchObject({ leveledUp: true, newWeightKg: 42 })
  })

  it('stops at its own top rung', () => {
    const increments = incrementsFor(row, own({ kg: 7 }))
    const progress = { ...defaultProgress(row), currentWeightKg: 399 }
    expect(computeRecommendation(row, progress, [], increments).atTopRung).toBe(true)
    expect(computeRecommendation(row, progress, []).atTopRung).toBe(false)
  })

  it('warms up on weights the machine has', () => {
    // Half, 70 % and 85 % of 47 kg: 23,5 / 32,9 / 39,95.
    expect(warmupSets('cable', 47, incrementsFor(row, own({ kg: 5, from: 7 })))).toEqual([
      { weightKg: 22, reps: 8 },
      { weightKg: 32, reps: 5 },
      { weightKg: 37, reps: 2 },
    ])
  })

  it('sets and clears one exercise’s step without touching the others', () => {
    const settings: StepSettings = { loadSteps: { 'leg-press': { kg: 10 } } }
    const loadSteps = withLoadStep(settings, 'cable-row', { kg: 7 })
    expect(loadSteps).toEqual({ 'leg-press': { kg: 10 }, 'cable-row': { kg: 7 } })
    expect(withLoadStep({ loadSteps }, 'cable-row', undefined)).toEqual(settings.loadSteps)
    expect(settings.loadSteps).toEqual({ 'leg-press': { kg: 10 } })
  })
})

describe('lighter', () => {
  it('never goes up: below the stack’s lightest weight it stays put', () => {
    expect(prevRung(5, [7, 12, 17])).toBe(5)
    expect(prevRung(6, [5, 10])).toBe(5)
  })
})
