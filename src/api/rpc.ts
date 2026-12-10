import { Effect, Layer } from 'effect'
import { RpcSerialization, RpcServer } from 'effect/rpc'

import { Settings } from '../settings.ts'

import { Refused, WebRpcs } from './rpcs.ts'
import { refusalOf } from './tool.ts'

// The web pages' calls, answered over the app's services: at /rpc for the browser (see layer),
// and in process for the pages rendered on the server (see server/pages.ts).

// A handler's failure as the page shows it: its message when it has one for the user, else
// logged and told without detail
export const refusing = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, Refused, R> =>
  Effect.catchCause(effect, (cause) =>
    Effect.flatMap(refusalOf(cause), (refusal) => Effect.fail(new Refused(refusal)))
  )

export const Handlers = WebRpcs.toLayer({
  Settings: () => Settings.use((settings) => settings.get),
  SaveSettings: (next) => Settings.use((settings) => settings.set(next)),
})

// POST /rpc: the calls as NDJSON
export const layer = RpcServer.layerHttp({ group: WebRpcs, path: '/rpc', protocol: 'http' }).pipe(
  Layer.provide(RpcSerialization.layerNdjson)
)
