import { expect, layer } from '@effect/vitest'
import { Context, Effect, Layer, Option, Record as Rec } from 'effect'
import type { Scope } from 'effect'
import { HttpEffect, HttpRouter } from 'effect/http'
import type { HttpServerRequest, HttpServerResponse } from 'effect/http'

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
  if (request.url.pathname !== '/v2/oauth2') {
    return new Response('unexpected', { status: 500 })
  }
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

type Answer = (request: Request) => Effect.Effect<Response>
const answering = <E>(
  routes: Effect.Effect<
    HttpServerResponse.HttpServerResponse,
    E,
    HttpServerRequest.HttpServerRequest | Scope.Scope
  >
) =>
  Effect.map(Effect.context(), (context): Answer => {
    const handler = HttpEffect.toWebHandlerWith<
      never,
      HttpServerRequest.HttpServerRequest | Scope.Scope
    >(context)(routes)
    return (request) => Effect.promise(() => handler(request))
  })

const routes = Layer.mergeAll(Gate.layer, WithingsRoutes.layer)
const noApp = Layer.mergeAll(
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

// The routes as the server answers them, and the cookie of a browser logged in to them
class Site extends Context.Service<
  Site,
  {
    readonly on: Answer
    // The same app without a Withings developer app configured
    readonly off: Answer
    readonly session: { readonly cookie: string }
  }
>()('test/Site') {
  static readonly layer = Layer.effect(
    Site,
    Effect.gen(function* () {
      const on = yield* Effect.flatMap(HttpRouter.toHttpEffect(routes), answering)
      const off = yield* Effect.flatMap(
        HttpRouter.toHttpEffect(routes.pipe(Layer.provide(noApp))),
        answering
      )
      const chosen = yield* Auth.use((auth) => auth.setup('correct horse battery'))
      if (typeof chosen === 'string') {
        return yield* Effect.die(new TypeError(chosen))
      }
      return Site.of({ on, off, session: { cookie: `${SESSION_COOKIE}=${chosen.value}` } })
    })
  )
}

// A logged-in browser's navigation, unless `headers` says otherwise
const get = (path: string, headers: Record<string, string> = {}, app: 'on' | 'off' = 'on') =>
  Site.use((site) =>
    site[app](
      new Request(`https://${HOST}${path}`, {
        headers: { host: HOST, ...site.session, ...headers },
      })
    )
  )
const location = (response: Response) => response.headers.get('location')

// Withings' consent asked: where the browser is sent
const consent = Effect.gen(function* () {
  const response = yield* get('/withings/connect')
  expect(response.status).toBe(302)
  return new URL(location(response) ?? '')
})

layer(
  Site.layer.pipe(
    Layer.provideMerge(testLayer(Layer.mergeAll(Withings, Auth.layer, OAuth.layer), withings.layer))
  ),
  { excludeTestServices: true }
)('connecting Withings', (test) => {
  test.effect('needs the session, there and back', () =>
    Effect.gen(function* () {
      for (const path of ['/withings/connect', '/withings/callback?code=code-1&state=x']) {
        expect((yield* get(path, { cookie: '' })).status, path).toBe(401)
        const page = yield* get(path, { cookie: '', accept: 'text/html' })
        expect(location(page), path).toBe(`/login?next=${encodeURIComponent(path)}`)
      }
      expect(withings.log).toStrictEqual([])
    })
  )

  test.effect('sends the browser to Withings’ consent, to come back to this site', () =>
    Effect.gen(function* () {
      const url = yield* consent
      expect(url.origin + url.pathname).toBe('https://account.withings.com/oauth2_user/authorize2')
      expect(Rec.fromEntries(url.searchParams)).toMatchObject({
        response_type: 'code',
        client_id: 'client',
        scope: 'user.metrics',
        redirect_uri: CALLBACK,
      })
      expect(url.searchParams.get('state')).not.toBe('')
      // On localhost, as it is
      const local = yield* get('/withings/connect', { host: 'localhost:3000' })
      expect(new URL(location(local) ?? '').searchParams.get('redirect_uri')).toBe(
        'http://localhost:3000/withings/callback'
      )
    })
  )

  test.effect('trades the code Withings comes back with, once, then says how it went', () =>
    Effect.gen(function* () {
      const back = Effect.fnUntraced(function* (query: Record<string, string>) {
        const response = yield* get(`/withings/callback?${new URLSearchParams(query).toString()}`)
        expect(response.status).toBe(303)
        return location(response)
      })
      const state = (yield* consent).searchParams.get('state') ?? ''
      // Refused by the user, or not what Withings sends: nothing is traded
      expect(yield* back({ error: 'access_denied', state })).toBe('/garmin?withings=denied')
      expect(yield* back({ state })).toBe('/garmin?withings=denied')
      expect(yield* back({ code: 'code-1' })).toBe('/garmin?withings=denied')
      expect(withings.log).toStrictEqual([])
      // A state this app did not ask with, a code Withings refuses
      expect(yield* back({ code: 'code-1', state: 'forged' })).toBe('/garmin?withings=failed')
      const other = (yield* consent).searchParams.get('state') ?? ''
      expect(yield* back({ code: 'code-2', state: other })).toBe('/garmin?withings=failed')

      expect(yield* back({ code: 'code-1', state })).toBe('/garmin?withings=connected')
      const saved = yield* WithingsSession.use((kept) => kept.load)
      expect(Option.getOrThrow(saved)).toMatchObject({ refresh_token: 'refresh-1' })
      // Asked once: its state does not connect twice
      expect(yield* back({ code: 'code-1', state })).toBe('/garmin?withings=failed')
    })
  )

  test.effect('says Withings is off without its developer app', () =>
    Effect.gen(function* () {
      const connect = yield* get('/withings/connect', {}, 'off')
      expect(connect.status).toBe(302)
      expect(location(connect)).toBe('/garmin?withings=off')
      const back = yield* get('/withings/callback?code=code-1&state=x', {}, 'off')
      expect(back.status).toBe(303)
      expect(location(back)).toBe('/garmin?withings=off')
    })
  )
})
