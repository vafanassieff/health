import { Context, Layer } from 'effect'
import { RpcClient, RpcSerialization } from 'effect/rpc'
import type { RpcClientError } from 'effect/rpc'

import { WebRpcs } from '../api/rpcs.ts'

// The pages' client of the server's calls (see api/rpcs.ts). The queries and the commands are
// defined from it with UiRpc; the browser calls /rpc, the server answers its own renders in
// process (see server/pages.ts).
export class Api extends Context.Service<
  Api,
  RpcClient.FromGroup<typeof WebRpcs, RpcClientError.RpcClientError>
>()('health/ui/Api') {
  static readonly layerHttp = Layer.effect(Api, RpcClient.make(WebRpcs)).pipe(
    Layer.provide(RpcClient.layerProtocolHttp({ url: '/rpc' })),
    Layer.provide(RpcSerialization.layerNdjson)
  )
}
