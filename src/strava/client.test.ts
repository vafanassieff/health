import { expect, it as test } from '@effect/vitest'
import { Effect } from 'effect'
import { HttpClient, HttpClientRequest } from 'effect/http'

import { fakeGarmin, json } from '../../test/garmin.ts'
import { over } from '../../test/over.ts'

import { stravaCall, UPLOADS_URL } from './client.ts'

// One call answered `response`: its body, or its error's tag, whether Strava refused it and why
const answer = (response: () => Response) =>
  Effect.gen(function* () {
    const http = yield* HttpClient.HttpClient
    return yield* stravaCall(http, 'upload 9', HttpClientRequest.get(`${UPLOADS_URL}/9`)).pipe(
      Effect.map((body) => ({ ok: body })),
      Effect.catchTags({
        StravaRejected: (error) => Effect.succeed({ tag: error._tag }),
        StravaError: (error) =>
          Effect.succeed({ tag: error._tag, refused: error.refused, message: error.message }),
      })
    )
  }).pipe(over(fakeGarmin(() => response()).layer))

test.effect('gives the answer, or says the token was refused', () =>
  Effect.gen(function* () {
    expect(yield* answer(() => json({ id: 9 }, { status: 201 }))).toStrictEqual({ ok: { id: 9 } })
    expect(yield* answer(() => json({ message: 'no' }, { status: 401 }))).toStrictEqual({
      tag: 'StravaRejected',
    })
  })
)

test.effect("keeps Strava's reason for a refusal", () =>
  Effect.gen(function* () {
    const refused = (body: unknown) => answer(() => json(body, { status: 400 }))
    expect(
      yield* refused({
        message: 'Bad Request',
        errors: [{ resource: 'RefreshToken', field: 'refresh_token', code: 'invalid' }],
      })
    ).toStrictEqual({
      tag: 'StravaError',
      refused: true,
      message: 'upload 9: HTTP 400: Bad Request (RefreshToken refresh_token invalid)',
    })
    expect(yield* refused({ message: 'Bad Request', errors: [] })).toMatchObject({
      message: 'upload 9: HTTP 400: Bad Request',
    })
    expect(yield* refused(['not a reason'])).toMatchObject({ message: 'upload 9: HTTP 400' })
  })
)

test.effect('tells a refusal from what may pass later', () =>
  Effect.gen(function* () {
    // Refused: the same call fails the same
    expect(yield* answer(() => new Response('', { status: 404 }))).toMatchObject({ refused: true })
    // Later: the rate limit, the server, an answer that is not Strava's
    for (const response of [
      () => json({ message: 'Rate Limit Exceeded' }, { status: 429 }),
      () => new Response('', { status: 503 }),
      () => new Response('<html>'),
    ]) {
      expect(yield* answer(response)).toMatchObject({ tag: 'StravaError', refused: false })
    }
  })
)
