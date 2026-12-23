import { Effect, Array as Arr, Option, Order } from 'effect'

import { Refused } from '../../api/rpcs.ts'
import { instantOf } from '../../caffeine/intake.ts'
import type { Meal, MealKind } from '../../meals/meal.ts'
import type { Measured, Plan, Recovery, SleepInsights } from '../../sleep-insights.ts'
import type { SleepNight, SleepSpan, SleepView } from '../../stats.ts'
import type { apiOf } from '../testing.ts'

// Made-up sleep for the pages' tests: nights, their analysis, a period's page, and a tracker
// answering the meal card's writes as the server does (a meal logged joins its day, one deleted
// leaves it)

export const TODAY = '2026-03-10'

// Paris is an hour ahead of UTC that week
const at = (day: string, clock: string) => instantOf(Date.parse(`${day}T${clock}:00+01:00`))

type TodayMeal = SleepView['meals'][number]

export const mealOf = (clock: string, kind: MealKind, day = TODAY): TodayMeal => ({
  time: at(day, clock),
  day,
  kind,
  note: null,
  clock,
})

// A night ending on `day`: asleep 23:10 to 06:40 (7 h 30 by the timestamps), measured
export const nightOf = (day: string, over: Partial<SleepNight> = {}): SleepNight => ({
  day,
  sleep_start: instantOf(Date.parse(`${day}T05:40:00.000Z`) - 450 * 60_000),
  sleep_end: `${day}T05:40:00.000Z`,
  bed_min: 670,
  wake_min: 1120,
  sleep_s: 26_100,
  deep_s: 5400,
  light_s: 14_400,
  rem_s: 6300,
  awake_s: 900,
  nap_s: null,
  sleep_score: 82,
  hrv: 61,
  hrv_weekly: 58,
  hrv_status: 'BALANCED',
  hrv_baseline_low: 52,
  hrv_baseline_high: 68,
  resting_hr: 47,
  respiration_avg: 14,
  spo2_avg: 96,
  body_battery_charged: 60,
  body_battery_wake: 88,
  readiness: 74,
  ...over,
})

const few = (n: number): Measured => ({ kind: 'few', n })
const measured = (mean: number, ci95: number, n: number): Measured => ({
  kind: 'measured',
  n,
  mean,
  ci95,
})
const recovery = (score: Measured): Recovery => ({
  score,
  hrv: few(score.n),
  resting_hr: few(score.n),
  body_battery: few(score.n),
  readiness: few(score.n),
})

const PLATEAU = { label: '7 h–7 h 30', sleep_s: 26_400, nights: 8, score: 84, best_score: 84 }

export const PLAN: Extract<Plan, { kind: 'plan' }> = {
  kind: 'plan',
  window: {
    bed_min: 660,
    wake_min: 1125,
    sleep_s: 26_400,
    awake_s: 900,
    anchor: { kind: 'anchor', wake_min: 1125, mornings: 14 },
    plateau: PLATEAU,
    best: null,
    clamped_to: null,
    sentence: 'Endormi à 23:00 pour un lever à 06:45.',
  },
  debt: { target_s: 26_400, nights: 6, debt_s: 5400 },
  tonight: {
    bed_min: 630,
    wake_min: 1125,
    earlier_min: 30,
    reasons: ['dette de sommeil'],
    sentence: 'Ce soir, 30 min plus tôt : la dette de la semaine.',
  },
  meal_timing: {
    dinner_by: 510,
    breakfast_from: 1230,
    light_from: 1125,
    light_to: 1185,
    dinner_sentence: 'Dîner fini à 20:30, deux heures avant de dormir.',
    light_sentence: 'Dehors entre 06:45 et 07:45.',
  },
}

export const insightsOf = (over: Partial<SleepInsights> = {}): SleepInsights => ({
  from: '2025-12-11',
  to: TODAY,
  nights: 23,
  bedtime: [
    {
      label: 'avant 23:30',
      nights: 9,
      median_s: 27_000,
      from_min: null,
      to_min: 690,
      recovery: recovery(measured(82.4, 3.1, 9)),
    },
    {
      label: '23:30–00:30',
      nights: 3,
      median_s: 25_000,
      from_min: 690,
      to_min: 750,
      recovery: recovery(few(3)),
    },
  ],
  duration: [
    {
      label: '6 h 30–7 h',
      nights: 6,
      median_s: 24_300,
      from_s: 23_400,
      to_s: 25_200,
      recovery: recovery(measured(76, 4, 6)),
    },
    {
      label: PLATEAU.label,
      nights: PLATEAU.nights,
      median_s: PLATEAU.sleep_s,
      from_s: 25_200,
      to_s: 27_000,
      recovery: recovery(measured(PLATEAU.score, 2.5, PLATEAU.nights)),
    },
  ],
  plan: PLAN,
  regularity: {
    bed_sd: { kind: 'measured', nights: 20, minutes: 42 },
    wake_sd: { kind: 'few', nights: 3 },
    social_jetlag: { kind: 'measured', minutes: 48, weekend: 6, weekday: 14 },
    weekdays: [
      { evening: 0, label: 'lundi', nights: 3, bed_min: 665, score: few(3) },
      { evening: 4, label: 'vendredi', nights: 6, bed_min: 720, score: measured(78, 5, 6) },
    ],
  },
  dinner: { gap: [], nights: [] },
  tags: { nights: [], supplements: null },
  load: [],
  ...over,
})

// A period's page: its last three nights measured, the one before them not
export const sleepViewOf = (span: SleepSpan, over: Partial<SleepView> = {}): SleepView => {
  const nights = [
    nightOf('2026-03-07', { sleep_s: null, sleep_score: null, hrv: null }),
    nightOf('2026-03-08', { sleep_score: 74 }),
    nightOf('2026-03-09', { sleep_score: 79 }),
    nightOf(TODAY),
  ]
  return {
    today: TODAY,
    span,
    days: span === 'all' ? 400 : span,
    last: nightOf(TODAY),
    nights,
    averages: {
      nights: 3,
      sleep_s: 26_100,
      sleep_score: 78,
      deep_pct: 21,
      rem_pct: 24,
      bed_min: 670,
      wake_min: 1120,
      bed_spread_min: 25,
      hrv: 61,
      resting_hr: 47,
    },
    previous: {
      nights: 28,
      sleep_s: 25_200,
      sleep_score: 78.2,
      deep_pct: 20,
      rem_pct: 22,
      bed_min: 690,
      wake_min: 1110,
      bed_spread_min: 48,
      hrv: 58,
      resting_hr: 48,
    },
    insights: insightsOf(),
    meals: [],
    ...over,
  }
}

type Calls = Parameters<typeof apiOf>[0]
type LogInput = Parameters<NonNullable<Calls['LogMeal']>>[0]

// Today's meals behind the card's two writes, and what each was called with
export const trackerOf = (initial: ReadonlyArray<TodayMeal>) => {
  let meals = initial
  const logged: Array<LogInput> = []
  const deleted: Array<string> = []
  return {
    logged,
    deleted,
    // Today's meals only, as the page's query answers them
    meals: () => Arr.filter(meals, (meal) => meal.day === TODAY),
    calls: {
      // Now is 20:30
      LogMeal: (input) =>
        Effect.sync(() => {
          logged.push(input)
          const saved = mealOf(input.time ?? '20:30', input.kind, input.day ?? TODAY)
          meals = Arr.sortWith([...meals, saved], (meal) => meal.time, Order.String)
          return { time: saved.time, kind: saved.kind } satisfies Meal
        }),
      DeleteMeal: ({ time }) =>
        Effect.suspend(() => {
          deleted.push(time)
          const found = Option.getOrUndefined(Arr.findFirst(meals, (meal) => meal.time === time))
          if (found === undefined) {
            return Effect.fail(new Refused({ status: 404, message: 'Aucun repas à cette heure.' }))
          }
          meals = Arr.filter(meals, (meal) => meal !== found)
          return Effect.succeed({ time: found.time, kind: found.kind } satisfies Meal)
        }),
    } satisfies Calls,
  }
}
