import { Array as Arr, String as Str, pipe } from 'effect'
import type { Html } from 'effect/ui/html'

import { dayLabel, fmt, longDay } from '../../../format.ts'
import { PLACE_LABEL } from '../../../strength/dose.ts'
import type { Place } from '../../../strength/program.ts'
import type { NextSession, WeekProposal } from '../../../strength/strength.ts'
import { shortDay } from '../../charts/shared.ts'

import { Places, WATCH_HOW } from './parts.ts'

// The page's first row: the next session with its starts, this week and the next one placed
// around the runs

export const NextCard = <M>(
  h: Html.H<M>,
  options: {
    readonly next: NextSession | null
    // No session yet: how one is followed
    readonly empty: boolean
    readonly places: Readonly<Record<string, Place>>
  }
) => {
  const { next, places } = options
  return h.div
    .class('card')
    .children(
      h.h2('Prochaine séance'),
      next === null
        ? h.p.class('note').children('Aucune séance à venir dans les deux semaines.')
        : [
            h.p(h.strong(longDay(next.day)), h.br, next.title),
            ...(next.session === null ? [] : Places(h, next.session, places[next.session])),
            h.p
              .class('note')
              .children(
                next.from === 'calendar'
                  ? 'Au calendrier Garmin : la montre l’a à sa prochaine synchronisation.'
                  : 'Proposée, pas encore sur la montre : demande à Claude de pousser la semaine (schedule_strength).'
              ),
          ],
      options.empty && h.p.class('note').children(WATCH_HOW)
    )
}

export const WeekCard = <M>(
  h: Html.H<M>,
  options: {
    readonly title: string
    readonly proposal: WeekProposal
    readonly done: number
    readonly target: number
    readonly places: Readonly<Record<string, Place>>
  }
) => {
  const { proposal, done, places } = options
  const { placement, sessions } = proposal
  return h.div.class('card').children(
    h.h2(`${options.title} `, h.span.class('muted').children(`· ${shortDay(proposal.week)}`)),
    h.p.class('note').children(
      `${fmt(done)} faite${done > 1 ? 's' : ''} sur ${fmt(options.target)}${
        placement.already.length > 0
          ? ` · déjà au calendrier ou faites : ${pipe(
              placement.already,
              Arr.map((day) => dayLabel(day)),
              Arr.join(', ')
            )}`
          : ''
      }`
    ),
    sessions.length === 0 &&
      placement.slots.length > 0 &&
      h.p.class('note').children('Hors phase du programme : pas de séance cette semaine.'),
    h.ul.class('renfo-slots').children(
      Arr.map(sessions, (session) => {
        const place = places[session.session]
        return h.li
          .key(session.day)
          .children(
            h.strong(`${dayLabel(session.day)} · séance ${session.session}`),
            ` ${session.plan.session.name}`,
            place !== undefined &&
              h.span.class('muted').children(` · ${Str.toLowerCase(PLACE_LABEL[place.best])}`),
            h.br,
            h.span.class('note').children(session.reason),
            session.pain.length > 0 &&
              h.span
                .class('renfo-warn')
                .children(
                  ` · règle des 3/10 : ${session.pain.length} exercice${session.pain.length > 1 ? 's' : ''} à régresser`
                ),
            session.warning !== null && h.p.class('renfo-warn').children(session.warning)
          )
      })
    ),
    placement.missing > 0 &&
      h.p
        .class('renfo-warn')
        .children(
          `${placement.missing} séance${placement.missing > 1 ? 's' : ''} sans jour possible cette semaine.`
        ),
    placement.rejected.length > 0 &&
      h.details(
        h.summary.class('note').children(`Jours écartés (${placement.rejected.length})`),
        h.ul
          .class('note')
          .children(
            Arr.map(placement.rejected, (rejected) =>
              h.li.key(rejected.day).children(`${dayLabel(rejected.day)} : ${rejected.why}`)
            )
          )
      )
  )
}
