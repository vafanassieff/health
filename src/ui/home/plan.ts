import { Array as Arr, Option, String as Str, pipe } from 'effect'
import type { Html } from 'effect/ui/html'

import { fmt } from '../../format.ts'
import type { Decision, SessionDecision } from '../../morning/decision.ts'
import type { Morning } from '../../morning/morning.ts'
import type { HomeDay } from '../../stats.ts'
import { PLACE_LABEL } from '../../strength/dose.ts'
import { lightSearch } from '../../strength/lighter.ts'
import type { Burn } from '../../today.ts'
import { AppRoute } from '../routes.ts'

// The day ahead (the `today` part of the home page): what is planned, as the morning decided it,
// and the day's energy

type StrengthToday = NonNullable<Morning['strength']>

// The player's ▶ buttons: at the gym or at home, the best place first, lightened when the morning
// lightens the session
const Starts = <M>(h: Html.H<M>, strength: StrengthToday, decided: SessionDecision | undefined) => {
  const { place, session } = strength
  const light =
    decided?.action === 'lighten' && decided.lighter !== null
      ? lightSearch(Arr.map(decided.lighter.swapped, (swap) => swap.id))
      : {}
  const lightened = decided?.action === 'lighten' && decided.lighter !== null
  return [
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
                  search: { source: 'program', id: session, variant, ...light },
                })
              )
              .children(
                `${variant === 'gym' ? '▶ À la salle' : '▶ À la maison'}${lightened ? ', allégée' : ''}`
              )
        )
      ),
  ]
}

// Today's strength session as the Renfo page has it: its exercises by name, the pain rule's count,
// and the player started at the gym or at home, as the morning decided it: lightened, or not today
const StrengthLine = <M>(
  h: Html.H<M>,
  strength: StrengthToday,
  decided: SessionDecision | undefined
) => {
  return [
    h.p.class('note').children(Arr.join(strength.exercises, ' · ')),
    strength.flags > 0 &&
      h.p
        .class('renfo-warn')
        .children(
          `Règle des 3/10 : ${strength.flags} exercice${strength.flags > 1 ? 's' : ''} à régresser`
        ),
    ...(strength.session !== null && decided?.action === 'rest'
      ? [h.p.class('note').children(decided.text)]
      : Starts(h, strength, decided)),
    h.a.attr('href', AppRoute.Strength.href()).children('Les charges et les régressions →'),
  ]
}

// A calendar workout's steps, folded
const Steps = <M>(h: Html.H<M>, steps: string | null) =>
  steps !== null &&
  steps !== '' &&
  h.details(
    h.summary('Les étapes'),
    // A fixed list: its lines may repeat (interval, recovery, interval…)
    h.ul(
      pipe(
        steps,
        Str.split('\n'),
        Arr.map((step, index) => h.li.key(String(index)).children(step))
      )
    )
  )

// Today's sessions (the morning's, the same the decision reads), each workout priced (the home
// day's); `strength` is today's strength session when that part of the app is on, null otherwise:
// a strength workout of the calendar is then a workout like any other
export const PlanCard = <M>(
  h: Html.H<M>,
  options: {
    readonly sessions: Morning['today']['sessions']
    readonly planned: HomeDay['planned']
    readonly strength: Morning['strength']
    readonly decision: Decision
  }
) => {
  const { decision, planned, strength } = options
  // The proposal shows only with its strength session (the strength part of the app on)
  const sessions = Arr.filter(
    options.sessions,
    (session) => session.from === 'calendar' || strength !== null
  )
  const kcalOf = (id: number | null) =>
    pipe(
      Arr.findFirst(planned, (workout) => workout.id === id),
      Option.match({ onNone: () => null, onSome: (workout) => workout.kcal })
    )
  // The strength session's decision (the decision reads the sessions still to do)
  const decided = Option.getOrUndefined(
    Arr.findFirst(decision.sessions, (one) => one.kind === 'strength')
  )
  return h.div.class('card').children(
    h.h2('Au programme'),
    sessions.length === 0 && h.p.class('note').children(decision.text),
    Arr.map(sessions, (session) => {
      const done = session.done ? ' · faite' : ''
      const minutes = session.minutes === null ? '' : ` · ${fmt(session.minutes)} min`
      if (session.from === 'proposal' && strength !== null) {
        return h.div
          .key('proposal')
          .class('home-plan')
          .children(
            h.p
              .class('home-plan-title')
              .children(
                `Renfo proposé : ${session.name}`,
                h.span.class('note').children(` · pas encore sur la montre${done}`)
              ),
            StrengthLine(h, strength, decided)
          )
      }
      if (session.kind === 'strength' && strength?.from === 'calendar') {
        return h.div
          .key(String(session.id))
          .class('home-plan')
          .children(
            h.p.class('home-plan-title').children(`Renfo : ${session.name}${minutes}${done}`),
            StrengthLine(h, strength, decided)
          )
      }
      const kcal = kcalOf(session.id)
      return h.div
        .key(String(session.id))
        .class('home-plan')
        .children(
          h.p
            .class('home-plan-title')
            .children(
              `${session.name}${minutes}${kcal === null ? '' : ` · ~${fmt(kcal)} kcal`}${done}`
            ),
          Steps(h, session.steps)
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
  morning: Pick<HomeDay, 'burn' | 'protein_g' | 'weighed'>,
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
