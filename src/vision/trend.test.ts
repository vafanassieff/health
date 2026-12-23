import { Array as Arr } from 'effect'
import { describe, expect, test } from 'vitest'

import { addDays } from '../days.ts'

import { MAX_AHEAD_WEEKS, project, theilSen, weeklyMedians } from './trend.ts'
import type { Reading } from './trend.ts'

const TODAY = '2026-12-05'

// One reading a day for `days` days ending today, from value(days back)
const daily = (days: number, value: (back: number) => number): Array<Reading> =>
  Array.from({ length: days }, (_, back) => ({ day: addDays(TODAY, -back), value: value(back) }))

describe('weekly medians', () => {
  test('takes each week ending today, oldest first, and skips the empty ones', () => {
    const readings = [
      { day: TODAY, value: 3 },
      { day: addDays(TODAY, -6), value: 1 },
      { day: addDays(TODAY, -3), value: 2 },
      { day: addDays(TODAY, -7), value: 9 },
      { day: addDays(TODAY, -21), value: 5 },
    ]
    expect(weeklyMedians(readings, TODAY, 4)).toStrictEqual([
      { day: addDays(TODAY, -21), value: 5, x: -(3 + 3 / 7) },
      { day: addDays(TODAY, -7), value: 9, x: -(1 + 3 / 7) },
      { day: TODAY, value: 2, x: -3 / 7 },
    ])
  })

  test('leaves out what is older than the weeks read', () => {
    expect(weeklyMedians([{ day: addDays(TODAY, -28), value: 1 }], TODAY, 4)).toStrictEqual([])
  })
})

describe('Theil–Sen', () => {
  test('finds the slope of a straight line, with no interval around it', () => {
    const fit = theilSen(Arr.map([0, 1, 2, 3, 4, 5], (x) => ({ x, value: 10 - 0.5 * x })))
    expect(fit).toStrictEqual({ slope: -0.5, low: -0.5, high: -0.5 })
  })

  test('is not tilted by one odd point, and its interval holds the slope', () => {
    const points = Arr.map([0, 1, 2, 3, 4, 5, 6, 7], (x) => ({ x, value: x === 6 ? 40 : 2 * x }))
    const fit = theilSen(points)
    expect(fit?.slope).toBe(2)
    expect(fit?.low).toBeLessThanOrEqual(2)
    expect(fit?.high).toBeGreaterThanOrEqual(2)
  })

  test('needs two points', () => {
    expect(theilSen([{ x: 0, value: 1 }])).toBeNull()
  })
})

describe('projection', () => {
  test('says too few under six weeks of readings', () => {
    expect(
      project(
        daily(35, () => 70),
        TODAY,
        '2027-04-04'
      )
    ).toStrictEqual({ kind: 'too-few', weeks: 5 })
  })

  test('carries a steady trend to the target, a point a week, the target last', () => {
    // 0.1 a day down: 0.7 a week
    const projection = project(
      daily(84, (back) => 70 + 0.1 * back),
      TODAY,
      addDays(TODAY, 17)
    )
    if (projection.kind !== 'trend') {
      throw new Error('no trend')
    }
    expect(projection.weeks).toHaveLength(12)
    expect(projection.slope).toBeCloseTo(-0.7, 6)
    expect(Arr.map(projection.ahead, (p) => p.day)).toStrictEqual([
      addDays(TODAY, 7),
      addDays(TODAY, 14),
      addDays(TODAY, 17),
    ])
    expect(projection.ahead.at(-1)?.value).toBeCloseTo(70 - 1.7, 6)
  })

  test('starts from the last week, not from the weeks’ middle, after a step', () => {
    // Nine weeks at 16 600, then three at 15 600 (a race resets Garmin's prediction)
    const projection = project(
      daily(84, (back) => (back < 21 ? 15_600 : 16_600)),
      TODAY,
      addDays(TODAY, 7)
    )
    if (projection.kind !== 'trend') {
      throw new Error('no trend')
    }
    const [next] = projection.ahead
    expect(next?.value).toBeLessThanOrEqual(15_600)
    expect(next?.high).toBeGreaterThanOrEqual(next?.value ?? 0)
  })

  test('widens its band the further it reaches', () => {
    const noise = [0.6, -0.4, 0.1, -0.7, 0.3, 0.5, -0.2]
    const projection = project(
      daily(84, (back) => 70 + 0.05 * back + (noise[back % 7] ?? 0) * (back % 3)),
      TODAY,
      addDays(TODAY, 70)
    )
    if (projection.kind !== 'trend') {
      throw new Error('no trend')
    }
    const widths = Arr.map(projection.ahead, (p) => p.high - p.low)
    for (const p of projection.ahead) {
      expect(p.low).toBeLessThanOrEqual(p.value)
      expect(p.high).toBeGreaterThanOrEqual(p.value)
    }
    expect(widths.at(-1)).toBeGreaterThan(widths[0] ?? 0)
  })

  test('reads the trend but carries it nowhere without a target, or past twice its weeks', () => {
    const readings = daily(84, () => 70)
    const far = addDays(TODAY, MAX_AHEAD_WEEKS * 7 + 1)
    for (const target of [null, far, TODAY]) {
      const projection = project(readings, TODAY, target)
      expect(projection.kind === 'trend' && projection.ahead).toStrictEqual([])
    }
  })
})
