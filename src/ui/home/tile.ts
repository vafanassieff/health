import { Number as Num } from 'effect'
import type { Html } from 'effect/ui/html'

import { fmt } from '../../format.ts'

// A figure of the home page: its label, its value and unit; what the caller adds sits under them
export const Tile = <M>(
  h: Html.H<M>,
  options: { readonly label: string; readonly value: string; readonly unit?: string }
) =>
  h.div
    .class('card tile')
    .children(
      h.div.class('label').children(options.label),
      h.div
        .class('value')
        .children(options.value, options.unit !== undefined && h.small(options.unit))
    )

// The last 7 days against the 7 before
export const Delta = <M>(h: Html.H<M>, now: number, before: number, unit: string) => {
  const diff = Num.round(now - before, 1)
  return h.div
    .class('delta')
    .children(
      diff === 0
        ? "= les 7 jours d'avant"
        : `${diff > 0 ? '▲' : '▼'} ${fmt(Math.abs(diff), 1)} ${unit} vs les 7 jours d'avant`
    )
}
