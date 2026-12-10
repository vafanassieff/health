import { Effect } from 'effect'
import type { Layer } from 'effect'

// A test is an entry point: its effect runs over the layer the test made for itself (its own
// answers, its own host). The tests of a suite that share one layer take it from `layer(…)`.
export const over =
  <ROut, LE, RIn>(layer: Layer.Layer<ROut, LE, RIn>) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E | LE, RIn | Exclude<R, ROut>> =>
    // oxlint-disable-next-line effecttsgo/strict-effect-provide -- a test is an entry point
    Effect.provide(effect, layer)
