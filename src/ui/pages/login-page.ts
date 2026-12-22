import { Schema } from 'effect'
import { Head } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { AppRoute } from '../routes.ts'

// The app's password (the MCP's too): a plain form posted to /auth/login, which sets the session
// and redirects (see server/session.ts)

// What the server refused the last try for: too many of them, or anything else a wrong password
const refusalOf = (error: string | undefined) => {
  if (error === undefined) {
    return
  }
  return error === 'busy' ? "Trop d'essais : réessaie dans une minute." : 'Mot de passe refusé.'
}

export const LoginPage = Html.component({
  name: 'LoginPage',
  props: Schema.Struct({ route: AppRoute.subset(['Login']) }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  head: () => [Head.title('Connexion')],
  view: (h) => {
    const { error, next } = h.props.route.search
    const refusal = refusalOf(error)
    return h.div
      .class('shell')
      .style({ maxWidth: '408px', paddingTop: '12vh' })
      .children(
        h.div.class('card').children(
          h.h1('Health'),
          h.p.class('sub').children("Le mot de passe de l'app, le même que celui donné à Claude."),
          h.form
            .class('stack')
            .attrs({ method: 'post', action: '/auth/login' })
            .children(
              h.input.attrs({ type: 'hidden', name: 'next', value: next ?? '/' }),
              h.label(
                'Mot de passe',
                h.input.attrs({
                  type: 'password',
                  name: 'password',
                  autocomplete: 'current-password',
                  autofocus: '',
                  required: '',
                })
              ),
              refusal !== undefined && h.div.class('error').children(refusal),
              h.button.class('primary').attr('type', 'submit').children('Entrer')
            )
        )
      )
  },
})
