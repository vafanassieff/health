import { expect, layer } from '@effect/vitest'
import { Effect, Exit, FileSystem, Layer, Order, Path, Array as Arr, String as Str } from 'effect'

import { dataDir, put, rows, sql, testLayer } from '../../test/fixtures.ts'
import { Anatomy } from '../anatomy/anatomy.ts'
import { INSIGHT_MIN_DAYS } from '../api/periods.ts'
import { addDays } from '../days.ts'
import { clock } from '../format.ts'
import { Ingest, Storage } from '../ingest.ts'
import { Statuses } from '../morning/statuses.ts'
import { Nutrition } from '../nutrition/nutrition.ts'
import { Stats } from '../stats.ts'
import { Logbook } from '../strength/logbook.ts'
import { Strength } from '../strength/strength.ts'

import { Caffeine } from './caffeine.ts'
import { intakePath } from './intake.ts'
import type { Instant } from './intake.ts'

const TestLayer = testLayer(
  Caffeine.layer.pipe(
    Layer.provideMerge(Stats.layer),
    Layer.provideMerge(Strength.layer),
    Layer.provideMerge(Statuses.layer),
    Layer.provideMerge(Logbook.layer),
    Layer.provideMerge(Nutrition.layer),
    Layer.provideMerge(Anatomy.layer),
    Layer.provideMerge(Storage)
  )
)

const directory = Effect.gen(function* () {
  const path = yield* Path.Path
  return path.join(yield* dataDir, 'caffeine', '1970')
})
const files = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* directory
  return (yield* fs.exists(path)) ? Arr.sort(yield* fs.readDirectory(path), Order.String) : []
})
const tableTimes = rows<{ time: string }>(sql`SELECT time FROM caffeine ORDER BY time`)
const known = rows<{ path: string }>(
  sql`SELECT path FROM raw_files WHERE path LIKE 'caffeine/%' ORDER BY path`
)

// The test clock: frozen at 1970-01-01T00:00:00Z (01:00 in Paris)
layer(TestLayer)('Caffeine', (test) => {
  test.effect(
    'writes each intake to its own file, ingests it, and today counts the nights before',
    () =>
      Effect.gen(function* () {
        const caffeine = yield* Caffeine
        // Refused before anything is written
        for (const input of [
          { kind: 'custom' },
          { kind: 'espresso', mg: 9500 },
          { kind: 'espresso', time: '02:00' },
          { kind: 'espresso', day: '1969-12-31' },
        ] as const) {
          expect(Exit.isFailure(yield* caffeine.log(input).pipe(Effect.exit))).toBe(true)
        }
        expect(yield* files).toStrictEqual([])

        // 23:00 in Paris two days back, 26 h ago: 160·2^(−26/5) = 4.35 mg still in the body
        const old = yield* caffeine.log({ kind: 'monster', day: '1969-12-30', time: '23:00' })
        const before = yield* caffeine.today
        expect(before.now_mg).toBe(4)
        expect(before.intakes).toStrictEqual([])
        // No nights: 23:30, and the sleep analysis's reason
        expect(before.bedtime.clock).toBe('23:30')
        expect(before.bedtime_source).toStrictEqual({
          kind: 'default',
          reason:
            "Pas assez de nuits : aucune tranche de durée n'a 5 nuits avec un score, 0 réveil en semaine sur les 5 qu'il faut, pas de temps d'éveil mesuré.",
        })
        // The page's history line, from today's midnight: 23:30 and 13:52
        expect(yield* caffeine.page).toMatchObject({ bedtime_min: 1410, cutoff_min: 832 })

        const first = yield* caffeine.log({ kind: 'espresso' })
        expect(first).toStrictEqual({ time: '1970-01-01T00:00:00.000Z', kind: 'espresso', mg: 63 })
        // The same millisecond: the next one, never over the first
        const second = yield* caffeine.log({ kind: 'custom', mg: 150, note: 'gel' })
        expect(second.time).toBe('1970-01-01T00:00:00.001Z')
        // 00:15 in Paris
        const earlier = yield* caffeine.log({ kind: 'black_tea', time: '00:15' })
        expect(earlier.time).toBe('1969-12-31T23:15:00.000Z')
        expect(yield* files).toStrictEqual([
          '1970-01-01T00-00-00.000Z.json',
          '1970-01-01T00-00-00.001Z.json',
        ])
        expect(
          yield* rows(sql`SELECT time, day, kind, mg, note FROM caffeine ORDER BY time`)
        ).toStrictEqual([
          { time: old.time, day: '1969-12-30', kind: 'monster', mg: 160, note: null },
          { time: earlier.time, day: '1970-01-01', kind: 'black_tea', mg: 47, note: null },
          { time: first.time, day: '1970-01-01', kind: 'espresso', mg: 63, note: null },
          { time: second.time, day: '1970-01-01', kind: 'custom', mg: 150, note: 'gel' },
        ])

        const today = yield* caffeine.today
        expect(today.total_mg).toBe(260)
        expect(Arr.map(today.intakes, (intake) => intake.clock)).toStrictEqual([
          '00:15',
          '01:00',
          '01:00',
        ])
        // No night stored for today: the watch has not synced it
        expect(today.short_night).toStrictEqual({ kind: 'unknown' })
      })
  )

  test.effect('deletes an intake, file and row; the ingest drops one deleted by hand', () =>
    Effect.gen(function* () {
      const caffeine = yield* Caffeine
      const ingest = yield* Ingest
      const [a, b, c] = yield* Effect.all(
        Arr.map(['00:20', '00:30', '00:40'], (time) => caffeine.log({ kind: 'filter', time }))
      )
      if (a === undefined || b === undefined || c === undefined) {
        throw new Error('not logged')
      }

      expect(yield* caffeine.remove(a.time)).toStrictEqual(a)
      // Gone twice: nothing left to delete
      const again = yield* caffeine.remove(a.time).pipe(Effect.flip)
      expect(again._tag).toBe('CaffeineNotFound')

      // By hand, then the next ingest
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      yield* fs.remove(
        path.join(yield* directory, '..', '1969', `${Str.replaceAll(b.time, ':', '-')}.json`)
      )
      yield* ingest.run()

      const times = Arr.map(yield* tableTimes, (row) => row.time)
      expect(times).toContain(c.time)
      expect(times).not.toContain(a.time)
      expect(times).not.toContain(b.time)
      const paths = Arr.map(yield* known, (row) => row.path)
      expect(Arr.some(paths, (path) => Str.includes(path, Str.replaceAll(a.time, ':', '-')))).toBe(
        false
      )
      expect(Arr.some(paths, (path) => Str.includes(path, Str.replaceAll(b.time, ':', '-')))).toBe(
        false
      )
    })
  )

  test.effect('refuses a file not named by its time, and still ingests the others', () =>
    Effect.gen(function* () {
      const ingest = yield* Ingest
      const time = '1970-01-01T00:00:00.000Z' as Instant
      // A copy of an intake under another name: its time would be taken twice
      yield* put('caffeine/1970/copy.json', { time, kind: 'espresso', mg: 63 })
      const other = '1970-01-01T00:05:00.000Z' as Instant
      yield* put(intakePath(other), { time: other, kind: 'espresso', mg: 63 })
      const summary = yield* ingest.run()
      expect(summary.errors).toStrictEqual([
        `caffeine/1970/copy.json: not a caffeine intake: its name is not its time (${time})`,
      ])
      expect(Arr.map(yield* tableTimes, (row) => row.time)).toContain(other)
    })
  )

  test.effect('never writes two intakes at once over each other', () =>
    Effect.gen(function* () {
      const caffeine = yield* Caffeine
      const logged = yield* Effect.all(
        [caffeine.log({ kind: 'cola' }), caffeine.log({ kind: 'cola' })],
        { concurrency: 'unbounded' }
      )
      expect(new Set(Arr.map(logged, (intake) => intake.time)).size).toBe(2)
    })
  )
})

// Two weeks of nights to 1970-01-01, asleep 23:00 to 07:00 Paris (UTC+1): enough for a plan
const nights = Effect.forEach(
  Array.from({ length: 14 }, (_, index) => addDays('1970-01-01', -index)),
  (day) =>
    rows(sql`
      INSERT INTO daily (day, sleep_start, sleep_end, sleep_s, awake_s, sleep_score)
      VALUES (${day}, ${`${addDays(day, -1)}T22:00:00.000Z`}, ${`${day}T06:00:00.000Z`},
        27000, 1800, 80)`)
)

layer(TestLayer)('Caffeine, with a sleep plan', (test) => {
  test.effect('aims at tonight’s bedtime of the sleep analysis, and says so', () =>
    Effect.gen(function* () {
      yield* nights
      const { plan } = yield* Stats.use((stats) => stats.sleepInsights(INSIGHT_MIN_DAYS))
      if (plan.kind !== 'plan') {
        return expect.fail(`no plan: ${plan.reason}`)
      }
      const caffeine = yield* Caffeine
      const today = yield* caffeine.today
      expect(today.bedtime_source).toStrictEqual({ kind: 'tonight' })
      expect(today.bedtime.clock).toBe(clock(plan.tonight.bed_min))
      // 7 h 30 asleep last night
      expect(today.short_night).toStrictEqual({ kind: 'fine', sleep_h: 7.5 })
      expect((yield* caffeine.page).bedtime_min).toBe(plan.tonight.bed_min + 720)
    })
  )
})

layer(TestLayer)('Caffeine, after a short night', (test) => {
  test.effect('warns on the card, today and on the page, from the second intake', () =>
    Effect.gen(function* () {
      // 6 h 04 asleep, the night ending this morning (1970-01-01)
      yield* rows(sql`
        INSERT INTO daily (day, sleep_start, sleep_end, sleep_s)
        VALUES ('1970-01-01', '1969-12-31T23:00:00.000Z', '1970-01-01T05:04:00.000Z', 21840)`)
      const caffeine = yield* Caffeine
      yield* caffeine.log({ kind: 'double_espresso', time: '00:10' })
      expect((yield* caffeine.today).short_night).toStrictEqual({
        kind: 'short',
        sleep_h: 6.06,
        warning: false,
      })
      yield* caffeine.log({ kind: 'double_espresso' })
      const warned = { kind: 'short', sleep_h: 6.06, warning: true }
      expect((yield* caffeine.today).short_night).toStrictEqual(warned)
      expect((yield* caffeine.page).today.short_night).toStrictEqual(warned)
    })
  )
})
