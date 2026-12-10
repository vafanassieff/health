import { Effect, Array as Arr, String as Str, Option, Order } from 'effect'

import { Refused } from '../../api/rpcs.ts'
import type { CaffeineView } from '../../api/views.ts'
import { DRINKS, instantOf } from '../../caffeine/intake.ts'
import type { CaffeineIntake, DrinkKind } from '../../caffeine/intake.ts'
import type { CaffeineToday, TodayIntake } from '../../caffeine/kinetics.ts'
import type { apiOf } from '../testing.ts'

// Made-up caffeine for the pages' tests: a day, its page, and a tracker answering the card's
// writes as the server does (an intake logged joins the day, one deleted leaves it)

const DAY = '2026-03-10'

const at = (clock: string) => instantOf(Date.parse(`${DAY}T${clock}:00.000Z`))

// An intake of the day, its clock read off its instant for the test
export const intakeOf = (clock: string, kind: DrinkKind, mg: number): TodayIntake => ({
  time: at(clock),
  day: DAY,
  kind,
  mg,
  note: null,
  clock,
})

export const todayOf = (
  intakes: ReadonlyArray<TodayIntake>,
  over: Partial<CaffeineToday> = {}
): CaffeineToday => {
  const total = Arr.reduce(intakes, 0, (sum, intake) => sum + intake.mg)
  return {
    today: DAY,
    intakes,
    total_mg: total,
    over_day_limit: total > 400,
    strong: Arr.filter(intakes, (intake) => intake.mg > 200),
    now_mg: Math.round(total / 2),
    bedtime: { at: at('22:30'), clock: '23:30' },
    bedtime_source: { kind: 'tonight' },
    bedtime_mg: Math.round(total / 8),
    cutoff: { at: at('12:52'), clock: '13:52' },
    cutoff_passed: false,
    rule_cutoff: { at: at('13:42'), clock: '14:42' },
    short_night: { kind: 'fine', sleep_h: 7.5 },
    ...over,
  }
}

export const pageOf = (today: CaffeineToday, over: Partial<CaffeineView> = {}): CaffeineView => ({
  today,
  days: [
    { day: '2026-03-08', mg: 213, count: 2, last_min: 900 },
    { day: '2026-03-09', mg: 0, count: 0, last_min: null },
    { day: DAY, mg: today.total_mg, count: today.intakes.length, last_min: 560 },
  ],
  cutoff_min: 832,
  bedtime_min: 1410,
  curve: [
    { at: at('00:00'), clock: '00:00', mg: 4 },
    { at: at('08:00'), clock: '08:00', mg: 60 },
    { at: at('22:30'), clock: '23:30', mg: 9 },
  ],
  sleep: { kind: 'too-few', high: 3, low: 6, needed: 10 },
  ...over,
})

type Calls = Parameters<typeof apiOf>[0]
type LogInput = Parameters<NonNullable<Calls['LogCaffeine']>>[0]

// The day's intakes behind the card's two writes, and what each was called with
export const trackerOf = (initial: ReadonlyArray<TodayIntake>) => {
  let intakes = initial
  const logged: Array<LogInput> = []
  const deleted: Array<string> = []
  return {
    logged,
    deleted,
    today: (over: Partial<CaffeineToday> = {}) => todayOf(intakes, over),
    calls: {
      // Now is 09:20, then a minute later each time
      LogCaffeine: (input) =>
        Effect.sync(() => {
          logged.push(input)
          const clock = input.time ?? `09:${Str.padStart(String(20 + logged.length - 1), 2, '0')}`
          const saved = intakeOf(clock, input.kind, input.mg ?? DRINKS[input.kind].mg ?? 0)
          intakes = Arr.sortWith([...intakes, saved], (intake) => intake.time, Order.String)
          return { time: saved.time, kind: saved.kind, mg: saved.mg } satisfies CaffeineIntake
        }),
      DeleteCaffeine: ({ time }) =>
        Effect.suspend(() => {
          deleted.push(time)
          const found = Option.getOrUndefined(
            Arr.findFirst(intakes, (intake) => intake.time === time)
          )
          if (found === undefined) {
            return Effect.fail(new Refused({ status: 404, message: 'Aucune prise à cette heure.' }))
          }
          intakes = Arr.filter(intakes, (intake) => intake !== found)
          return Effect.succeed({ time: found.time, kind: found.kind, mg: found.mg })
        }),
    } satisfies Calls,
  }
}
