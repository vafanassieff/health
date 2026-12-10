import * as NodeServices from '@effect/platform-node/NodeServices'
import { expect, layer } from '@effect/vitest'
import { Effect, FileSystem, Layer, Schema } from 'effect'
import { HttpClient } from 'effect/http'

import { testLayer } from '../../test/fixtures.ts'
import { fakeGarmin, inHours, json, jwt } from '../../test/garmin.ts'

import { GarminSession, SavedJson } from './session.ts'

const expiring = jwt({ exp: inHours(0.1), client_id: 'client' })
const theirs = jwt({ exp: inHours(24), client_id: 'client' })

const garmin = fakeGarmin(({ url }) => {
  expect(url.host).toBe('diauth.garmin.com')
  return json({ error: 'invalid_grant' }, { status: 400 })
})

// Garmin refuses the refresh token: another process used it first (its session is in the file as
// Garmin answers), unless `raced` is off
let raced = true
let sessionPath = ''
const refusing = Layer.effect(
  HttpClient.HttpClient,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const http = yield* HttpClient.HttpClient
    const elsewhere = Schema.encodeEffect(Schema.fromJsonString(SavedJson))({
      di_token: theirs,
      di_refresh_token: 'refresh-2',
      di_client_id: 'client',
    }).pipe(
      Effect.flatMap((session) => fs.writeFileString(sessionPath, session)),
      Effect.orDie
    )
    return HttpClient.tap(http, () => (raced ? elsewhere : Effect.void))
  })
).pipe(Layer.provide(Layer.merge(garmin.layer, NodeServices.layer)))

const save = GarminSession.use((session) =>
  Effect.gen(function* () {
    sessionPath = session.path
    yield* session.save(
      { di_token: expiring, di_refresh_token: 'refresh-1', di_client_id: 'client' },
      null
    )
  })
)

layer(testLayer(GarminSession.layer, refusing), { excludeTestServices: true })(
  'GarminSession',
  (test) => {
    test.effect('takes the session another process refreshed first', () =>
      Effect.gen(function* () {
        raced = true
        yield* save
        expect(yield* GarminSession.use((session) => session.accessToken())).toBe(theirs)
      })
    )

    test.effect('says logged out when Garmin refuses the refresh token', () =>
      Effect.gen(function* () {
        raced = false
        yield* save
        const error = yield* GarminSession.use((session) => session.accessToken()).pipe(Effect.flip)
        expect(error._tag).toBe('NotLoggedIn')
      })
    )
  }
)
