import {
  Array as Arr,
  Config,
  Context,
  Deferred,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Schema,
  Semaphore,
  String as Str,
  pipe,
} from 'effect'
import { HttpClient, HttpClientRequest } from 'effect/http'

import { writeAtomic } from '../files.ts'
import { body } from '../http-body.ts'

import { CLIPS, isAnimated } from './demos.ts'
import type { AnimatedKey } from './demos.ts'

// The exercises' animations (demos.ts), fetched from Garmin's public catalog the first time one is
// asked, then kept in data/demos/<CATEGORY>/<EXERCISE>/ and served from there: its clip list
// (clips.json, from the French detail page), each clip's video and its still. Nothing of the user's
// goes to Garmin: an exercise's name only. Like the map tiles, the backup leaves them out.

const DETAIL = 'https://connect.garmin.com/web-data/exercises/fr-FR'
const MEDIA = 'https://connectvideo.garmin.com'
const DETAIL_BYTES = 512 * 1024
const MEDIA_BYTES = 24 * 1024 * 1024
// A generic client name: no contact details in the requests
const AGENT = 'Health/1.0'

class DemoError extends Schema.TaggedError<DemoError>()('DemoError', {
  message: Schema.String,
}) {}

// A media path of the detail page: /msn-workout/Strength/S_026-C2.mp4
const MediaPath = Schema.String.check(
  Schema.isPattern(/^\/msn-workout\/[A-Za-z]{1,20}\/[A-Za-z0-9_-]{1,40}\.(?:mp4|jpg)$/u)
)
const Detail = Schema.Struct({
  videos: Schema.Array(Schema.Struct({ thumbnail: MediaPath, video: MediaPath })),
})
const decodeDetail = Schema.decodeUnknownEffect(Schema.fromJsonString(Detail))

export type Clip = (typeof Detail.Type)['videos'][number]

// The clips in the order served: the side view (its file's letter C) first, then the others
export const orderClips = (clips: ReadonlyArray<Clip>): Array<Clip> =>
  pipe(
    clips,
    Arr.findFirstWithIndex((clip) => /-C\d\.mp4$/u.test(clip.video)),
    Option.match({
      onNone: () => [...clips],
      onSome: ([side, at]) => [side, ...Arr.filter(clips, (_, i) => i !== at)],
    })
  )

const isKind = Schema.is(Schema.Literals(['mp4', 'jpg']))

// A path under /demo: <CATEGORY>/<EXERCISE>/<clip>.<mp4|jpg> of an animated exercise, else null
export const demoFile = (splat: string) => {
  const match = /^([A-Z0-9_]{1,40})\/([A-Z0-9_]{1,80})\/([0-9])\.(mp4|jpg)$/u.exec(splat)
  if (match === null) {
    return null
  }
  const [, category = '', exercise = '', clip = '0', kind = 'mp4'] = match
  const key = `${category}/${exercise}`
  const index = Number(clip)
  if (!isAnimated(key) || index >= CLIPS || !isKind(kind)) {
    return null
  }
  return { key, clip: index, kind }
}

export interface DemoBytes {
  readonly bytes: Uint8Array
  readonly type: 'video/mp4' | 'image/jpeg'
}

// A byte range asked (RFC 9110 §14.1.2): one range, its first and last byte; null for the whole
export const rangeOf = (header: string | null, size: number) => {
  const match = header === null ? null : /^bytes=(\d*)-(\d*)$/u.exec(Str.trim(header))
  if (match === null) {
    return null
  }
  const [, from = '', to = ''] = match
  if (from === '' && to === '') {
    return null
  }
  const start = from === '' ? Math.max(0, size - Number(to)) : Number(from)
  const end = from === '' || to === '' ? size - 1 : Math.min(size - 1, Number(to))
  return start > end || start >= size ? 'unsatisfiable' : { start, end }
}

export class DemoMedia extends Context.Service<
  DemoMedia,
  {
    // A clip's video or still, fetched from Garmin the first time; none when Garmin has no such
    // clip or cannot be reached (logged)
    readonly file: (
      key: AnimatedKey,
      clip: number,
      kind: 'mp4' | 'jpg'
    ) => Effect.Effect<Option.Option<DemoBytes>>
  }
>()('health/DemoMedia') {
  static readonly layer = Layer.effect(
    DemoMedia,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const http = yield* HttpClient.HttpClient
      const root = path.join(yield* Config.String('DATA_DIR'), 'demos')
      // An exercise's file under data/demos/
      const local = (key: AnimatedKey, name: string) => path.join(root, key, name)
      const scope = yield* Effect.scope
      // Two downloads at a time
      const downloads = yield* Semaphore.make(2)
      // The downloads under way, by the file each writes: one fetch of a file however many ask
      // for it at once (the player asks an exercise's stills together, each needing its list)
      const flights = new Map<string, Deferred.Deferred<Uint8Array, DemoError>>()

      const fetched = (url: string, max: number) =>
        Effect.gen(function* () {
          const response = yield* http.execute(
            HttpClientRequest.get(url).pipe(HttpClientRequest.setHeader('user-agent', AGENT))
          )
          if (response.status !== 200) {
            return yield* new DemoError({ message: `${url}: HTTP ${response.status}` })
          }
          return yield* body(url, response, max)
        }).pipe(
          Effect.timeoutOrElse({
            duration: '60 seconds',
            orElse: () => Effect.fail(new DemoError({ message: `${url}: no answer in 60 s` })),
          }),
          Effect.mapError((error) =>
            error._tag === 'DemoError' ? error : new DemoError({ message: error.message })
          )
        )

      // The file fetched from `url` and written at `path`, by the download of it under way if
      // there is one. A download is the server's own: it ends even if the request that asked
      // for it is gone, and the next one finds the file.
      const downloaded = (path: string, url: string, max: number) =>
        Effect.suspend(() => {
          const flying = flights.get(path)
          if (flying !== undefined) {
            return Deferred.await(flying)
          }
          const flight = Deferred.makeUnsafe<Uint8Array, DemoError>()
          flights.set(path, flight)
          return downloads
            .withPermits(1)(
              // Written by a download that ended between the caller's look and this one
              fs
                .readFile(path)
                .pipe(
                  Effect.catch(() =>
                    Effect.tap(fetched(url, max), (bytes) =>
                      writeAtomic(fs, path, bytes).pipe(
                        Effect.mapError((error) => new DemoError({ message: error.message }))
                      )
                    )
                  )
                )
            )
            .pipe(
              Effect.onExit((exit) => {
                flights.delete(path)
                return Effect.asVoid(Deferred.done(flight, exit))
              }),
              Effect.forkIn(scope),
              Effect.andThen(Deferred.await(flight))
            )
        })

      // The file at `path`, else fetched from `url` and written there first
      const kept = (path: string, url: string, max: number) =>
        fs.readFile(path).pipe(Effect.catch(() => downloaded(path, url, max)))

      // The exercise's clips in the order served, from its kept list, else its detail page
      const clips = (key: AnimatedKey) =>
        Effect.gen(function* () {
          const text = yield* kept(local(key, 'detail.json'), `${DETAIL}/${key}.json`, DETAIL_BYTES)
          const detail = yield* decodeDetail(new TextDecoder().decode(text)).pipe(
            Effect.mapError((error) => new DemoError({ message: `${key}: ${error.message}` }))
          )
          return orderClips(detail.videos)
        })

      const file = Effect.fn('DemoMedia.file')(function* (
        key: AnimatedKey,
        clip: number,
        kind: 'mp4' | 'jpg'
      ) {
        return yield* clips(key).pipe(
          Effect.flatMap((list) => {
            const chosen = list[clip]
            if (chosen === undefined) {
              return Effect.succeedNone
            }
            const media = kind === 'mp4' ? chosen.video : chosen.thumbnail
            return kept(local(key, `${clip}.${kind}`), `${MEDIA}${media}`, MEDIA_BYTES).pipe(
              Effect.map((bytes) =>
                Option.some<DemoBytes>({
                  bytes,
                  type: kind === 'mp4' ? 'video/mp4' : 'image/jpeg',
                })
              )
            )
          }),
          Effect.catch((error) =>
            Effect.as(Effect.logWarning(`demo ${key} ${clip}.${kind}`, error), Option.none())
          )
        )
      })

      return DemoMedia.of({ file })
    })
  )
}
