import { Schema, Array as Arr, Number as Num, Option, Order, pipe } from 'effect'
import { Mount, UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'

import {
  arrowKey,
  FollowPointer,
  formatValue,
  known,
  labelEvery,
  Readout,
  Tooltip,
  ValueFormat,
  WatchWidth,
} from './shared.ts'

// One measure over evenly spaced points: a 2px line broken where a point has none (or dots, for
// separate events), its last value marked, a crosshair snapping to the nearest point; behind it, a
// band and the readings it smooths, when given; after it, dashed, the points projected.
//
// Props:
//   points        the points, left to right (see LinePoint)
//   color         a CSS color (`var(--series-1)`)
//   format        how a value is written (shared.ts ValueFormat)
//   title         the measure's name: the chart's label, its legend, its tooltip
//   invert?       smaller is better (a pace): up is smaller
//   dots?         one dot per point instead of a line
//   height?       in pixels, 110 when left out
//   bandLabel?    the band's name (legend, tooltip, table); without it the band is not named
//   readingLabel? the readings' name (legend, tooltip, table)
//   projectionLabel? the projected points' name (legend, tooltip, table)
//   hover?        the hovered point's index, or null, when the parent holds it (two charts sharing
//                 their crosshair); left out, the chart holds its own
// Events:
//   Hovered { index }  the pointer or the keyboard reached another point, or left (null); a parent
//                      that gives `hover` answers it
//
//   LineChart(h, {
//     key: 'pace',
//     props: { points, color: 'var(--series-1)', format: { kind: 'pace' }, title: 'Allure',
//              invert: true, height: 130, hover: model.minute },
//     onEmit: { Hovered: ({ index }) => PageMessage.HoveredMinute({ index }) },
//   })

// oxlint-disable-next-line eslint/no-redeclare -- one name for the schema and its type
export const LinePoint = Schema.Struct({
  key: Schema.String,
  // The tooltip's and the table's name of the point (a day, a minute…)
  label: Schema.String,
  // Its axis label, when shorter than its name
  tick: Schema.optional(Schema.String),
  value: Schema.NullOr(Schema.Finite),
  // A band behind the line (Garmin's HRV baseline), where both are known
  lo: Schema.optional(Schema.NullOr(Schema.Finite)),
  hi: Schema.optional(Schema.NullOr(Schema.Finite)),
  // A reading the line smooths (a weigh-in under its 7-day mean), a hollow dot
  reading: Schema.optional(Schema.NullOr(Schema.Finite)),
  // Where a trend leads rather than a measure: dashed, on from the measure before
  projected: Schema.optional(Schema.Boolean),
})
export type LinePoint = typeof LinePoint.Type

const LineChartProps = Schema.Struct({
  points: Schema.Array(LinePoint),
  color: Schema.String,
  format: ValueFormat,
  title: Schema.String,
  invert: Schema.optional(Schema.Boolean),
  dots: Schema.optional(Schema.Boolean),
  height: Schema.optional(Schema.Finite),
  bandLabel: Schema.optional(Schema.String),
  readingLabel: Schema.optional(Schema.String),
  projectionLabel: Schema.optional(Schema.String),
  hover: Schema.optional(Schema.NullOr(Schema.Finite)),
})

const LineChartMessage = UiSchema.TaggedEnum({
  ResizedChart: { width: Schema.Finite },
  // The point nearest to the pointer
  MovedPointer: { index: Schema.Finite },
  LeftPointer: {},
  // The point an arrow key, Home or End leads to
  PressedKey: { index: Schema.Finite },
  BlurredChart: {},
})

export const LineChartEvents = UiSchema.TaggedEnum({
  Hovered: { index: Schema.NullOr(Schema.Finite) },
})

type Scale = (value: number) => number

// The line, broken where a point has no value
export const linePath = (values: ReadonlyArray<number | null>, x: Scale, y: Scale) => {
  let d = ''
  let open = false
  for (const [index, value] of values.entries()) {
    if (value === null) {
      open = false
    } else {
      d += `${open ? 'L' : 'M'}${x(index).toFixed(1)},${y(value).toFixed(1)} `
      open = true
    }
  }
  return d
}

// The projection, dashed: from the measure just before its first point, then point to point
export const projectionPath = (
  points: ReadonlyArray<Pick<LinePoint, 'value' | 'projected'>>,
  x: Scale,
  y: Scale
) => {
  let d = ''
  for (const [index, { value, projected }] of points.entries()) {
    if (projected === true && value !== null) {
      const at = `${x(index).toFixed(1)},${y(value).toFixed(1)}`
      const before = points[index - 1]
      const from = before?.value ?? null
      if (from === null) {
        d += `M${at} `
      } else if (before?.projected === true) {
        d += `L${at} `
      } else {
        d += `M${x(index - 1).toFixed(1)},${y(from).toFixed(1)} L${at} `
      }
    }
  }
  return d
}

// The band: one closed shape per run of points that have it
export const bandAreas = (
  points: ReadonlyArray<Pick<LinePoint, 'lo' | 'hi'>>,
  x: Scale,
  y: Scale
) => {
  const areas: Array<string> = []
  let run: Array<{ readonly index: number; readonly lo: number; readonly hi: number }> = []
  const flush = () => {
    if (run.length > 1) {
      const top = Arr.map(run, (p) => `${x(p.index).toFixed(1)},${y(p.hi).toFixed(1)}`)
      const bottom = pipe(
        run,
        Arr.reverse,
        Arr.map((p) => `${x(p.index).toFixed(1)},${y(p.lo).toFixed(1)}`)
      )
      areas.push(`M${Arr.join(top, ' L')} L${Arr.join(bottom, ' L')} Z`)
    }
    run = []
  }
  for (const [index, { lo, hi }] of points.entries()) {
    if (known(lo) && known(hi)) {
      run.push({ index, lo, hi })
    } else {
      flush()
    }
  }
  flush()
  return areas
}

// The point nearest to the pointer, given as a share of the chart's width: the hit area spans the
// whole chart, the points only the plot between its paddings
export const pointAt = (
  share: number,
  plot: { readonly width: number; readonly left: number; readonly plotW: number },
  count: number
) => {
  const ratio =
    plot.plotW > 0
      ? Num.clamp((share * plot.width - plot.left) / plot.plotW, { minimum: 0, maximum: 1 })
      : 0
  return Math.round(ratio * Math.max(count - 1, 0))
}

const bandOf = (format: ValueFormat, p: LinePoint) =>
  known(p.lo) && known(p.hi) ? `${formatValue(format, p.lo)}–${formatValue(format, p.hi)}` : null

// An axis label at an end of the plot hangs inwards from its point
const anchorOf = (index: number, count: number) => {
  if (index === 0) {
    return 'start'
  }
  return index === count - 1 ? 'end' : 'middle'
}

type Props = typeof LineChartProps.Type

// What the marks are, when the line is not alone: the projection, the band and the readings that
// are drawn
const Legend = <Message>(
  h: Html.H<Message>,
  props: Props,
  shown: { readonly band: boolean; readonly readings: boolean; readonly projection: boolean }
) =>
  (shown.band || shown.readings || shown.projection) &&
  h.div
    .class('legend')
    .attr('aria-hidden', 'true')
    .children(
      h.span(h.i.class('line').style({ background: props.color }), props.title),
      shown.projection &&
        h.span(h.i.class('line dashed').style({ color: props.color }), props.projectionLabel),
      shown.band && h.span(h.i.class('band').style({ background: props.color }), props.bandLabel),
      shown.readings &&
        h.span(
          h.i.class('dot hollow').style({ boxShadow: `inset 0 0 0 2.5px ${props.color}` }),
          props.readingLabel
        )
    )

// A point's name: the projection's for a projected point, when it is named
const nameOf = (props: Props, p: LinePoint) =>
  p.projected === true && props.projectionLabel !== undefined ? props.projectionLabel : props.title

// The hovered point in its tooltip: when, its value, then its reading and its band when named
const tooltipRows = <Message>(h: Html.H<Message>, props: Props, hovered: LinePoint) => {
  const { color, format, readingLabel, bandLabel } = props
  return [
    h.div.class('when').children(hovered.label),
    h.div
      .class('r')
      .children(
        h.i.class('key').style({ background: color }),
        h.b(hovered.value === null ? '–' : formatValue(format, hovered.value)),
        h.span(nameOf(props, hovered))
      ),
    readingLabel !== undefined &&
      known(hovered.reading) &&
      h.div
        .class('r')
        .children(
          h.i.class('key').style({ background: color }),
          h.b(formatValue(format, hovered.reading)),
          h.span(readingLabel)
        ),
    bandLabel !== undefined &&
      bandOf(format, hovered) !== null &&
      h.div
        .class('r')
        .children(
          h.i.class('key band').style({ background: color }),
          h.b(bandOf(format, hovered)),
          h.span(bandLabel)
        ),
  ]
}

// The same in one sentence, for the readout
const readoutOf = (props: Props, hovered: LinePoint) => {
  const { format, readingLabel, bandLabel } = props
  const named = hovered.projected === true && props.projectionLabel !== undefined
  return pipe(
    [
      `${hovered.label} : ${hovered.value === null ? 'pas de donnée' : `${formatValue(format, hovered.value)}${named ? ` (${nameOf(props, hovered)})` : ''}`}`,
      readingLabel !== undefined && known(hovered.reading)
        ? `${readingLabel} ${formatValue(format, hovered.reading)}`
        : null,
      bandLabel !== undefined && bandOf(format, hovered) !== null
        ? `${bandLabel} ${bandOf(format, hovered)}`
        : null,
    ],
    Arr.filter((part) => part !== null),
    Arr.join(', ')
  )
}

// The values as a table. Built again only when the data changes, not at each hovered point.
const Table = <Message>(
  h: Html.H<Message>,
  points: ReadonlyArray<LinePoint>,
  format: ValueFormat,
  title: string,
  readingLabel: string | undefined,
  bandLabel: string | undefined,
  projectionLabel: string | undefined
) =>
  h.details
    .class('table-view')
    .children(
      h.summary('Tableau'),
      h.table(
        (readingLabel !== undefined || bandLabel !== undefined) &&
          h.thead(
            h.tr(
              h.th(h.span.class('sr-only').children('Quand')),
              h.th.class('num').children(title),
              readingLabel !== undefined && h.th.class('num').children(readingLabel),
              bandLabel !== undefined && h.th.class('num').children(bandLabel)
            )
          ),
        h.tbody(
          Arr.map(points, (p) =>
            h.tr
              .key(p.key)
              .children(
                h.td(
                  p.label,
                  p.projected === true &&
                    projectionLabel !== undefined &&
                    h.small.class('muted').children(` · ${projectionLabel}`)
                ),
                h.td.class('num').children(p.value === null ? '–' : formatValue(format, p.value)),
                readingLabel !== undefined &&
                  h.td
                    .class('num')
                    .children(known(p.reading) ? formatValue(format, p.reading) : '–'),
                bandLabel !== undefined && h.td.class('num').children(bandOf(format, p) ?? '–')
              )
          )
        )
      )
    )

export const LineChart = Html.component({
  name: 'LineChart',
  props: LineChartProps,
  model: Schema.Struct({ hover: Schema.NullOr(Schema.Finite), width: Schema.Finite }),
  message: LineChartMessage,
  events: LineChartEvents,
}).make({
  // The server's width, and the browser's until it has measured
  init: () => ({ hover: null, width: 320 }),
  update: ($, message) => {
    // The parent hears of each change, whether it holds the hovered point or not
    const hoverTo = (index: number | null) => {
      const shown = $.props.hover === undefined ? $.model.hover : $.props.hover
      return index === shown && index === $.model.hover
        ? $.model
        : $.evolve({ hover: index }).emit(LineChartEvents.Hovered({ index }))
    }
    return LineChartMessage.match(message, {
      ResizedChart: ({ width }) => $.evolve({ width }),
      MovedPointer: ({ index }) => hoverTo(index),
      LeftPointer: () => hoverTo(null),
      PressedKey: ({ index }) => hoverTo(index),
      BlurredChart: () => hoverTo(null),
    })
  },
  view: (h, model) => {
    const { points, color, format, title, bandLabel, readingLabel, projectionLabel } = h.props
    const invert = h.props.invert ?? false
    const dots = h.props.dots ?? false
    const hover = h.props.hover === undefined ? model.hover : h.props.hover
    const write = (value: number) => formatValue(format, value)
    const W = model.width
    const H = h.props.height ?? 110
    const pad = { top: 10, right: 44, bottom: 18, left: 6 }
    const plotW = W - pad.left - pad.right
    const plotH = H - pad.top - pad.bottom
    const measure = WatchWidth().pipe(
      Mount.map((width) => LineChartMessage.ResizedChart({ width }))
    )
    const values = Arr.flatMap(points, (p) =>
      Arr.filter([p.value, p.reading], (value) => known(value))
    )
    if (!Arr.isArrayNonEmpty(values)) {
      return h.div
        .class('chart')
        .onMount(measure)
        .children(h.p.class('note muted').children('Pas encore de données.'))
    }
    const bands = Arr.flatMap(points, (p) => (known(p.lo) && known(p.hi) ? [p.lo, p.hi] : []))
    const lo = Arr.min(values, Order.Number)
    const hi = Arr.max(values, Order.Number)
    const domainLo = Math.min(lo, ...bands)
    const domainHi = Math.max(hi, ...bands)
    // All the values the same: the line runs at mid-height
    const span = domainHi > domainLo ? domainHi - domainLo : 1
    const min = domainLo - span * 0.12
    const max = domainHi + span * 0.12
    const x = (index: number) =>
      pad.left + (points.length <= 1 ? plotW / 2 : (index / (points.length - 1)) * plotW)
    const y = (value: number) => {
      const ratio = (value - min) / (max - min)
      return pad.top + (invert ? ratio : 1 - ratio) * plotH
    }
    const areas = bandAreas(points, x, y)
    const dashed = projectionPath(points, x, y)
    // The last measure: a projection after it is not one
    const lastIndex = Option.getOrElse(
      Arr.findLastIndex(points, (p) => p.value !== null && p.projected !== true),
      () => -1
    )
    const last = points[lastIndex]
    const hovered = hover === null ? undefined : points[hover]
    const showBand = bandLabel !== undefined && areas.length > 0
    const showReadings = readingLabel !== undefined && Arr.some(points, (p) => known(p.reading))
    const showProjection = projectionLabel !== undefined && dashed !== ''
    const every = labelEvery(points.length, Math.max(2, Math.floor(plotW / 90)))
    const gridline = (value: number) =>
      h.line.class('gridline').attrs({
        x1: String(pad.left),
        x2: String(W - pad.right),
        y1: String(y(value)),
        y2: String(y(value)),
      })
    const dot = (index: number, value: number, r: number) =>
      h.circle.attrs({
        cx: String(x(index)),
        cy: String(y(value)),
        r: String(r),
        fill: color,
        stroke: 'var(--surface)',
        'stroke-width': '2',
      })

    return h.div
      .class('chart')
      .onMount(measure)
      .children(
        Legend(h, h.props, { band: showBand, readings: showReadings, projection: showProjection }),
        h.svg
          .attrs({
            viewBox: `0 0 ${W} ${H}`,
            role: 'img',
            'aria-label': `${title} : flèches gauche et droite pour lire les valeurs`,
            tabindex: '0',
          })
          .on(
            'keydown',
            (pressed) => {
              const index = arrowKey(pressed, points.length, hover, lastIndex)
              return index === undefined ? undefined : LineChartMessage.PressedKey({ index })
            },
            { preventDefault: true }
          )
          .on('blur', LineChartMessage.BlurredChart())
          .children(
            Arr.map(areas, (area) =>
              h.path.key(`area:${area}`).attrs({ d: area, fill: color, 'fill-opacity': '0.12' })
            ),
            gridline(hi),
            gridline(lo),
            h.svgText
              .class('tick')
              .attrs({ x: String(W - pad.right + 4), y: String(y(hi) + 4) })
              .children(write(hi)),
            hi !== lo &&
              h.svgText
                .class('tick')
                .attrs({ x: String(W - pad.right + 4), y: String(y(lo) + 4) })
                .children(write(lo)),
            Arr.map(
              points,
              (p, index) =>
                known(p.reading) &&
                h.circle.key(`reading:${p.key}`).attrs({
                  cx: String(x(index)),
                  cy: String(y(p.reading)),
                  r: '3',
                  fill: 'var(--surface)',
                  stroke: color,
                  'stroke-width': '1.5',
                })
            ),
            dots
              ? Arr.map(
                  points,
                  (p, index) => p.value !== null && dot(index, p.value, 4).key(`dot:${p.key}`)
                )
              : h.path.class('line').attrs({
                  d: linePath(
                    Arr.map(points, (p) => (p.projected === true ? null : p.value)),
                    x,
                    y
                  ),
                  stroke: color,
                }),
            !dots &&
              dashed !== '' &&
              h.path.class('line').attrs({ d: dashed, stroke: color, 'stroke-dasharray': '5 5' }),
            !dots && last !== undefined && last.value !== null && dot(lastIndex, last.value, 4),
            Arr.map(
              points,
              (p, index) =>
                (points.length - 1 - index) % every === 0 &&
                h.svgText
                  .key(`tick:${p.key}`)
                  .class('tick')
                  .attrs({
                    x: String(x(index)),
                    y: String(H - 4),
                    'text-anchor': anchorOf(index, points.length),
                  })
                  .children(p.tick ?? p.label)
            ),
            hovered !== undefined &&
              hover !== null &&
              h.g(
                h.line.class('crosshair').attrs({
                  x1: String(x(hover)),
                  x2: String(x(hover)),
                  y1: String(pad.top),
                  y2: String(pad.top + plotH),
                }),
                hovered.value !== null && dot(hover, hovered.value, 5)
              ),
            h.rect
              .class('hit')
              .attrs({ x: '0', y: '0', width: String(W), height: String(H) })
              .onMount(
                FollowPointer().pipe(
                  Mount.map((share) =>
                    share === null
                      ? LineChartMessage.LeftPointer()
                      : LineChartMessage.MovedPointer({
                          index: pointAt(share, { width: W, left: pad.left, plotW }, points.length),
                        })
                  )
                )
              )
          ),
        hovered !== undefined &&
          hover !== null &&
          Tooltip(h, {
            left: (x(hover) / W) * 100,
            top: (pad.top / H) * 100,
            children: tooltipRows(h, h.props, hovered),
          }),
        Readout(h, hovered === undefined ? '' : readoutOf(h.props, hovered)),
        h.lazy(Table, points, format, title, readingLabel, bandLabel, projectionLabel)
      )
  },
})
