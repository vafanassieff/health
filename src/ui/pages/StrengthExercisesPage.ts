import { Schema } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Component, Head } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { GetStrengthLibrary } from '../queries/GetStrengthLibrary.ts'
import { AppRoute } from '../routes.ts'
import { Demonstration } from '../strength/DemoView.ts'

// Every exercise the app runs, shown done: the programme's at the gym and at home, the home
// sessions', the warm-ups' and stretches', each with its animation and how to do it

export const StrengthExercisesPageNoDeps = Html.component({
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
          'Tous les exercices des séances, montrés faits : l’animation Garmin quand elle existe, sinon un dessin au trait.'
        ),
      AsyncResult.match(h.queries.library, {
        onInitial: () => h.p.class('muted').children('Chargement…'),
        onFailure: () => h.p.attr('role', 'alert').children('Les exercices ne se chargent pas.'),
        onSuccess: ({ value: entries }) =>
          h.div.class('grid', 'cols-3').children(
            entries.map((entry) =>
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
                  h.p.class('note', 'muted').children(entry.where.join(' · '))
                )
            )
          ),
      })
    ),
})

export const StrengthExercisesPage = StrengthExercisesPageNoDeps.pipe(
  Component.provide(GetStrengthLibrary.layer)
)
