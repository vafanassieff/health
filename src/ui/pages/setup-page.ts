import { Schema, Record as Rec } from 'effect'
import { Head } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { AppRoute } from '../routes.ts'

// The first visit: choose the app's password (the MCP's too). Only while there is none (see
// server/gate.ts); a plain form posted to /auth/setup (see server/session.ts).

const ERRORS: Record<string, string> = {
  empty: 'Choisis un mot de passe.',
  mismatch: 'Les deux mots de passe diffèrent.',
}

export const SetupPage = Html.component({
  name: 'SetupPage',
  props: Schema.Struct({ route: AppRoute.subset(['Setup']) }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  head: () => [Head.title('Mot de passe')],
  view: (h) => {
    const { error } = h.props.route.search
    // Own keys only: not `__proto__` and the like
    const message = error !== undefined && Rec.has(ERRORS, error) ? ERRORS[error] : undefined
    return h.div
      .class('shell')
      .style({ maxWidth: '408px', paddingTop: '12vh' })
      .children(
        h.div.class('card').children(
          h.h1('Health'),
          h.p
            .class('sub')
            .children(
              "Choisis le mot de passe de l'app. Il protège tes données, et Claude s'en sert aussi pour les lire. Seule son empreinte est gardée, sur le serveur."
            ),
          h.form
            .class('stack')
            .attrs({ method: 'post', action: '/auth/setup' })
            .children(
              h.label(
                'Mot de passe',
                h.input.attrs({
                  type: 'password',
                  name: 'password',
                  autocomplete: 'new-password',
                  autofocus: '',
                  required: '',
                })
              ),
              h.label(
                'Encore',
                h.input.attrs({
                  type: 'password',
                  name: 'again',
                  autocomplete: 'new-password',
                  required: '',
                })
              ),
              message !== undefined && h.div.class('error').children(message),
              h.button.class('primary').attr('type', 'submit').children('Choisir')
            ),
          h.p.class('note', 'muted').children('Ensuite, tu connectes ton compte Garmin.')
        )
      )
  },
})
