import { Option, Schema } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Component, Head } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { regressedOf } from '../../strength/lighter.ts'
import { GetStrengthRun } from '../queries/get-strength-run.ts'
import { AppRoute } from '../routes.ts'
import { keyOf } from '../strength/run.ts'
import { SessionPlayer } from '../strength/session-player.ts'

// One strength session, guided set after set (see the session player): the programme's (A, B… at
// the gym or at home) or one of the home sessions with a chair. Its sets go to the logbook.

const StrengthSessionPageNoDeps = Html.component({
  name: 'StrengthSessionPage',
  props: Schema.Struct({ route: AppRoute.subset(['StrengthSession']) }),
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: {
    session: {
      query: GetStrengthRun,
      args: ({ props }) => {
        const { source, id, variant } = props.route.search
        const light = regressedOf(props.route.search)
        return light === null ? { source, id, variant } : { source, id, variant, light }
      },
    },
  },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  head: () => [Head.title('Séance de renfo')],
  view: (h) => {
    // The session last read stays up when a later read fails: a run under way is not taken off
    // the screen by a gym's network
    const session = AsyncResult.value(h.queries.session)
    const body = () => {
      if (Option.isNone(session)) {
        return AsyncResult.isFailure(h.queries.session)
          ? h.p.attr('role', 'alert').children('La séance ne se charge pas.')
          : h.p.class('muted').children('Chargement…')
      }
      if (session.value === null) {
        return h.div
          .class('card')
          .children(
            h.h2('Séance introuvable'),
            h.p
              .class('note')
              .children('Pas de séance de ce nom, ou aucune phase du programme ne la prévoit.')
          )
      }
      // A run of its own per session and variant
      return SessionPlayer(h, { key: keyOf(session.value), props: { session: session.value } })
    }
    return h.main
      .class('seance-page')
      .children(
        h.p.class('note').children(h.a.attr('href', AppRoute.Strength.href()).children('← Renfo')),
        body()
      )
  },
})

export const StrengthSessionPage = StrengthSessionPageNoDeps.pipe(
  Component.provide(GetStrengthRun.layer)
)
