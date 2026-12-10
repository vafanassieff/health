import { Schema, Array as Arr, Option } from 'effect'
import { UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { formatValue, keptOnTouch, ValueFormat } from './shared.ts'

// One whole split into its parts (a night's stages, time per HR zone): a tall bar, each part's
// share printed inside when it fits, the legend naming the parts in order.
//
// Props:
//   parts   the parts, in order: { key, label, value, color, ink } (what parts.ts's zoneParts and
//           stageParts return; ink is the label's color on that fill)
//   format  how a part's value is written (shared.ts ValueFormat)
//   title   the bar's label
//
//   SegmentedBar(h, {
//     key: 'zones',
//     props: { parts: zoneParts(zones), format: { kind: 'hours' }, title: 'Temps par zone de FC' },
//   })

// oxlint-disable-next-line eslint/no-redeclare -- one name for the schema and its type
export const Part = Schema.Struct({
  key: Schema.String,
  label: Schema.String,
  value: Schema.Finite,
  color: Schema.String,
  // The label's ink on that fill (white, or near-black on the light fills)
  ink: Schema.String,
})
export type Part = typeof Part.Type

const SegmentedBarProps = Schema.Struct({
  parts: Schema.Array(Part),
  format: ValueFormat,
  title: Schema.String,
})

const SegmentedBarMessage = UiSchema.TaggedEnum({
  EnteredPart: { key: Schema.String },
  LeftPart: {},
  FocusedPart: { key: Schema.String },
  BlurredPart: {},
})

// Each part's share of the whole, in whole percents; a negative part counts for nothing
export const shareOf = (parts: ReadonlyArray<Pick<Part, 'value'>>) => {
  const total = Arr.reduce(parts, 0, (sum, part) => sum + Math.max(part.value, 0))
  return { total, share: (value: number) => Math.round((value / total) * 100) }
}

export const SegmentedBar = Html.component({
  name: 'SegmentedBar',
  props: SegmentedBarProps,
  model: Schema.Struct({ hover: Schema.NullOr(Schema.String) }),
  message: SegmentedBarMessage,
}).make({
  init: () => ({ hover: null }),
  update: {
    EnteredPart: ($, { key }) => $.evolve({ hover: key }),
    LeftPart: ($) => $.evolve({ hover: null }),
    FocusedPart: ($, { key }) => $.evolve({ hover: key }),
    BlurredPart: ($) => $.evolve({ hover: null }),
  },
  view: (h, { hover }) => {
    const { parts, format, title } = h.props
    const { total, share } = shareOf(parts)
    if (total <= 0) {
      return h.p.class('note muted').children('Pas de données.')
    }
    const describe = (part: Part) =>
      `${part.label} : ${formatValue(format, part.value)} (${share(part.value)} %)`
    const hovered = Option.getOrUndefined(Arr.findFirst(parts, (part) => part.key === hover))
    return h.div.class('segmented').children(
      h.div
        .class('legend')
        .attr('aria-hidden', 'true')
        .children(
          Arr.map(parts, (part) =>
            h.span.key(part.key).children(h.i.style({ background: part.color }), part.label)
          )
        ),
      h.div
        .class('bar')
        .attrs({ role: 'group', 'aria-label': title })
        .children(
          Arr.map(
            parts,
            (part) =>
              part.value > 0 &&
              h.div
                .key(part.key)
                .class(hover === part.key ? 'part on' : 'part')
                .style({ flexGrow: String(part.value), background: part.color, color: part.ink })
                .attrs({ role: 'img', tabindex: '0', 'aria-label': describe(part) })
                .on('pointerenter', SegmentedBarMessage.EnteredPart({ key: part.key }))
                .on('pointerleave', keptOnTouch(SegmentedBarMessage.LeftPart()))
                .on('focus', SegmentedBarMessage.FocusedPart({ key: part.key }))
                .on('blur', SegmentedBarMessage.BlurredPart())
                .children(share(part.value) >= 9 ? `${share(part.value)} %` : '')
          )
        ),
      h.div
        .class('readout note')
        .attr('aria-live', 'polite')
        // A no-break space keeps the line's height while nothing is hovered
        .children(hovered === undefined ? '\u00A0' : describe(hovered)),
      h.details
        .class('table-view')
        .children(
          h.summary('Tableau'),
          h.table(
            h.tbody(
              Arr.map(parts, (part) =>
                h.tr
                  .key(part.key)
                  .children(
                    h.td(part.label),
                    h.td.class('num').children(formatValue(format, part.value)),
                    h.td.class('num').children(`${share(part.value)} %`)
                  )
              )
            )
          )
        )
    )
  },
})
