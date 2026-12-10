import { Array as Arr, String as Str } from 'effect'
import type { Html } from 'effect/ui/html'

import { PLACE_LABEL } from '../../../strength/dose.ts'
import type { Place, Variant } from '../../../strength/program.ts'
import { AppRoute } from '../../routes.ts'

// What the Renfo page's sections share: the muscles in words, the player's links

export const WATCH_HOW =
  'Ici : « Commencer » guide la séance série après série et note répétitions et charges. Sur la montre : activité Renfo (Musculation), puis Entraînements et la séance du jour ; la montre compte les répétitions, corrige-les après chaque série.'

// The structure's name without its side: the lists name a muscle once for both legs
const sideless = (label: string) => Str.replace(label, /, côté (?:gauche|droit)$/u, '')
export const muscles = (ids: ReadonlyArray<string>, labels: Readonly<Record<string, string>>) =>
  Arr.join([...new Set(Arr.map(ids, (id) => sideless(labels[id] ?? id)))], ', ')

// The player's link for a programme session or a home one
export const Start = <M>(
  h: Html.H<M>,
  options: {
    readonly source: 'program' | 'home'
    readonly id: string
    readonly variant: Variant
    readonly label?: string
    // The other place: framed, not filled
    readonly quiet?: boolean
  }
) =>
  h.a
    .attr(
      'href',
      AppRoute.StrengthSession.href({
        search: { source: options.source, id: options.id, variant: options.variant },
      })
    )
    .class('cta', options.quiet === true && 'quiet')
    .children(options.label ?? '▶ Commencer')

// Where a programme session is best done, then its start at the gym and at home, the better first
export const Places = <M>(h: Html.H<M>, id: string, place: Place | undefined) => {
  const order: ReadonlyArray<Variant> =
    place?.best === 'home' ? ['maison', 'gym'] : ['gym', 'maison']
  return [
    place !== undefined &&
      h.p.class('note place').children(h.strong(PLACE_LABEL[place.best]), ` · ${place.why}`),
    h.div.class('row starts').children(
      Arr.map(order, (variant) =>
        Start(h, {
          source: 'program',
          id,
          variant,
          label: variant === 'gym' ? '▶ À la salle' : '▶ À la maison',
          quiet: place !== undefined && place.best !== 'either' && variant !== order[0],
        }).key(variant)
      )
    ),
  ]
}
