import { expect, layer } from '@effect/vitest'
import { Effect, Array as Arr } from 'effect'

import { rows, sql, testLayer } from '../../test/fixtures.ts'
import { addDays, parisToday } from '../days.ts'
import { Storage } from '../ingest.ts'
import type { ListedRace } from '../races/races.ts'
import type { Slug } from '../races/slug.ts'

import { projections } from './projections.ts'

// The /projections view over a made-up database: the next race picks Garmin's prediction, the
// weeks carry to it, and the planned sessions carry the load at each sport's recent rate

const TestLayer = testLayer(Storage)

const raceOn = (
  date: string,
  km: number,
  kmEffort: number
): Extract<ListedRace, { readonly _tag: 'Race' }> => ({
  _tag: 'Race',
  slug: `course-${date}` as Slug,
  name: `Course du ${date}`,
  date,
  km,
  d_plus: 0,
  d_minus: 0,
  km_effort: kmEffort,
  planned: false,
  predicted_s: null,
})

// The real clock: the weeks end today
layer(TestLayer, { excludeTestServices: true })('projections', (test) => {
  test.effect('carries the weeks to the next race and the load over the plan', () =>
    Effect.gen(function* () {
      const today = yield* parisToday
      // A run a day for 31 days, 100 of load an hour; a ride 10 days ago, 50 an hour
      yield* Effect.forEach(
        Array.from({ length: 31 }, (_, back) => back),
        (back) => {
          const day = addDays(today, -back)
          return rows(sql`INSERT INTO activities (id, sport, start_time, start_local, day,
              moving_s, training_load)
            VALUES (${back + 1}, 'running', ${`${day}T06:00:00.000Z`}, ${`${day}T07:00:00`},
              ${day}, 3600, 100)`)
        },
        { discard: true }
      )
      const ride = addDays(today, -10)
      yield* rows(sql`INSERT INTO activities (id, sport, start_time, start_local, day, moving_s,
          training_load)
        VALUES (100, 'road_biking', ${`${ride}T16:00:00.000Z`}, ${`${ride}T17:00:00`}, ${ride},
          3600, 50)`)
      // Garmin's marathon 10 s faster each day, its 10 km 2 s, and a weigh-in a day 0.02 kg lighter
      yield* Effect.forEach(
        Array.from({ length: 84 }, (_, back) => back),
        (back) =>
          Effect.andThen(
            rows(sql`INSERT INTO daily (day, race_10k_s, race_marathon_s)
              VALUES (${addDays(today, -back)}, ${2700 + 2 * back}, ${12_600 + 10 * back})`),
            rows(sql`INSERT INTO body (time, day, weight_kg)
              VALUES (${`${addDays(today, -back)}T06:00:00.000Z`}, ${addDays(today, -back)},
                ${70 + 0.02 * back})`)
          ),
        { discard: true }
      )
      // Tomorrow 2 h of running, then 30 min of swimming (no recent swim), then 1 h of cycling
      const plan = (id: number, ahead: number, name: string, sport: string, seconds: number) =>
        rows(sql`INSERT INTO planned_workouts (id, day, name, sport, estimated_duration_s)
          VALUES (${id}, ${addDays(today, ahead)}, ${name}, ${sport}, ${seconds})`)
      yield* plan(1, 1, 'Sortie longue', 'running', 7200)
      yield* plan(2, 2, 'Natation', 'lap_swimming', 1800)
      yield* plan(3, 3, 'Vélo', 'cycling', 3600)
      // Past the 4 weeks: left out
      yield* plan(4, 40, 'Plus tard', 'running', 3600)

      const marathon = raceOn(addDays(today, 17), 42.195, 42.6)
      const view = yield* projections([
        raceOn(addDays(today, -3), 10, 10),
        { _tag: 'Broken', slug: 'gpx-illisible' as Slug, problem: 'GPX illisible' },
        raceOn(addDays(today, 60), 10, 10),
        marathon,
      ])
      expect(view.today).toBe(today)
      expect(view.race).toStrictEqual({
        slug: marathon.slug,
        name: marathon.name,
        date: marathon.date,
        km: 42.195,
        km_effort: 42.6,
        predicted_s: null,
      })
      expect(view.time?.label).toBe('marathon')
      expect(view.time?.last).toStrictEqual({ day: today, value: 12_600 })
      const time = view.time?.projection
      if (time?.kind !== 'trend') {
        return expect.fail('no trend')
      }
      expect(time.slope).toBeCloseTo(-70, 6)
      expect(Arr.map(time.ahead, (point) => point.day)).toStrictEqual([
        addDays(today, 7),
        addDays(today, 14),
        marathon.date,
      ])
      const weight = view.weight.projection
      expect(weight.kind === 'trend' && weight.slope).toBeCloseTo(-0.14, 6)

      // Each planned session at its sport's rate; the cycling one at the rides'
      expect(view.load.planned).toStrictEqual([
        { day: addDays(today, 1), name: 'Sortie longue', sport: 'running', load: 200 },
        { day: addDays(today, 2), name: 'Natation', sport: 'lap_swimming', load: null },
        { day: addDays(today, 3), name: 'Vélo', sport: 'cycling', load: 50 },
      ])
      // Known from 3 days ago (the first activity 30 days ago), carried to the last estimate
      const { points } = view.load
      expect(Arr.map(points, (point) => point.day)).toStrictEqual(
        Array.from({ length: 7 }, (_, index) => addDays(today, index - 3))
      )
      expect(points[3]).toMatchObject({ day: today, acute: 700, projected: false })
      expect(points.at(-1)).toMatchObject({ day: addDays(today, 3), projected: true })

      // The 10 km's prediction for a 10 km on the road; none for a trail
      const tenK = yield* projections([raceOn(addDays(today, 30), 10, 10.5)])
      expect(tenK.time?.label).toBe('10 km')
      expect(tenK.time?.last).toStrictEqual({ day: today, value: 2700 })
      const trail = yield* projections([raceOn(addDays(today, 30), 42, 60)])
      expect(trail.time).toBeNull()
      // No race: the marathon's, carried nowhere
      const none = yield* projections([])
      expect(none.race).toBeNull()
      expect(none.time?.projection).toMatchObject({ kind: 'trend', ahead: [] })
    })
  )
})
