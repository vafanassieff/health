import { Effect, Layer, ManagedRuntime, Option } from 'effect'
import { HttpRouter } from 'effect/http'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { testLayer } from '../../test/fixtures.ts'
import { fakeGarmin, json } from '../../test/garmin.ts'
import { Withings } from '../app.ts'
import { Auth, SESSION_COOKIE } from '../auth.ts'
import { OAuth } from '../oauth/oauth.ts'
import { WithingsSession } from '../withings/session.ts'
import { WithingsSync } from '../withings/sync.ts'

import * as Gate from './gate.ts'
import * as WithingsRoutes from './withings.ts'

// Connecting the Withings account from the browser: the app's Withings services over a made-up
// Withings (its token endpoint only: nothing syncs here), behind the gate

const HOST = 'garmin.test'
const CALLBACK = `https://${HOST}/withings/callback`

const withings = fakeGarmin((request) => {
  const body = new URLSearchParams(request.body)
  if (request.url.pathname !== '/v2/oauth2') return new Response('unexpected', { status: 500 })
  // A code is traded with the very callback its consent was asked for
  return body.get('code') === 'code-1' && body.get('redirect_uri') === CALLBACK
    ? json({
        status: 0,
        body: {
          userid: 1234,
          access_token: 'access-1',
          refresh_token: 'refresh-1',
          expires_in: 10_800,
        },
      })
    : json({ status: 503 })
})

const runtime = ManagedRuntime.make(
  testLayer(Layer.mergeAll(Withings, Auth.layer, OAuth.layer), withings.layer)
)
const services = Layer.effectContext(runtime.contextEffect)
const server = HttpRouter.toWebHandler(
  Layer.mergeAll(Gate.layer, WithingsRoutes.layer).pipe(Layer.provide(services)),
  { disableLogger: true }
)
// The same app without a Withings developer app configured
const off = HttpRouter.toWebHandler(
  Layer.mergeAll(Gate.layer, WithingsRoutes.layer).pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(
          WithingsSession,
          WithingsSession.of({ load: Effect.succeedNone, clear: Effect.void, app: Option.none() })
        ),
        Layer.succeed(
          WithingsSync,
          WithingsSync.of({
            run: Effect.die('no sync without the developer app'),
            last: Effect.succeed(null),
            trigger: Effect.void,
            loop: Effect.never,
          })
        )
      )
    ),
    Layer.provide(services)
  ),
  { disableLogger: true }
)
afterAll(async () => {
  await server.dispose()
  await off.dispose()
  await runtime.dispose()
})

let session = { cookie: '' }
beforeAll(async () => {
  const chosen = await runtime.runPromise(Auth.use((auth) => auth.setup('correct horse battery')))
  if (typeof chosen === 'string') throw new TypeError(chosen)
  session = { cookie: `${SESSION_COOKIE}=${chosen.value}` }
})

// A logged-in browser's navigation, unless `headers` says otherwise
const get = (path: string, headers: Record<string, string> = {}, handler = server.handler) =>
  handler(
    new Request(`https://${HOST}${path}`, { headers: { host: HOST, ...session, ...headers } })
  )
const location = (response: Response) => response.headers.get('location')

// Withings' consent asked: where the browser is sent
const consent = async () => {
  const response = await get('/withings/connect')
  expect(response.status).toBe(302)
  return new URL(location(response) ?? '')
}

describe('connecting Withings', () => {
  it('needs the session, there and back', async () => {
    for (const path of ['/withings/connect', '/withings/callback?code=code-1&state=x']) {
      expect((await get(path, { cookie: '' })).status, path).toBe(401)
      const page = await get(path, { cookie: '', accept: 'text/html' })
      expect(location(page), path).toBe(`/login?next=${encodeURIComponent(path)}`)
    }
    expect(withings.log).toEqual([])
  })

  it('sends the browser to Withings’ consent, to come back to this site', async () => {
    const url = await consent()
    expect(url.origin + url.pathname).toBe('https://account.withings.com/oauth2_user/authorize2')
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      response_type: 'code',
      client_id: 'client',
      scope: 'user.metrics',
      redirect_uri: CALLBACK,
    })
    expect(url.searchParams.get('state')).not.toBe('')
    // On localhost, as it is
    const local = await get('/withings/connect', { host: 'localhost:3000' })
    expect(new URL(location(local) ?? '').searchParams.get('redirect_uri')).toBe(
      'http://localhost:3000/withings/callback'
    )
  })

  it('trades the code Withings comes back with, once, then says how it went', async () => {
    const back = async (query: Record<string, string>) => {
      const response = await get(`/withings/callback?${new URLSearchParams(query).toString()}`)
      expect(response.status).toBe(303)
      return location(response)
    }
    const state = (await consent()).searchParams.get('state') ?? ''
    // Refused by the user, or not what Withings sends: nothing is traded
    expect(await back({ error: 'access_denied', state })).toBe('/garmin?withings=denied')
    expect(await back({ state })).toBe('/garmin?withings=denied')
    expect(await back({ code: 'code-1' })).toBe('/garmin?withings=denied')
    expect(withings.log).toEqual([])
    // A state this app did not ask with, a code Withings refuses
    expect(await back({ code: 'code-1', state: 'forged' })).toBe('/garmin?withings=failed')
    const other = (await consent()).searchParams.get('state') ?? ''
    expect(await back({ code: 'code-2', state: other })).toBe('/garmin?withings=failed')

    expect(await back({ code: 'code-1', state })).toBe('/garmin?withings=connected')
    const saved = await runtime.runPromise(WithingsSession.use((kept) => kept.load))
    expect(Option.getOrThrow(saved)).toMatchObject({ refresh_token: 'refresh-1' })
    // Asked once: its state does not connect twice
    expect(await back({ code: 'code-1', state })).toBe('/garmin?withings=failed')
  })

  it('says Withings is off without its developer app', async () => {
    const connect = await get('/withings/connect', {}, off.handler)
    expect(connect.status).toBe(302)
    expect(location(connect)).toBe('/garmin?withings=off')
    const back = await get('/withings/callback?code=code-1&state=x', {}, off.handler)
    expect(back.status).toBe(303)
    expect(location(back)).toBe('/garmin?withings=off')
  })
})
