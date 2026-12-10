import { Array as Arr, pipe } from 'effect'
import type { Html } from 'effect/ui/html'

import { fmt } from '../../../format.ts'
import type { HomeSessionView } from '../../../strength/strength.ts'

import { Start } from './parts.ts'

// The home sessions, with a chair: what each one works, its exercises, its start in the player
export const HomeSection = <M>(h: Html.H<M>, sessions: ReadonlyArray<HomeSessionView>) =>
  h.section(
    h.h2('À la maison, sans matériel'),
    h.p
      .class('sub')
      .children(
        'Des séances complètes avec une chaise pour seul accessoire : échauffement, séries guidées, étirements. Les répétitions vont au carnet, comme à la salle.'
      ),
    h.div.class('grid cols-2').children(
      Arr.map(sessions, (session) =>
        h.div
          .key(session.id)
          .class('card renfo-home')
          .children(
            h.h2(
              `${session.name} `,
              h.span
                .class('muted')
                .children(
                  `· ${fmt(session.minutes)} min${session.format === 'circuit' ? ` · circuit, ${session.rounds} tours` : ''}`
                )
            ),
            h.p.class('note').children(session.focus),
            session.exercises.length === 0
              ? h.p
                  .class('note muted')
                  .children(`${session.drills} postures guidées, chronométrées.`)
              : h.ul
                  .class('renfo-home-list')
                  .children(
                    Arr.map(session.exercises, (exercise) =>
                      h.li
                        .key(exercise.id)
                        .children(
                          `${exercise.name} `,
                          h.span.class('muted').children(`· ${exercise.dose}`)
                        )
                    )
                  ),
            session.flags.length > 0 &&
              h.p.class('renfo-warn').children(
                `Règle des 3/10 : ${pipe(
                  session.flags,
                  Arr.map((flag) => flag.exercise),
                  Arr.join(', ')
                )} à régresser (le détail s’affiche pendant la séance).`
              ),
            Start(h, { source: 'home', id: session.id, variant: 'maison' })
          )
      )
    )
  )
