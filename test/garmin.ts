import { DateTime, Effect, Layer, Option, Schema, Array as Arr } from 'effect'
import { HttpClient, HttpClientResponse } from 'effect/http'

// A fake Garmin (SSO, diauth, the API) for the tests: every request goes to `handle`, logged

export interface FakeRequest {
  readonly method: string
  readonly url: URL
  readonly headers: Readonly<Record<string, string>>
  readonly body: string
  // A form with a file (a Strava upload)
  readonly form: FormData | null
}

const decoder = new TextDecoder()

export const fakeGarmin = (handle: (request: FakeRequest) => Response | Promise<Response>) => {
  const log: Array<FakeRequest> = []
  const client = HttpClient.make((request, url) =>
    Effect.gen(function* () {
      const body = request.body._tag === 'Uint8Array' ? decoder.decode(request.body.body) : ''
      const form = request.body._tag === 'FormData' ? request.body.formData : null
      const fake: FakeRequest = {
        method: request.method,
        url,
        headers: request.headers,
        body,
        form,
      }
      log.push(fake)
      const answer = yield* Effect.promise(() => Promise.resolve(handle(fake)))
      return HttpClientResponse.fromWeb(request, answer)
    })
  )
  return { log, layer: Layer.succeed(HttpClient.HttpClient, client) }
}

export const json = (body: unknown, init: ResponseInit = {}) =>
  Response.json(body, {
    ...init,
    headers: new Headers([
      ['content-type', 'application/json'],
      ...new Headers(init.headers).entries(),
    ]),
  })

const encodeClaims = Schema.encodeOption(Schema.fromJsonString(Schema.Unknown))

// An unsigned JWT with these claims (the app only reads exp and client_id)
export const jwt = (claims: Record<string, unknown>) =>
  Arr.join(
    [
      Buffer.from('{"alg":"none"}').toString('base64url'),
      Buffer.from(Option.getOrThrow(encodeClaims(claims))).toString('base64url'),
      'signature',
    ],
    '.'
  )

export const inHours = (hours: number) =>
  Math.floor(DateTime.toEpochMillis(DateTime.nowUnsafe()) / 1000) + hours * 3600
