import { Effect, Queue, Schema, Stream, Array as Arr } from 'effect'
import { Command, Component, Mount, UiSchema } from 'effect/ui'
import { Html, HtmlMount, HtmlSubscription } from 'effect/ui/html'

import type { RaceMapView } from './map.ts'
import { groundOf, pressed } from './race-scene.ts'

// A race's course in 3D, on its elevation tiles (MapLibre GL, in the browser only: its module is
// loaded once the map nears the screen, never during server rendering; see map.ts). The page
// gives the course and where its cursor is; the map answers with the point hovered. Around it,
// the flight along the course, the orbit, the turns of 22.5° (step by step when the visitor asks
// for less motion) and the choice of the ground.
//
// Props:
//   track   the course, point by point: [longitude, latitude, altitude (m), metres from the
//           start, predicted seconds or null]
//   bounds  west, south, east, north: the course's box, the first view
//   cuts    the course points where a segment starts
//   marks   the aid stations and cutoffs: { km, label, kind }
//   dem     the elevation tiles (races/terrarium.ts's Dem)
//   ortho   the area's aerial photos, null outside every area of data/ortho
//   hover   the course point the page's cursor is on, or null
// Events:
//   Hovered { index }  the pointer (or the flight) reached a course point, or left (null)
//
//   RaceMap(h, {
//     props: { track, bounds, cuts, marks, dem, ortho, hover: model.hover },
//     onEmit: { Hovered: ({ index }) => PageMessage.HoveredMap({ index }) },
//   }),
//   RaceMapHint(h)

const Ground = Schema.Literals(['satellite', 'relief'])
const Motion = Schema.Literals(['still', 'flight', 'orbit'])
const Mode = Schema.Literals(['flight', 'orbit'])
const Bounds = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite, Schema.Finite])

const TrackPoint = Schema.Tuple([
  Schema.Finite,
  Schema.Finite,
  Schema.Finite,
  Schema.Finite,
  Schema.NullOr(Schema.Finite),
])

const MapMark = Schema.Struct({
  km: Schema.Finite,
  label: Schema.String,
  kind: Schema.Literals(['aid', 'cutoff']),
})

const Tiles = {
  tiles: Schema.String,
  minzoom: Schema.Finite,
  maxzoom: Schema.Finite,
  attribution: Schema.String,
}

const Course = {
  track: Schema.Array(TrackPoint),
  bounds: Bounds,
  cuts: Schema.Array(Schema.Finite),
  marks: Schema.Array(MapMark),
  dem: Schema.Struct({
    ...Tiles,
    area: Schema.NullOr(Schema.String),
    bounds: Schema.NullOr(Bounds),
  }),
  ortho: Schema.NullOr(Schema.Struct({ ...Tiles, area: Schema.String, bounds: Bounds })),
  hover: Schema.NullOr(Schema.Finite),
}

export const RaceMapProps = Schema.Struct(Course)

// What the map draws: the course, and what the bar's buttons ask of it. A press is counted, not
// sent: the map does the turns and the steps it has not done yet.
// oxlint-disable-next-line eslint/no-redeclare -- one name for the schema and its type
export const MapScene = Schema.Struct({
  ...Course,
  ground: Ground,
  motion: Motion,
  // Degrees turned by the ↺ ↻ buttons, in all
  turned: Schema.Finite,
  // Under reduced motion: the flight's segment cuts shown, the orbit's 45° turns
  flightSteps: Schema.Finite,
  orbitSteps: Schema.Finite,
})
export type MapScene = typeof MapScene.Type

// oxlint-disable-next-line eslint/no-redeclare -- one name for the schema and its type
export const MapReport = UiSchema.TaggedEnum({
  // The map is made, on the ground the visitor chose last
  Started: { ground: Ground },
  Loaded: {},
  Failed: {},
  Hovered: { index: Schema.NullOr(Schema.Finite) },
  // The flight or the orbit ended: at the finish, or by the visitor's hand on the map
  Stopped: {},
})
export type MapReport = typeof MapReport.Type

// A ↺/↻ press (°)
const TURN = 22.5
// Where the visitor's ground is remembered, per browser
const GROUND_KEY = 'garmin.race-map.ground'

// The ground the visitor chose last, none when never chosen or the storage is blocked (a private
// window, site data refused)
const storedGround = () => {
  try {
    return window.localStorage.getItem(GROUND_KEY)
  } catch {
    return null
  }
}

// The ground chosen, remembered when the storage lets it (else for this page only)
export const StoreGround = Command.make(
  'map/StoreGround',
  { args: { ground: Ground } },
  ({ ground }) =>
    Effect.sync(() => {
      try {
        window.localStorage.setItem(GROUND_KEY, ground)
      } catch {
        // Not remembered: the map still shows it
      }
      return Component.noop
    })
)

// No WebGL, or the map's module did not load
class MapFailed extends Schema.TaggedError<MapFailed>()('MapFailed', {
  cause: Schema.Defect(),
}) {}

// The map in the element, for as long as the element lives: MapLibre, the elevation and the
// photos only once it nears the screen (mobile data), then each render's scene
const show = Effect.fnUntraced(function* (
  node: HTMLElement,
  changes: Stream.Stream<MapScene>,
  report: (report: MapReport) => void
) {
  yield* HtmlMount.onScreen(node, { rootMargin: '200px' }).pipe(
    Stream.filter((near) => near),
    Stream.take(1),
    Stream.runDrain
  )
  const { openMap } = yield* Effect.tryPromise({
    try: () => import('./map.ts'),
    catch: (cause) => new MapFailed({ cause }),
  })
  let view: RaceMapView | undefined
  yield* Effect.addFinalizer(() => Effect.sync(() => view?.remove()))
  const open = (scene: MapScene) =>
    Effect.try({
      try: () => {
        const ground = groundOf(storedGround(), scene.ortho !== null)
        view = openMap(
          node,
          { ...scene, ground },
          {
            loaded: () => report(MapReport.Loaded()),
            hovered: (index) => report(MapReport.Hovered({ index })),
            stopped: () => report(MapReport.Stopped()),
          }
        )
        report(MapReport.Started({ ground }))
      },
      catch: (cause) => new MapFailed({ cause }),
    })
  // The first scene is the latest render's: the map is made from it, then follows the others
  yield* Stream.runForEach(changes, (scene) =>
    view === undefined ? open(scene) : Effect.sync(() => view?.update(scene))
  )
})

export const ShowRaceMap = Mount.makeStream(
  'ShowRaceMap',
  { args: MapScene },
  (node: HTMLElement, _scene, changes) =>
    Stream.callback<MapReport>(
      Effect.fnUntraced(function* (queue) {
        const report = (value: MapReport) => {
          Queue.offerUnsafe(queue, value)
        }
        yield* show(node, changes, report).pipe(
          // No WebGL, or the module did not load: the page says so, the rest of it stands
          Effect.catch((error) =>
            Effect.andThen(
              Effect.logWarning('race map', error),
              Effect.sync(() => report(MapReport.Failed()))
            )
          ),
          Effect.forkScoped
        )
      })
    )
)

const RaceMapMessage = UiSchema.TaggedEnum({
  ReportedMap: { report: MapReport },
  ClickedMode: { mode: Mode },
  ClickedTurn: { degrees: Schema.Finite },
  ClickedGround: { ground: Ground },
  ChangedReducedMotion: { reduced: Schema.Boolean },
  // Another DEM or other photos: another map, made anew
  ReplacedTiles: {},
})

export const RaceMapEvents = UiSchema.TaggedEnum({
  Hovered: { index: Schema.NullOr(Schema.Finite) },
})

const GROUNDS = [
  ['satellite', 'Satellite'],
  ['relief', 'Relief'],
] as const

// The tiles a map stands on: other ones, another map
const tilesOf = (props: typeof RaceMapProps.Type) =>
  `${props.dem.tiles} ${props.ortho?.tiles ?? ''}`

export const RaceMap = Html.component({
  name: 'RaceMap',
  props: RaceMapProps,
  model: Schema.Struct({
    state: Schema.Literals(['loading', 'ready', 'failed']),
    motion: Motion,
    ground: Ground,
    // The visitor asks for less motion: a press steps instead of flying
    reduced: Schema.Boolean,
    turned: Schema.Finite,
    flightSteps: Schema.Finite,
    orbitSteps: Schema.Finite,
  }),
  message: RaceMapMessage,
  events: RaceMapEvents,
}).make({
  // The default ground on the server and the first render; the visitor's own once the map starts
  init: ($) => ({
    state: 'loading' as const,
    motion: 'still' as const,
    ground: groundOf(null, $.props.ortho !== null),
    reduced: false,
    turned: 0,
    flightSteps: 0,
    orbitSteps: 0,
  }),
  update: {
    ReportedMap: ($, { report }) =>
      MapReport.match(report, {
        Started: ({ ground }) => $.evolve({ ground }),
        Loaded: () => $.evolve({ state: 'ready' }),
        Failed: () => $.evolve({ state: 'failed' }),
        Hovered: ({ index }) => $.emit(RaceMapEvents.Hovered({ index })),
        Stopped: () => $.evolve({ motion: 'still' }),
      }),
    // A mode's button: it flies or orbits, stops what runs, or under reduced motion steps
    ClickedMode: ($, { mode }) => {
      const next = pressed($.model.motion, mode, $.model.reduced)
      if (next !== 'step') {
        return $.evolve({ motion: next })
      }
      return mode === 'flight'
        ? $.evolve({ flightSteps: (steps) => steps + 1 })
        : $.evolve({ orbitSteps: (steps) => steps + 1 })
    },
    ClickedTurn: ($, { degrees }) =>
      $.evolve({ motion: 'still', turned: (turned) => turned + degrees }),
    ClickedGround: ($, { ground }) => $.evolve({ ground }).run(StoreGround.make({ ground })),
    ChangedReducedMotion: ($, { reduced }) => $.evolve({ reduced }),
    ReplacedTiles: ($) =>
      $.evolve({
        state: 'loading',
        motion: 'still',
        ground: groundOf(null, $.props.ortho !== null),
      }),
  },
  onPropsChange: (props, previous) =>
    tilesOf(props) === tilesOf(previous) ? undefined : RaceMapMessage.ReplacedTiles(),
  subscriptions: () => [
    HtmlSubscription.onMediaQuery('(prefers-reduced-motion: reduce)', (reduced) =>
      RaceMapMessage.ChangedReducedMotion({ reduced })
    ),
  ],
  view: (h, model) => {
    const { props } = h
    const idle = model.state !== 'ready'
    return h.div.class('race-map').children(
      h.div
        .key(tilesOf(props))
        .class('race-map-canvas')
        .attrs({
          role: 'region',
          'aria-label':
            'Carte 3D du parcours : glisser pour déplacer, clic droit ou Ctrl pour incliner et tourner, Maj + flèches pour pivoter ; au tactile, deux doigts pour déplacer, zoomer et pivoter, trois pour incliner',
        })
        .onMount(
          ShowRaceMap({
            ...props,
            ground: model.ground,
            motion: model.motion,
            turned: model.turned,
            flightSteps: model.flightSteps,
            orbitSteps: model.orbitSteps,
          }).pipe(Mount.map((report) => RaceMapMessage.ReportedMap({ report })))
        ),
      model.state === 'failed' &&
        h.p
          .class('note')
          .children(
            "La carte 3D n'a pas pu s'afficher (WebGL indisponible ?). Le profil et le plan restent là."
          ),
      h.div.class('race-map-bar').children(
        h.button
          .attr('type', 'button')
          .class('hud-button')
          .on('click', RaceMapMessage.ClickedMode({ mode: 'flight' }))
          .disabled(idle || props.track.length < 2)
          .children(model.motion === 'flight' ? '■ Stop' : '▶ Survoler le parcours'),
        h.button
          .attrs({ type: 'button', 'aria-label': 'Pivoter de 22,5° à gauche' })
          .class('hud-button', 'turn')
          .on('click', RaceMapMessage.ClickedTurn({ degrees: -TURN }))
          .disabled(idle)
          .children('↺'),
        h.button
          .attrs({ type: 'button', 'aria-label': 'Pivoter de 22,5° à droite' })
          .class('hud-button', 'turn')
          .on('click', RaceMapMessage.ClickedTurn({ degrees: TURN }))
          .disabled(idle)
          .children('↻'),
        h.button
          .attr('type', 'button')
          .class('hud-button')
          .on('click', RaceMapMessage.ClickedMode({ mode: 'orbit' }))
          .disabled(idle)
          .children(model.motion === 'orbit' ? '■ Arrêter l’orbite' : '◎ Orbite'),
        props.ortho !== null &&
          h.div
            .class('hud-toggle')
            .attrs({ role: 'group', 'aria-label': 'Fond de carte' })
            .children(
              Arr.map(GROUNDS, ([ground, label]) =>
                h.button
                  .key(ground)
                  .attrs({ type: 'button', 'aria-pressed': `${model.ground === ground}` })
                  .class('hud-button')
                  .on('click', RaceMapMessage.ClickedGround({ ground }))
                  .disabled(idle)
                  .children(label)
              )
            ),
        h.span
          .class('hud-legend')
          .attr('aria-hidden', 'true')
          .children(
            h.i.style({ background: 'var(--series-1)' }),
            ' descente',
            h.i.style({ background: 'var(--series-3)' }),
            ' plat',
            h.i.style({ background: 'var(--warning-ink)' }),
            ' montée',
            h.i.style({ background: 'var(--critical)' }),
            ' raide'
          )
      )
    )
  },
})

// Under the map. One wording per pointer, swapped in CSS (pointer: coarse): the map renders on
// the server.
export const RaceMapHint = <M>(h: Html.H<M>) =>
  h.p
    .class('race-map-hint')
    .children(
      h.span
        .class('hint-mouse')
        .children(
          'Clic droit + glisser (ou Ctrl + glisser) : pivoter et incliner · Maj + ← → sur la carte sélectionnée'
        ),
      h.span
        .class('hint-touch')
        .children('Deux doigts : déplacer, zoomer, pivoter · trois doigts : incliner'),
      ' · la boussole remet le nord et à plat'
    )
