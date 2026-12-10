import { Effect, Layer } from 'effect'

import { Api } from './rpc.ts'

type Calls = typeof Api.Service

// The pages' client for a test: the calls it expects, each answered by a function of its payload;
// any other call is a defect
export const apiOf = (calls: {
  readonly [Tag in keyof Calls]?: (
    payload: Parameters<Calls[Tag]>[0]
  ) => Effect.Effect<Effect.Success<ReturnType<Calls[Tag]>>, Effect.Error<ReturnType<Calls[Tag]>>>
}) =>
  Layer.succeed(
    Api,
    new Proxy(calls, {
      get: (target, tag): unknown =>
        Reflect.get(target, tag) ??
        (() => Effect.die(new Error(`The test answers no ${String(tag)} call`))),
    }) as Calls
  )
