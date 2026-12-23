import { Effect, Option, Schema } from 'effect'
import type { HttpClient, HttpClientRequest } from 'effect/http'

import { json } from '../http-body.ts'

// One call to Yazio's API: its JSON answer, its HTTP status checked. Yazio has no API for other
// apps: this is the one its mobile app calls (v15, as reverse-engineered by
// github.com/juriadams/yazio and the projects after it), with that app's own client id and secret,
// public since then. Messages never hold a token nor a password, nor a text of Yazio's, which may
// echo the email: a refusal is told by its status and its code.

export const API = 'https://yzapi.yazio.com/v15'
export const CLIENT_ID = '1_4hiybetvfksgw40o0sog4s884kwc840wwso8go4k8c04goo4c'
// In every copy of the mobile app: no secret of the user's, so the secret scan lets it pass
export const CLIENT_SECRET = '6rok2m65xuskgkgogw40wkkk8sw0osg84s8cggsc4woos4s8o' // gitleaks:allow

// The access token refused (HTTP 401): refreshed, the call can be made again
export class YazioRejected extends Schema.TaggedError<YazioRejected>()('YazioRejected', {
  message: Schema.String,
}) {}

// No session, or Yazio refused its refresh: log in again on /garmin
export class YazioLoggedOut extends Schema.TaggedError<YazioLoggedOut>()('YazioLoggedOut', {
  message: Schema.String,
}) {}

// Anything else. `refused`: Yazio said no (an HTTP 4xx but 429), the same call would fail the
// same; else it may pass later (a timeout, the network, an HTTP 5xx, the rate limit)
export class YazioError extends Schema.TaggedError<YazioError>()('YazioError', {
  message: Schema.String,
  refused: Schema.Boolean,
}) {}

// OAuth's code of a refusal (invalid_grant…): a word, never a text
const Refusal = Schema.Struct({ error: Schema.String.check(Schema.isPattern(/^[a-z_]{1,40}$/u)) })
const decodeRefusal = Schema.decodeUnknownOption(Refusal)

// Why an answer of HTTP 400 or more is no answer
const refusalOf = (what: string, status: number, body: Option.Option<unknown>) => {
  const code = Option.match(Option.flatMap(body, decodeRefusal), {
    onNone: () => '',
    onSome: ({ error }) => ` (${error})`,
  })
  const message = `${what}: HTTP ${status}${code}`
  return status === 401
    ? new YazioRejected({ message })
    : new YazioError({ message, refused: status < 500 && status !== 429 })
}

export const yazioCall = (
  http: HttpClient.HttpClient,
  what: string,
  request: HttpClientRequest.HttpClientRequest
): Effect.Effect<unknown, YazioError | YazioRejected> =>
  http.execute(request).pipe(
    Effect.mapError(
      (error) => new YazioError({ message: `${what}: ${error.message}`, refused: false })
    ),
    // A stalled call would hold the refresh's lock, and the sync's, for good
    Effect.timeoutOrElse({
      duration: '60 seconds',
      orElse: () =>
        Effect.fail(new YazioError({ message: `${what}: no answer in 60 s`, refused: false })),
    }),
    Effect.flatMap((response): Effect.Effect<unknown, YazioError | YazioRejected> => {
      const answer = json(what, response).pipe(
        Effect.mapError((error) => new YazioError({ message: error.message, refused: false }))
      )
      return response.status < 400
        ? answer
        : Effect.flatMap(Effect.option(answer), (body) =>
            Effect.fail(refusalOf(what, response.status, body))
          )
    })
  )
