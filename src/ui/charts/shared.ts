import { Effect, Queue, Schema, Stream } from 'effect'
import { Mount } from 'effect/ui'
import type { View } from 'effect/ui'
import type { Html } from 'effect/ui/html'

import { clock, duration, fmt, hours, pace } from '../../components/format.ts'

// What the web pages' charts share. They are plain SVG: thin marks, recessive axes, a hover
// readout, a table view (the values are reachable without the pointer). Colors come from the CSS
// tokens of the theme.
//
// A chart's props are plain data, so a value's format is named instead of being a function. The old
// React calls translate as:
//
//   format={(v) => fmt(v)}             → format: { kind: 'number' }
//   format={(v) => fmt(v, 1)}          → format: { kind: 'number', digits: 1 }
//   format={(v) => `${fmt(v)} mg`}     → format: { kind: 'number', unit: 'mg' }
//   format={(v) => `${fmt(v)} m`}      → format: { kind: 'number', unit: 'm' }
//   format={pace}                      → format: { kind: 'pace' }        5:12, from seconds per km
//   format={hours}                     → format: { kind: 'hours' }       2 h 05, from seconds
//   format={duration}                  → format: { kind: 'duration' }    1:02:05, from seconds
//   format={clock} / clock={clock}     → format: { kind: 'clock' }       23:40, from minutes from noon
//   format={atMinute} (cafe.tsx)       → format: { kind: 'minuteOfDay' } 13:52, from minutes from midnight
//
// StackedColumns keeps `unit` and `digits` as they were (unit="km", digits={0}). Its functions
// became data: `x` is a column's `key`, `label` and `tick` its optional `label` and `tick` (left
// out, they are the old defaults: "Semaine du 3 nov." and "3 nov." from the key, a day), and each
// series' `value: (row) => number` is the column's `values`, one per series, in the series' order.

export const ValueFormat = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('number'),
    // Decimals at most, 0 when left out
    digits: Schema.optional(Schema.Number),
    // Written after the number, a space between
    unit: Schema.optional(Schema.String),
  }),
  Schema.Struct({ kind: Schema.Literal('pace') }),
  Schema.Struct({ kind: Schema.Literal('hours') }),
  Schema.Struct({ kind: Schema.Literal('duration') }),
  Schema.Struct({ kind: Schema.Literal('clock') }),
  Schema.Struct({ kind: Schema.Literal('minuteOfDay') }),
])
export type ValueFormat = typeof ValueFormat.Type

export const formatValue = (format: ValueFormat, value: number): string => {
  switch (format.kind) {
    case 'number': {
      const text = fmt(value, format.digits ?? 0)
      return format.unit === undefined ? text : `${text} ${format.unit}`
    }
    case 'pace': {
      return pace(value)
    }
    case 'hours': {
      return hours(value)
    }
    case 'duration': {
      return duration(value)
    }
    case 'clock': {
      return clock(value)
    }
    case 'minuteOfDay': {
      return clock(value - 720)
    }
  }
}

// 3 nov., from a day (YYYY-MM-DD)
export const shortDay = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString('fr-FR', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  })

// The top of a value axis: the first round number at or above the largest value
export const niceMax = (value: number) => {
  if (value <= 0) return 1
  const step = 10 ** Math.floor(Math.log10(value))
  // Halves stay round: the axis shows 0, max / 2, max
  for (const factor of [1, 1.2, 1.6, 2, 2.4, 3, 4, 5, 6, 8, 10]) {
    if (factor * step >= value) return factor * step
  }
  return 10 * step
}

// Every n-th label, so that at most `max` of them show
export const labelEvery = (count: number, max: number) => Math.max(1, Math.ceil(count / max))

export const known = (value: number | null | undefined): value is number =>
  value !== undefined && value !== null

// One tab stop per chart: the left and right arrows step through its marks (the first press lands
// on `start`, the latest mark with data), Home and End jump. The mark a key leads to, or undefined
// when the key is not the chart's: with a modifier, it is the browser's (Alt+← goes back).
export const arrowKey = (
  pressed: Pick<Html.KeyPayload, 'key' | 'alt' | 'meta' | 'ctrl' | 'shift'>,
  count: number,
  hover: number | null,
  start: number
): number | undefined => {
  if (pressed.alt || pressed.meta || pressed.ctrl || pressed.shift || count === 0) return undefined
  const from = hover ?? start
  const to = (index: number) => Math.max(0, Math.min(count - 1, index))
  switch (pressed.key) {
    case 'ArrowLeft': {
      return to(hover === null ? start : from - 1)
    }
    case 'ArrowRight': {
      return to(hover === null ? start : from + 1)
    }
    case 'Home': {
      return 0
    }
    case 'End': {
      return count - 1
    }
    default: {
      return undefined
    }
  }
}

// A finger leaves the chart as soon as it lifts: the readout stays until the next tap
export const keptOnTouch =
  <Message>(left: Message) =>
  (pointer: Pick<Html.PointerPayload, 'pointerType'>) =>
    pointer.pointerType === 'touch' ? undefined : left

// The element's width in pixels, at first and each time it changes: the charts draw at their real
// size (text stays 11px). Never run on the server, where a chart draws at its fallback width.
export const WatchWidth = Mount.makeStream('WatchWidth', {}, (node: Element) =>
  Stream.callback<number>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const observer = new ResizeObserver(([entry]) => {
          if (entry !== undefined) {
            Queue.offerUnsafe(queue, Math.max(200, Math.round(entry.contentRect.width)))
          }
        })
        observer.observe(node)
        return observer
      }),
      (observer) => Effect.sync(() => observer.disconnect())
    )
  ).pipe(Stream.changes)
)

// Where the pointer is over the element, as a share of its width (0 at its left edge, 1 at its
// right), and null once a mouse or a pen left it (a finger's readout stays, as with keptOnTouch).
// An element's own pointer events say where the pointer is in the viewport, not in its box.
export const FollowPointer = Mount.makeStream('FollowPointer', {}, (node: SVGElement) =>
  Stream.callback<number | null>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const listening = new AbortController()
        const options = { signal: listening.signal }
        const move = (event: PointerEvent) => {
          const box = node.getBoundingClientRect()
          Queue.offerUnsafe(queue, box.width > 0 ? (event.clientX - box.left) / box.width : 0)
        }
        node.addEventListener('pointermove', move, options)
        node.addEventListener('pointerdown', move, options)
        node.addEventListener(
          'pointerleave',
          (event) => {
            if (event.pointerType !== 'touch') Queue.offerUnsafe(queue, null)
          },
          options
        )
        return listening
      }),
      (listening) => Effect.sync(() => listening.abort())
    )
  )
)

// The hovered mark's values, above it. Kept inside the chart: near an edge, it grows inwards.
// `left` and `top` are percentages of the chart's box.
export const Tooltip = <Message, Children extends View.Children<Message>>(
  h: Html.H<Message>,
  options: { readonly left: number; readonly top: number; readonly children: Children }
) => {
  const shift = options.left < 18 ? '-12%' : options.left > 82 ? '-88%' : '-50%'
  return h.div
    .class('tooltip')
    .style({
      left: `${options.left}%`,
      top: `${options.top}%`,
      transform: `translate(${shift}, calc(-100% - 10px))`,
    })
    .children(options.children)
}

// What the hovered or focused mark says, for screen readers (the tooltip is only seen)
export const Readout = <Message>(h: Html.H<Message>, text: string) =>
  h.div.class('sr-only').attr('aria-live', 'polite').children(text)
