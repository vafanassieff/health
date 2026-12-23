import { expect, layer } from '@effect/vitest'
import { Context, Effect, Layer, Option, Record as Rec } from 'effect'
import type { Scope } from 'effect'
import { HttpEffect, HttpRouter } from 'effect/http'
import type { HttpServerRequest, HttpServerResponse } from 'effect/http'

import { testLayer } from '../../test/fixtures.ts'
import { fakeGarmin, inHours, json } from '../../test/garmin.ts'
import { Strava } from '../app.ts'
import { Auth, SESSION_COOKIE } from '../auth.ts'
import { OAuth } from '../oauth/oauth.ts'
import { StravaSession } from '../strava/session.ts'
import { StravaSync } from '../strava/sync.ts'

import * as Gate from './gate.ts'
import * as StravaRoutes from './strava.ts'

// Connecting the Strava account from the browser: the app's Strava services over a made-up Strava
// (its token endpoint only: nothing is sent here), behind the gate

const HOST = 'garmin.test'

const strava = fakeGarmin((request) => {
  if (request.url.pathname !== '/oauth/token') {
    return new Response('unexpected', { status: 500 })
  }
  return new URLSearchParams(request.body).get('code') === 'code-1'
    ? json({
        access_token: 'access-1',
        refresh_token: 'refresh-1',
        expires_at: inHours(6),
        athlete: { id: 4242 },
      })
    : json({ message: 'Bad Request' }, { status: 400 })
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

const routes = Layer.mergeAll(Gate.layer, StravaRoutes.layer)
const noApp = Layer.mergeAll(
  Layer.succeed(
    StravaSession,
    StravaSession.of({ load: Effect.succeedNone, clear: Effect.void, app: Option.none() })
  ),
  Layer.succeed(
    StravaSync,
    StravaSync.of({
      run: Effect.die('no sends without the API application'),
      last: Effect.succeed(null),
      recent: () => Effect.succeed([]),
      trigger: Effect.void,
      watchGarmin: Effect.void,
      loop: Effect.never,
    })
  )
)

// The routes as the server answers them, and the cookie of a browser logged in to them
class Site extends Context.Service<
  Site,
  {
    readonly on: Answer
    // The same app without a Strava API application configured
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

// Strava's consent asked: where the browser is sent
const consent = Effect.gen(function* () {
  const response = yield* get('/strava/connect')
  expect(response.status).toBe(302)
  return new URL(location(response) ?? '')
})

layer(
  Site.layer.pipe(
    Layer.provideMerge(testLayer(Layer.mergeAll(Strava, Auth.layer, OAuth.layer), strava.layer))
  ),
  { excludeTestServices: true }
)('connecting Strava', (test) => {
  test.effect('needs the session, there and back', () =>
    Effect.gen(function* () {
      for (const path of ['/strava/connect', '/strava/callback?code=code-1&state=x']) {
        expect((yield* get(path, { cookie: '' })).status, path).toBe(401)
        const page = yield* get(path, { cookie: '', accept: 'text/html' })
        expect(location(page), path).toBe(`/login?next=${encodeURIComponent(path)}`)
      }
      expect(strava.log).toStrictEqual([])
    })
  )

  test.effect('sends the browser to Strava’s consent, to come back to this site', () =>
    Effect.gen(function* () {
      const url = yield* consent
      expect(url.origin + url.pathname).toBe('https://www.strava.com/oauth/authorize')
      expect(Rec.fromEntries(url.searchParams)).toMatchObject({
        client_id: 'strava-client',
        scope: 'activity:write',
        redirect_uri: `https://${HOST}/strava/callback`,
      })
      expect(url.searchParams.get('state')).not.toBe('')
    })
  )

  test.effect('trades the code Strava comes back with, once, then says how it went', () =>
    Effect.gen(function* () {
      const back = Effect.fnUntraced(function* (query: Record<string, string>) {
        const response = yield* get(`/strava/callback?${new URLSearchParams(query).toString()}`)
        expect(response.status).toBe(303)
        return location(response)
      })
      const scope = 'read,activity:write'
      const state = (yield* consent).searchParams.get('state') ?? ''
      // Refused by the user, or the upload right unticked: nothing is traded
      expect(yield* back({ error: 'access_denied', state })).toBe('/garmin?strava=denied')
      expect(yield* back({ code: 'code-1', scope })).toBe('/garmin?strava=denied')
      expect(yield* back({ code: 'code-1', state, scope: 'read' })).toBe('/garmin?strava=scope')
      expect(strava.log).toStrictEqual([])
      // A state this app did not ask with, a code Strava refuses
      expect(yield* back({ code: 'code-1', state: 'forged', scope })).toBe('/garmin?strava=failed')
      const other = (yield* consent).searchParams.get('state') ?? ''
      expect(yield* back({ code: 'code-2', state: other, scope })).toBe('/garmin?strava=failed')

      expect(yield* back({ code: 'code-1', state, scope })).toBe('/garmin?strava=connected')
      const saved = yield* StravaSession.use((kept) => kept.load)
      expect(Option.getOrThrow(saved)).toMatchObject({ refresh_token: 'refresh-1' })
      // Asked once: its state does not connect twice
      expect(yield* back({ code: 'code-1', state, scope })).toBe('/garmin?strava=failed')
    })
  )

  test.effect('says Strava is off without its API application', () =>
    Effect.gen(function* () {
      const connect = yield* get('/strava/connect', {}, 'off')
      expect(connect.status).toBe(302)
      expect(location(connect)).toBe('/garmin?strava=off')
      const back = yield* get('/strava/callback?code=code-1&state=x&scope=read', {}, 'off')
      expect(back.status).toBe(303)
      expect(location(back)).toBe('/garmin?strava=off')
    })
  )
})
