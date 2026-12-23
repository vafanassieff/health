import { Array as Arr } from 'effect'
import type { Html } from 'effect/ui/html'

import { doseLabel, runId } from '../../../strength/dose.ts'
import { EQUIPMENT_LABEL, kgLabel } from '../../../strength/loads.ts'
import type { LoadAdvice } from '../../../strength/loads.ts'
import type { StrengthView } from '../../../strength/strength.ts'
import { AppRoute } from '../../routes.ts'

import { muscles, Places } from './parts.ts'

// The programme of the phase: each session's exercises with their dose, their next load, what
// they work and their name on the watch; then what it rests on

// The next load in words: "22,5 kg par main · haltères", the body weight, a test set
const adviceLabel = (advice: LoadAdvice) => {
  if (advice.kg !== null) {
    return `${kgLabel(advice.kg)}${advice.per_hand ? ' par main' : ''} · ${EQUIPMENT_LABEL[advice.equipment]}`
  }
  return advice.step_kg === null
    ? EQUIPMENT_LABEL[advice.equipment]
    : `à tester · ${EQUIPMENT_LABEL[advice.equipment]}`
}

const AdviceCell = <M>(h: Html.H<M>, advice: LoadAdvice | undefined) =>
  advice === undefined
    ? '–'
    : [h.strong(adviceLabel(advice)), h.br, h.span.class('note muted').children(advice.why)]

export const ProgramSection = <M>(h: Html.H<M>, view: StrengthView) => {
  const { plans, labels, variant } = view
  return h.section(
    h.h2('Le programme'),
    h.p
      .class('note')
      .children(
        h.a
          .attr('href', AppRoute.StrengthExercises.href())
          .children('Tous les exercices, montrés en animation →'),
        h.br,
        h.a
          .attr('href', AppRoute.StrengthMoves.href())
          .children('La bibliothèque, par muscle et par matériel →')
      ),
    h.p
      .class('sub')
      .children(
        `${
          view.saved
            ? 'Celui convenu avec le coach (data/strength/program.json).'
            : 'Le programme par défaut du 24/11/2026 : Claude le change avec set_strength_program.'
        } ${plans[0] === undefined ? '' : `Doses de la phase « ${plans[0].phase.label} ».`}`
      ),
    Arr.map(plans, (plan) =>
      h.div
        .key(plan.session.id)
        .class('card renfo-session')
        .children(
          h.h2(`Séance ${plan.session.id} · ${plan.session.name}`),
          h.p.class('note').children(plan.session.focus),
          Places(h, plan.session.id, view.places[plan.session.id]),
          h.p
            .class('note muted')
            .children(
              `Le tableau montre la version ${variant === 'gym' ? 'salle' : 'maison'} (bascule en haut de la page).`
            ),
          h.div
            .class('table-wrap')
            .children(
              h.table(
                h.thead(
                  h.tr(
                    Arr.map(
                      [
                        'Exercice',
                        'Dose',
                        'Charge',
                        'Charge conseillée',
                        'Muscles',
                        'Sur la montre',
                      ],
                      (column) => h.th.key(column).attr('scope', 'col').children(column)
                    )
                  )
                ),
                h.tbody(
                  Arr.map(plan.exercises, (exercise) =>
                    h.tr
                      .key(exercise.id)
                      .children(
                        h.td(
                          h.strong(exercise.name),
                          h.br,
                          h.span.class('note').children(exercise.cue)
                        ),
                        h.td(doseLabel(exercise)),
                        h.td(exercise.load),
                        h.td(AdviceCell(h, view.loads[runId(exercise)])),
                        h.td(
                          muscles(exercise.primary, labels),
                          h.br,
                          h.span.class('muted').children(muscles(exercise.secondary, labels))
                        ),
                        h.td(
                          h.code(exercise.garmin.exercise_name),
                          exercise.garmin.match === 'closest' &&
                            h.span.class('muted').children(' (le plus proche du catalogue)')
                        )
                      )
                  )
                )
              )
            )
        )
    )
  )
}

export const Evidence = <M>(h: Html.H<M>) =>
  h.section
    .class('renfo-evidence')
    .children(
      h.h2('Sur quoi il repose'),
      h.ul
        .class('note')
        .children(
          h.li(
            'Le renfo lourd et la pliométrie améliorent l’économie de course : méta-analyse de Balsalobre-Fernández, Santos-Concejero et Grivas, ',
            h.em('J Strength Cond Res'),
            ' 2016.'
          ),
          h.li(
            'Le renfo lourd et lent (tempo 3-0-3) soigne la tendinopathie rotulienne aussi bien que l’excentrique, avec de meilleurs résultats durables : Kongsgaard et al., ',
            h.em('Scand J Med Sci Sports'),
            ' 2009.'
          ),
          h.li(
            'Deux séances par semaine, 48 h d’écart, jamais la veille d’une séance de qualité ou de la sortie longue ; les jours durs durs, les jours faciles faciles.'
          )
        )
    )
