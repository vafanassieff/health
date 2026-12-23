import { Array as Arr, Number as Num, Option } from 'effect'

import { addDays, daysBetween } from '../days.ts'

// Training load day by day, without I/O, as the weekly_load tool reads it today: acute, the last 7
// days' load summed; chronic, the last 28 days' summed over 4 (a week's worth); their ratio, which
// builds safely between 0.8 and 1.3 and spikes above 1.5. Garmin's own chronic load is not used: its
// training-status feed repeats one value for weeks.

const ACUTE_DAYS = 7
export const CHRONIC_DAYS = 28
export const SAFE_LOW = 0.8
export const SAFE_HIGH = 1.3
// Above it, a spike
export const SPIKE = 1.5

export interface LoadPoint {
  readonly day: string
  readonly acute: number
  readonly chronic: number
  // Null while chronic is 0
  readonly ratio: number | null
  // After today: the planned sessions' estimated load
  readonly projected: boolean
}

const sumOver = (loads: ReadonlyMap<string, number>, end: string, days: number) =>
  Num.sumAll(Array.from({ length: days }, (_, back) => loads.get(addDays(end, -back)) ?? 0))

// Each day from `from` to `to`, from each day's load (a day without one is a rest day); the days
// before `first` (the first activity known) are unknown, so the series starts once its 28 days are
// all known
export const loadSeries = (
  loads: ReadonlyMap<string, number>,
  span: {
    readonly first: string
    readonly from: string
    readonly to: string
    readonly today: string
  }
): Array<LoadPoint> => {
  const known = addDays(span.first, CHRONIC_DAYS - 1)
  const start = span.from > known ? span.from : known
  return Arr.map(
    Array.from({ length: Math.max(0, daysBetween(start, span.to) + 1) }, (_, index) =>
      addDays(start, index)
    ),
    (day) => {
      const acute = sumOver(loads, day, ACUTE_DAYS)
      const chronic = sumOver(loads, day, CHRONIC_DAYS) / (CHRONIC_DAYS / ACUTE_DAYS)
      return {
        day,
        acute,
        chronic,
        ratio: Option.getOrNull(Num.divide(acute, chronic)),
        projected: day > span.today,
      }
    }
  )
}
