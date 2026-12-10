import { Schema } from 'effect'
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
// band and the readings it smooths, when given.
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

export const LinePoint = Schema.Struct({
  key: Schema.String,
  // The tooltip's and the table's name of the point (a day, a minute…)
  label: Schema.String,
  // Its axis label, when shorter than its name
  tick: Schema.optional(Schema.String),
  value: Schema.NullOr(Schema.Number),
  // A band behind the line (Garmin's HRV baseline), where both are known
  lo: Schema.optional(Schema.NullOr(Schema.Number)),
  hi: Schema.optional(Schema.NullOr(Schema.Number)),
  // A reading the line smooths (a weigh-in under its 7-day mean), a hollow dot
  reading: Schema.optional(Schema.NullOr(Schema.Number)),
})
export type LinePoint = typeof LinePoint.Type

export const LineChartProps = Schema.Struct({
  points: Schema.Array(LinePoint),
  color: Schema.String,
  format: ValueFormat,
  title: Schema.String,
  invert: Schema.optional(Schema.Boolean),
  dots: Schema.optional(Schema.Boolean),
  height: Schema.optional(Schema.Number),
  bandLabel: Schema.optional(Schema.String),
  readingLabel: Schema.optional(Schema.String),
  hover: Schema.optional(Schema.NullOr(Schema.Number)),
})

export const LineChartMessage = UiSchema.TaggedEnum({
  ResizedChart: { width: Schema.Number },
  // The point nearest to the pointer
  MovedPointer: { index: Schema.Number },
  LeftPointer: {},
  // The point an arrow key, Home or End leads to
  PressedKey: { index: Schema.Number },
  BlurredChart: {},
})

export const LineChartEvents = UiSchema.TaggedEnum({
  Hovered: { index: Schema.NullOr(Schema.Number) },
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
      const top = run.map((p) => `${x(p.index).toFixed(1)},${y(p.hi).toFixed(1)}`)
      const bottom = run.toReversed().map((p) => `${x(p.index).toFixed(1)},${y(p.lo).toFixed(1)}`)
      areas.push(`M${top.join(' L')} L${bottom.join(' L')} Z`)
    }
    run = []
  }
  for (const [index, { lo, hi }] of points.entries()) {
    if (known(lo) && known(hi)) run.push({ index, lo, hi })
    else flush()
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
  const ratio = plot.plotW > 0 ? (share * plot.width - plot.left) / plot.plotW : 0
  return Math.max(0, Math.min(count - 1, Math.round(ratio * (count - 1))))
}

const bandOf = (format: ValueFormat, p: LinePoint) =>
  known(p.lo) && known(p.hi) ? `${formatValue(format, p.lo)}–${formatValue(format, p.hi)}` : null

// The values as a table. Built again only when the data changes, not at each hovered point.
const Table = <Message>(
  h: Html.H<Message>,
  points: ReadonlyArray<LinePoint>,
  format: ValueFormat,
  title: string,
  readingLabel: string | undefined,
  bandLabel: string | undefined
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
          points.map((p) =>
            h.tr
              .key(p.key)
              .children(
                h.td(p.label),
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
  model: Schema.Struct({ hover: Schema.NullOr(Schema.Number), width: Schema.Number }),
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
    const { points, color, format, title, bandLabel, readingLabel } = h.props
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
    const values = points.flatMap((p) => [p.value, p.reading].filter((value) => known(value)))
    if (values.length === 0) {
      return h.div
        .class('chart')
        .onMount(measure)
        .children(h.p.class('note muted').children('Pas encore de données.'))
    }
    const bands = points.flatMap((p) => (known(p.lo) && known(p.hi) ? [p.lo, p.hi] : []))
    const lo = Math.min(...values)
    const hi = Math.max(...values)
    const domainLo = Math.min(lo, ...bands)
    const domainHi = Math.max(hi, ...bands)
    const span = domainHi - domainLo || 1
    const min = domainLo - span * 0.12
    const max = domainHi + span * 0.12
    const x = (index: number) =>
      pad.left + (points.length <= 1 ? plotW / 2 : (index / (points.length - 1)) * plotW)
    const y = (value: number) => {
      const ratio = (value - min) / (max - min)
      return pad.top + (invert ? ratio : 1 - ratio) * plotH
    }
    const areas = bandAreas(points, x, y)
    const lastIndex = points.findLastIndex((p) => p.value !== null)
    const last = points[lastIndex]
    const hovered = hover === null ? undefined : points[hover]
    const showBand = bandLabel !== undefined && areas.length > 0
    const showReadings = readingLabel !== undefined && points.some((p) => known(p.reading))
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
        (showBand || showReadings) &&
          h.div
            .class('legend')
            .attr('aria-hidden', 'true')
            .children(
              h.span(h.i.class('line').style({ background: color }), title),
              showBand && h.span(h.i.class('band').style({ background: color }), bandLabel),
              showReadings &&
                h.span(
                  h.i.class('dot hollow').style({ boxShadow: `inset 0 0 0 2.5px ${color}` }),
                  readingLabel
                )
            ),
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
            areas.map((area) =>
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
            points.map(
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
              ? points.map(
                  (p, index) => p.value !== null && dot(index, p.value, 4).key(`dot:${p.key}`)
                )
              : h.path.class('line').attrs({
                  d: linePath(
                    points.map((p) => p.value),
                    x,
                    y
                  ),
                  stroke: color,
                }),
            !dots && last !== undefined && last.value !== null && dot(lastIndex, last.value, 4),
            points.map(
              (p, index) =>
                (points.length - 1 - index) % every === 0 &&
                h.svgText
                  .key(`tick:${p.key}`)
                  .class('tick')
                  .attrs({
                    x: String(x(index)),
                    y: String(H - 4),
                    'text-anchor':
                      index === 0 ? 'start' : index === points.length - 1 ? 'end' : 'middle',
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
            children: [
              h.div.class('when').children(hovered.label),
              h.div
                .class('r')
                .children(
                  h.i.class('key').style({ background: color }),
                  h.b(hovered.value === null ? '–' : write(hovered.value)),
                  h.span(title)
                ),
              readingLabel !== undefined &&
                known(hovered.reading) &&
                h.div
                  .class('r')
                  .children(
                    h.i.class('key').style({ background: color }),
                    h.b(write(hovered.reading)),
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
            ],
          }),
        Readout(
          h,
          hovered === undefined
            ? ''
            : [
                `${hovered.label} : ${hovered.value === null ? 'pas de donnée' : write(hovered.value)}`,
                readingLabel !== undefined && known(hovered.reading)
                  ? `${readingLabel} ${write(hovered.reading)}`
                  : null,
                bandLabel !== undefined && bandOf(format, hovered) !== null
                  ? `${bandLabel} ${bandOf(format, hovered)}`
                  : null,
              ]
                .filter((part) => part !== null)
                .join(', ')
        ),
        h.lazy(Table, points, format, title, readingLabel, bandLabel)
      )
  },
})
