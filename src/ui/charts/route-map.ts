import { Schema, Array as Arr, Number as Num, Order, pipe } from 'effect'
import { Mount, UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { WatchWidth } from './shared.ts'

// The route, drawn on a local plane (no map tiles: nothing leaves the app): a 2px line, the start
// a ringed hollow dot, the finish a filled one.
//
// Props:
//   points  the track, in order: [latitude, longitude] pairs, in degrees
//   title   the drawing's label
//
//   RouteMap(h, {
//     key: 'route',
//     props: { points: activity.route, title: `Tracé de ${activity.name ?? 'l’activité'}` },
//   })

const RouteMapProps = Schema.Struct({
  points: Schema.Array(Schema.Tuple([Schema.Finite, Schema.Finite])),
  title: Schema.String,
})

const RouteMapMessage = UiSchema.TaggedEnum({ ResizedChart: { width: Schema.Finite } })

type Pair = readonly [number, number]

// From the smallest to the largest of the values; of none, what Math.min and Math.max answer
const extent = (values: ReadonlyArray<number>): Pair =>
  Arr.isReadonlyArrayNonEmpty(values)
    ? [Arr.min(values, Order.Number), Arr.max(values, Order.Number)]
    : [Infinity, -Infinity]

// How far the track goes along an axis: never nothing, a track along a meridian still has a box
const spanOf = ([min, max]: Pair) => {
  const span = max - min
  return span === 0 || Number.isNaN(span) ? 1e-6 : span
}

// The track fitted in a box of that width: its height (the track's own proportions, between 180
// and 360 pixels), its line and its two ends. East is right and north is up, a degree of longitude
// shortened as it is at the start's latitude.
export const projectRoute = (points: ReadonlyArray<Pair>, width: number) => {
  const lat0 = ((points[0]?.[0] ?? 0) * Math.PI) / 180
  const projected = Arr.map(points, ([lat, lon]): Pair => [lon * Math.cos(lat0), -lat])
  const xs = extent(Arr.map(projected, (p) => p[0]))
  const ys = extent(Arr.map(projected, (p) => p[1]))
  const [minX] = xs
  const [minY] = ys
  const spanX = spanOf(xs)
  const spanY = spanOf(ys)
  const margin = 14
  const height = Math.round(Num.clamp((width * spanY) / spanX, { minimum: 180, maximum: 360 }))
  const scale = Math.min((width - margin * 2) / spanX, (height - margin * 2) / spanY)
  const offsetX = (width - spanX * scale) / 2
  const offsetY = (height - spanY * scale) / 2
  const at = ([px, py]: Pair): Pair => [
    offsetX + (px - minX) * scale,
    offsetY + (py - minY) * scale,
  ]
  const path = pipe(
    projected,
    Arr.map((p, index) => {
      const [px, py] = at(p)
      return `${index === 0 ? 'M' : 'L'}${px.toFixed(1)},${py.toFixed(1)}`
    }),
    Arr.join(' ')
  )
  return {
    height,
    path,
    start: at(projected[0] ?? [0, 0]),
    end: at(projected.at(-1) ?? [0, 0]),
  }
}

export const RouteMap = Html.component({
  name: 'RouteMap',
  props: RouteMapProps,
  model: Schema.Struct({ width: Schema.Finite }),
  message: RouteMapMessage,
}).make({
  // The server's width, and the browser's until it has measured
  init: () => ({ width: 480 }),
  update: ($, { width }) => $.evolve({ width }),
  view: (h, { width: W }) => {
    const { points, title } = h.props
    if (points.length < 2) {
      return h.p.class('note muted').children('Pas de tracé GPS.')
    }
    const { height: H, path, start, end } = projectRoute(points, W)
    return h.div
      .class('chart route')
      .onMount(WatchWidth().pipe(Mount.map((width) => RouteMapMessage.ResizedChart({ width }))))
      .children(
        h.svg.attrs({ viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': title }).children(
          h.path.class('line').attrs({ d: path, stroke: 'var(--series-1)' }),
          h.circle.attrs({
            cx: String(start[0]),
            cy: String(start[1]),
            r: '5',
            fill: 'var(--surface)',
            stroke: 'var(--series-1)',
            'stroke-width': '2.5',
          }),
          h.circle.attrs({
            cx: String(end[0]),
            cy: String(end[1]),
            r: '5',
            fill: 'var(--ink)',
            stroke: 'var(--surface)',
            'stroke-width': '2',
          })
        ),
        h.div
          .class('legend')
          .children(
            h.span(h.i.class('dot hollow'), ' départ'),
            h.span(h.i.class('dot'), ' arrivée')
          )
      )
  },
})
