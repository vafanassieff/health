import { Effect, Option } from 'effect'
import { HttpRouter, HttpServerResponse } from 'effect/http'

import { StravaSession } from '../strava/session.ts'
import { connectFromCallback } from '../strava/sync.ts'
import type { StravaSync } from '../strava/sync.ts'

import { publicOrigin, seeOther, urlOf } from './request.ts'

// Connecting the Strava account (OAuth 2, see strava/session.ts), behind the web session: the way
// out to Strava's consent page, and the way back.

export const layer = HttpRouter.use(
  Effect.fnUntraced(function* (router) {
    const session = yield* StravaSession
    const context = yield* Effect.context<StravaSession | StravaSync>()

    // Strava's consent page: it comes back to /strava/callback, on the domain to give as the API
    // application's callback domain
    yield* router.add('GET', '/strava/connect', (request) =>
      Option.match(session.app, {
        onNone: () => Effect.succeed('/garmin?strava=off'),
        onSome: (app) => app.authorize(`${publicOrigin(request)}/strava/callback`),
      }).pipe(Effect.map((location) => HttpServerResponse.redirect(location, { status: 302 })))
    )

    // Where Strava sends the user back (the browser's cookie comes with the redirect): its code
    // traded at once, then back to /garmin, which says how it went
    yield* router.add('GET', '/strava/callback', (request) => {
      const query = urlOf(request).searchParams
      return connectFromCallback({
        code: query.get('code'),
        state: query.get('state'),
        scope: query.get('scope'),
        error: query.get('error'),
      }).pipe(
        Effect.provideContext(context),
        Effect.map((result) => seeOther(`/garmin?strava=${result}`))
      )
    })
  })
)
