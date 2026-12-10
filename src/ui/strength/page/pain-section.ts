import { Array as Arr, pipe } from 'effect'
import type { Html } from 'effect/ui/html'

import { dayLabel } from '../../../format.ts'
import type { PainFlag } from '../../../strength/pain.ts'
import type { StrengthView } from '../../../strength/strength.ts'
import { AppRoute } from '../../routes.ts'

// The pain rule against the journal's pains: the exercises that take their regression, and the
// pains of the window

const FlagLine = <M>(h: Html.H<M>, flag: PainFlag, labels: Readonly<Record<string, string>>) =>
  h.li.key(flag.exercise_id).children(
    h.strong(flag.exercise),
    ` charge ${pipe(
      flag.structures,
      Arr.map(
        (structure) =>
          `${labels[structure.structure] ?? structure.structure} (${structure.pain}/10 le ${dayLabel(structure.day)}${structure.role === 'secondary' ? ', en secondaire' : ''})`
      ),
      Arr.join(', ')
    )}`,
    h.br,
    `→ ${flag.regression}`
  )

export const PainSection = <M>(
  h: Html.H<M>,
  options: {
    readonly view: StrengthView
    // The body map is an optional part of the app: no link to it while it is off
    readonly bodyMap: boolean
  }
) => {
  const { view } = options
  const { threshold, days } = view.program.pain_rule
  return h.section(
    h.h2(`Règle des ${threshold}/10`),
    h.p
      .class('sub')
      .children(
        `Une structure notée à ${threshold}/10 ou plus sur la carte du corps ces ${days} derniers jours : l’exercice qui la charge passe à sa régression.`
      ),
    h.div
      .class('grid cols-2')
      .children(
        h.div
          .class('card')
          .children(
            h.h2('Exercices à régresser'),
            view.flags.length === 0
              ? h.p
                  .class('note')
                  .children(
                    `Aucun : rien n’est noté à ${threshold}/10 ou plus sur ce qui travaille.`
                  )
              : h.ul
                  .class('renfo-flags')
                  .children(Arr.map(view.flags, (flag) => FlagLine(h, flag, view.labels)))
          ),
        h.div
          .class('card')
          .children(
            h.h2(`Douleurs, ${days} jours`),
            view.pains.length === 0
              ? h.p
                  .class('note')
                  .children(
                    options.bodyMap
                      ? [
                          'Aucune douleur épinglée. ',
                          h.a.attr('href', AppRoute.Body.href()).children('Carte du corps →'),
                        ]
                      : 'Aucune douleur épinglée.'
                  )
              : h.ul(
                  Arr.map(view.pains, (pain) =>
                    h.li
                      .key(pain.structure)
                      .children(
                        h.span
                          .class(pain.pain >= threshold && 'renfo-warn')
                          .children(`${pain.pain}/10`),
                        ` ${pain.label} · ${dayLabel(pain.day)}`
                      )
                  )
                )
          )
      )
  )
}
