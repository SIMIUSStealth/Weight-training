import { describe, expect, it } from 'vitest'
import { isUntouched, isUntouchedLeftover, placeFor, shouldReopen, whatsLeft } from './session'
import type { SessionLog, SetLog } from '../storage/types'

const NOW = Date.parse('2026-12-21T18:00:00Z')
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString()

/** A Session A cut down to a press, abs and the optional curls. */
function workout(press: SetLog[], abs: SetLog[], curls: SetLog[], part = 1): SessionLog {
  return {
    id: 'now',
    startedAt: ago(60),
    part,
    exercises: [
      { exerciseId: 'db-bench-press', slot: 'a-press', weightKg: 18, sets: press },
      { exerciseId: 'machine-ab-crunch', slot: 'a-abs', weightKg: 50, sets: abs },
      { exerciseId: 'biceps-curl', slot: 'a-biceps', weightKg: 10, sets: curls },
    ],
  }
}
const did = (min: number): SetLog => ({ done: true, reps: 8, at: ago(min) })
const todo: SetLog = { done: false }

describe('shouldReopen', () => {
  it('only mid-workout: a set in the last 45 minutes, and sets to go', () => {
    expect(shouldReopen(workout([did(44)], [todo], [todo]), NOW)).toBe(true)
    expect(shouldReopen(workout([did(46)], [todo], [todo]), NOW)).toBe(false)
    expect(shouldReopen(workout([did(1)], [did(1)], [did(1)]), NOW)).toBe(false)
    expect(shouldReopen(workout([todo], [todo], [todo]), NOW)).toBe(false)
    expect(shouldReopen(null, NOW)).toBe(false)
  })
})

describe('placeFor', () => {
  it('is only good for its own workout', () => {
    const place = { sessionId: 'now', exerciseId: 'db-bench-press', restEndsAt: null }
    const active = workout([todo], [todo], [todo])
    expect(placeFor(place, active)).toBe(place)
    expect(placeFor({ ...place, sessionId: 'old' }, active)).toBeNull()
    expect(placeFor(place, null)).toBeNull()
  })
})

describe('isUntouchedLeftover', () => {
  it('is a later part with no set done', () => {
    expect(isUntouchedLeftover(workout([todo], [todo], [todo], 2))).toBe(true)
    expect(isUntouchedLeftover(workout([did(1)], [todo], [todo], 2))).toBe(false)
    expect(isUntouchedLeftover(workout([todo], [todo], [todo], 1))).toBe(false)
    expect(isUntouchedLeftover(null)).toBe(false)
  })
})

describe('isUntouched', () => {
  const planned = ['db-bench-press', 'machine-ab-crunch', 'biceps-curl']
  const fresh = workout([todo, todo], [todo], [todo])
  const withPress = (patch: object) => ({
    ...fresh,
    exercises: fresh.exercises.map((e, i) => (i === 0 ? { ...e, ...patch } : e)),
  })

  it('is a workout just as the plan made it', () => {
    expect(isUntouched(fresh, planned)).toBe(true)
    expect(isUntouched(withPress({ note: '  ' }), planned)).toBe(true)
  })

  it('is not one with a set, reps, a note, another exercise, or a part 1 behind it', () => {
    expect(isUntouched(workout([did(1)], [todo], [todo]), planned)).toBe(false)
    expect(isUntouched(withPress({ sets: [{ done: false, reps: 9 }] }), planned)).toBe(false)
    expect(isUntouched(withPress({ note: 'sore elbow' }), planned)).toBe(false)
    expect(isUntouched(withPress({ exerciseId: 'bench-press' }), planned)).toBe(false)
    expect(isUntouched(workout([todo], [todo], [todo], 2), planned)).toBe(false)
  })
})

describe('whatsLeft', () => {
  it('counts what is unlogged and spots when only optional work is left', () => {
    expect(whatsLeft(workout([did(9), did(8)], [did(5)], [todo, todo]))).toEqual({
      performed: 2,
      untouched: 1,
      setsLeft: 2,
      startedSetsLeft: 0,
      onlyOptional: true,
    })
    // One optional set done: what is left is still optional.
    expect(whatsLeft(workout([did(9)], [did(5)], [did(2), todo])).onlyOptional).toBe(true)
    expect(whatsLeft(workout([did(9)], [todo], [todo])).onlyOptional).toBe(false)
    expect(whatsLeft(workout([did(9), todo], [did(5)], [did(2)]))).toMatchObject({
      untouched: 0,
      setsLeft: 1,
      onlyOptional: false,
    })
    expect(whatsLeft(workout([did(9)], [did(5)], [did(2)])).onlyOptional).toBe(false)
  })

  it('a workout of optional exercises alone is not "only optional work left"', () => {
    const curls = workout([], [], [did(2), todo]).exercises.slice(2)
    expect(whatsLeft({ ...workout([], [], []), exercises: curls }).onlyOptional).toBe(false)
  })

  it('a required exercise started but not finished is not optional work', () => {
    expect(whatsLeft(workout([did(9), todo, todo], [did(5), todo], [todo, todo]))).toEqual({
      performed: 2,
      untouched: 1,
      setsLeft: 5,
      startedSetsLeft: 3,
      onlyOptional: false,
    })
  })
})
