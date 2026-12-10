import { Effect, Queue, Schema, Stream } from 'effect'
import { Mount, UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { CatalogJson } from '../catalog.ts'

// The body map's 3D view (/body, /renfo): the anatomy model drawn in ink, its structures hovered
// and clicked, the pains pinned. The server renders its loading line only; in the browser a mount
// loads three.js in its own chunk (./scene.ts) and draws in the element. The model keeps the
// identity transform, so a hit point is the model-space point a note stores.
//
// A page places it in its stage, maps the events it wants, and gives the line to show when the
// scene fails alone (no WebGL, a model that does not load):
//
//   h.section.class('body-stage').children(
//     BodyScene(h, {
//       props: {
//         catalog,
//         layers: ['muscle', 'tendon', 'ligament', 'bone'],
//         side: 'both',
//         selected: null,
//         pins: history.pins,
//         heat: Object.fromEntries(heatOf(history.structures)),
//       },
//       onEmit: {
//         Hovered: ({ id }) => PageMessage.HoveredStructure({ id }),
//         Picked: ({ id, point }) => PageMessage.PickedStructure({ id, point }),
//         ClickedPin: ({ time }) => PageMessage.ClickedPin({ time }),
//       },
//       fallback: () => h.p.class('note body-stage-note').children('Vue 3D indisponible…'),
//     })
//   )
//
// Every prop is plain data and may change at each render: the scene follows, it is never rebuilt.
// A test never runs the mount: `play.mounted(AttachBodyScene, BodySceneMessage.PickedStructure(…))`
// stands for a click on the model.

// Metres in the model's space (journal/note.ts's point)
export const BodyPointJson = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite])

// anatomy/catalog.ts's Layer and SideFilter
export const LayerJson = Schema.Literals(['surface', 'muscle', 'tendon', 'ligament', 'bone'])
export const SideFilterJson = Schema.Literals(['both', 'left', 'right'])

// oxlint-disable-next-line eslint/no-redeclare -- one name for the schema and its type
export const BodySceneProps = Schema.Struct({
  catalog: CatalogJson,
  // What is shown: the layers not peeled (anatomy/catalog.ts's LAYERS) and the side
  layers: Schema.Array(LayerJson),
  side: SideFilterJson,
  // The structure a pain is being placed on, highlighted as a hovered one
  selected: Schema.NullOr(Schema.String),
  // The pains: each with a point is a pin (a BodyPin fits)
  pins: Schema.Array(
    Schema.Struct({
      time: Schema.String,
      body: Schema.Struct({ pain: Schema.Finite, point: Schema.optionalKey(BodyPointJson) }),
    })
  ),
  // Each structure's highest pain over the period, by id (journal/history.ts's heatOf)
  heat: Schema.Record(Schema.String, Schema.Finite),
  // What a strength session works (the Renfo page), by id, under the pains
  worked: Schema.optional(Schema.Record(Schema.String, Schema.Literals(['primary', 'secondary']))),
})
export type BodySceneProps = typeof BodySceneProps.Type

// What the scene reports: also what a test sends for it
// oxlint-disable-next-line eslint/no-redeclare -- one name for the schema and its type
export const BodySceneMessage = UiSchema.TaggedEnum({
  // The model is in: the loading line goes
  LoadedScene: {},
  // The structure under the pointer and where it was first touched; null off the model
  HoveredStructure: { id: Schema.NullOr(Schema.String), point: Schema.NullOr(BodyPointJson) },
  // A click on a structure (not a drag, not on a pin)
  PickedStructure: { id: Schema.String, point: BodyPointJson },
  // A click on a pin, named by its note's time
  ClickedPin: { time: Schema.String },
})
export type BodySceneMessage = typeof BodySceneMessage.Type

export const BodySceneEvents = UiSchema.TaggedEnum({
  Hovered: { id: Schema.NullOr(Schema.String), point: Schema.NullOr(BodyPointJson) },
  Picked: { id: Schema.String, point: BodyPointJson },
  ClickedPin: { time: Schema.String },
})

// Three.js only in the browser, in its own chunk: this import is the only reference to it
export const AttachBodyScene = Mount.makeStream(
  'AttachBodyScene',
  { args: BodySceneProps },
  (host: HTMLElement, props, changes) =>
    Stream.callback<BodySceneMessage>(
      Effect.fnUntraced(function* (queue) {
        const { createScene } = yield* Effect.promise(() => import('./scene.ts'))
        const scene = yield* Effect.acquireRelease(
          Effect.sync(() =>
            createScene(host, props, {
              onHover: (hovered) =>
                Queue.offerUnsafe(
                  queue,
                  BodySceneMessage.HoveredStructure({
                    id: hovered?.id ?? null,
                    point: hovered?.point ?? null,
                  })
                ),
              onPick: (id, point) =>
                Queue.offerUnsafe(queue, BodySceneMessage.PickedStructure({ id, point })),
              onPin: (time) => Queue.offerUnsafe(queue, BodySceneMessage.ClickedPin({ time })),
            })
          ),
          (scene) => Effect.sync(() => scene.dispose())
        )
        // The props of each later render, while the model loads too
        yield* Stream.runForEach(changes, (next) => Effect.sync(() => scene.update(next))).pipe(
          Effect.forkScoped
        )
        // A model that does not load fails the instance: the page shows its fallback
        yield* Effect.promise(() => scene.loaded)
        Queue.offerUnsafe(queue, BodySceneMessage.LoadedScene())
      })
    )
)

export const BodyScene = Html.component({
  name: 'BodyScene',
  props: BodySceneProps,
  model: Schema.Struct({ loaded: Schema.Boolean }),
  message: BodySceneMessage,
  events: BodySceneEvents,
  // Back starts the scene over: its loading line with it
  restore: false,
}).make({
  init: () => ({ loaded: false }),
  update: {
    LoadedScene: () => ({ loaded: true }),
    HoveredStructure: ($, hovered) => $.emit(BodySceneEvents.Hovered(hovered)),
    PickedStructure: ($, picked) => $.emit(BodySceneEvents.Picked(picked)),
    ClickedPin: ($, { time }) => $.emit(BodySceneEvents.ClickedPin({ time })),
  },
  // The element the scene draws in: its canvas and its label go after the loading line
  view: (h, model) =>
    h.div
      .style({ position: 'relative', width: '100%', height: '100%', overflow: 'hidden' })
      .onMount(AttachBodyScene(h.props))
      .children(
        !model.loaded && h.p.class('note body-stage-note').children('Chargement de la vue 3D…')
      ),
})
