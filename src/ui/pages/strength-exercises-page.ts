import { Schema, Array as Arr } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Component, Head } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { GetStrengthLibrary } from '../queries/get-strength-library.ts'
import { AppRoute } from '../routes.ts'
import { Demonstration } from '../strength/demo-view.ts'
import { MoveVideoLink } from '../strength/move-video-link.ts'

// Every exercise the app runs, shown done in 3D: the programme's at the gym and at home, the home
// sessions', the warm-ups' and stretches', each with Garmin's animation or the studio mannequin,
// and how to do it

const StrengthExercisesPageNoDeps = Html.component({
  name: 'StrengthExercisesPage',
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: { library: { query: GetStrengthLibrary, args: () => ({}) } },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  head: () => [Head.title('Exercices')],
  view: (h) =>
    h.main.class('exercises-page').children(
      h.p.class('note').children(h.a.attr('href', AppRoute.Strength.href()).children('← Renfo')),
      h.h1('Exercices'),
      h.p
        .class('sub')
        .children(
          'Tous les exercices des séances en 3D : l’animation Garmin quand elle existe, sinon notre mannequin 3D de studio (glisse pour tourner autour, 5 angles, ralenti 0,5×).'
        ),
      h.p
        .class('note')
        .children(
          h.a
            .attr('href', AppRoute.StrengthMoves.href())
            .children('Chercher un autre exercice, par muscle ou par matériel →')
        ),
      AsyncResult.match(h.queries.library, {
        onInitial: () => h.p.class('muted').children('Chargement…'),
        onFailure: () => h.p.attr('role', 'alert').children('Les exercices ne se chargent pas.'),
        onSuccess: ({ value: entries }) =>
          h.div.class('grid', 'cols-3').children(
            Arr.map(entries, (entry) =>
              h.div
                .key(entry.id)
                .class('card', 'exercise')
                .children(
                  h.h2(entry.name),
                  Demonstration(h, {
                    key: entry.id,
                    demo: entry.demo,
                    name: entry.name,
                    lazy: true,
                  }),
                  h.p.class('note').children(entry.cue),
                  entry.video !== null && MoveVideoLink(h, { url: entry.video, name: entry.name }),
                  h.p.class('note', 'muted').children(Arr.join(entry.where, ' · '))
                )
            )
          ),
      })
    ),
})

export const StrengthExercisesPage = StrengthExercisesPageNoDeps.pipe(
  Component.provide(GetStrengthLibrary.layer)
)
