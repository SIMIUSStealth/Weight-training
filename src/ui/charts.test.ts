import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LineChart, niceTicks, Sparkline, timeTicks } from './charts'

const DAY = 86_400_000
const T = new Date(2026, 5, 15, 12).getTime()

describe('niceTicks', () => {
  it('covers the range in a few clean steps', () => {
    expect(niceTicks(42, 58)).toEqual([40, 50, 60])
    expect(niceTicks(50, 50)).toEqual([49, 50, 51])
    expect(niceTicks(-12, 3)).toEqual([-15, -10, -5, 0, 5])
  })

  it('ends on anything', () => {
    for (const bad of [NaN, Infinity, -Infinity]) {
      expect(niceTicks(bad, 10)).toEqual([])
      expect(niceTicks(0, bad)).toEqual([])
    }
    expect(niceTicks(0, 10, 0)).toEqual([])
    expect(niceTicks(1e300, 1e300).length).toBeLessThan(20)
  })
})

describe('timeTicks', () => {
  it('labels both ends of a short span and months of a long one', () => {
    expect(timeTicks(T, T + 10 * DAY)).toHaveLength(2)
    const months = timeTicks(T, T + 120 * DAY)
    expect(months.map((m) => new Date(m.t).getDate())).toEqual([1, 1, 1, 1])
  })

  it('ends on anything', () => {
    expect(timeTicks(NaN, T)).toEqual([])
    expect(timeTicks(T, NaN)).toEqual([])
    expect(timeTicks(T, Infinity)).toEqual([])
    expect(timeTicks(T, 1e17)).toEqual([])
  })
})

describe('charts given bad points', () => {
  const good = [{ t: T, y: 40 }, { t: T + 7 * DAY, y: 45 }]
  const bad = [{ t: NaN, y: 41 }, ...good, { t: T + 8 * DAY, y: NaN }, { t: T, y: Infinity }]
  const line = (points: typeof good) => renderToStaticMarkup(createElement(LineChart, { points, label: 'x' }))
  const spark = (points: typeof good) => renderToStaticMarkup(createElement(Sparkline, { points }))

  it('draw the good ones, and say so when there are none', () => {
    expect(line(bad)).toBe(line(good))
    expect(spark(bad)).toBe(spark(good))
    expect(line([{ t: NaN, y: NaN }])).toContain('No data yet')
    expect(spark([{ t: NaN, y: 1 }])).toBe('')
  })
})
