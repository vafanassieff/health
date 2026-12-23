import { Array as Arr, Effect, Option, Predicate, Schema, String as Str, pipe } from 'effect'
import type { HttpClient, HttpClientRequest } from 'effect/http'

import { json } from '../http-body.ts'

// One call to Strava (its OAuth token endpoint, its uploads): the JSON answer, its HTTP status
// checked. Strava's own reason for a refusal is kept (a short JSON of codes); messages never hold
// a token.

export const TOKEN_URL = 'https://www.strava.com/oauth/token'
export const UPLOADS_URL = 'https://www.strava.com/api/v3/uploads'

// The access token refused (HTTP 401): refreshed, the call can be made again
export class StravaRejected extends Schema.TaggedError<StravaRejected>()('StravaRejected', {
  message: Schema.String,
}) {}

// No session, or Strava refused its refresh: connect again on /garmin
export class StravaLoggedOut extends Schema.TaggedError<StravaLoggedOut>()('StravaLoggedOut', {
  message: Schema.String,
}) {}

// Anything else. `refused`: Strava said no (an HTTP 4xx but 429), the same call would fail the
// same; else it may pass later (a timeout, the network, an HTTP 5xx, the rate limit)
export class StravaError extends Schema.TaggedError<StravaError>()('StravaError', {
  message: Schema.String,
  refused: Schema.Boolean,
}) {}

const Word = Schema.optional(Schema.NullOr(Schema.String))
const Refusal = Schema.Struct({
  message: Word,
  errors: Schema.optional(
    Schema.NullOr(Schema.Array(Schema.Struct({ resource: Word, field: Word, code: Word })))
  ),
})
const decodeRefusal = Schema.decodeUnknownOption(Refusal)

// The words there are, joined
const joined = (words: ReadonlyArray<string | null | undefined>, separator: string) =>
  pipe(
    words,
    Arr.filter((word): word is string => Predicate.isString(word) && word !== ''),
    Arr.join(separator)
  )

// Strava's reason, as « Bad Request (RefreshToken refresh_token invalid) », empty without one
const reasonOf = (body: unknown) =>
  Option.match(decodeRefusal(body), {
    onNone: () => '',
    onSome: ({ message, errors }) => {
      const codes = joined(
        Arr.map(errors ?? [], ({ resource, field, code }) => joined([resource, field, code], ' ')),
        ', '
      )
      return Str.slice(0, 200)(joined([message, codes === '' ? null : `(${codes})`], ' '))
    },
  })

export const stravaCall = (
  http: HttpClient.HttpClient,
  what: string,
  request: HttpClientRequest.HttpClientRequest
): Effect.Effect<unknown, StravaError | StravaRejected> =>
  http.execute(request).pipe(
    Effect.mapError(
      (error) => new StravaError({ message: `${what}: ${error.message}`, refused: false })
    ),
    // A stalled call would hold the refresh's lock, and the sends', for good
    Effect.timeoutOrElse({
      duration: '60 seconds',
      orElse: () =>
        Effect.fail(new StravaError({ message: `${what}: no answer in 60 s`, refused: false })),
    }),
    Effect.flatMap((response): Effect.Effect<unknown, StravaError | StravaRejected> => {
      if (response.status === 401) {
        return Effect.fail(new StravaRejected({ message: `${what}: HTTP 401` }))
      }
      const answer = json(what, response)
      if (response.status < 400) {
        return Effect.mapError(
          answer,
          (error) => new StravaError({ message: error.message, refused: false })
        )
      }
      return answer.pipe(
        Effect.map(reasonOf),
        Effect.orElseSucceed(() => ''),
        Effect.flatMap((reason) =>
          Effect.fail(
            new StravaError({
              message: joined([`${what}: HTTP ${response.status}`, reason], ': '),
              refused: response.status < 500 && response.status !== 429,
            })
          )
        )
      )
    })
  )
