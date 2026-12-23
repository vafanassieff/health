import { Array as Arr, Effect, Number as Num, Option, Order, pipe } from 'effect'
import { Statement } from 'effect/sql'

import { addDays, parisToday } from '../days.ts'
import { Database } from '../db.ts'
import type { RaceSummary } from '../races/race.ts'
import type { ListedRace } from '../races/races.ts'

import { CHRONIC_DAYS, loadSeries } from './load.ts'
import type { LoadPoint } from './load.ts'
import { FIT_WEEKS, project } from './trend.ts'
import type { Projection, Reading } from './trend.ts'

// The /projections page: where the last weeks lead by the next race (Garmin's predicted time for
// its distance, the weight) and where the planned sessions take the training load

// Garmin's predictions: their column and distance
const MARATHON = { column: 'race_marathon_s', km: 42.195, label: 'marathon' } as const
const DISTANCES = [
  { column: 'race_5k_s', km: 5, label: '5 km' },
  { column: 'race_10k_s', km: 10, label: '10 km' },
  { column: 'race_half_s', km: 21.0975, label: 'semi-marathon' },
  MARATHON,
] as const

// A race whose effort is within 10 % of its distance is a road race: Garmin's flat predictions hold
const ROAD = 1.1
// The load is carried over the planned sessions of the next 4 weeks, to the last one estimated:
// past it, more sessions will come, and a ratio falling to 0 would say nothing
const LOAD_AHEAD_DAYS = 28

export type TargetRace = Pick<
  RaceSummary,
  'slug' | 'name' | 'date' | 'km' | 'km_effort' | 'predicted_s'
>

export interface PlannedLoad {
  readonly day: string
  readonly name: string
  readonly sport: string | null
  // The duration planned times the load per second of that sport's recent sessions; null when
  // there are none or no duration
  readonly load: number | null
}

interface ProjectionsView {
  readonly today: string
  // The next race: the projections' target. Null: none ahead (or the races part is off)
  readonly race: TargetRace | null
  // Garmin's prediction for the distance nearest the race's (the marathon without a race); null
  // when the next race is not on the road
  readonly time: {
    readonly label: string
    readonly last: Reading | null
    readonly projection: Projection
  } | null
  readonly weight: { readonly last: Reading | null; readonly projection: Projection }
  readonly load: {
    readonly points: ReadonlyArray<LoadPoint>
    readonly planned: ReadonlyArray<PlannedLoad>
  }
}

// Seconds of an activity: Garmin gives no moving time to some sports
const TIME = Statement.literal(`coalesce(CASE WHEN moving_s > 0 THEN moving_s END, elapsed_s, 0)`)
// Garmin plans a ride as cycling and records it as road_biking, mountain_biking…
const BIKE = Statement.literal(`(sport LIKE '%cycling%' OR sport LIKE '%biking%')`)

// The next race of the list, after today
const nextRace = (races: ReadonlyArray<ListedRace>, today: string): TargetRace | null =>
  pipe(
    races,
    Arr.flatMap((race) => (race._tag === 'Race' && race.date > today ? [race] : [])),
    Arr.sortWith((race) => race.date, Order.String),
    Arr.head,
    Option.map(({ slug, name, date, km, km_effort, predicted_s }) => ({
      slug,
      name,
      date,
      km,
      km_effort,
      predicted_s,
    })),
    Option.getOrNull
  )

// The projections to the next race of `races` (none: the marathon's time, carried nowhere)
export const projections = Effect.fn('Vision.projections')(function* (
  races: ReadonlyArray<ListedRace>
) {
  const { sql } = yield* Database
  const today = yield* parisToday
  const since = addDays(today, -(7 * FIT_WEEKS - 1))

  const race = nextRace(races, today)
  const road = race === null || race.km_effort <= race.km * ROAD
  const distance =
    race === null
      ? MARATHON
      : Arr.reduce(DISTANCES.slice(1), DISTANCES[0], (a: (typeof DISTANCES)[number], b) =>
          Math.abs(b.km - race.km) < Math.abs(a.km - race.km) ? b : a
        )
  const column = Statement.literal(distance.column)

  const times = road
    ? yield* sql<Reading>`
        SELECT day, ${column} AS value FROM daily
        WHERE ${column} IS NOT NULL AND day >= ${since} ORDER BY day`
    : []
  const weights = yield* sql<Reading>`
    SELECT day, weight_kg AS value FROM body
    WHERE weight_kg IS NOT NULL AND day >= ${since} ORDER BY day`

  // The load per second of the sport's sessions over the `days` days to today
  const loadRate = (days: number) => sql`
    (SELECT sum(training_load) * 1.0 / sum(${TIME}) FROM activities
      WHERE training_load IS NOT NULL AND ${TIME} > 0
        AND day BETWEEN ${addDays(today, -(days - 1))} AND ${today}
        AND (sport LIKE '%' || p.sport || '%' OR (p.sport = 'cycling' AND ${BIKE})))`
  const planned = yield* sql<PlannedLoad>`
    SELECT p.day, p.name, p.sport,
      p.estimated_duration_s * coalesce(${loadRate(CHRONIC_DAYS)}, ${loadRate(90)}) AS load
    FROM planned_workouts p
    WHERE p.day > ${today} AND p.day <= ${addDays(today, LOAD_AHEAD_DAYS)}
    ORDER BY p.day, p.id`
  const done = yield* sql<{ day: string; load: number }>`
    SELECT day, sum(training_load) AS load FROM activities
    WHERE training_load IS NOT NULL
      AND day BETWEEN ${addDays(since, -(CHRONIC_DAYS - 1))} AND ${today}
    GROUP BY day`
  const [known] = yield* sql<{ first: string | null }>`SELECT min(day) AS first FROM activities`

  const lastEstimated = pipe(
    Arr.findLast(planned, (session) => session.load !== null),
    Option.match({ onNone: () => today, onSome: (session) => session.day })
  )
  // The days done, then each planned session's estimate on its day
  const loads = new Map(Arr.map(done, (row) => [row.day, row.load]))
  for (const session of planned) {
    if (session.load !== null) {
      loads.set(session.day, Num.sum(loads.get(session.day) ?? 0, session.load))
    }
  }
  const first = known?.first ?? null

  return {
    today,
    race,
    time: road
      ? {
          label: distance.label,
          last: Option.getOrNull(Arr.last(times)),
          projection: project(times, today, race?.date ?? null),
        }
      : null,
    weight: {
      last: Option.getOrNull(Arr.last(weights)),
      projection: project(weights, today, race?.date ?? null),
    },
    load: {
      points:
        first === null ? [] : loadSeries(loads, { first, from: since, to: lastEstimated, today }),
      planned,
    },
  } satisfies ProjectionsView
})
