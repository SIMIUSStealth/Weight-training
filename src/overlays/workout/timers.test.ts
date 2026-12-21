import { describe, expect, it } from 'vitest'
import {
  alertInTime,
  cappedRestEnd,
  isStrayTap,
  plannedRest,
  planRest,
  restLeft,
} from './timers'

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

describe('cappedRestEnd', () => {
  it('never leaves more than the planned rest, whatever the clock does', () => {
    const now = 1_000_000_000
    expect(cappedRestEnd(now + 45_000, 90, now)).toBe(now + 45_000)
    expect(cappedRestEnd(now - 5_000, 90, now)).toBe(now - 5_000) // over: counts on
    // Two hours lost: 90 s, not 121 minutes.
    expect(cappedRestEnd(now + 45_000, 90, now - 7_200_000)).toBe(now - 7_200_000 + 90_000)
  })

  it('knows the length of the rest it was told about, else the fallback', () => {
    planRest(5000, 105)
    expect(plannedRest(5000, 90)).toBe(105)
    expect(plannedRest(6000, 90)).toBe(90)
  })
})

describe('isStrayTap', () => {
  it('is a tap within 350 ms of the screen changing', () => {
    expect(isStrayTap(1000, 1200)).toBe(true)
    expect(isStrayTap(1000, 1350)).toBe(false)
    expect(isStrayTap(-Infinity, 0)).toBe(false)
  })
})
