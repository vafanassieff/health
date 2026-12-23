import { describe, expect, test } from 'vitest'

import { addDays } from '../days.ts'

import { loadSeries } from './load.ts'

const TODAY = '2026-12-05'

describe('the load series', () => {
  test('sums 7 days for acute and 28 days over 4 for chronic', () => {
    // 100 every day for 28 days: acute 700, chronic 700, ratio 1
    const loads = new Map(Array.from({ length: 28 }, (_, back) => [addDays(TODAY, -back), 100]))
    const [point] = loadSeries(loads, {
      first: addDays(TODAY, -27),
      from: TODAY,
      to: TODAY,
      today: TODAY,
    })
    expect(point).toStrictEqual({
      day: TODAY,
      acute: 700,
      chronic: 700,
      ratio: 1,
      projected: false,
    })
  })

  test('starts once 28 days are known, and marks the days after today projected', () => {
    const first = addDays(TODAY, -30)
    const loads = new Map([
      [first, 280],
      [addDays(TODAY, 2), 70],
    ])
    const points = loadSeries(loads, {
      first,
      from: addDays(TODAY, -60),
      to: addDays(TODAY, 3),
      today: TODAY,
    })
    expect(points[0]?.day).toBe(addDays(first, 27))
    expect(points.at(-1)).toStrictEqual({
      day: addDays(TODAY, 3),
      acute: 70,
      chronic: 17.5,
      ratio: 4,
      projected: true,
    })
  })

  test('gives no ratio without a chronic load', () => {
    const [point] = loadSeries(new Map(), {
      first: addDays(TODAY, -40),
      from: TODAY,
      to: TODAY,
      today: TODAY,
    })
    expect(point?.ratio).toBeNull()
  })

  test('is empty before its 28 days are known', () => {
    const points = loadSeries(new Map(), {
      first: addDays(TODAY, -3),
      from: addDays(TODAY, -10),
      to: TODAY,
      today: TODAY,
    })
    expect(points).toStrictEqual([])
  })
})
