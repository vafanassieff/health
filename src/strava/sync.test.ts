import * as NodeServices from '@effect/platform-node/NodeServices'
import { expect, layer } from '@effect/vitest'
import {
  Array as Arr,
  Effect,
  Fiber,
  FileSystem,
  Latch,
  Layer,
  Option,
  Path,
  Schema,
  String as Str,
} from 'effect'
import { HttpClient } from 'effect/http'
import { TestClock } from 'effect/testing'

import { apiSummary, dataDir, fitRun, put, rows, sql, testLayer } from '../../test/fixtures.ts'
import { fakeGarmin, inHours, json, jwt } from '../../test/garmin.ts'
import type { FakeRequest } from '../../test/garmin.ts'
import { Strava } from '../app.ts'
import { Database } from '../db.ts'
import { GarminSession } from '../garmin/session.ts'
import { GarminSync } from '../garmin/sync.ts'
import { Ingest } from '../ingest.ts'

import { StravaSession } from './session.ts'
import { connectFromCallback, stravaStatus, StravaSync } from './sync.ts'

const CALLBACK = 'https://garmin.example.com/strava/callback'

// A fake Strava, its first access token refused: its token endpoint (`refresh` answers the
// refresh_token grant, the next pair of tokens by default), its uploads (`upload`, from the file's
// name or the upload asked again: made at once by default). Garmin answers what is not Strava's.
interface Fake {
  readonly refresh?: (body: URLSearchParams) => Response
  readonly upload?: (what: string) => Response
  readonly garmin?: (request: FakeRequest) => Response | Promise<Response>
}

const fileOf = (request: FakeRequest | undefined) => {
  const file = request?.form?.get('file')
  return file instanceof File ? file : null
}

// Each refresh hands the next pair of tokens, without the athlete
const rotate = (body: URLSearchParams) => {
  const n = Number(Str.split(body.get('refresh_token') ?? '', '-')[1] ?? 0) + 1
  return json({
    access_token: `access-${n}`,
    refresh_token: `refresh-${n}`,
    expires_at: inHours(6),
  })
}

const made = (id: number) => json({ id: 9, error: null, activity_id: id }, { status: 201 })

const strava =
  (fake: Fake) =>
  (request: FakeRequest): Response | Promise<Response> => {
    const path = request.url.pathname
    if (request.url.host !== 'www.strava.com') {
      return (fake.garmin ?? (() => new Response('unexpected', { status: 500 })))(request)
    }
    if (path === '/oauth/token') {
      const body = new URLSearchParams(request.body)
      expect(body.get('client_id')).toBe('strava-client')
      expect(body.get('client_secret')).toBe('strava-secret')
      if (body.get('grant_type') !== 'authorization_code') {
        return (fake.refresh ?? rotate)(body)
      }
      expect(body.get('code')).toBe('code-1')
      return json({
        access_token: 'access-1',
        refresh_token: 'refresh-1',
        expires_at: inHours(6),
        athlete: { id: 4242 },
      })
    }
    expect(Str.startsWith(path, '/api/v3/uploads')).toBe(true)
    if (request.headers['authorization'] === 'Bearer access-1') {
      return json({ message: 'Authorization Error' }, { status: 401 })
    }
    return (fake.upload ?? (() => made(999)))(fileOf(request)?.name ?? Str.slice(path, 16))
  }

const stravaLayer = (fake: Fake) => {
  const http = fakeGarmin(strava(fake))
  return {
    log: http.log,
    uploads: () => Arr.filter(http.log, (request) => request.form !== null),
    layer: testLayer(Strava, http.layer),
  }
}

const sessionPath = Effect.gen(function* () {
  const path = yield* Path.Path
  const database = yield* Database
  return path.join(path.dirname(database.path), 'session', 'strava.json')
})

// A session file as another process (or an earlier run) wrote it
const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))
const session = {
  access_token: 'access-1',
  refresh_token: 'refresh-1',
  athlete_id: '4242',
  expires_at: '2100-01-01T00:00:00.000Z',
  connected_at: '2026-10-31T00:00:00.000Z',
  saved_at: '2026-10-31T00:00:00.000Z',
}
const saveSession = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const file = yield* sessionPath
  yield* fs.makeDirectory(path.dirname(file), { recursive: true })
  yield* fs.writeFileString(file, yield* encodeJson(session))
})
const isRefresh = (request: FakeRequest) =>
  new URLSearchParams(request.body).get('grant_type') === 'refresh_token'

const saveGarminSession = GarminSession.use((garmin) =>
  garmin.save(
    {
      di_token: jwt({ exp: inHours(20), client_id: 'client' }),
      di_refresh_token: 'garmin-refresh',
      di_client_id: 'client',
    },
    null
  )
)

// Strava's consent asked, its state as the callback brings it back
const authorize = Effect.gen(function* () {
  const app = Option.getOrThrow((yield* StravaSession).app)
  return new URL(yield* app.authorize(CALLBACK)).searchParams.get('state')
})
const callback = (state: string | null, scope = 'read,activity:write') =>
  connectFromCallback({ code: 'code-1', state, scope, error: null })

const run = StravaSync.use((sync) => sync.run)
const watch = StravaSync.use((sync) => sync.watchGarmin)

// The tests' day, the clock at its first hour: what they record started since the connection
const setClock = TestClock.setTime(Date.parse('2026-10-31T00:00:00Z'))
// The files and the fake calls are real I/O, not the test clock's
const pause = TestClock.withLive(Effect.sleep('20 millis'))

// An effect to its end, the test clock moving on by two seconds while it waits
const hurried = Effect.fnUntraced(function* <A, E, R>(effect: Effect.Effect<A, E, R>) {
  const fiber = yield* Effect.forkChild(effect)
  yield* pause
  while (fiber.pollUnsafe() === undefined) {
    yield* TestClock.adjust('2 seconds')
    yield* pause
  }
  return yield* Fiber.join(fiber)
})

// A summary of the activity list, started at `hour` UTC
const summary = (id: number, hour: number, { day = '2026-10-31', typeKey = 'running' } = {}) => {
  const time = `${day} ${Str.padStart(String(hour), 2, '0')}:00:00`
  return apiSummary(id, {
    activityName: `Activity ${id}`,
    activityType: { typeId: 1, typeKey },
    startTimeGMT: time,
    startTimeLocal: time,
  })
}

const putFit = (id: number, hour: number, day = '2026-10-31') =>
  put(
    `fit/2026/${id}.fit`,
    fitRun({ start: `${day}T${Str.padStart(String(hour), 2, '0')}:00:00Z` })
  )

// An activity as the Garmin sync writes it, its FIT file unless it was entered by hand
const activity = Effect.fnUntraced(function* (
  id: number,
  hour: number,
  { fit = true, ...rest }: { day?: string; typeKey?: string; fit?: boolean } = {}
) {
  if (fit) {
    yield* putFit(id, hour, rest.day)
  }
  yield* put(`connect/activities/2026/${id}.json`, summary(id, hour, rest))
})
const ingest = Ingest.use((service) => service.run())

const recordPath = Effect.fnUntraced(function* (id: number) {
  const path = yield* Path.Path
  return path.join(yield* dataDir, 'strava', `${id}.json`)
})
const decodeJson = Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown))
const recordOf = Effect.fnUntraced(function* (id: number) {
  const fs = yield* FileSystem.FileSystem
  return yield* Effect.flatMap(fs.readFileString(yield* recordPath(id)), decodeJson)
})
const recorded = Effect.fnUntraced(function* (id: number) {
  const fs = yield* FileSystem.FileSystem
  return yield* fs.exists(yield* recordPath(id))
})

// What each file comes to; down, Strava answers no upload
let down = false
const sends = stravaLayer({
  upload: (what) => {
    if (down) {
      return json({ message: 'Service Unavailable' }, { status: 503 })
    }
    if (what === '104.fit') {
      return json({ id: 9, error: '104.fit duplicate of activity 777' }, { status: 201 })
    }
    return what === '106.fit'
      ? json({ id: 9, error: 'Improperly formatted data.' }, { status: 201 })
      : made(555)
  },
})

layer(sends.layer)('StravaSync', (test) => {
  test.effect(
    'connects, then sends each sport activity since then once, refreshing a refused token',
    () =>
      Effect.gen(function* () {
        yield* setClock
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const { load } = yield* StravaSession
        expect(yield* run).toMatchObject({ _tag: 'LoggedOut' })

        // Refused, its upload right unticked, or not asked here: no session
        expect(
          yield* connectFromCallback({
            code: null,
            state: null,
            scope: null,
            error: 'access_denied',
          })
        ).toBe('denied')
        expect(yield* callback(yield* authorize, 'read')).toBe('scope')
        expect(yield* callback('forged')).toBe('failed')
        expect(Option.isNone(yield* load)).toBe(true)

        // Asked once: its state does not connect twice
        const state = yield* authorize
        expect(yield* callback(state)).toBe('connected')
        expect(yield* callback(state)).toBe('failed')
        expect((yield* fs.stat(yield* sessionPath)).mode & 0o777).toBe(0o600)

        yield* activity(101, 6)
        yield* activity(102, 7, { typeKey: 'breathwork' })
        yield* activity(103, 23, { day: '2026-10-30' })
        yield* activity(104, 9)
        yield* activity(105, 10, { fit: false })
        yield* activity(106, 11)
        yield* ingest

        expect(yield* run).toMatchObject({ _tag: 'Sent', sent: 1, duplicates: 1, refused: 1 })
        // The first upload's token refused, sent again with a new one; then each one due, oldest
        // first, its own file
        expect(Arr.map(sends.uploads(), (request) => fileOf(request)?.name)).toStrictEqual([
          '101.fit',
          '101.fit',
          '104.fit',
          '106.fit',
        ])
        const first = sends.uploads()[1]
        expect(first?.form?.get('data_type')).toBe('fit')
        expect(first?.form?.get('external_id')).toBe('garmin-101')
        expect(first?.form?.get('name')).toBe('Activity 101')
        const fit = yield* fs.stat(path.join(yield* dataDir, 'fit', '2026', '101.fit'))
        expect(fileOf(first)?.size).toBe(Number(fit.size))

        expect(yield* recordOf(101)).toStrictEqual({
          activity_id: 101,
          name: 'Activity 101',
          sport: 'running',
          day: '2026-10-31',
          result: 'sent',
          strava_id: 555,
          error: null,
          at: '2026-10-31T00:00:00.000Z',
        })
        expect(yield* recordOf(104)).toMatchObject({ result: 'duplicate', strava_id: 777 })
        expect(yield* recordOf(106)).toMatchObject({
          result: 'refused',
          strava_id: null,
          error: 'Improperly formatted data.',
        })
        // Breathing, before the connection, without a FIT file: neither sent nor recorded
        for (const id of [102, 103, 105]) {
          expect(yield* recorded(id), String(id)).toBe(false)
        }
        // The rotated tokens saved, with the athlete and the connection's date
        expect(Option.getOrThrow(yield* load)).toMatchObject({
          access_token: 'access-2',
          refresh_token: 'refresh-2',
          athlete_id: '4242',
          connected_at: '2026-10-31T00:00:00.000Z',
        })

        // Again: nothing left to send
        expect(yield* run).toMatchObject({ _tag: 'Sent', sent: 0, duplicates: 0, refused: 0 })
        expect(sends.uploads()).toHaveLength(4)
      })
  )

  test.effect('sends at the next run what Strava could not take, and shows the last ones', () =>
    Effect.gen(function* () {
      yield* activity(107, 12)
      yield* ingest
      down = true
      expect(yield* run).toMatchObject({
        _tag: 'Failed',
        error: 'upload of 107: HTTP 503: Service Unavailable',
      })
      expect(yield* recorded(107)).toBe(false)
      down = false
      expect(yield* run).toMatchObject({ _tag: 'Sent', sent: 1 })

      const status = yield* stravaStatus
      expect(status).toMatchObject({
        configured: true,
        athlete_id: '4242',
        connected_at: '2026-10-31T00:00:00.000Z',
        kept_off: ['breathwork', 'meditation'],
        last: { _tag: 'Sent', sent: 1 },
      })
      expect(Arr.map(status.recent, (sent) => sent.activity_id)).toStrictEqual([107, 106, 104, 101])
    })
  )

  test.effect('connected again, still sends what came since the first connection', () =>
    Effect.gen(function* () {
      yield* TestClock.adjust('1 day')
      expect(yield* callback(yield* authorize)).toBe('connected')
      const { load, clear } = yield* StravaSession
      expect(Option.getOrThrow(yield* load)).toMatchObject({
        connected_at: '2026-10-31T00:00:00.000Z',
        saved_at: '2026-11-01T00:00:00.000Z',
      })

      // Forgotten: nothing goes any more
      yield* activity(108, 13)
      yield* ingest
      yield* clear
      expect(yield* run).toMatchObject({ _tag: 'LoggedOut' })
      expect(yield* recorded(108)).toBe(false)
    })
  )
})

// The first file settled the second time it is asked about, the other one never
const processing = (id: number) =>
  json({ id, status: 'Your activity is still being processed.', error: null })
const asked = (id: number) =>
  Arr.filter(slow.log, ({ url }) => Str.endsWith(url.pathname, `/${id}`)).length
const slow = stravaLayer({
  upload: (what) => {
    if (what === '102.fit' || what === '9002') {
      return processing(9002)
    }
    return asked(9001) > 1 ? made(555) : processing(9001)
  },
})

layer(slow.layer)('StravaSync, a slow Strava', (test) => {
  test.effect('asks again until Strava settles it, a minute at most', () =>
    Effect.gen(function* () {
      yield* setClock
      yield* saveSession
      yield* activity(101, 6)
      yield* activity(102, 7)
      yield* ingest
      expect(yield* hurried(run)).toMatchObject({ _tag: 'Sent', sent: 1 })
      expect(yield* recordOf(101)).toMatchObject({ result: 'sent', strava_id: 555 })
      // Not settled: no record, the next run sends it again
      expect(yield* recorded(102)).toBe(false)
      expect(asked(9002)).toBe(30)
    })
  )
})

const refusing = (status: number) =>
  stravaLayer({ refresh: () => json({ message: 'Bad Request' }, { status }) })

const loggedOut = refusing(400)
layer(loggedOut.layer)('StravaSync, refresh refused', (test) => {
  test.effect('says the session is lost when Strava refuses the refresh', () =>
    Effect.gen(function* () {
      yield* saveSession
      yield* activity(101, 6)
      yield* ingest
      expect(yield* run).toMatchObject({
        _tag: 'LoggedOut',
        error: expect.stringContaining('connect Strava again'),
      })
    })
  )
})

const limited = refusing(429)
layer(limited.layer)('StravaSync, rate limited', (test) => {
  test.effect('fails, keeping the session, when Strava rate limits the refresh', () =>
    Effect.gen(function* () {
      yield* saveSession
      yield* activity(101, 6)
      yield* ingest
      expect(yield* run).toMatchObject({
        _tag: 'Failed',
        error: expect.stringContaining('HTTP 429'),
      })
      expect(Option.isSome(yield* StravaSession.use((kept) => kept.load))).toBe(true)
    })
  )
})

// Another process refreshed first: Strava refuses the spent refresh token, the file has the new
// session as it answers
let racedPath = ''
const spent = fakeGarmin(strava({ refresh: () => json({}, { status: 400 }) }))
const raced = testLayer(
  Strava,
  Layer.effect(
    HttpClient.HttpClient,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const http = yield* HttpClient.HttpClient
      const elsewhere = encodeJson({
        ...session,
        access_token: 'access-other',
        refresh_token: 'refresh-other',
      }).pipe(
        Effect.flatMap((content) => fs.writeFileString(racedPath, content)),
        Effect.orDie
      )
      return HttpClient.tap(http, () => {
        const last = spent.log.at(-1)
        return last !== undefined && isRefresh(last) ? elsewhere : Effect.void
      })
    })
  ).pipe(Layer.provide(Layer.merge(spent.layer, NodeServices.layer)))
)

layer(raced)('StravaSync, refreshed elsewhere', (test) => {
  test.effect('takes the session another process refreshed', () =>
    Effect.gen(function* () {
      yield* saveSession
      racedPath = yield* sessionPath
      yield* activity(101, 6)
      yield* ingest
      expect(yield* run).toMatchObject({ _tag: 'Sent', sent: 1 })
      expect(spent.log.at(-1)?.headers['authorization']).toBe('Bearer access-other')
    })
  )
})

const revoked = stravaLayer({ refresh: () => json({}, { status: 400 }) })
layer(revoked.layer)('StravaSync, its loop', (test) => {
  test.effect('refuses a state older than 10 minutes', () =>
    Effect.gen(function* () {
      const state = yield* authorize
      yield* TestClock.adjust('11 minutes')
      expect(yield* callback(state)).toBe('failed')
    })
  )

  test.effect('does not try a refused session again', () =>
    Effect.gen(function* () {
      yield* saveSession
      yield* activity(101, 6)
      yield* ingest
      const sync = yield* StravaSync
      const refreshes = () => Arr.filter(revoked.log, isRefresh).length
      yield* Effect.forkScoped(sync.loop)
      while ((yield* sync.last) === null) {
        yield* pause
      }
      expect(yield* sync.last).toMatchObject({ _tag: 'LoggedOut' })
      expect(refreshes()).toBe(1)
      for (const step of ['1 minute', '3 hours', '1 minute'] as const) {
        yield* TestClock.adjust(step)
        yield* pause
        yield* pause
      }
      expect(refreshes()).toBe(1)
    })
  )
})

// Garmin with one activity in its list; its syncs find nothing else
let newest: unknown = null
let profile = (): Response | Promise<Response> => json({ displayName: 'runner-1' })
const connect = ({ url }: FakeRequest) => {
  if (url.pathname === '/userprofile-service/socialProfile') {
    return profile()
  }
  return url.pathname === '/activitylist-service/activities/search/activities'
    ? json([newest])
    : new Response(null, { status: 204 })
}
const syncs = rows<{ since: string | null }>(sql`SELECT since FROM sync_runs ORDER BY id`)
const onceOpen = (gate: Latch.Latch, answer: Response) =>
  Effect.runPromise(Effect.as(gate.await, answer))

const watching = stravaLayer({ garmin: connect })
layer(watching.layer)("StravaSync, Garmin's newest activity", (test) => {
  test.effect('leaves alone what cannot be due: older than the connection, or stored', () =>
    Effect.gen(function* () {
      yield* setClock
      yield* saveGarminSession
      // Not connected to Strava: Garmin is not even asked
      yield* watch
      expect(watching.log).toStrictEqual([])

      yield* saveSession
      newest = summary(100, 6, { day: '2026-10-20' })
      yield* watch
      yield* activity(101, 6)
      yield* ingest
      newest = summary(101, 6)
      yield* watch
      expect(watching.log).toHaveLength(2)
      expect(yield* syncs).toStrictEqual([])
    })
  )

  test.effect('waits for the sync under way rather than running another', () =>
    Effect.gen(function* () {
      const gate = yield* Latch.make()
      profile = () => onceOpen(gate, json({ displayName: 'runner-1' }))
      newest = summary(102, 7)
      const garmin = yield* GarminSync
      const syncing = yield* Effect.forkChild(garmin.run({ since: '2026-10-31' }))
      while (!(yield* garmin.running)) {
        yield* pause
      }
      const waiting = yield* Effect.forkChild(watch)
      yield* pause
      yield* TestClock.adjust('10 seconds')
      yield* pause
      expect(waiting.pollUnsafe()).toBeUndefined()

      yield* gate.open
      expect(yield* Fiber.join(syncing)).toMatchObject({ ok: true })
      yield* hurried(Fiber.join(waiting))
      expect(yield* syncs).toHaveLength(1)
      profile = () => json({ displayName: 'runner-1' })
    })
  )

  test.effect('syncs a new one, then sends it, within 10 minutes', () =>
    Effect.gen(function* () {
      yield* setClock
      // Its FIT file is there already: the sync has only its summary to fetch
      yield* putFit(103, 8)
      newest = summary(103, 8)
      const sync = yield* StravaSync
      yield* Effect.forkScoped(sync.loop)
      while ((yield* sync.last) === null) {
        yield* pause
      }
      expect(yield* recordOf(103)).toMatchObject({ result: 'sent' })
      expect(yield* syncs).toHaveLength(2)

      yield* putFit(104, 9)
      newest = summary(104, 9)
      yield* TestClock.adjust('9 minutes')
      yield* pause
      expect(yield* recorded(104)).toBe(false)
      while (!(yield* recorded(104))) {
        yield* TestClock.adjust('1 minute')
        yield* pause
      }
      expect(yield* syncs).toHaveLength(3)
    })
  )
})

// Garmin refuses the session, then its refresh
const refused = stravaLayer({
  garmin: ({ url }) =>
    json({ error: 'refused' }, { status: url.host === 'diauth.garmin.com' ? 400 : 401 }),
})
layer(refused.layer)('StravaSync, logged out of Garmin', (test) => {
  test.effect('asks nothing of a Garmin that refused the session', () =>
    Effect.gen(function* () {
      yield* saveGarminSession
      yield* saveSession
      const garmin = yield* GarminSync
      expect(yield* garmin.run()).toMatchObject({ logged_out: true })
      const before = refused.log.length
      yield* watch
      expect(refused.log).toHaveLength(before)
    })
  )
})
