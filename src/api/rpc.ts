import { Effect, Layer, String as Str } from 'effect'
import type { Headers } from 'effect/http'
import { RpcSerialization, RpcServer } from 'effect/rpc'

import { Caffeine } from '../caffeine/caffeine.ts'
import { GarminLogin } from '../garmin/login.ts'
import { GarminSync } from '../garmin/sync.ts'
import { Journal } from '../journal/log.ts'
import { Meals } from '../meals/meals.ts'
import { OAuth } from '../oauth/oauth.ts'
import { originOf } from '../server/request.ts'
import { Settings } from '../settings.ts'
import { Logbook } from '../strength/logbook.ts'
import { WithingsSession } from '../withings/session.ts'
import { WithingsSync } from '../withings/sync.ts'
import { YazioSession } from '../yazio/session.ts'
import { loginYazio, YazioSync } from '../yazio/sync.ts'

import { Refused, WebRpcs } from './rpcs.ts'
import { refusalOf } from './tool.ts'
import * as Views from './views.ts'

// The web pages' calls, answered over the app's services: at /rpc for the browser (see layer),
// and in process for the pages rendered on the server (see server/pages.ts).

// A handler's failure as the page shows it: its message when it has one for the user, else
// logged and told without detail
const refusing = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, Refused, R> =>
  Effect.catchCause(effect, (cause) =>
    Effect.flatMap(refusalOf(cause), (refusal) => Effect.fail(new Refused(refusal)))
  )

// The site as the caller names it: the request's Host, which the server's own render passes on
const siteOf = (options: { readonly headers: Headers.Headers }) => originOf(options.headers.host)

export const Handlers = WebRpcs.toLayer({
  Settings: () => Settings.use((settings) => settings.get),
  SaveSettings: (next) => Settings.use((settings) => settings.set(next)),

  Dashboard: () => refusing(Views.dashboard),

  Connections: (_, options) => refusing(Views.connections(siteOf(options))),
  GarminLogin: (credentials) => refusing(Views.garminLogin(credentials)),
  GarminMfa: ({ id, code }) => refusing(Views.garminMfa(id, code)),
  GarminLogout: () => refusing(GarminLogin.use((login) => login.logout)),
  WithingsLogout: () => refusing(WithingsSession.use((session) => session.clear)),
  YazioLogin: (credentials) => refusing(loginYazio(credentials)),
  YazioLogout: () => refusing(YazioSession.use((session) => session.clear)),
  SyncNow: () =>
    refusing(
      Effect.all(
        [
          GarminSync.use((sync) => sync.trigger),
          WithingsSync.use((sync) => sync.trigger),
          YazioSync.use((sync) => sync.trigger),
        ],
        { discard: true }
      )
    ),
  Backfill: () => refusing(GarminSync.use((sync) => sync.backfill)),

  Runs: ({ span }) => refusing(Views.runs(span)),
  Activities: ({ sport }) => refusing(Views.activities(sport)),
  Activity: ({ id }) => refusing(Views.activity(id)),
  Sleep: ({ days }) => refusing(Views.sleep(days)),
  LogMeal: (input) => refusing(Meals.use((meals) => meals.log(input))),
  DeleteMeal: ({ time }) => refusing(Meals.use((meals) => meals.remove(time))),

  Nutrition: ({ span }) => refusing(Views.nutrition(span)),

  Strength: ({ variant }) => refusing(Views.strength(variant)),
  StrengthRun: ({ source, id, variant }) => refusing(Views.strengthRun(source, id, variant)),
  StrengthLibrary: () => refusing(Views.strengthLibrary),
  StrengthSave: (log) => refusing(Effect.asVoid(Logbook.use((logbook) => logbook.save(log)))),
  StrengthDelete: ({ time }) =>
    refusing(Effect.asVoid(Logbook.use((logbook) => logbook.remove(time)))),
  StrengthMachine: ({ exercise, note, step_kg }) =>
    refusing(
      Effect.asVoid(
        Logbook.use((logbook) =>
          logbook.setMachine(exercise, {
            note: note === null || Str.trim(note) === '' ? null : Str.trim(note),
            step_kg,
          })
        )
      )
    ),

  Races: () => refusing(Views.races),
  Race: ({ slug }) => refusing(Views.race(slug)),
  Area: ({ target }) => refusing(Views.area(target)),
  BuildArea: ({ target }) => refusing(Views.buildArea(target)),

  Caffeine: () => refusing(Views.caffeine),
  LogCaffeine: (input) => refusing(Caffeine.use((caffeine) => caffeine.log(input))),
  DeleteCaffeine: ({ time }) => refusing(Caffeine.use((caffeine) => caffeine.remove(time))),

  BodyHistory: ({ days }) => refusing(Views.bodyHistoryOf(days)),
  LogNote: (note) => refusing(Journal.use((journal) => journal.log(note))),

  Access: (_, options) => refusing(Views.access(siteOf(options))),
  RevokeAccess: ({ id }) => refusing(OAuth.use((oauth) => oauth.revokeGrant(id))),
})

// POST /rpc: the calls as NDJSON
export const layer = RpcServer.layerHttp({ group: WebRpcs, path: '/rpc', protocol: 'http' }).pipe(
  Layer.provide(RpcSerialization.layerNdjson)
)
