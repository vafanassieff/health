import { expect, layer } from '@effect/vitest'
import {
  Context,
  Effect,
  FileSystem,
  Layer,
  Path,
  Record as Rec,
  Schema,
  Array as Arr,
  String as Str,
} from 'effect'
import type { Scope } from 'effect'
import { HttpEffect, HttpRouter } from 'effect/http'
import type { HttpServerRequest } from 'effect/http'

import { dataDir, testLayer } from '../../test/fixtures.ts'
import { gpxText, syntheticCourse } from '../../test/races.ts'
import { Services } from '../app.ts'
import { Auth, SESSION_COOKIE } from '../auth.ts'
import { FEATURES } from '../features.ts'
import type { Feature } from '../features.ts'
import { MAX_GPX_BYTES } from '../races/race.ts'
import { Races } from '../races/races.ts'
import { Settings } from '../settings.ts'

import * as Gate from './gate.ts'
import * as Upload from './upload.ts'

// Every optional part of the app on, but while a test turns the races off
let features: ReadonlyArray<Feature> = FEATURES
const settings = Layer.succeed(
  Settings,
  Settings.of({
    get: Effect.sync(() => ({ theme: 'classic', features })),
    enabled: (feature) => Effect.sync(() => features.includes(feature)),
    set: (next) => Effect.succeed(next),
  })
)

const HOST = 'garmin.test'

// The upload over the app's services on a fresh data/ (no HTTP: a GPX has its own altitudes),
// behind the gate, and the cookie of a browser logged in to it
class Site extends Context.Service<
  Site,
  {
    readonly answer: (request: Request) => Effect.Effect<Response>
    readonly session: { readonly cookie: string }
  }
>()('test/Site') {
  static readonly layer = Layer.effect(
    Site,
    Effect.gen(function* () {
      const routes = yield* HttpRouter.toHttpEffect(Layer.mergeAll(Gate.layer, Upload.layer))
      const handler = HttpEffect.toWebHandlerWith<
        never,
        HttpServerRequest.HttpServerRequest | Scope.Scope
      >(yield* Effect.context())(routes)
      const chosen = yield* Auth.use((auth) => auth.setup('correct horse battery'))
      if (typeof chosen === 'string') {
        return yield* Effect.die(new TypeError(chosen))
      }
      return Site.of({
        answer: (request) => Effect.promise(() => handler(request)),
        session: { cookie: `${SESSION_COOKIE}=${chosen.value}` },
      })
    })
  )
}

// A 9 km course: 3 km flat, 3 km up 300 m, 3 km down
const course = syntheticCourse([
  [3000, 0],
  [3000, 300],
  [3000, -300],
])
const gpx = (content = gpxText(course.points), name = 'course.gpx', type = 'application/gpx+xml') =>
  new File([content], name, { type })

// A form's body as a browser sends it: its boundary in the type, its length
const encoded = Effect.fnUntraced(function* (fields: Record<string, string | File>) {
  const form = new FormData()
  for (const [name, value] of Rec.toEntries(fields)) {
    form.set(name, value)
  }
  const request = new Request(`https://${HOST}/races`, { method: 'POST', body: form })
  return {
    type: request.headers.get('content-type') ?? '',
    body: yield* Effect.promise(() => request.arrayBuffer()),
  }
})

// The form posted by a logged-in browser, from the races page, unless `headers` says otherwise
const send = (type: string, body: ArrayBuffer | string, headers: Record<string, string> = {}) =>
  Site.use(({ answer, session }) =>
    answer(
      new Request(`https://${HOST}/races`, {
        method: 'POST',
        headers: {
          host: HOST,
          'content-type': type,
          'content-length': String(
            typeof body === 'string' ? Buffer.byteLength(body) : body.byteLength
          ),
          'sec-fetch-site': 'same-origin',
          ...session,
          ...headers,
        },
        body,
      })
    )
  )
const upload = (fields: Record<string, string | File>, headers: Record<string, string> = {}) =>
  Effect.flatMap(encoded(fields), ({ type, body }) => send(type, body, headers))
const textOf = (response: Response) => Effect.promise(() => response.text())

// Where the browser is sent after the upload: the race, or the form with why not
const outcome = Effect.fnUntraced(function* (response: Response) {
  expect(response.status).toBe(303)
  expect(yield* textOf(response)).toBe('')
  return response.headers.get('location')
})
const slugs = Effect.map(
  Races.use((races) => races.list),
  (races) => Arr.map(races, (race) => race.slug)
)

// A file of data/races
const raceFile = Effect.fnUntraced(function* (name: string) {
  const path = yield* Path.Path
  return path.join(yield* dataDir, 'races', name)
})
const textAt = Effect.fnUntraced(function* (name: string) {
  const fs = yield* FileSystem.FileSystem
  return yield* fs.readFileString(yield* raceFile(name))
})
const jsonAt = (name: string) =>
  Effect.flatMap(textAt(name), Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown)))

// The app while the races are off
const withoutRaces = <A, E, R>(use: Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      features = Arr.filter(FEATURES, (feature) => feature !== 'races')
    }),
    () => use,
    () =>
      Effect.sync(() => {
        features = FEATURES
      })
  )

layer(Site.layer.pipe(Layer.provideMerge(Layer.merge(testLayer(Services), settings))), {
  excludeTestServices: true,
})('a race’s GPX upload', (test) => {
  test.effect('adds the race from its name, date and GPX, then goes to its page', () =>
    Effect.gen(function* () {
      const content = gpxText(course.points)
      expect(
        yield* outcome(
          yield* upload({
            name: '  Trail du Test ',
            date: '2027-09-25',
            start_time: '',
            gpx: gpx(),
          })
        )
      ).toBe('/races/trail-du-test-2027')
      expect(yield* slugs).toStrictEqual(['trail-du-test-2027'])
      expect(yield* textAt('trail-du-test-2027.gpx')).toBe(content)
      expect(yield* jsonAt('trail-du-test-2027.json')).toMatchObject({
        name: 'Trail du Test',
        date: '2027-09-25',
        elevation: { source: 'gpx' },
      })

      // With its start time; a file typed as XML whatever its name
      expect(
        yield* outcome(
          yield* upload({
            name: 'Montée du soir',
            date: '2027-06-01',
            start_time: '18:30',
            gpx: gpx(content, 'export', 'application/xml'),
          })
        )
      ).toBe('/races/montee-du-soir-2027')
      expect(yield* jsonAt('montee-du-soir-2027.json')).toMatchObject({ start_time: '18:30' })
    })
  )

  test.effect('refuses a name taken this year, and a file that is not a GPX', () =>
    Effect.gen(function* () {
      const taken = yield* outcome(
        yield* upload({ name: 'Trail du Test', date: '2027-10-02', gpx: gpx() })
      )
      expect(taken).toMatch(/^\/races\?error=exists&detail=/u)
      expect(decodeURIComponent(taken ?? '')).toMatch(/existe déjà/u)

      expect(
        yield* outcome(
          yield* upload({
            name: 'Photo',
            date: '2027-01-01',
            gpx: gpx('not a course', 'photo.jpg', 'image/jpeg'),
          })
        )
      ).toBe('/races?error=gpx')
      // Named .gpx, but not one: with what the reader said, 200 characters of it at most
      const unreadable = yield* outcome(
        yield* upload({ name: 'Faux', date: '2027-01-01', gpx: gpx('<html/>') })
      )
      expect(unreadable).toBe(
        `/races?error=gpx&detail=${encodeURIComponent("pas un fichier GPX (pas d'élément <gpx>)")}`
      )
      expect(yield* slugs).toStrictEqual(['montee-du-soir-2027', 'trail-du-test-2027'])
    })
  )

  test.effect('refuses a form without its name, its date or its file', () =>
    Effect.gen(function* () {
      const fields = { name: 'Sans rien', date: '2027-01-01', gpx: gpx() }
      for (const incomplete of [
        { ...fields, name: '' },
        { ...fields, name: '   ' },
        // No letter nor digit: no slug
        { ...fields, name: '---' },
        { ...fields, name: Str.repeat('x', 121) },
        { ...fields, date: '25/09/2027' },
        { ...fields, start_time: '25h' },
        { date: fields.date, gpx: fields.gpx },
        { name: fields.name, gpx: fields.gpx },
        { name: fields.name, date: fields.date },
        // No file chosen: the browser sends an empty one; a file's name is not a file
        { ...fields, gpx: gpx('', '') },
        { ...fields, gpx: 'course.gpx' },
      ] satisfies ReadonlyArray<Record<string, string | File>>) {
        expect(yield* outcome(yield* upload(incomplete))).toBe('/races?error=fields')
      }
      // Not the page's form
      expect(
        yield* outcome(
          yield* send('application/x-www-form-urlencoded', 'name=Sans+rien&date=2027-01-01')
        )
      ).toBe('/races?error=fields')
      expect(yield* outcome(yield* send('multipart/form-data; boundary=x', 'cut short'))).toBe(
        '/races?error=fields'
      )
      expect(yield* slugs).not.toContain('sans-rien-2027')
    })
  )

  test.effect('refuses past 20 MB, unread, or without a length', () =>
    Effect.gen(function* () {
      const { type, body } = yield* encoded({ name: 'Gros', date: '2027-01-01', gpx: gpx() })
      expect(
        yield* outcome(
          yield* send(type, body, { 'content-length': String(MAX_GPX_BYTES + 64 * 1024 + 1) })
        )
      ).toBe('/races?error=size')
      expect(yield* outcome(yield* send(type, body, { 'content-length': '' }))).toBe(
        '/races?error=size'
      )
      expect(yield* outcome(yield* send(type, body, { 'content-length': '0' }))).toBe(
        '/races?error=size'
      )
      // A GPX a little over the cap, in a form under its own
      const big = `${gpxText(course.points)}${Str.repeat(' ', MAX_GPX_BYTES)}`
      expect(
        yield* outcome(yield* upload({ name: 'Gros', date: '2027-01-01', gpx: gpx(big) }))
      ).toBe('/races?error=size')
      expect(yield* slugs).not.toContain('gros-2027')
    })
  )

  test.effect('needs the session, from this site', () =>
    Effect.gen(function* () {
      const fields = { name: 'Sans session', date: '2027-01-01', gpx: gpx() }
      expect((yield* upload(fields, { cookie: '' })).status).toBe(401)
      expect((yield* upload(fields, { 'sec-fetch-site': 'cross-site' })).status).toBe(403)
      expect(yield* slugs).not.toContain('sans-session-2027')
    })
  )

  test.effect('does not exist while the races are off', () =>
    Effect.gen(function* () {
      yield* withoutRaces(
        Effect.gen(function* () {
          const off = yield* upload({ name: 'Éteinte', date: '2027-01-01', gpx: gpx() })
          expect(off.status).toBe(404)
          expect(yield* textOf(off)).toBe('Not found\n')
        })
      )
      const fs = yield* FileSystem.FileSystem
      expect(yield* fs.exists(yield* raceFile('eteinte-2027.gpx'))).toBe(false)
    })
  )
})
