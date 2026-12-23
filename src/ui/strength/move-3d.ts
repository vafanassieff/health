import { Array as Arr, Effect, Queue, Schema, Stream } from 'effect'
import { Mount, UiSchema } from 'effect/ui'
import { Html, HtmlSubscription } from 'effect/ui/html'

import { presetViews, VIEWS } from '../../strength/studio-types.ts'

// A studio move (strength/studio-moves.ts) done by the 3D mannequin (move-3d-engine.ts): looping,
// with a pause, half speed, Garmin's five angles as presets and a drag to turn round it; or still,
// a list's thumbnail. Paused until played when the visitor asks for less motion. The engine,
// three.js and the moves are a chunk of their own, fetched by the figure once it is in the page:
// the server never loads them, nor does a page without a studio move.

const engine = () =>
  Promise.all([import('./move-3d-engine.ts'), import('../../strength/studio-moves.ts')])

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

const Turned = Schema.Literal('turned')

// The move drawn into the canvas until the canvas goes: drawn anew for another move or stillness,
// else played, paused, slowed or turned to a preset as the args say. It reports each drag that
// turns the camera off its preset.
export const ShowMove = Mount.makeStream(
  'ShowMove',
  {
    args: {
      id: Schema.String,
      still: Schema.Boolean,
      playing: Schema.Boolean,
      slow: Schema.Boolean,
      // A preset of VIEWS, null once a drag turned the camera
      view: Schema.NullOr(Schema.Finite),
    },
  },
  (canvas: HTMLCanvasElement, _args, changes) =>
    Stream.callback<typeof Turned.Type>(
      Effect.fnUntraced(function* (queue) {
        const [{ show }, { isStudioMove, STUDIO_MOVES }] = yield* Effect.promise(engine)
        // The figure in the canvas, and the preset it was last turned to
        let shown:
          | {
              readonly id: string
              readonly still: boolean
              readonly figure: ReturnType<typeof show>
              readonly presets: ReturnType<typeof presetViews>
              view: number | null
            }
          | undefined
        yield* Effect.addFinalizer(() => Effect.sync(() => shown?.figure.dispose()))
        yield* Stream.runForEach(changes, ({ id, still, playing, slow, view }) =>
          Effect.sync(() => {
            if (shown === undefined || shown.id !== id || shown.still !== still) {
              shown?.figure.dispose()
              shown = isStudioMove(id)
                ? {
                    id,
                    still,
                    figure: show(canvas, STUDIO_MOVES[id], {
                      still,
                      playing,
                      onOrbit: () => Queue.offerUnsafe(queue, 'turned'),
                    }),
                    presets: presetViews(STUDIO_MOVES[id]),
                    // A new figure starts at the move's own view
                    view: 0,
                  }
                : undefined
            }
            if (shown === undefined) {
              return
            }
            shown.figure.play(playing)
            shown.figure.speed(slow ? 0.5 : 1)
            const preset = view === null || view === shown.view ? undefined : shown.presets[view]
            if (preset !== undefined) {
              shown.figure.view(preset.azimuth, preset.elevation)
            }
            shown.view = view
          })
        ).pipe(Effect.forkScoped)
      })
    )
)

// Pause's two bars or play's triangle, drawn in the button's ink: a font's ⏸ is often a coloured
// emoji, whatever variation selector asks for text
const PlayMark = <M>(h: Html.H<M>, playing: boolean) =>
  h.svg
    .class('studio-mark')
    .attrs({ viewBox: '0 0 10 10', 'aria-hidden': 'true' })
    .children(
      playing
        ? [
            h.rect.attrs({ x: '1.5', y: '1', width: '2.5', height: '8' }),
            h.rect.attrs({ x: '6', y: '1', width: '2.5', height: '8' }),
          ]
        : h.path.attrs({ d: 'M2 1 9.5 5 2 9Z' })
    )

const Move3DMessage = UiSchema.TaggedEnum({
  CompletedLoadEngine: { loaded: Schema.Boolean },
  ChangedReducedMotion: { reduced: Schema.Boolean },
  ClickedPlay: {},
  ClickedSlow: {},
  ClickedView: { view: Schema.Finite },
  DraggedFigure: {},
})

export const Move3D = Html.component({
  name: 'Move3D',
  props: Schema.Struct({
    // A move of strength/studio-moves.ts
    id: Schema.String,
    label: Schema.String,
    // A list's thumbnail, which nothing drives
    still: Schema.optional(Schema.Boolean),
    // Where there is little room: the figure alone, playing
    compact: Schema.optional(Schema.Boolean),
  }),
  model: Schema.Struct({
    loaded: Schema.Boolean,
    reduced: Schema.Boolean,
    // Paused or played by a tap; until then playing, unless less motion is asked
    playing: Schema.NullOr(Schema.Boolean),
    slow: Schema.Boolean,
    // The preset the camera is at, null once a drag turned it
    view: Schema.NullOr(Schema.Finite),
  }),
  message: Move3DMessage,
  // Nothing of it is worth a place in the history: the chunk stays loaded anyway
  restore: false,
}).make({
  init: () => ({ loaded: false, reduced: false, playing: null, slow: false, view: 0 }),
  update: {
    CompletedLoadEngine: ($, { loaded }) => $.evolve({ loaded }),
    ChangedReducedMotion: ($, { reduced }) => $.evolve({ reduced }),
    ClickedPlay: ($) => $.evolve({ playing: !($.model.playing ?? !$.model.reduced) }),
    ClickedSlow: ($) => $.evolve({ slow: (slow) => !slow }),
    ClickedView: ($, { view }) => $.evolve({ view }),
    DraggedFigure: ($) => $.evolve({ view: null }),
  },
  subscriptions: () => [
    HtmlSubscription.onMediaQuery('(prefers-reduced-motion: reduce)', (reduced) =>
      Move3DMessage.ChangedReducedMotion({ reduced })
    ),
  ],
  // The stage waits empty for the engine (and on the server, which runs no mount)
  view: (h, model) => {
    const { id, label } = h.props
    const still = h.props.still ?? false
    const controls = !still && !(h.props.compact ?? false)
    const playing = model.playing ?? !model.reduced
    if (!model.loaded) {
      return h.div
        .class('studio-stage', 'studio-wait')
        .onMount(
          LoadEngine().pipe(Mount.map((loaded) => Move3DMessage.CompletedLoadEngine({ loaded })))
        )
    }
    return h.div(
      h.div.class('studio-stage').children(
        h.canvas
          .class('studio-canvas', still && 'still-mode')
          .attrs({ role: 'img', 'aria-label': `Démonstration 3D : ${label}` })
          .onMount(
            ShowMove({
              id,
              still,
              playing: playing && !still,
              slow: model.slow,
              view: model.view,
            }).pipe(Mount.map(() => Move3DMessage.DraggedFigure()))
          ),
        controls &&
          h.div
            .class('studio-controls')
            .attrs({ role: 'group', 'aria-label': 'Lecture 3D' })
            .children(
              h.button
                .class('studio-btn')
                .attrs({ type: 'button', 'aria-label': playing ? 'Mettre en pause' : 'Lire' })
                .on('click', Move3DMessage.ClickedPlay())
                .children(PlayMark(h, playing)),
              h.button
                .class('studio-btn')
                .attrs({
                  type: 'button',
                  'aria-pressed': `${model.slow}`,
                  'aria-label': 'Ralenti 0,5×',
                })
                .on('click', Move3DMessage.ClickedSlow())
                .children('0,5×')
            )
      ),
      controls &&
        h.div
          .class('studio-views')
          .attrs({ role: 'group', 'aria-label': 'Angle de vue 3D' })
          .children(
            Arr.map(VIEWS, (name, view) =>
              h.button
                .key(name)
                .attrs({ type: 'button', 'aria-pressed': `${view === model.view}` })
                .on('click', Move3DMessage.ClickedView({ view }))
                .children(name)
            )
          )
    )
  },
})
