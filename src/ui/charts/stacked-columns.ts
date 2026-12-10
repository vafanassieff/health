import { Schema, Array as Arr, Number as Num, pipe } from 'effect'
import { Mount, UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { fmt } from '../../format.ts'

import {
  arrowKey,
  keptOnTouch,
  labelEvery,
  niceMax,
  Readout,
  shortDay,
  Tooltip,
  WatchWidth,
} from './shared.ts'

// Columns from one baseline, segments split by a 2px surface gap, the top one rounded.
//
// Props:
//   columns  the columns, left to right: { key, label?, tick?, values }
//              key     unique; a day (YYYY-MM-DD) when label or tick is left out
//              label?  the tooltip's and the table's name of the column
//                      ("Semaine du 3 nov." from the key when left out)
//              tick?   its axis label ("3 nov." from the key when left out)
//              values  one number per series, in the series' order
//   series   the stacked parts, bottom first: { key, label, color } (color: a CSS value)
//   unit     written after each value ("km", "h", "/ 100")
//   title    the chart's label
//   digits?  decimals of the tooltip's and the table's values, 1 when left out
//   height?  in pixels, 220 when left out
//
//   StackedColumns(h, {
//     key: 'km',
//     props: {
//       columns: weeks.map((week) => ({ key: week.week, values: [week.easy_km, week.hard_km] })),
//       series: [
//         { key: 'easy', label: 'Facile', color: 'var(--series-1)' },
//         { key: 'hard', label: 'Soutenu', color: 'var(--series-2)' },
//       ],
//       unit: 'km',
//       title: 'Kilomètres courus par semaine',
//     },
//   })

// oxlint-disable-next-line eslint/no-redeclare -- one name for the schema and its type
export const StackColumn = Schema.Struct({
  key: Schema.String,
  label: Schema.optional(Schema.String),
  tick: Schema.optional(Schema.String),
  values: Schema.Array(Schema.Finite),
})
export type StackColumn = typeof StackColumn.Type

// oxlint-disable-next-line eslint/no-redeclare -- one name for the schema and its type
const StackSeries = Schema.Struct({
  key: Schema.String,
  label: Schema.String,
  color: Schema.String,
})
type StackSeries = typeof StackSeries.Type

const StackedColumnsProps = Schema.Struct({
  columns: Schema.Array(StackColumn),
  series: Schema.Array(StackSeries),
  unit: Schema.String,
  title: Schema.String,
  digits: Schema.optional(Schema.Finite),
  height: Schema.optional(Schema.Finite),
})

const StackedColumnsMessage = UiSchema.TaggedEnum({
  ResizedChart: { width: Schema.Finite },
  EnteredColumn: { index: Schema.Finite },
  LeftColumn: {},
  // The column an arrow key, Home or End leads to
  PressedKey: { index: Schema.Finite },
  BlurredChart: {},
})

// The segments of one column, bottom first, each from the sum of those below it; a series without
// a value has none
export const segmentsOf = (values: ReadonlyArray<number>) => {
  const segments: Array<{ readonly series: number; readonly from: number; readonly to: number }> =
    []
  let base = 0
  for (const [series, value] of values.entries()) {
    if (value > 0) {
      segments.push({ series, from: base, to: base + value })
      base += value
    }
  }
  return segments
}

const columnLabel = (column: StackColumn) => column.label ?? `Semaine du ${shortDay(column.key)}`

export const StackedColumns = Html.component({
  name: 'StackedColumns',
  props: StackedColumnsProps,
  model: Schema.Struct({ hover: Schema.NullOr(Schema.Finite), width: Schema.Finite }),
  message: StackedColumnsMessage,
}).make({
  // The server's width, and the browser's until it has measured
  init: () => ({ hover: null, width: 640 }),
  update: {
    ResizedChart: ($, { width }) => $.evolve({ width }),
    EnteredColumn: ($, { index }) => $.evolve({ hover: index }),
    LeftColumn: ($) => $.evolve({ hover: null }),
    PressedKey: ($, { index }) => $.evolve({ hover: index }),
    BlurredChart: ($) => $.evolve({ hover: null }),
  },
  view: (h, { hover, width: W }) => {
    const { columns, series, unit, title } = h.props
    const digits = h.props.digits ?? 1
    const H = h.props.height ?? 220
    const pad = { top: 12, right: 8, bottom: 24, left: 34 }
    const plotW = W - pad.left - pad.right
    const plotH = H - pad.top - pad.bottom
    // One value per series: a column that gives fewer has none for the others
    const valuesOf = (column: StackColumn) =>
      Arr.map(series, (_, index) => column.values[index] ?? 0)
    const totals = Arr.map(columns, (column) => Num.sumAll(valuesOf(column)))
    const max = niceMax(Math.max(...totals, 0))
    const band = plotW / Math.max(columns.length, 1)
    const barW = Num.clamp(band * 0.6, { minimum: 2, maximum: 24 })
    const every = labelEvery(columns.length, Math.max(2, Math.floor(plotW / 64)))
    const y = (value: number) => pad.top + plotH - (value / max) * plotH
    const hovered = hover === null ? undefined : columns[hover]
    const valueOf = (column: StackColumn, index: number) => fmt(column.values[index] ?? 0, digits)

    return h.div
      .class('chart')
      .onMount(
        WatchWidth().pipe(Mount.map((width) => StackedColumnsMessage.ResizedChart({ width })))
      )
      .children(
        series.length > 1 &&
          h.div
            .class('legend')
            .attr('aria-hidden', 'true')
            .children(
              Arr.map(series, (s) =>
                h.span.key(s.key).children(h.i.style({ background: s.color }), s.label)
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
              const index = arrowKey(pressed, columns.length, hover, columns.length - 1)
              return index === undefined ? undefined : StackedColumnsMessage.PressedKey({ index })
            },
            { preventDefault: true }
          )
          .on('blur', StackedColumnsMessage.BlurredChart())
          .children(
            Arr.map([0, max / 2, max], (value) =>
              h.g.key(`tick:${value}`).children(
                h.line.class(value === 0 ? 'baseline' : 'gridline').attrs({
                  x1: String(pad.left),
                  x2: String(W - pad.right),
                  y1: String(y(value)),
                  y2: String(y(value)),
                }),
                h.svgText
                  .class('tick')
                  .attrs({ x: String(pad.left - 6), y: String(y(value) + 4), 'text-anchor': 'end' })
                  .children(fmt(value, 1))
              )
            ),
            Arr.map(columns, (column, index) => {
              const cx = pad.left + band * index + band / 2
              const segments = segmentsOf(valuesOf(column))
              const left = cx - barW / 2
              return h.g
                .key(`column:${column.key}`)
                .class(hover === index ? 'mark on' : 'mark')
                .children(
                  Arr.map(segments, ({ series: at, from, to }, order) => {
                    const color = series[at]?.color
                    const y0 = y(from)
                    const y1 = y(to)
                    // The 2px gap: each segment above another gives up its bottom 2px
                    const bottom = from > 0 ? y0 - 2 : y0
                    const height = Math.max(bottom - y1, 0.5)
                    if (order !== segments.length - 1) {
                      return h.rect.key(String(at)).attrs({
                        x: String(left),
                        y: String(y1),
                        width: String(barW),
                        height: String(height),
                        fill: color,
                      })
                    }
                    const r = Math.min(4, height, barW / 2)
                    return h.path.key(String(at)).attrs({
                      fill: color,
                      d: `M${left},${bottom} V${y1 + r} Q${left},${y1} ${left + r},${y1} H${left + barW - r} Q${left + barW},${y1} ${left + barW},${y1 + r} V${bottom} Z`,
                    })
                  }),
                  (columns.length - 1 - index) % every === 0 &&
                    h.svgText
                      .class('tick')
                      .attrs({ x: String(cx), y: String(H - 6), 'text-anchor': 'middle' })
                      .children(column.tick ?? shortDay(column.key)),
                  h.rect
                    .class('hit')
                    .attrs({
                      x: String(pad.left + band * index),
                      y: String(pad.top),
                      width: String(band),
                      height: String(plotH),
                    })
                    .on('pointerenter', StackedColumnsMessage.EnteredColumn({ index }))
                    .on('pointerleave', keptOnTouch(StackedColumnsMessage.LeftColumn()))
                )
            })
          ),
        hovered !== undefined &&
          hover !== null &&
          Tooltip(h, {
            left: ((pad.left + band * hover + band / 2) / W) * 100,
            top: (y(totals[hover] ?? 0) / H) * 100,
            children: [
              h.div.class('when').children(columnLabel(hovered)),
              ...Arr.map(series, (s, index) =>
                h.div
                  .key(s.key)
                  .class('r')
                  .children(
                    h.i.class('key').style({ background: s.color }),
                    h.b(`${valueOf(hovered, index)} ${unit}`),
                    h.span(s.label)
                  )
              ),
            ],
          }),
        Readout(
          h,
          hovered === undefined
            ? ''
            : `${columnLabel(hovered)} : ${pipe(
                series,
                Arr.map((s, index) => `${s.label} ${valueOf(hovered, index)} ${unit}`),
                Arr.join(', ')
              )}`
        ),
        h.details.class('table-view').children(
          h.summary('Tableau'),
          h.table(
            h.thead(
              h.tr(
                h.th,
                Arr.map(series, (s) =>
                  h.th.key(s.key).class('num').children(`${s.label} (${unit})`)
                )
              )
            ),
            h.tbody(
              Arr.map(columns, (column) =>
                h.tr.key(column.key).children(
                  h.td(columnLabel(column)),
                  Arr.map(series, (s, index) =>
                    h.td.key(s.key).class('num').children(valueOf(column, index))
                  )
                )
              )
            )
          )
        )
      )
  },
})
