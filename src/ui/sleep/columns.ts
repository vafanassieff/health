import { dayLabel } from '../../components/format.ts'
import type { SleepNight } from '../../stats.ts'
import { shortDay } from '../charts/shared.ts'

// The columns of the sleep page's stage and schedule charts: one per night, or past 120 nights
// (a column per night is too thin) one per week, its nights' average

export interface Column {
  readonly key: string
  readonly label: string
  readonly deep_s: number
  readonly light_s: number
  readonly rem_s: number
  readonly awake_s: number
  readonly bed_min: number | null
  readonly wake_min: number | null
  // From falling asleep to waking, by the timestamps (a DST night is an hour off the clock)
  readonly span_min: number | null
}

const average = (values: ReadonlyArray<number | null>) => {
  const known = values.filter((value) => value !== null)
  return known.length === 0 ? null : known.reduce((a, b) => a + b, 0) / known.length
}

const span = (night: SleepNight) =>
  night.sleep_start === null || night.sleep_end === null
    ? null
    : (Date.parse(night.sleep_end) - Date.parse(night.sleep_start)) / 60_000

export const columns = (nights: ReadonlyArray<SleepNight>, weekly: boolean): Array<Column> => {
  if (!weekly) {
    return nights.map((night) => ({
      key: night.day,
      label: `Nuit du ${dayLabel(night.day)}`,
      deep_s: night.deep_s ?? 0,
      light_s: night.light_s ?? 0,
      rem_s: night.rem_s ?? 0,
      awake_s: night.awake_s ?? 0,
      bed_min: night.bed_min,
      wake_min: night.wake_min,
      span_min: span(night),
    }))
  }
  const weeks = new Map<string, Array<SleepNight>>()
  for (const night of nights) {
    const date = new Date(`${night.day}T00:00:00Z`)
    date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7))
    const monday = date.toISOString().slice(0, 10)
    const week = weeks.get(monday)
    if (week === undefined) weeks.set(monday, [night])
    else week.push(night)
  }
  return [...weeks].map(([monday, week]) => {
    const slept = week.filter((night) => night.sleep_s !== null)
    return {
      key: monday,
      label: `Semaine du ${shortDay(monday)} (moyenne de ${slept.length} nuit${slept.length > 1 ? 's' : ''})`,
      deep_s: average(slept.map((night) => night.deep_s)) ?? 0,
      light_s: average(slept.map((night) => night.light_s)) ?? 0,
      rem_s: average(slept.map((night) => night.rem_s)) ?? 0,
      awake_s: average(slept.map((night) => night.awake_s)) ?? 0,
      bed_min: average(slept.map((night) => night.bed_min)),
      wake_min: average(slept.map((night) => night.wake_min)),
      span_min: average(slept.map((night) => span(night))),
    }
  })
}
