import { Effect, Schema, Stream } from 'effect'
import { Component, Mount, UiSchema } from 'effect/ui'
import { Html, HtmlSubscription } from 'effect/ui/html'

// A drawn move as a 3D mannequin (move-3d-engine.ts): moving, or still (a list's
// thumbnail, or when the visitor asks for less motion). The engine and three.js are a chunk of
// their own, fetched by the figure once it is in the page: the server never loads them, nor does
// a page without a drawn move.

const engine = () => Promise.all([import('./move-3d-engine.ts'), import('../../strength/moves.ts')])

// The chunk did not come (offline, or a new build since the page was loaded)
class EngineFailed extends Schema.TaggedError<EngineFailed>()('EngineFailed', {
  cause: Schema.Defect(),
}) {}

// The engine's chunk fetched: whether it came
export const LoadEngine = Mount.make('LoadEngine', {}, () =>
  Effect.isSuccess(
    Effect.tryPromise({ try: engine, catch: (cause) => new EngineFailed({ cause }) })
  )
)

// The move drawn into the canvas until the canvas goes, drawn again when it or its stillness
// changes
export const ShowMove = Mount.make(
  'ShowMove',
  { args: { id: Schema.String, still: Schema.Boolean } },
  (canvas: HTMLCanvasElement, _args, changes) =>
    Effect.gen(function* () {
      const [{ show }, { isMove, MOVES }] = yield* Effect.promise(engine)
      let dispose: (() => void) | undefined
      yield* Effect.addFinalizer(() => Effect.sync(() => dispose?.()))
      yield* Stream.runForEach(changes, ({ id, still }) =>
        Effect.sync(() => {
          dispose?.()
          dispose = isMove(id) ? show(canvas, MOVES[id], still) : undefined
        })
      )
      return Component.noop
    })
)

const Move3DMessage = UiSchema.TaggedEnum({
  CompletedLoadEngine: { loaded: Schema.Boolean },
  ChangedReducedMotion: { reduced: Schema.Boolean },
})

export const Move3D = Html.component({
  name: 'Move3D',
  props: Schema.Struct({
    // A move of strength/moves.ts
    id: Schema.String,
    label: Schema.String,
    still: Schema.optional(Schema.Boolean),
  }),
  model: Schema.Struct({ loaded: Schema.Boolean, reduced: Schema.Boolean }),
  message: Move3DMessage,
  // Nothing of it is worth a place in the history: the chunk stays loaded anyway
  restore: false,
}).make({
  init: () => ({ loaded: false, reduced: false }),
  update: {
    CompletedLoadEngine: ($, { loaded }) => $.evolve({ loaded }),
    ChangedReducedMotion: ($, { reduced }) => $.evolve({ reduced }),
  },
  subscriptions: () => [
    HtmlSubscription.onMediaQuery('(prefers-reduced-motion: reduce)', (reduced) =>
      Move3DMessage.ChangedReducedMotion({ reduced })
    ),
  ],
  // The placeholder until the engine is there (and on the server, which runs no mount)
  view: (h, model) =>
    model.loaded
      ? h.canvas
          .class('move3d')
          .attrs({ role: 'img', 'aria-label': `Animation : ${h.props.label}` })
          .onMount(ShowMove({ id: h.props.id, still: (h.props.still ?? false) || model.reduced }))
      : h.span
          .class('move3d', 'move3d-wait')
          .onMount(
            LoadEngine().pipe(Mount.map((loaded) => Move3DMessage.CompletedLoadEngine({ loaded })))
          ),
})
