import { Array as Arr, Number as Num, Option, Order, pipe } from 'effect'

import { addDays, daysBetween } from '../days.ts'
import { median } from '../numbers.ts'

// The projections' one method, without I/O: a measure's trend over its last weeks, carried to a day
// ahead. Each week's median first, so a noisy day or an odd weigh-in counts once in seven. Then the
// Theil–Sen slope, the median of the slopes between every two weeks, which one odd week does not
// tilt, with Sen's 80 % interval from the slopes' ranks. The projection starts from the last week,
// where the measure is now (a step, Garmin's prediction after a race, is not averaged away), and
// goes on at that slope. The band carries the slope's interval only, and the week-to-week noise
// comes on top. Not a forecast: where the last weeks lead if nothing changes.

export interface Reading {
  readonly day: string
  readonly value: number
}

// A week's median, at the week's last day
export interface WeekPoint {
  readonly day: string
  readonly value: number
}

interface AheadPoint {
  readonly day: string
  readonly value: number
  readonly low: number
  readonly high: number
}

export type Projection =
  | { readonly kind: 'too-few'; readonly weeks: number }
  | {
      readonly kind: 'trend'
      // The weeks read, oldest first, the empty ones left out
      readonly weeks: ReadonlyArray<WeekPoint>
      // Per week, with its 80 % interval
      readonly slope: number
      readonly slope_low: number
      readonly slope_high: number
      // A point a week from today to the target, the target last; none without a target or past
      // MAX_AHEAD_WEEKS
      readonly ahead: ReadonlyArray<AheadPoint>
    }

// The weeks read, and the fewest that make a trend
export const FIT_WEEKS = 12
export const MIN_WEEKS = 6
// A trend of FIT_WEEKS carried twice as far at most
export const MAX_AHEAD_WEEKS = 2 * FIT_WEEKS
// The 80 % two-sided normal quantile
const Z80 = 1.2816

// The last `weeks` weeks ending today, each the median of its readings, oldest first; x is the
// week's middle in weeks from today (the last week's is −3/7)
export const weeklyMedians = (
  readings: ReadonlyArray<Reading>,
  today: string,
  weeks = FIT_WEEKS
): Array<WeekPoint & { readonly x: number }> =>
  Arr.flatMap(
    Array.from({ length: weeks }, (_, index) => weeks - 1 - index),
    (back) => {
      const end = addDays(today, -7 * back)
      const start = addDays(end, -6)
      const value = median(
        pipe(
          readings,
          Arr.filter((reading) => reading.day >= start && reading.day <= end),
          Arr.map((reading) => reading.value)
        )
      )
      return value === null ? [] : [{ day: end, value, x: -(back + 3 / 7) }]
    }
  )

interface Fit {
  readonly slope: number
  readonly low: number
  readonly high: number
}

// The Theil–Sen slope of points with distinct x, and Sen's 80 % interval: the slopes ranked
// (N − C) / 2 and (N + C) / 2 + 1, C = z·√(n(n−1)(2n+5)/18); null under 2 points
export const theilSen = (
  points: ReadonlyArray<{ readonly x: number; readonly value: number }>
): Fit | null => {
  const slopes = Arr.sort(
    Arr.flatMap(points, (a, i) =>
      Arr.flatMap(points.slice(i + 1), (b) =>
        b.x === a.x ? [] : [(b.value - a.value) / (b.x - a.x)]
      )
    ),
    Order.Number
  )
  const slope = median(slopes)
  if (slope === null) {
    return null
  }
  const n = points.length
  const reach = Z80 * Math.sqrt((n * (n - 1) * (2 * n + 5)) / 18)
  // Ranks from 1, kept within the slopes
  const at = (rank: number) =>
    slopes[Num.clamp(Math.round(rank), { minimum: 1, maximum: slopes.length }) - 1] ?? slope
  return {
    slope,
    low: at((slopes.length - reach) / 2),
    high: at((slopes.length + reach) / 2 + 1),
  }
}

// The trend of the readings over the FIT_WEEKS weeks ending today, carried from the last week a
// week at a time to `target` (the target itself last)
export const project = (
  readings: ReadonlyArray<Reading>,
  today: string,
  target: string | null
): Projection => {
  const weeks = weeklyMedians(readings, today)
  const fit = weeks.length < MIN_WEEKS ? null : theilSen(weeks)
  const from = Option.getOrUndefined(Arr.last(weeks))
  if (fit === null || from === undefined) {
    return { kind: 'too-few', weeks: weeks.length }
  }
  const at = (day: string): AheadPoint => {
    // Weeks from the last week's middle
    const h = daysBetween(today, day) / 7 - from.x
    const value = from.value + fit.slope * h
    const edges = [from.value + fit.low * h, from.value + fit.high * h]
    return {
      day,
      value,
      low: Math.min(value, ...edges),
      high: Math.max(value, ...edges),
    }
  }
  const days = target === null ? 0 : daysBetween(today, target)
  const ahead =
    target === null || days <= 0 || days > MAX_AHEAD_WEEKS * 7
      ? []
      : Arr.map(
          Arr.append(
            Array.from({ length: Math.ceil(days / 7) - 1 }, (_, i) => addDays(today, 7 * (i + 1))),
            target
          ),
          at
        )
  return {
    kind: 'trend',
    weeks: Arr.map(weeks, ({ day, value }) => ({ day, value })),
    slope: fit.slope,
    slope_low: fit.low,
    slope_high: fit.high,
    ahead,
  }
}
