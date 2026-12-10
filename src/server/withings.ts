import { Effect, Option } from 'effect'
import { HttpRouter, HttpServerResponse } from 'effect/http'

import { WithingsSession } from '../withings/session.ts'
import { connectFromCallback } from '../withings/sync.ts'
import type { WithingsSync } from '../withings/sync.ts'

import { publicOrigin, seeOther, urlOf } from './request.ts'

// Connecting the Withings account (OAuth 2, see withings/session.ts), behind the web session: the
// way out to Withings' consent page, and the way back.

export const layer = HttpRouter.use(
  Effect.fnUntraced(function* (router) {
    const session = yield* WithingsSession
    const context = yield* Effect.context<WithingsSession | WithingsSync>()

    // Withings' consent page: it comes back to /withings/callback, the exact address to register
    // as the developer app's callback
    yield* router.add('GET', '/withings/connect', (request) =>
      Option.match(session.app, {
        onNone: () => Effect.succeed('/garmin?withings=off'),
        onSome: (app) => app.authorize(`${publicOrigin(request)}/withings/callback`),
      }).pipe(Effect.map((location) => HttpServerResponse.redirect(location, { status: 302 })))
    )

    // Where Withings sends the user back (the browser's cookie comes with the redirect): its
    // code traded at once, then back to /garmin, which says how it went
    yield* router.add('GET', '/withings/callback', (request) => {
      const query = urlOf(request).searchParams
      return connectFromCallback({
        code: query.get('code'),
        state: query.get('state'),
        error: query.get('error'),
      }).pipe(
        Effect.provideContext(context),
        Effect.map((result) => seeOther(`/garmin?withings=${result}`))
      )
    })
  })
)
