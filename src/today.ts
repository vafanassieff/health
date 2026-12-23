import { Array as Arr, Option } from 'effect'

import { addDays } from './days.ts'
import { mean, present } from './numbers.ts'

// The home page's morning, without I/O: today's night against the user's own normal (the 28 days
// before it, today left out so that a bad night does not drag its own normal), and the day's
// planned energy. Green needs both measures; a missing one, a measure off its normal or Garmin's
// recovery still running holds it back.

export interface Reading {
  readonly day: string
  readonly hrv: number | null
  readonly resting_hr: number | null
  readonly recovery_time_h: number | null
}

export type Light = 'green' | 'orange' | 'red'

// Tonight's value (rounded, as Garmin shows it), its normal (the mean, rounded) and where the
// verdict calls it off (unrounded)
export interface Measure {
  readonly value: number
  readonly normal: number
  readonly limit: number
}

export type Verdict =
  // No reading for today, or one with neither measure (a sync before the night is processed)
  | { readonly kind: 'no-night' }
  // Neither measure has 7 nights in the 28 days before: the nights each has
  | {
      readonly kind: 'too-few'
      readonly nights: { readonly hrv: number; readonly resting_hr: number }
    }
  | {
      readonly kind: 'judged'
      readonly light: Light
      readonly reasons: ReadonlyArray<string>
      // null: tonight's value or its normal is missing
      readonly hrv: Measure | null
      readonly resting_hr: Measure | null
      readonly recovery_h: number | null
    }

// The measures' names, as the reasons and the home page's legend say them
export const MEASURE_LABELS = { hrv: 'HRV', resting_hr: 'FC au repos' } as const

// The reason a measure off its normal gives
export const offReason = (label: string, { value, normal }: Pick<Measure, 'value' | 'normal'>) =>
  `${label} ${value} (normale ${normal})`

const NORMAL_DAYS = 28
const MIN_NIGHTS = 7
// Garmin's recovery left above this: no hard session yet
const RECOVERING_H = 12

interface Normal {
  readonly mean: number
  readonly sd: number
}

// The mean and population SD of 7 values or more
const normalOf = (values: ReadonlyArray<number>): Normal | null => {
  const average = mean(values)
  if (average === null || values.length < MIN_NIGHTS) {
    return null
  }
  return {
    mean: average,
    sd: Math.sqrt(mean(Arr.map(values, (value) => (value - average) ** 2)) ?? 0),
  }
}

type Assessment =
  | { readonly kind: 'missing'; readonly reason: string }
  | { readonly kind: 'off'; readonly measure: Measure; readonly reason: string }
  | { readonly kind: 'normal'; readonly measure: Measure }

// One measure tonight against its normal: off once `floor` (or one SD, if wider) on its `worse`
// side
const assess = (
  label: string,
  raw: number | null,
  normal: Normal | null,
  worse: 'below' | 'above',
  floor: number
): Assessment => {
  if (raw === null) {
    return { kind: 'missing', reason: `${label} non mesurée cette nuit` }
  }
  if (normal === null) {
    return { kind: 'missing', reason: `pas assez de nuits pour la normale de la ${label}` }
  }
  const value = Math.round(raw)
  const spread = Math.max(floor, normal.sd)
  const limit = worse === 'below' ? normal.mean - spread : normal.mean + spread
  const measure = { value, normal: Math.round(normal.mean), limit }
  return (worse === 'below' ? value <= limit : value >= limit)
    ? { kind: 'off', measure, reason: offReason(label, measure) }
    : { kind: 'normal', measure }
}

const measureOf = (assessment: Assessment) =>
  assessment.kind === 'missing' ? null : assessment.measure
const reasonOf = (assessment: Assessment) =>
  assessment.kind === 'normal' ? null : assessment.reason

// Red on both measures off; orange on one, or on what holds green back
const lightOf = (offs: number, held: boolean): Light => {
  if (offs === 2) {
    return 'red'
  }
  return offs === 1 || held ? 'orange' : 'green'
}

export const verdict = (today: string, readings: ReadonlyArray<Reading>): Verdict => {
  const night = Option.getOrUndefined(Arr.findFirst(readings, (reading) => reading.day === today))
  if (night === undefined || (night.hrv === null && night.resting_hr === null)) {
    return { kind: 'no-night' }
  }
  const before = Arr.filter(
    readings,
    (reading) => reading.day >= addDays(today, -NORMAL_DAYS) && reading.day < today
  )
  const hrvs = present(Arr.map(before, (reading) => reading.hrv))
  const restings = present(Arr.map(before, (reading) => reading.resting_hr))
  const hrvNormal = normalOf(hrvs)
  const restingNormal = normalOf(restings)
  if (hrvNormal === null && restingNormal === null) {
    return { kind: 'too-few', nights: { hrv: hrvs.length, resting_hr: restings.length } }
  }
  const hrv = assess(MEASURE_LABELS.hrv, night.hrv, hrvNormal, 'below', 4)
  const resting = assess(MEASURE_LABELS.resting_hr, night.resting_hr, restingNormal, 'above', 3)
  const recovering = (night.recovery_time_h ?? 0) > RECOVERING_H
  const offs = Arr.filter([hrv, resting], (assessment) => assessment.kind === 'off').length
  const missing = hrv.kind === 'missing' || resting.kind === 'missing'
  return {
    kind: 'judged',
    light: lightOf(offs, recovering || missing),
    reasons: present([
      reasonOf(hrv),
      reasonOf(resting),
      recovering ? `récupération Garmin : encore ${night.recovery_time_h} h` : null,
    ]),
    hrv: measureOf(hrv),
    resting_hr: measureOf(resting),
    recovery_h: night.recovery_time_h,
  }
}

export type Burn =
  // No activity-free day measured in the 28 days
  | { readonly kind: 'no-rest' }
  // A planned session has no cost (no duration, or no activity of its sport to price it)
  | { readonly kind: 'session-unknown'; readonly rest: number }
  // sessions: their net share, total = rest + sessions
  | {
      readonly kind: 'known'
      readonly rest: number
      readonly sessions: number
      readonly total: number
    }

// The day's planned burn: the rest-day burn plus each session's calories minus the resting burn of
// its minutes, since Garmin's activity calories include the resting ones
export const plannedBurn = (
  rest: number | null,
  planned: ReadonlyArray<{ readonly kcal: number | null; readonly minutes: number | null }>
): Burn => {
  if (rest === null) {
    return { kind: 'no-rest' }
  }
  const priced = Arr.flatMap(planned, ({ kcal, minutes }) =>
    kcal === null || minutes === null ? [] : [{ kcal, minutes }]
  )
  if (priced.length < planned.length) {
    return { kind: 'session-unknown', rest }
  }
  const sessions = Math.round(
    Arr.reduce(priced, 0, (sum, { kcal, minutes }) => sum + kcal - (rest / 1440) * minutes)
  )
  return { kind: 'known', rest, sessions, total: rest + sessions }
}
