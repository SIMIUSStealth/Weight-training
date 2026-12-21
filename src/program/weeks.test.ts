import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  addWeeks,
  calendarDays,
  firstWeek,
  localDateKey,
  startOfWeek,
  workoutDates,
  workoutsByWeek,
} from './weeks'
import type { SessionLog } from '../storage/types'

// The app has no Node types; the tests run in Node.
declare const process: { env: Record<string, string | undefined> }

const sess = (id: string, start: Date, extra: Partial<SessionLog> = {}): SessionLog => ({
  id,
  startedAt: start.toISOString(),
  completedAt: new Date(start.getTime() + 3_600_000).toISOString(),
  exercises: [],
  ...extra,
})

describe('workoutDates', () => {
  it('dates a split by its first part and leaves out what is unfinished', () => {
    const fri = new Date(2026, 11, 18, 18)
    const mon = new Date(2026, 11, 21, 18)
    const dates = workoutDates([
      sess('b', mon, { groupId: 'g', part: 2 }),
      sess('a', fri, { groupId: 'g', part: 1 }),
      sess('open', mon, { completedAt: undefined }),
    ])
    expect([...dates]).toEqual([['g', fri]])
  })
})

// Clocks go forward and back at different dates — and at midnight, in Chile.
for (const zone of ['UTC', 'America/New_York', 'Pacific/Auckland', 'America/Santiago']) {
  describe(`weeks across a year of ${zone}`, () => {
    const before = process.env.TZ
    beforeAll(() => {
      process.env.TZ = zone
    })
    afterAll(() => {
      if (before === undefined) delete process.env.TZ
      else process.env.TZ = before
    })

    it('really runs in that zone, clock changes included', () => {
      expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(zone)
      const offsets = new Set([0, 6].map((m) => new Date(2026, m, 1).getTimezoneOffset()))
      expect(offsets.size).toBe(zone === 'UTC' ? 1 : 2)
    })

    it('puts every hour of a week, Monday to Sunday, in that week', () => {
      let monday = startOfWeek(new Date(2026, 0, 7, 12))
      for (let w = 0; w < 53; w++) {
        expect(monday.getDay()).toBe(1)
        const next = addWeeks(monday, 1)
        expect(calendarDays(monday, next)).toBe(7)
        for (let d = 0; d < 7; d++) {
          for (const [h, m] of [[0, 1], [3, 30], [12, 0], [23, 59]]) {
            const t = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + d, h, m)
            expect(startOfWeek(t).getTime()).toBe(monday.getTime())
          }
        }
        expect(startOfWeek(next).getTime()).toBe(next.getTime())
        monday = next
      }
    })

    it('starts the log in the week of the first workout, however late on Sunday', () => {
      expect(firstWeek([])).toBeNull()
      for (let w = 0; w < 52; w++) {
        const monday = new Date(2026, 0, 5 + 7 * w)
        const late = sess('late', new Date(2026, 0, 11 + 7 * w, 23, 55)) // ends on Monday
        const next = sess('next', new Date(2026, 0, 14 + 7 * w, 18))
        expect(firstWeek([next, late])!.getTime()).toBe(monday.getTime())
      }
    })

    it('counts a first-thing-Monday and a last-thing-Sunday workout every week', () => {
      const sessions: SessionLog[] = []
      for (let w = 0; w < 52; w++) {
        sessions.push(sess(`m${w}`, new Date(2026, 0, 5 + 7 * w, 0, 5)))
        sessions.push(sess(`s${w}`, new Date(2026, 0, 11 + 7 * w, 23, 55))) // ends on Monday
      }
      const weeks = workoutsByWeek(sessions)
      expect(weeks.size).toBe(52)
      expect(new Set(weeks.values())).toEqual(new Set([2]))
      expect(weeks.get(localDateKey(new Date(2026, 0, 5)))).toBe(2)
    })
  })
}
