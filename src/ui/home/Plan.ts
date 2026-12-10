import { Array as Arr, String as Str, pipe } from 'effect'
import type { Html } from 'effect/ui/html'

import { fmt } from '../../format.ts'
import type { Morning } from '../../stats.ts'
import { PLACE_LABEL } from '../../strength/dose.ts'
import type { Burn } from '../../today.ts'
import { AppRoute } from '../routes.ts'

// The day ahead (the `today` part of the home page): what is planned, and the day's energy

type StrengthToday = NonNullable<Morning['strength']>

// Today's strength session as the Renfo page has it: its exercises by name, the pain rule's count,
// and the player started at the gym or at home
const StrengthLine = <M>(h: Html.H<M>, strength: StrengthToday) => {
  const { place, session } = strength
  return [
    h.p.class('note').children(Arr.join(strength.exercises, ' · ')),
    strength.flags > 0 &&
      h.p
        .class('renfo-warn')
        .children(
          `Règle des 3/10 : ${strength.flags} exercice${strength.flags > 1 ? 's' : ''} à régresser`
        ),
    session !== null &&
      place !== null &&
      h.p.class('note place').children(h.strong(PLACE_LABEL[place.best]), ` · ${place.why}`),
    session !== null &&
      h.div.class('row starts').children(
        Arr.map(
          place?.best === 'home' ? (['maison', 'gym'] as const) : (['gym', 'maison'] as const),
          (variant, index) =>
            h.a
              .key(variant)
              // The place that is not the best one, quieter
              .class(index > 0 && place !== null && place.best !== 'either' ? 'cta quiet' : 'cta')
              .attr(
                'href',
                AppRoute.StrengthSession.href({
                  search: { source: 'program', id: session, variant },
                })
              )
              .children(variant === 'gym' ? '▶ À la salle' : '▶ À la maison')
        )
      ),
    h.a.attr('href', AppRoute.Strength.href()).children('Les charges et les régressions →'),
  ]
}

// The day's workouts; `strength` is today's strength session when that part of the app is on,
// null otherwise: a strength workout of the calendar is then a workout like any other
export const PlanCard = <M>(
  h: Html.H<M>,
  planned: Morning['planned'],
  strength: Morning['strength']
) => {
  const proposed = strength?.from === 'proposal' ? strength : null
  return h.div.class('card').children(
    h.h2('Au programme'),
    planned.length === 0 &&
      proposed === null &&
      h.p.class('note').children("Rien de prévu aujourd'hui : repos, ou une sortie libre."),
    proposed !== null &&
      h.div
        .class('home-plan')
        .children(
          h.p
            .class('home-plan-title')
            .children(
              `Renfo proposé : ${proposed.title}`,
              h.span.class('note').children(' · pas encore sur la montre')
            ),
          StrengthLine(h, proposed)
        ),
    Arr.map(planned, (workout) => {
      const minutes = workout.minutes === null ? '' : ` · ${fmt(workout.minutes)} min`
      return workout.sport === 'strength_training' && strength?.from === 'calendar'
        ? h.div
            .key(String(workout.id))
            .class('home-plan')
            .children(
              h.p.class('home-plan-title').children(`Renfo : ${workout.name}${minutes}`),
              StrengthLine(h, strength)
            )
        : h.div
            .key(String(workout.id))
            .class('home-plan')
            .children(
              h.p
                .class('home-plan-title')
                .children(
                  `${workout.name}${minutes}${workout.kcal === null ? '' : ` · ~${fmt(workout.kcal)} kcal`}`
                ),
              workout.steps !== null &&
                workout.steps !== '' &&
                h.details(
                  h.summary('Les étapes'),
                  // A fixed list: its lines may repeat (interval, recovery, interval…)
                  h.ul(
                    pipe(
                      workout.steps,
                      Str.split('\n'),
                      Arr.map((step, index) => h.li.key(String(index)).children(step))
                    )
                  )
                )
            )
    })
  )
}

const burnLine = (burn: Burn): string => {
  switch (burn.kind) {
    case 'known': {
      return `~${fmt(burn.total)} kcal dépensées (repos ${fmt(burn.rest)} + séances ${fmt(burn.sessions)})`
    }
    case 'session-unknown': {
      return `~${fmt(burn.rest)} kcal au repos, plus la séance`
    }
    case 'no-rest': {
      return 'Dépense : pas encore de jour de repos mesuré'
    }
  }
}

// The day's energy in one paragraph; the plan's protein and its page only while the nutrition
// part of the app is on
export const EnergyLine = <M>(
  h: Html.H<M>,
  morning: Pick<Morning, 'burn' | 'protein_g' | 'weighed'>,
  nutrition: boolean
) => {
  const protein =
    morning.protein_g === null
      ? 'plan nutrition illisible'
      : `${fmt(morning.protein_g)} g de protéines`
  return h.div
    .class('card')
    .children(
      h.h2('Énergie'),
      h.p(
        `${burnLine(morning.burn)} · ${nutrition ? `${protein} · ` : ''}pesée ${morning.weighed ? 'faite' : 'pas encore faite'}`
      ),
      nutrition &&
        h.a
          .attr('href', AppRoute.Nutrition.href())
          .children('La cible du jour et la tendance du poids →')
    )
}
