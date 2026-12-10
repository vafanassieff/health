import { expect, it as test } from '@effect/vitest'
import { Effect, Record as Rec } from 'effect'
import { HttpClient } from 'effect/http'

import { fakeGarmin, json } from '../../test/garmin.ts'
import { over } from '../../test/over.ts'

import { TOKEN_URL, withingsPost } from './client.ts'

// One call answered `response`: its body, or its error's tag and whether Withings refused it
const answer = (response: () => Response) =>
  Effect.gen(function* () {
    const http = yield* HttpClient.HttpClient
    return yield* withingsPost(http, TOKEN_URL, { action: 'requesttoken' }, 'token').pipe(
      Effect.map((body) => ({ ok: body })),
      Effect.catchTags({
        WithingsRejected: (error) => Effect.succeed({ tag: error._tag }),
        WithingsError: (error) =>
          Effect.succeed({ tag: error._tag, refused: error.refused, message: error.message }),
      })
    )
  }).pipe(over(fakeGarmin(() => response()).layer))

test.effect('sends a form with the bearer token', () =>
  Effect.gen(function* () {
    const fake = fakeGarmin(() => json({ status: 0, body: { ok: true } }))
    const http = yield* HttpClient.HttpClient.pipe(over(fake.layer))
    expect(
      yield* withingsPost(http, TOKEN_URL, { action: 'requesttoken', a: 'b' }, 'tok')
    ).toStrictEqual({ ok: true })
    const [request] = fake.log
    expect(request?.method).toBe('POST')
    expect(request?.headers['authorization']).toBe('Bearer tok')
    expect(Rec.fromEntries(new URLSearchParams(request?.body))).toStrictEqual({
      action: 'requesttoken',
      a: 'b',
    })
  })
)

test.effect("reads Withings' status: 0 is the body, 401 a refused token", () =>
  Effect.gen(function* () {
    expect(yield* answer(() => json({ status: 0, body: [1] }))).toStrictEqual({ ok: [1] })
    expect(yield* answer(() => json({ status: 401 }))).toStrictEqual({ tag: 'WithingsRejected' })
    expect(yield* answer(() => new Response(null, { status: 401 }))).toStrictEqual({
      tag: 'WithingsRejected',
    })
  })
)

test.effect('tells a refusal from what may pass later', () =>
  Effect.gen(function* () {
    // Refused: the same call fails the same
    for (const response of [
      () => json({ status: 2555 }),
      () => new Response('', { status: 400 }),
    ]) {
      expect(yield* answer(response)).toMatchObject({ tag: 'WithingsError', refused: true })
    }
    // Later: the rate limit, the server, an answer that is not Withings'
    for (const response of [
      () => json({ status: 601 }),
      () => new Response('', { status: 429 }),
      () => new Response('', { status: 502 }),
      () => json({ message: 'a proxy page' }),
      () => new Response('<html>'),
    ]) {
      expect(yield* answer(response)).toMatchObject({ tag: 'WithingsError', refused: false })
    }
    expect(yield* answer(() => json({ status: 601 }))).toMatchObject({
      message: expect.stringContaining('rate limiting'),
    })
  })
)
