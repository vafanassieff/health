import { Effect, Option } from 'effect'
import { HttpRouter, HttpServerResponse } from 'effect/http'

import { Anatomy, anatomyFile } from '../anatomy/anatomy.ts'
import type { Feature } from '../features.ts'
import { Terrain } from '../races/terrain.ts'
import type { AreaFile } from '../races/terrain.ts'
import { Settings } from '../settings.ts'
import { DemoMedia, demoFile, rangeOf } from '../strength/demo-media.ts'

// Files of data/ behind the web session, like every page, read-only: the exercises' animations,
// the body map's model, the maps' elevation tiles and aerial photos. Each takes only the paths
// its own guard knows, never one joined as it came, and exists only while a part of the app that
// shows it is on (see features.ts).

const notFound = HttpServerResponse.text('Not found\n', { status: 404 })

// What a route's `*` matched
const splat = Effect.map(HttpRouter.params, (params) => params['*'] ?? '')

// A map's file: cached a day (the gate's default is no-store, and a map asks for hundreds of
// tiles)
const tile = Option.match({
  onNone: () => notFound,
  onSome: ({ bytes, type }: AreaFile) =>
    HttpServerResponse.uint8Array(bytes, {
      contentType: type,
      headers: { 'cache-control': 'private, max-age=86400' },
    }),
})

// The model and its catalog are kept, but checked again at each use: a regenerated model is seen
// at once
const ANATOMY_CACHE = 'private, no-cache'

export const layer = HttpRouter.use(
  Effect.fnUntraced(function* (router) {
    const media = yield* DemoMedia
    const anatomy = yield* Anatomy
    const terrain = yield* Terrain
    const settings = yield* Settings
    // Whether one of the parts that show a file is on
    const shown = (...features: ReadonlyArray<Feature>) =>
      Effect.map(
        Effect.forEach(features, (feature) => settings.enabled(feature)),
        (on) => on.includes(true)
      )

    // An exercise's animation for the session player (see strength/demo-media.ts): a clip's video
    // or still, whole or the range a video element asks (Safari asks for ranges only), kept a
    // month (an animation never changes)
    yield* router.add(
      'GET',
      '/demo/*',
      Effect.fnUntraced(function* (request) {
        if (!(yield* shown('strength'))) {
          return notFound
        }
        const asked = demoFile(yield* splat)
        if (asked === null) {
          return notFound
        }
        const found = yield* media.file(asked.key, asked.clip, asked.kind)
        if (Option.isNone(found)) {
          return notFound
        }
        const { bytes, type } = found.value
        const headers = { 'cache-control': 'private, max-age=2592000', 'accept-ranges': 'bytes' }
        const range = rangeOf(request.headers['range'] ?? null, bytes.length)
        if (range === 'unsatisfiable') {
          return HttpServerResponse.empty({
            status: 416,
            headers: {
              ...headers,
              'content-type': type,
              'content-range': `bytes */${bytes.length}`,
            },
          })
        }
        if (range === null) {
          return HttpServerResponse.uint8Array(bytes, { contentType: type, headers })
        }
        return HttpServerResponse.uint8Array(bytes.subarray(range.start, range.end + 1), {
          status: 206,
          contentType: type,
          headers: {
            ...headers,
            'content-range': `bytes ${range.start}-${range.end}/${bytes.length}`,
          },
        })
      })
    )

    // The body map's model and catalog (see anatomy/anatomy.ts): only these two files, for the
    // body map and the strength page's muscles
    yield* router.add(
      'GET',
      '/anatomy/:file',
      Effect.fnUntraced(function* (request) {
        if (!(yield* shown('body', 'strength'))) {
          return notFound
        }
        const file = anatomyFile((yield* HttpRouter.params)['file'] ?? '')
        if (file === null) {
          return notFound
        }
        const answer = yield* anatomy.file(file, request.headers['if-none-match'] ?? null)
        switch (answer._tag) {
          case 'Missing': {
            return notFound
          }
          case 'Broken': {
            return HttpServerResponse.text(
              `The anatomy catalog is unreadable: ${answer.message}\n`,
              { status: 500 }
            )
          }
          case 'NotModified': {
            return HttpServerResponse.empty({
              status: 304,
              headers: { etag: answer.etag, 'cache-control': ANATOMY_CACHE },
            })
          }
          case 'Found': {
            return HttpServerResponse.uint8Array(answer.bytes, {
              contentType: answer.type,
              headers: { etag: answer.etag, 'cache-control': ANATOMY_CACHE },
            })
          }
        }
      })
    )

    // The 3D maps' files (a race's, an activity's)
    const mapFile = (read: (path: string) => Effect.Effect<Option.Option<AreaFile>>) =>
      Effect.gen(function* () {
        if (!(yield* shown('races'))) {
          return notFound
        }
        return tile(yield* read(yield* splat))
      })

    // data/terrain: an area's tiles.json and its elevation tiles (see races/terrarium.ts's
    // terrainFile for the only paths served)
    yield* router.add('GET', '/terrain/*', mapFile(terrain.file))

    // data/ortho: an area's tiles.json and its aerial photos (orthoFile)
    yield* router.add('GET', '/ortho/*', mapFile(terrain.photo))
  })
)
