import { expect, layer } from '@effect/vitest'
import {
  Array as Arr,
  DateTime,
  Effect,
  FileSystem,
  Layer,
  Path,
  Schema,
  String as Str,
} from 'effect'

import {
  apiSummary,
  dailyFile,
  dataDir,
  exerciseSetsAnswer,
  fitRun,
  noStride,
  put,
  rows,
  sql,
  testLayer,
} from '../test/fixtures.ts'

import { Ingest, Storage } from './ingest.ts'
import { Tools } from './tools.ts'

const TestLayer = testLayer(Tools.layer.pipe(Layer.provideMerge(Storage)))

const run = (options?: { readonly rebuild?: boolean }) =>
  Ingest.use((ingest) => ingest.run(options))

// A file of data/ modified `seconds` from now: the next pass reads it again
const touch = Effect.fn(function* (file: string, seconds: number) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const now = yield* DateTime.now
  yield* fs.utimes(
    path.join(yield* dataDir, file),
    DateTime.toDate(now),
    DateTime.toDate(DateTime.add(now, { seconds }))
  )
})

const start = (instant: string) => DateTime.toDate(DateTime.makeUnsafe(instant))

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))

layer(TestLayer, { excludeTestServices: true })('Ingest', (test) => {
  test.effect('builds an activity from its FIT file and its summary, then only reads changes', () =>
    Effect.gen(function* () {
      yield* put('fit/2026/101.fit', fitRun())
      yield* put('connect/activities/2026/101.json', apiSummary(101))
      // A summary without FIT file (a manual activity), and an export's summary the API's beats
      yield* put(
        'connect/activities/2026/102.json',
        apiSummary(102, {
          startTimeGMT: '2026-10-30 07:00:00',
          startTimeLocal: '2026-10-30 08:00:00',
        })
      )
      yield* put('connect/activities/2026/101.export.json', {
        activityId: 101,
        name: 'old',
        activityType: 'running',
        startTimeGmt: 0,
        startTimeLocal: 0,
      })
      yield* put('connect/daily/2026/2026-10-31.json', dailyFile('2026-10-31'))
      yield* put('fit/2026/.103.fit.partial', 'half a file')

      const first = yield* run()
      expect(first).toMatchObject({ files: 5, activities: 2, days: 1, errors: [] })
      expect(
        yield* rows(sql`SELECT id, name, sport, day, start_local, moving_s, distance_m, training_load,
          avg_cadence, hr_z4_s, gear, fit_file FROM activities ORDER BY id`)
      ).toStrictEqual([
        {
          id: 101,
          name: 'Morning Run - Easy 20',
          sport: 'running',
          day: '2026-10-31',
          start_local: '2026-10-31T07:12:40',
          // Connect's moving time, the FIT file's distance
          moving_s: 1190,
          distance_m: 3600,
          training_load: 81.2,
          avg_cadence: 161,
          hr_z4_s: 500,
          gear: 'Road Shoes',
          fit_file: 'fit/2026/101.fit',
        },
        expect.objectContaining({ id: 102, day: '2026-10-30', fit_file: null, distance_m: 3600 }),
      ])
      expect(
        yield* rows(sql`SELECT count(*) AS n FROM samples WHERE activity_id = 101`)
      ).toStrictEqual([{ n: 1201 }])
      expect(yield* rows(sql`SELECT count(*) AS n FROM laps`)).toStrictEqual([{ n: 2 }])
      expect(
        yield* rows(sql`SELECT pace_min_km, z4_min FROM activity_summary WHERE id = 101`)
      ).toStrictEqual([{ pace_min_km: '5:33', z4_min: 8.3 }])
      // The run's stride: the activity's, a lap's, a second's (none on the first), and the view's
      // in the digits Garmin Connect shows
      const stride = {
        avg_ground_contact_ms: 272.9,
        avg_vertical_oscillation_cm: 9.42,
        avg_vertical_ratio_pct: 9.14,
        avg_step_length_m: 1.0326,
      }
      expect(
        yield* rows(sql`SELECT avg_ground_contact_ms, avg_vertical_oscillation_cm,
          avg_vertical_ratio_pct, avg_step_length_m FROM activities ORDER BY id`)
      ).toStrictEqual([
        stride,
        // No FIT file: no stride
        {
          avg_ground_contact_ms: null,
          avg_vertical_oscillation_cm: null,
          avg_vertical_ratio_pct: null,
          avg_step_length_m: null,
        },
      ])
      expect(
        yield* rows(sql`SELECT avg_ground_contact_ms, avg_vertical_oscillation_cm,
          avg_vertical_ratio_pct, avg_step_length_m FROM laps WHERE idx = 1`)
      ).toStrictEqual([stride])
      expect(
        yield* rows(sql`SELECT t, ground_contact_ms, vertical_oscillation_cm, vertical_ratio_pct,
          step_length_m FROM samples WHERE t IN (0, 600) ORDER BY t`)
      ).toStrictEqual([
        { t: 0, ...noStride },
        {
          t: 600,
          ground_contact_ms: 272,
          vertical_oscillation_cm: 9.42,
          vertical_ratio_pct: 9.14,
          step_length_m: 1.032,
        },
      ])
      const shown = {
        ground_contact_ms: 273,
        vertical_oscillation_cm: 9.4,
        vertical_ratio_pct: 9.1,
        step_length_m: 1.03,
      }
      expect(
        yield* rows(sql`SELECT ground_contact_ms, vertical_oscillation_cm, vertical_ratio_pct,
          step_length_m FROM activity_summary WHERE id = 101`)
      ).toStrictEqual([shown])

      expect(yield* run()).toMatchObject({ files: 0, activities: 0 })

      // Renamed in Garmin Connect: the summary changes, the activity is rebuilt, samples kept
      yield* put('connect/activities/2026/101.json', apiSummary(101, { activityName: 'Renamed' }))
      yield* touch('connect/activities/2026/101.json', 5)
      expect(yield* run()).toMatchObject({ files: 1, activities: 1 })
      expect(yield* rows(sql`SELECT name FROM activities WHERE id = 101`)).toStrictEqual([
        { name: 'Renamed' },
      ])
      expect(yield* rows(sql`SELECT count(*) AS n FROM samples`)).toStrictEqual([{ n: 1201 }])

      const tools = yield* Tools
      const activity = yield* tools.getActivity({ id: 101 })
      // The route's polyline only when asked: it is long
      expect(activity).not.toHaveProperty('polyline')
      expect(yield* tools.getActivity({ id: 101, polyline: true })).toHaveProperty('polyline')
      expect(activity).toMatchObject({
        name: 'Renamed',
        decoupling_pct: expect.any(Number),
        ...shown,
        laps: [shown, shown],
        // From the samples: the watch's own 1.032 m a step
        km_splits: [
          { km: 1, ...shown, ground_contact_ms: 272 },
          { km: 2, ...shown, ground_contact_ms: 272 },
          { km: 3, ...shown, ground_contact_ms: 272 },
          { km: 4, ...shown, ground_contact_ms: 272 },
        ],
      })
      const minutes = yield* tools.getActivity({ id: 101, samples: 'minute' })
      expect(minutes?.['per_minute']).toContainEqual(
        expect.objectContaining({ minute: 5, ...shown, ground_contact_ms: 272 })
      )
      expect(yield* tools.compareRuns([101])).toMatchObject([{ id: 101, ...shown }])
      expect(yield* tools.listActivities({})).toMatchObject([{ id: 101, ...shown }, { id: 102 }])
      const readiness = yield* tools.dailyReadiness({ day: '2026-10-31', days: 1 })
      expect(readiness).toMatchObject({
        days: [{ day: '2026-10-31', readiness: 88, hrv: 52, sleep_h: 7.33 }],
      })

      expect(yield* tools.syncStatus).toMatchObject({
        last_success_at: null,
        last_runs: [],
        latest_activity: '2026-10-31T07:12:40',
        latest_sleep: '2026-10-31',
      })

      const rebuilt = yield* run({ rebuild: true })
      expect(rebuilt).toMatchObject({ files: 5, activities: 2, days: 1 })
      // A page at a time, newest first
      const ids = (page: { limit: number; offset?: number }) =>
        Effect.map(
          tools.listActivities(page),
          Arr.map((row) => row['id'])
        )
      const both = yield* ids({ limit: 2 })
      expect(both).toHaveLength(2)
      expect(yield* ids({ limit: 1, offset: 1 })).toStrictEqual([both[1]])
      expect(yield* ids({ limit: 1, offset: 2 })).toStrictEqual([])
    })
  )

  test.effect('files a strength session’s sets: the FIT file’s, then Connect’s over them', () =>
    Effect.gen(function* () {
      const strength = {
        activityName: 'Renfo A - lun 30/11 - Lourd et lent',
        activityType: { typeId: 13, typeKey: 'strength_training' },
        startTimeLocal: '2026-11-30 19:00:00',
        startTimeGMT: '2026-11-30 18:00:00',
        distance: null,
      }
      yield* put(
        'fit/2026/7001.fit',
        fitRun({
          start: start('2026-11-30T18:00:00Z'),
          sport: 'training',
          sets: [{ category: 'lunge', subtype: 7, reps: 10, weight: 12.5, duration: 48 }],
        })
      )
      yield* put('connect/activities/2026/7001.json', apiSummary(7001, strength))
      yield* run()
      const sets = sql`SELECT idx, category, exercise_name, reps, weight_kg, duration_s, source
        FROM strength_sets WHERE activity_id = 7001 ORDER BY idx`
      expect(yield* rows(sets)).toStrictEqual([
        {
          idx: 0,
          category: 'LUNGE',
          exercise_name: 'BARBELL_BULGARIAN_SPLIT_SQUAT',
          reps: 10,
          weight_kg: 12.5,
          duration_s: 48,
          source: 'fit',
        },
      ])
      expect(yield* rows(sql`SELECT sport FROM activities WHERE id = 7001`)).toStrictEqual([
        { sport: 'strength_training' },
      ])

      // The sync fetched Connect's exercise sets (corrected there): they replace the watch's
      yield* put('connect/strength/2026/7001.json', exerciseSetsAnswer(7001))
      expect(yield* run()).toMatchObject({ files: 1, activities: 1, errors: [] })
      expect(
        Arr.map(yield* rows(sets), (set) => [set['exercise_name'], set['source']])
      ).toStrictEqual([
        ['DUMBBELL_BULGARIAN_SPLIT_SQUAT', 'connect'],
        ['SIDE_PLANK_WITH_FEET_ON_BENCH', 'connect'],
        [null, 'connect'],
      ])

      // Not Connect's answer: said so, the FIT file's sets back
      yield* put('connect/strength/2026/7001.json', { message: 'not found' })
      yield* touch('connect/strength/2026/7001.json', 5)
      expect((yield* run()).errors).toStrictEqual([
        'connect/strength/2026/7001.json: not exercise sets',
      ])
      expect(Arr.map(yield* rows(sets), (set) => set['source'])).toStrictEqual(['fit'])

      // Rebuilt from data/ alone
      yield* put('connect/strength/2026/7001.json', exerciseSetsAnswer(7001))
      yield* touch('connect/strength/2026/7001.json', 10)
      yield* run({ rebuild: true })
      expect(yield* rows(sql`SELECT count(*) AS n FROM strength_sets`)).toStrictEqual([{ n: 3 }])
    })
  )

  test.effect('records a broken file, and keeps going', () =>
    Effect.gen(function* () {
      yield* put('fit/2025/201.fit', 'not a fit file')
      yield* put('connect/daily/2025/2025-01-01.json', '{')
      const summary = yield* run()
      expect(summary.errors).toStrictEqual([
        'connect/daily/2025/2025-01-01.json: not a daily file',
        'fit/2025/201.fit: not a FIT file',
      ])
      expect(
        yield* rows(sql`SELECT path, error FROM raw_files WHERE error IS NOT NULL ORDER BY path`)
      ).toHaveLength(2)
    })
  )

  test.effect('keeps Garmin and Withings weigh-ins apart, Withings winning an instant', () =>
    Effect.gen(function* () {
      const garminMonth = (weights: ReadonlyArray<readonly [string, number]>) => ({
        startDate: '2024-03-01',
        endDate: '2024-03-31',
        dateWeightList: Arr.map(weights, ([at, grams]) => ({
          calendarDate: Str.slice(at, 0, 10),
          timestampGMT: Date.parse(at),
          weight: grams,
          sourceType: 'INDEX_SCALE',
        })),
      })
      const withingsMonth = (weights: ReadonlyArray<readonly [string, number]>) => ({
        month: '2024-03',
        timezone: 'Europe/Paris',
        measuregrps: Arr.map(weights, ([at, kg]) => ({
          date: Date.parse(at) / 1000,
          category: 1,
          attrib: 0,
          measures: [{ type: 1, value: kg * 100, unit: -2 }],
        })),
      })
      const weighIns = rows(
        sql`SELECT time, weight_kg, source FROM body WHERE day LIKE '2024-03-%' ORDER BY time`
      )
      // The same weigh-in at 07:00 in both, copied to Garmin by another app
      yield* put('withings/2024-03.json', withingsMonth([['2024-03-02T07:00:00Z', 70.1]]))
      yield* put(
        'connect/body/2024-03.json',
        garminMonth([
          ['2024-03-02T07:00:00Z', 70_000],
          ['2024-03-03T07:00:00Z', 69_800],
        ])
      )
      yield* run()
      const both = [
        { time: '2024-03-02T07:00:00.000Z', weight_kg: 70.1, source: 'WITHINGS' },
        { time: '2024-03-03T07:00:00.000Z', weight_kg: 69.8, source: 'INDEX_SCALE' },
      ]
      expect(yield* weighIns).toStrictEqual(both)

      // Garmin's month again: the Withings rows stay
      yield* touch('connect/body/2024-03.json', 5)
      yield* run()
      expect(yield* weighIns).toStrictEqual(both)

      // Withings' month again, a weigh-in more: it wins its instant whatever the order
      yield* put(
        'withings/2024-03.json',
        withingsMonth([
          ['2024-03-02T07:00:00Z', 70.1],
          ['2024-03-03T07:00:00Z', 69.9],
        ])
      )
      yield* touch('withings/2024-03.json', 10)
      yield* run()
      expect(yield* weighIns).toStrictEqual([
        both[0],
        { time: '2024-03-03T07:00:00.000Z', weight_kg: 69.9, source: 'WITHINGS' },
      ])

      // An export landing after them, with Garmin's copy of the same weigh-in: Withings' stays
      const withingsRows = [
        both[0],
        { time: '2024-03-03T07:00:00.000Z', weight_kg: 69.9, source: 'WITHINGS' },
      ]
      yield* put('export/zip/biometrics.json', {
        weights: [
          {
            timestampGMT: Date.parse('2024-03-02T07:00:00Z'),
            calendarDate: '2024-03-02',
            weight: 70_000,
            sourceType: 'INDEX_SCALE',
          },
        ],
      })
      yield* run()
      expect(yield* weighIns).toStrictEqual(withingsRows)

      // Rebuilt from the files: the same rows
      yield* run({ rebuild: true })
      expect(yield* weighIns).toStrictEqual(withingsRows)
    })
  )

  test.effect('files the journal: a note per file, its body as JSON, kept across a rebuild', () =>
    Effect.gen(function* () {
      const note = { time: '2024-04-02T18:30:00.000Z', day: '2024-04-02', text: 'Quadri raide' }
      const pinned = {
        time: '2024-04-03T07:00:00.000Z',
        day: '2024-04-03',
        text: 'Douleur vive 6/10',
        body: {
          structure: 'vastus_lateralis_r',
          side: 'right',
          point: [-0.12, 0.62, 0.03],
          pain: 6,
          kind: 'vive',
          when: ['descente', 'escaliers'],
          since: '2024-03-31',
        },
      }
      yield* put('journal/2024/2024-04-02T18-30-00.000Z.json', note)
      yield* put('journal/2024/2024-04-03T07-00-00.000Z.json', pinned)
      yield* put('journal/2024/broken.json', { day: '2024-04-02', text: '' })
      yield* put('journal/2024/bad-body.json', { ...pinned, body: { ...pinned.body, pain: 11 } })
      const summary = yield* run()
      expect(summary.errors).toStrictEqual([
        'journal/2024/bad-body.json: not a journal note',
        'journal/2024/broken.json: not a journal note',
      ])
      const notes = rows(sql`SELECT time, day, text, body FROM journal ORDER BY time`)
      const filed = [
        { ...note, body: null },
        { ...pinned, body: yield* encodeJson(pinned.body) },
      ]
      expect(yield* notes).toStrictEqual(filed)
      yield* run({ rebuild: true })
      expect(yield* notes).toStrictEqual(filed)
      // A file deleted: its row goes at the next pass
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      yield* fs.remove(path.join(yield* dataDir, 'journal/2024/2024-04-02T18-30-00.000Z.json'))
      yield* run()
      expect(yield* notes).toStrictEqual([filed[1]])
    })
  )

  test.effect('writes a long activity in more than one statement', () =>
    Effect.gen(function* () {
      // More samples than one INSERT can bind: 14 columns each, 32766 parameters a statement
      yield* put(
        'fit/2026/201.fit',
        fitRun({ start: start('2026-11-05T06:00:00Z'), seconds: 4000 })
      )
      expect(yield* run()).toMatchObject({ files: 1, activities: 1, errors: [] })
      expect(
        yield* rows(sql`SELECT count(*) AS n, min(t) AS first, max(t) AS last, count(DISTINCT t) AS seconds
          FROM samples WHERE activity_id = 201`)
      ).toStrictEqual([{ n: 4001, first: 0, last: 4000, seconds: 4001 }])
      expect(
        yield* rows(sql`SELECT count(step_length_m) AS stride FROM samples WHERE activity_id = 201`)
      ).toStrictEqual([{ stride: 4000 }])
      expect(
        yield* rows(sql`SELECT count(*) AS n FROM laps WHERE activity_id = 201`)
      ).toStrictEqual([{ n: 7 }])
    })
  )

  test.effect('reads a day again: what the file gives replaces, what it lacks stays', () =>
    Effect.gen(function* () {
      const day = '2026-11-06'
      const file = dailyFile(day)
      yield* put(`connect/daily/2026/${day}.json`, file)
      yield* run()
      const filed = rows(
        sql`SELECT steps, resting_hr, hrv, sleep_score, readiness FROM daily WHERE day = ${day}`
      )
      expect(yield* filed).toStrictEqual([
        { steps: 8420, resting_hr: 58, hrv: 52, sleep_score: 78, readiness: 88 },
      ])

      // The day's stats alone, with more steps: its night and its readiness are not erased
      yield* put(`connect/daily/2026/${day}.json`, {
        date: day,
        stats: { ...file.stats, totalSteps: 12_000 },
      })
      expect(yield* run()).toMatchObject({ files: 1, days: 1, errors: [] })
      expect(yield* filed).toStrictEqual([
        { steps: 12_000, resting_hr: 58, hrv: 52, sleep_score: 78, readiness: 88 },
      ])
    })
  )
})
