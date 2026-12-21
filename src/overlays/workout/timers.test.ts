import { describe, expect, it } from 'vitest'
import { alertInTime, restLeft } from './timers'

describe('the rest clock', () => {
  it('counts down to zero, then up', () => {
    expect(restLeft(10_000, 0)).toBe(10)
    expect(restLeft(10_000, 9_100)).toBe(1)
    expect(restLeft(10_000, 10_000) + 0).toBe(0)
    expect(restLeft(10_000, 10_900) + 0).toBe(0)
    expect(restLeft(10_000, 55_500)).toBe(-45)
  })

  it('sounds at the end, but not long after the fact', () => {
    expect(alertInTime(10_000, 10_020)).toBe(true)
    expect(alertInTime(10_000, 15_000)).toBe(true)
    expect(alertInTime(10_000, 15_001)).toBe(false)
  })
})
