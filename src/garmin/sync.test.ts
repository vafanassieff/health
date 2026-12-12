import * as NodeServices from '@effect/platform-node/NodeServices'
import { expect, layer } from '@effect/vitest'
import {
  DateTime,
  Effect,
  Fiber,
  FileSystem,
  Option,
  Path,
  String as Str,
  Array as Arr,
} from 'effect'
import yazl from 'yazl'

import {
  apiSummary,
  dailyFile,
  dataDir,
  exerciseSetsAnswer,
  fitRun,
  rows,
  sql,
  testLayer,
} from '../../test/fixtures.ts'
import { fakeGarmin, inHours, json, jwt } from '../../test/garmin.ts'
import type { FakeRequest } from '../../test/garmin.ts'
import { Garmin } from '../app.ts'
import { addDays, monthEnd, months, parisToday } from '../days.ts'

import { GarminSession } from './session.ts'
import { ALL, fitOfZip, GarminSync } from './sync.ts'

const zipOf = (name: string, bytes: Uint8Array) =>
  Effect.callback<Uint8Array>((resume) => {
    const zip = new yazl.ZipFile()
    zip.addBuffer(Buffer.from(bytes), name)
    zip.end()
    const parts: Array<Buffer> = []
    zip.outputStream.on('data', (part: Buffer) => parts.push(part))
    zip.outputStream.on('end', () => resume(Effect.succeed(new Uint8Array(Buffer.concat(parts)))))
    zip.outputStream.on('error', (error) => resume(Effect.die(error)))
  })

const first = jwt({ exp: inHours(20), client_id: 'client' })
const second = jwt({ exp: inHours(24), client_id: 'client' })

// Garmin Connect for one day `today`: one run, its FIT file (zipped), the day's wellness, a workout
// planned. The first API call is refused once (401): the token is refreshed, then the call made again.
const connect = (today: string, zip: Uint8Array, refuse: 'once' | 'always') => {
  let refused = false
  return ({ url, headers, body }: FakeRequest): Response => {
    const path = url.pathname
    if (url.host === 'diauth.garmin.com') {
      expect(new URLSearchParams(body).get('refresh_token')).toBe('refresh-1')
      return refuse === 'always'
        ? json({ error: 'invalid_grant' }, { status: 400 })
        : json({ access_token: second, refresh_token: 'refresh-2' })
    }
    if (!refused || refuse === 'always') {
      refused = true
      expect(headers['authorization']).toBe(`Bearer ${first}`)
      return json({ message: 'Token is not active' }, { status: 401 })
    }
    expect(headers['authorization']).toBe(`Bearer ${second}`)
    const day = dailyFile(today)
    if (path === '/userprofile-service/socialProfile') {
      return json({ displayName: 'runner-1', fullName: 'Test Runner' })
    }
    if (path === '/activitylist-service/activities/search/activities') {
      return json(
        url.searchParams.get('start') === '0'
          ? [
              apiSummary(42, {
                startTimeLocal: `${today} 07:12:40`,
                startTimeGMT: `${today} 06:12:40`,
                gear: undefined,
              }),
              // A strength session: its exercise sets too (no FIT file here)
              apiSummary(43, {
                activityName: 'Renfo A',
                activityType: { typeId: 13, typeKey: 'strength_training' },
                startTimeLocal: `${today} 06:00:00`,
                startTimeGMT: `${today} 05:00:00`,
                distance: null,
                gear: undefined,
              }),
            ]
          : []
      )
    }
    if (path === '/download-service/files/activity/42') {
      return new Response(Buffer.from(zip))
    }
    if (path === '/download-service/files/activity/43') {
      return new Response(null, { status: 404 })
    }
    if (path === '/activity-service/activity/43/exerciseSets') {
      return json(exerciseSetsAnswer(43))
    }
    if (path === '/gear-service/gear/filterGear') {
      return json([{ displayName: 'Road Shoes' }])
    }
    if (path === '/usersummary-service/usersummary/daily/runner-1') {
      return json(day.stats)
    }
    if (path === '/wellness-service/wellness/dailySleepData/runner-1') {
      return json(day.sleep)
    }
    if (path === `/hrv-service/hrv/${today}`) {
      return json(day.hrv)
    }
    if (path === `/metrics-service/metrics/trainingreadiness/${today}`) {
      return json(day.training_readiness)
    }
    if (
      Str.startsWith(path, '/hrv-service/') ||
      Str.startsWith(path, '/metrics-service/metrics/trainingreadiness/')
    ) {
      return new Response(null, { status: 204 })
    }
    if (Str.startsWith(path, '/metrics-service/')) {
      return json([])
    }
    if (path === '/weight-service/weight/dateRange') {
      return json({
        startDate: url.searchParams.get('startDate'),
        endDate: url.searchParams.get('endDate'),
        dateWeightList: [],
      })
    }
    if (Str.startsWith(path, '/calendar-service/')) {
      return json({
        calendarItems: [
          { id: 1, itemType: 'workout', workoutId: 7, date: addDays(today, 1), title: 'Steady 30' },
          { id: 2, itemType: 'workout', workoutId: 7, date: addDays(today, 2), title: 'Steady 30' },
        ],
      })
    }
    if (path === '/workout-service/workout/7') {
      return json({ workoutName: 'Steady 30', workoutSegments: [] })
    }
    if (
      Str.startsWith(path, '/usersummary-service/') ||
      Str.startsWith(path, '/wellness-service/')
    ) {
      return json(null)
    }
    return new Response(`unexpected ${path}`, { status: 500 })
  }
}

const garminLayer = (handle: (request: FakeRequest) => Response | Promise<Response>) => {
  const garmin = fakeGarmin(handle)
  return {
    log: garmin.log,
    layer: testLayer(Garmin, garmin.layer),
  }
}

const saveSession = GarminSession.use((session) =>
  session.save(
    { di_token: first, di_refresh_token: 'refresh-1', di_client_id: 'client' },
    { display_name: 'runner-1', full_name: 'Test Runner' }
  )
)

let today = ''
let zip: Uint8Array = new Uint8Array()
const prepare = Effect.gen(function* () {
  today = yield* parisToday
  const start = DateTime.toDateUtc(DateTime.makeUnsafe(`${today}T06:12:40Z`))
  zip = yield* zipOf('42_ACTIVITY.fit', fitRun({ start }))
})

// One handler per layer, made at its first request (once today is known)
const lazily = (refuse: 'once' | 'always') => {
  let handle: ((request: FakeRequest) => Response) | undefined
  return (request: FakeRequest) => {
    handle ??= connect(today, zip, refuse)
    return handle(request)
  }
}

const ok = garminLayer(lazily('once'))

// The real clock: the sync's days are today's
layer(ok.layer, { excludeTestServices: true })('GarminSync', (test) => {
  test.effect('syncs Garmin Connect into data/ and SQLite, refreshing a refused token', () =>
    Effect.gen(function* () {
      yield* prepare
      const sync = yield* GarminSync
      expect((yield* sync.run()).error).toBe('no Garmin session: log in first')
      yield* saveSession
      const outcome = yield* sync.run({ since: today })
      expect(outcome).toMatchObject({
        ok: true,
        logged_out: false,
        account: 'Test Runner',
        since: today,
        warnings: [],
      })
      // FIT, 2 summaries, the strength session's sets, the day, a body month, the calendar's
      // months, the workout once
      const calendarMonths = months(
        `${Str.slice(addDays(`${Str.slice(today, 0, 7)}-01`, -1), 0, 7)}-01`,
        addDays(`${Str.slice(today, 0, 7)}-01`, 62)
      ).length
      expect(outcome.files_written).toBe(7 + calendarMonths)

      const [activity] = yield* rows(
        sql`SELECT id, day, sport, gear, distance_m FROM activities WHERE id = 42`
      )
      expect(activity).toMatchObject({ id: 42, day: today, sport: 'running', gear: 'Road Shoes' })
      expect((yield* rows(sql`SELECT count(*) AS n FROM samples`))[0]).toStrictEqual({ n: 1201 })
      expect(
        yield* rows(sql`SELECT activity_id, exercise_name, weight_kg, source FROM strength_sets
          WHERE idx = 0`)
      ).toStrictEqual([
        {
          activity_id: 43,
          exercise_name: 'DUMBBELL_BULGARIAN_SPLIT_SQUAT',
          weight_kg: 12,
          source: 'connect',
        },
      ])
      const [night] = yield* rows(sql`SELECT day, hrv, sleep_s, readiness FROM daily`)
      expect(night).toStrictEqual({ day: today, hrv: 52, sleep_s: 26_400, readiness: 88 })
      expect(yield* rows(sql`SELECT day, name FROM planned_workouts ORDER BY day`)).toStrictEqual([
        { day: addDays(today, 1), name: 'Steady 30' },
        { day: addDays(today, 2), name: 'Steady 30' },
      ])
      expect(yield* rows(sql`SELECT ok, logged_out, account FROM sync_runs`)).toStrictEqual([
        { ok: 1, logged_out: 0, account: 'Test Runner' },
      ])
      // Read back: SQLite's 0/1 as booleans
      expect(yield* sync.recent(5)).toMatchObject([
        {
          id: 1,
          ok: true,
          logged_out: false,
          account: 'Test Runner',
          since: today,
          warnings: null,
          error: null,
        },
      ])
      expect(
        Arr.filter(ok.log, (request) => request.url.pathname === '/workout-service/workout/7')
      ).toHaveLength(1)

      // The refreshed session, saved 0600
      const session = yield* GarminSession
      const saved = Option.getOrThrow(yield* session.load)
      expect(saved).toMatchObject({ di_token: second, di_refresh_token: 'refresh-2' })
      const fs = yield* FileSystem.FileSystem
      expect((yield* fs.stat(session.path)).mode & 0o777).toBe(0o600)

      // Again: the FIT file is not downloaded twice
      yield* sync.run({ since: today })
      expect(
        Arr.filter(
          ok.log,
          (request) => request.url.pathname === '/download-service/files/activity/42'
        )
      ).toHaveLength(1)
      // The runs, newest first
      expect(Arr.map(yield* sync.recent(5), (run) => run.id)).toStrictEqual([2, 1])
      expect(yield* sync.recent(1)).toHaveLength(1)
    })
  )
})

const refused = garminLayer(lazily('always'))

layer(refused.layer, { excludeTestServices: true })('GarminSync, logged out', (test) => {
  test.effect('says so when Garmin refuses the session', () =>
    Effect.gen(function* () {
      yield* prepare
      yield* saveSession
      const outcome = yield* GarminSync.use((sync) => sync.run())
      expect(outcome.ok).toBe(false)
      expect(outcome.logged_out).toBe(true)
      expect(outcome.error).toContain('log in again')
      expect(yield* rows(sql`SELECT ok, logged_out FROM sync_runs`)).toStrictEqual([
        { ok: 0, logged_out: 1 },
      ])
      const sync = yield* GarminSync
      expect(yield* sync.recent(5)).toMatchObject([{ ok: false, logged_out: true }])

      // That session is not tried again: sync_now answers at once, nothing woken
      expect(yield* sync.syncNow('10 seconds')).toStrictEqual({
        _tag: 'LoggedOut',
        reason: 'refused',
      })
      // A new login: the loop runs it, Garmin refuses it too, and the wait says so
      yield* saveSession
      const loop = yield* Effect.forkChild(sync.loop)
      expect(yield* sync.syncNow('10 seconds')).toMatchObject({
        _tag: 'Finished',
        joined: false,
        outcome: { ok: false, logged_out: true },
      })
      expect(yield* sync.syncNow('10 seconds')).toStrictEqual({
        _tag: 'LoggedOut',
        reason: 'refused',
      })
      yield* Fiber.interrupt(loop)
    })
  )
})

// A Garmin with nothing new; the profile, each run's first call, held until open()
const held = () => {
  const gate = Promise.withResolvers<undefined>()
  const reached = Promise.withResolvers<undefined>()
  return {
    handle: ({ url }: FakeRequest): Response | Promise<Response> => {
      if (url.pathname === '/userprofile-service/socialProfile') {
        reached.resolve(undefined)
        return gate.promise.then(() => json({ displayName: 'runner-1', fullName: 'Test Runner' }))
      }
      if (Str.startsWith(url.pathname, '/calendar-service/')) {
        return json({ calendarItems: [] })
      }
      return json(null)
    },
    reached: () => reached.promise,
    open: () => gate.resolve(undefined),
  }
}

const garmin = held()
const slow = garminLayer(garmin.handle)

layer(slow.layer, { excludeTestServices: true })('GarminSync.syncNow', (test) => {
  test.effect(
    'waits for the run going on, past its timeout too, then wakes the loop for one more',
    () =>
      Effect.gen(function* () {
        const sync = yield* GarminSync
        expect(yield* sync.syncNow('10 seconds')).toStrictEqual({
          _tag: 'LoggedOut',
          reason: 'no_session',
        })
        yield* saveSession
        const loop = yield* Effect.forkChild(sync.loop)
        // The loop's first run, held at Garmin
        yield* Effect.promise(garmin.reached)
        expect(yield* sync.running).toBe(true)
        // Not over in time: it goes on, nothing stacked after it
        expect(yield* sync.syncNow('50 millis')).toStrictEqual({
          _tag: 'TimedOut',
          joined: true,
          running: true,
        })
        // Waited for to its end: started at once, it reads the run going on before Garmin answers
        const joined = yield* Effect.forkChild(sync.syncNow('10 seconds'), {
          startImmediately: true,
        })
        garmin.open()
        expect(yield* Fiber.join(joined)).toMatchObject({
          _tag: 'Finished',
          joined: true,
          outcome: { ok: true, logged_out: false, account: 'Test Runner' },
        })
        // None going on: the loop woken (not due for an hour) and its run waited for
        expect(yield* sync.syncNow('10 seconds')).toMatchObject({
          _tag: 'Finished',
          joined: false,
          outcome: { ok: true },
        })
        // Two runs: the waits started none of their own
        expect(yield* rows(sql`SELECT count(*) AS n FROM sync_runs`)).toStrictEqual([{ n: 2 }])
        expect(
          Arr.filter(
            slow.log,
            (request) => request.url.pathname === '/userprofile-service/socialProfile'
          )
        ).toHaveLength(2)
        yield* Fiber.interrupt(loop)
      })
  )

  test.effect('times out when no run starts, the loop asleep', () =>
    Effect.gen(function* () {
      expect(yield* GarminSync.use((sync) => sync.syncNow('50 millis'))).toStrictEqual({
        _tag: 'TimedOut',
        joined: false,
        running: false,
      })
    })
  )
})

// The whole history: two runs, today and 3 days back; yesterday's HRV fails
const history = (request: FakeRequest): Promise<Response> => {
  const { url } = request
  const path = url.pathname
  const oldest = addDays(today, -3)
  if (path === '/userprofile-service/socialProfile') {
    return Promise.resolve(json({ displayName: 'runner-1', fullName: 'Test Runner' }))
  }
  if (path === '/activitylist-service/activities/search/activities') {
    return Promise.resolve(
      json(
        url.searchParams.get('start') === '0'
          ? [
              apiSummary(42, { startTimeLocal: `${today} 07:12:40` }),
              apiSummary(41, { startTimeLocal: `${oldest} 07:12:40` }),
            ]
          : []
      )
    )
  }
  if (path === `/hrv-service/hrv/${addDays(today, -1)}`) {
    return Promise.resolve(new Response('bad request', { status: 400 }))
  }
  if (Str.startsWith(path, '/download-service/')) {
    return Promise.resolve(new Response(null, { status: 404 }))
  }
  if (Str.startsWith(path, '/calendar-service/')) {
    return Promise.resolve(json({ calendarItems: [] }))
  }
  return Promise.resolve(json(null))
}

const whole = garminLayer(history)

layer(whole.layer, { excludeTestServices: true })('GarminSync, the whole history', (test) => {
  test.effect('starts at the oldest activity, leaves a failed day to fetch again', () =>
    Effect.gen(function* () {
      yield* prepare
      yield* saveSession
      const sync = yield* GarminSync
      expect(yield* sync.backfilling).toBe(false)
      yield* sync.backfill
      expect(yield* sync.backfilling).toBe(true)
      const outcome = yield* sync.run({ since: ALL })
      expect(outcome).toMatchObject({ ok: true, since: addDays(today, -3) })
      expect(outcome.warnings).toStrictEqual([expect.stringContaining(`hrv ${addDays(today, -1)}`)])
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const root = yield* dataDir
      const written = (day: string) =>
        fs.exists(path.join(root, 'connect/daily', Str.slice(day, 0, 4), `${day}.json`))
      expect(
        yield* Effect.forEach([-3, -2, -1, 0], (days) => written(addDays(today, days)))
      ).toStrictEqual([true, true, false, true])
    })
  )
})

layer(NodeServices.layer)('sync helpers', (test) => {
  test('steps through months', () => {
    expect(months('2026-11-15', '2027-01-02')).toStrictEqual([
      '2026-11-01',
      '2026-12-01',
      '2027-01-01',
    ])
    expect(monthEnd('2028-02-01')).toBe('2028-02-29')
  })

  test.effect('takes the FIT file out of a download', () =>
    Effect.gen(function* () {
      const fit = yield* zipOf('1_ACTIVITY.fit', new Uint8Array([1, 2, 3]))
      expect(yield* fitOfZip(fit)).toStrictEqual(new Uint8Array([1, 2, 3]))
      const other = yield* zipOf('1.gpx', new Uint8Array([1]))
      expect(yield* fitOfZip(other)).toBeNull()
    })
  )
})
