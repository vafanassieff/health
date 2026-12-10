import { Schema, Array as Arr, Number as Num, String as Str, Option, Order, pipe } from 'effect'
import { Mount, UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'

import {
  arrowKey,
  formatValue,
  keptOnTouch,
  labelEvery,
  Readout,
  shortDay,
  Tooltip,
  ValueFormat,
  WatchWidth,
} from './shared.ts'

// From when to when, one floating column per row on a time-of-day axis that reads downwards (the
// evening on top): bedtimes and wake times. Values are minutes from noon.
//
// Props:
//   rows    the nights, left to right: { key, label, from, to, minutes? }
//             key       the night's day (YYYY-MM-DD): its axis label is "3 nov."
//             label     the tooltip's and the table's name of the night
//             from, to  minutes from noon, null when unknown
//             minutes?  the real time between the two, when the clock changed in between (DST)
//   color   a CSS color (`var(--series-1)`)
//   title   the chart's label
//   clock?  how a time is written, { kind: 'clock' } when left out
//
//   RangeColumns(h, {
//     key: 'bedtimes',
//     props: { rows, color: 'var(--series-1)', title: 'Heures de coucher et de lever' },
//   })

// oxlint-disable-next-line eslint/no-redeclare -- one name for the schema and its type
export const Range = Schema.Struct({
  key: Schema.String,
  label: Schema.String,
  from: Schema.NullOr(Schema.Finite),
  to: Schema.NullOr(Schema.Finite),
  minutes: Schema.optional(Schema.NullOr(Schema.Finite)),
})
export type Range = typeof Range.Type

const RangeColumnsProps = Schema.Struct({
  rows: Schema.Array(Range),
  color: Schema.String,
  title: Schema.String,
  clock: Schema.optional(ValueFormat),
})

const RangeColumnsMessage = UiSchema.TaggedEnum({
  ResizedChart: { width: Schema.Finite },
  EnteredColumn: { index: Schema.Finite },
  LeftColumn: {},
  // The column an arrow key, Home or End leads to
  PressedKey: { index: Schema.Finite },
  BlurredChart: {},
})

type Known = Range & { readonly from: number; readonly to: number }

const isKnown = (row: Range): row is Known => row.from !== null && row.to !== null

// The time axis: a line every two hours, from before the earliest bedtime to after the latest
// wake time, half an hour of margin at least
export const hourTicks = (
  rows: ReadonlyArray<{ readonly from: number; readonly to: number }>
): Array<number> => {
  if (!Arr.isReadonlyArrayNonEmpty(rows)) {
    return []
  }
  const earliest = pipe(
    rows,
    Arr.map((row) => row.from),
    Arr.min(Order.Number)
  )
  const latest = pipe(
    rows,
    Arr.map((row) => row.to),
    Arr.max(Order.Number)
  )
  const first = Math.floor((earliest - 30) / 120) * 120
  const last = Math.ceil((latest + 30) / 120) * 120
  return Array.from({ length: (last - first) / 120 + 1 }, (_, index) => first + index * 120)
}

// 7 h 05, from the first to the last minute of sleep
export const lengthOf = (row: Range) => {
  if (row.from === null || row.to === null) {
    return '–'
  }
  const minutes = Math.round(row.minutes ?? row.to - row.from)
  return `${Math.floor(minutes / 60)} h ${Str.padStart(String(minutes % 60), 2, '0')}`
}

// What the hovered night says, in one sentence
const readoutOf = (row: Range | undefined, clock: (minutes: number) => string) => {
  if (row === undefined) {
    return ''
  }
  return isKnown(row)
    ? `${row.label} : couché ${clock(row.from)}, levé ${clock(row.to)}, ${lengthOf(row)}`
    : `${row.label} : pas de données`
}

export const RangeColumns = Html.component({
  name: 'RangeColumns',
  props: RangeColumnsProps,
  model: Schema.Struct({ hover: Schema.NullOr(Schema.Finite), width: Schema.Finite }),
  message: RangeColumnsMessage,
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
    const { rows, color, title } = h.props
    const format = h.props.clock ?? { kind: 'clock' }
    const clock = (minutes: number) => formatValue(format, minutes)
    const H = 220
    const pad = { top: 10, right: 8, bottom: 24, left: 44 }
    const plotW = W - pad.left - pad.right
    const plotH = H - pad.top - pad.bottom
    const measure = WatchWidth().pipe(
      Mount.map((width) => RangeColumnsMessage.ResizedChart({ width }))
    )
    const known = Arr.filter(rows, (row) => isKnown(row))
    if (known.length === 0) {
      return h.div
        .class('chart')
        .onMount(measure)
        .children(h.p.class('note muted').children('Pas encore de données.'))
    }
    const ticks = hourTicks(known)
    const first = ticks[0] ?? 0
    const last = ticks.at(-1) ?? first
    const y = (minutes: number) => pad.top + ((minutes - first) / (last - first)) * plotH
    const band = plotW / Math.max(rows.length, 1)
    const barW = Num.clamp(band * 0.6, { minimum: 2, maximum: 24 })
    const every = labelEvery(rows.length, Math.max(2, Math.floor(plotW / 64)))
    const hovered = hover === null ? undefined : rows[hover]

    return h.div
      .class('chart')
      .onMount(measure)
      .children(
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
              const index = arrowKey(
                pressed,
                rows.length,
                hover,
                Option.getOrElse(
                  Arr.findLastIndex(rows, (row) => isKnown(row)),
                  () => -1
                )
              )
              return index === undefined ? undefined : RangeColumnsMessage.PressedKey({ index })
            },
            { preventDefault: true }
          )
          .on('blur', RangeColumnsMessage.BlurredChart())
          .children(
            Arr.map(ticks, (tick) =>
              h.g.key(`tick:${tick}`).children(
                h.line.class('gridline').attrs({
                  x1: String(pad.left),
                  x2: String(W - pad.right),
                  y1: String(y(tick)),
                  y2: String(y(tick)),
                }),
                h.svgText
                  .class('tick')
                  .attrs({ x: String(pad.left - 6), y: String(y(tick) + 4), 'text-anchor': 'end' })
                  .children(clock(tick))
              )
            ),
            Arr.map(rows, (row, index) => {
              const cx = pad.left + band * index + band / 2
              return h.g
                .key(`column:${row.key}`)
                .class(hover === index ? 'mark on' : 'mark')
                .children(
                  isKnown(row) &&
                    h.rect.attrs({
                      x: String(cx - barW / 2),
                      y: String(y(row.from)),
                      width: String(barW),
                      height: String(Math.max(y(row.to) - y(row.from), 1)),
                      rx: String(Math.min(4, barW / 2)),
                      fill: color,
                    }),
                  (rows.length - 1 - index) % every === 0 &&
                    h.svgText
                      .class('tick')
                      .attrs({ x: String(cx), y: String(H - 6), 'text-anchor': 'middle' })
                      .children(shortDay(row.key)),
                  h.rect
                    .class('hit')
                    .attrs({
                      x: String(pad.left + band * index),
                      y: String(pad.top),
                      width: String(band),
                      height: String(plotH),
                    })
                    .on('pointerenter', RangeColumnsMessage.EnteredColumn({ index }))
                    .on('pointerleave', keptOnTouch(RangeColumnsMessage.LeftColumn()))
                )
            })
          ),
        hovered !== undefined &&
          hover !== null &&
          isKnown(hovered) &&
          Tooltip(h, {
            left: ((pad.left + band * hover + band / 2) / W) * 100,
            top: (y(hovered.from) / H) * 100,
            children: [
              h.div.class('when').children(hovered.label),
              h.div.class('r').children(h.b(clock(hovered.from)), h.span('coucher')),
              h.div.class('r').children(h.b(clock(hovered.to)), h.span('lever')),
              h.div
                .class('r')
                .children(
                  h.b(lengthOf(hovered)),
                  h.span('de la première à la dernière minute de sommeil')
                ),
            ],
          }),
        Readout(h, readoutOf(hovered, clock)),
        h.details
          .class('table-view')
          .children(
            h.summary('Tableau'),
            h.table(
              h.thead(
                h.tr(
                  h.th('Nuit'),
                  h.th.class('num').children('Coucher'),
                  h.th.class('num').children('Lever')
                )
              ),
              h.tbody(
                Arr.map(rows, (row) =>
                  h.tr
                    .key(row.key)
                    .children(
                      h.td(row.label),
                      h.td.class('num').children(row.from === null ? '–' : clock(row.from)),
                      h.td.class('num').children(row.to === null ? '–' : clock(row.to))
                    )
                )
              )
            )
          )
      )
  },
})
