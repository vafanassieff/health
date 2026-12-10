import { describe, expect, layer } from '@effect/vitest'
import { Context, Effect, Layer, Record as Rec } from 'effect'
import type { Scope } from 'effect'
import { HttpEffect, HttpRouter } from 'effect/http'
import type { HttpServerRequest } from 'effect/http'

import { anatomyCatalog, put, testLayer } from '../../test/fixtures.ts'
import { Services } from '../app.ts'
import { Auth, SESSION_COOKIE } from '../auth.ts'
import { FEATURES } from '../features.ts'
import type { Feature } from '../features.ts'
import { Settings } from '../settings.ts'

import * as Files from './files.ts'
import * as Gate from './gate.ts'

// The files of data/ the pages ask for, over the app's services on a fresh data/ (no HTTP: what
// is not there is not fetched), behind the gate

// Every optional part of the app on, but while a test turns some off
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

// The routes as the server answers them, and the cookie of a browser logged in to them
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
      const routes = yield* HttpRouter.toHttpEffect(Layer.mergeAll(Gate.layer, Files.layer))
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

// A logged-in browser's request, unless `headers` says otherwise
const get = (path: string, headers: Record<string, string> = {}) =>
  Site.use(({ answer, session }) =>
    answer(
      new Request(`https://${HOST}${path}`, { headers: { host: HOST, ...session, ...headers } })
    )
  )
const textOf = (response: Response) => Effect.promise(() => response.text())
const jsonOf = (response: Response): Effect.Effect<unknown> => Effect.promise(() => response.json())
const bytesOf = (response: Response) =>
  Effect.map(
    Effect.promise(() => response.arrayBuffer()),
    (buffer) => new Uint8Array(buffer)
  )

const notFound = Effect.fnUntraced(function* (path: string) {
  const response = yield* get(path)
  expect(response.status, path).toBe(404)
  expect(yield* textOf(response)).toBe('Not found\n')
})

layer(Site.layer.pipe(Layer.provideMerge(Layer.merge(testLayer(Services), settings))), {
  excludeTestServices: true,
})((test) => {
  describe('the files behind the session', () => {
    test.effect('needs the session, each of them', () =>
      Effect.gen(function* () {
        for (const path of [
          '/demo/PUSH_UP/PUSH_UP/0.mp4',
          '/anatomy/runner.glb',
          '/terrain/chamonix/tiles.json',
          '/ortho/chamonix/12/2125/1460.jpg',
        ]) {
          const refused = yield* get(path, { cookie: '' })
          expect(refused.status, path).toBe(401)
          const page = yield* get(path, { cookie: '', accept: 'text/html' })
          expect(page.headers.get('location'), path).toBe(`/login?next=${encodeURIComponent(path)}`)
        }
      })
    )
  })

  const clip = Uint8Array.from({ length: 100 }, (_, index) => index)

  // As kept after a first fetch from Garmin's catalog: the clip list, a video and its still
  const clips = Layer.effectDiscard(
    Effect.all([
      put('demos/PUSH_UP/PUSH_UP/detail.json', {
        videos: [
          {
            thumbnail: '/msn-workout/Strength/S_026-C2.jpg',
            video: '/msn-workout/Strength/S_026-C2.mp4',
          },
        ],
      }),
      put('demos/PUSH_UP/PUSH_UP/0.mp4', clip),
      put('demos/PUSH_UP/PUSH_UP/0.jpg', new Uint8Array([255, 216, 255])),
    ])
  )

  test.layer(clips)('an exercise’s animation', (test) => {
    test.effect('serves a clip whole, kept a month', () =>
      Effect.gen(function* () {
        const video = yield* get('/demo/PUSH_UP/PUSH_UP/0.mp4')
        expect(video.status).toBe(200)
        expect(Rec.fromEntries(video.headers)).toMatchObject({
          'content-type': 'video/mp4',
          'content-length': '100',
          'cache-control': 'private, max-age=2592000',
          'accept-ranges': 'bytes',
          'x-content-type-options': 'nosniff',
        })
        expect(yield* bytesOf(video)).toStrictEqual(clip)
        const still = yield* get('/demo/PUSH_UP/PUSH_UP/0.jpg')
        expect(still.status).toBe(200)
        expect(still.headers.get('content-type')).toBe('image/jpeg')
        expect(yield* bytesOf(still)).toStrictEqual(new Uint8Array([255, 216, 255]))
      })
    )

    test.effect('serves the range a video element asks', () =>
      Effect.gen(function* () {
        const partial = yield* get('/demo/PUSH_UP/PUSH_UP/0.mp4', { range: 'bytes=10-19' })
        expect(partial.status).toBe(206)
        expect(Rec.fromEntries(partial.headers)).toMatchObject({
          'content-type': 'video/mp4',
          'content-range': 'bytes 10-19/100',
          'content-length': '10',
          'cache-control': 'private, max-age=2592000',
          'accept-ranges': 'bytes',
        })
        expect(yield* bytesOf(partial)).toStrictEqual(clip.subarray(10, 20))
        // Safari's first: the whole as a range
        const whole = yield* get('/demo/PUSH_UP/PUSH_UP/0.mp4', { range: 'bytes=0-' })
        expect(whole.status).toBe(206)
        expect(whole.headers.get('content-range')).toBe('bytes 0-99/100')
        const tail = yield* get('/demo/PUSH_UP/PUSH_UP/0.mp4', { range: 'bytes=-10' })
        expect(yield* bytesOf(tail)).toStrictEqual(clip.subarray(90))
        const past = yield* get('/demo/PUSH_UP/PUSH_UP/0.mp4', { range: 'bytes=200-' })
        expect(past.status).toBe(416)
        expect(past.headers.get('content-range')).toBe('bytes */100')
        expect(yield* textOf(past)).toBe('')
        // Not a range this server reads: the whole
        expect((yield* get('/demo/PUSH_UP/PUSH_UP/0.mp4', { range: 'bytes=0-1,5-6' })).status).toBe(
          200
        )
      })
    )

    test.effect('answers 404 for anything but an animated exercise’s clip', () =>
      Effect.gen(function* () {
        for (const path of [
          // No second clip kept, and none to fetch
          '/demo/PUSH_UP/PUSH_UP/1.mp4',
          '/demo/PUSH_UP/PUSH_UP/detail.json',
          '/demo/PUSH_UP/PUSH_UP/0.exe',
          '/demo/PUSH_UP/PUSH_UP/9.mp4',
          '/demo/NOPE/NOPE/0.mp4',
          '/demo/PUSH_UP/0.mp4',
          '/demo/push_up/push_up/0.mp4',
          '/demo/PUSH_UP/PUSH_UP/..%2f..%2f..%2fgarmin.db',
          '/demo/%2e%2e%2f%2e%2e%2fsession%2fpassword',
        ]) {
          yield* notFound(path)
        }
      })
    )
  })

  describe('the body map’s model', () => {
    const model = new Uint8Array([103, 108, 84, 70, 2, 0, 0, 0])

    test.effect('answers 404 without the model, and for any other name', () =>
      Effect.gen(function* () {
        yield* notFound('/anatomy/runner.glb')
        yield* notFound('/anatomy/structures.json')
      })
    )

    test.effect('serves the model and its catalog, then 304 for the copy the browser has', () =>
      Effect.gen(function* () {
        yield* put('anatomy/runner.glb', model)
        yield* put('anatomy/structures.json', anatomyCatalog)
        const found = yield* get('/anatomy/runner.glb')
        expect(found.status).toBe(200)
        const etag = found.headers.get('etag') ?? ''
        expect(etag).toMatch(/^"8-\d+"$/u)
        expect(Rec.fromEntries(found.headers)).toMatchObject({
          'content-type': 'model/gltf-binary',
          'content-length': '8',
          'cache-control': 'private, no-cache',
        })
        expect(yield* bytesOf(found)).toStrictEqual(model)

        const same = yield* get('/anatomy/runner.glb', { 'if-none-match': etag })
        expect(same.status).toBe(304)
        expect(same.headers.get('etag')).toBe(etag)
        expect(same.headers.get('cache-control')).toBe('private, no-cache')
        expect(yield* textOf(same)).toBe('')
        // A list of tags, compared weakly
        expect(
          (yield* get('/anatomy/runner.glb', { 'if-none-match': `"other", W/${etag}` })).status
        ).toBe(304)
        expect((yield* get('/anatomy/runner.glb', { 'if-none-match': '"other"' })).status).toBe(200)

        const catalog = yield* get('/anatomy/structures.json')
        expect(catalog.status).toBe(200)
        expect(catalog.headers.get('content-type')).toBe('application/json')
        expect(yield* jsonOf(catalog)).toStrictEqual(anatomyCatalog)
      })
    )

    test.effect('serves only these two files, whatever the name asked', () =>
      Effect.gen(function* () {
        yield* put('anatomy/notes.txt', 'private')
        for (const path of [
          '/anatomy/notes.txt',
          '/anatomy/RUNNER.GLB.bak',
          '/anatomy/%2e%2e%2fgarmin.db',
          '/anatomy/..%2f..%2fsession%2fpassword',
          '/anatomy/__proto__',
          '/anatomy/constructor',
        ]) {
          yield* notFound(path)
        }
      })
    )

    test.effect('never hands over a catalog it cannot read', () =>
      Effect.gen(function* () {
        yield* put('anatomy/structures.json', { linea_alba: { kind: 'bone' } })
        const broken = yield* get('/anatomy/structures.json')
        expect(broken.status).toBe(500)
        expect(yield* textOf(broken)).toMatch(/^The anatomy catalog is unreadable: /u)
        expect(broken.headers.get('cache-control')).toBe('private, no-store')
      })
    )
  })

  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
  const jpeg = new Uint8Array([255, 216, 255, 224])
  const area = { attribution: 'IGN', minzoom: 10, maxzoom: 15 }

  const areas = Layer.effectDiscard(
    Effect.all([
      put('terrain/chamonix/tiles.json', area),
      put('terrain/chamonix/12/2125/1460.png', png),
      put('terrain/chamonix/notes.txt', 'private'),
      put('ortho/chamonix/tiles.json', area),
      put('ortho/chamonix/12/2125/1460.jpg', jpeg),
    ])
  )

  test.layer(areas)('the maps’ tiles', (test) => {
    test.effect('serves an area’s elevation tiles and its tiles.json, cached a day', () =>
      Effect.gen(function* () {
        const tile = yield* get('/terrain/chamonix/12/2125/1460.png')
        expect(tile.status).toBe(200)
        expect(Rec.fromEntries(tile.headers)).toMatchObject({
          'content-type': 'image/png',
          'content-length': '8',
          'cache-control': 'private, max-age=86400',
        })
        expect(yield* bytesOf(tile)).toStrictEqual(png)
        const tiles = yield* get('/terrain/chamonix/tiles.json')
        expect(tiles.status).toBe(200)
        expect(tiles.headers.get('content-type')).toBe('application/json')
        expect(tiles.headers.get('cache-control')).toBe('private, max-age=86400')
        expect(yield* jsonOf(tiles)).toStrictEqual(area)
      })
    )

    test.effect('serves an area’s aerial photos', () =>
      Effect.gen(function* () {
        const photo = yield* get('/ortho/chamonix/12/2125/1460.jpg')
        expect(photo.status).toBe(200)
        expect(photo.headers.get('content-type')).toBe('image/jpeg')
        expect(photo.headers.get('cache-control')).toBe('private, max-age=86400')
        expect(yield* bytesOf(photo)).toStrictEqual(jpeg)
        expect((yield* get('/ortho/chamonix/tiles.json')).status).toBe(200)
      })
    )

    test.effect('answers 404 for a tile that is not there, and for any other path', () =>
      Effect.gen(function* () {
        for (const path of [
          '/terrain/chamonix/12/2125/1461.png',
          '/terrain/elsewhere/tiles.json',
          // Each folder its own extension
          '/terrain/chamonix/12/2125/1460.jpg',
          '/ortho/chamonix/12/2125/1460.png',
          // Only the two shapes served
          '/terrain/chamonix/notes.txt',
          '/terrain/chamonix',
          '/terrain/chamonix/12/2125',
          '/terrain/Chamonix/tiles.json',
          '/terrain/chamonix/..%2f..%2fgarmin.db',
          '/terrain/%2e%2e%2f%2e%2e%2fsession%2fpassword',
          '/ortho/..%2fterrain%2fchamonix%2ftiles.json',
          '/terrain/chamonix%5c..%5c..%5cgarmin.db',
        ]) {
          yield* notFound(path)
        }
      })
    )
  })

  describe('the files of a part that is off', () => {
    const only = <A, E, R>(on: ReadonlyArray<Feature>, use: Effect.Effect<A, E, R>) =>
      Effect.acquireUseRelease(
        Effect.sync(() => {
          features = on
        }),
        () => use,
        () =>
          Effect.sync(() => {
            features = FEATURES
          })
      )

    test.effect('do not exist: the animations with strength, the maps with races', () =>
      Effect.gen(function* () {
        yield* put('anatomy/structures.json', anatomyCatalog)
        yield* only(
          [],
          Effect.gen(function* () {
            yield* notFound('/demo/PUSH_UP/PUSH_UP/0.mp4')
            yield* notFound('/anatomy/structures.json')
            yield* notFound('/terrain/chamonix/tiles.json')
            yield* notFound('/ortho/chamonix/tiles.json')
          })
        )
      })
    )

    test.effect('serves the model to the body map or to the strength page', () =>
      Effect.gen(function* () {
        yield* put('anatomy/structures.json', anatomyCatalog)
        for (const part of ['body', 'strength'] as const) {
          expect((yield* only([part], get('/anatomy/structures.json'))).status, part).toBe(200)
        }
        yield* only(['races'], notFound('/anatomy/structures.json'))
      })
    )
  })
})
