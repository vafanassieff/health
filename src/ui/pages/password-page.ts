import { Schema, Record as Rec } from 'effect'
import { Head } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { AppRoute } from '../routes.ts'

// A new app password, for the current one: a plain form posted to /auth/password, which answers
// with a redirect back here (see server/session.ts)

const ERRORS: Record<string, string> = {
  empty: 'Choisis un nouveau mot de passe.',
  mismatch: 'Les deux nouveaux mots de passe diffèrent.',
  wrong: 'Mot de passe actuel refusé.',
  throttled: "Trop d'essais : réessaie dans une minute.",
}

export const PasswordPage = Html.component({
  name: 'PasswordPage',
  props: Schema.Struct({ route: AppRoute.subset(['Password']) }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  head: () => [Head.title('Mot de passe')],
  view: (h) => {
    const { changed, error } = h.props.route.search
    // Own keys only: not `__proto__` and the like
    const message = error !== undefined && Rec.has(ERRORS, error) ? ERRORS[error] : undefined
    return h.main.style({ maxWidth: '460px' }).children(
      h.h1("Mot de passe de l'app"),
      h.p
        .class('sub')
        .children(
          'Celui du site et de Claude. Le changer déconnecte tes autres navigateurs, et Claude devra se reconnecter avec le nouveau.'
        ),
      h.section
        .class('card')
        .style({ marginTop: '0' })
        .children(
          h.form
            .class('stack')
            .attrs({ method: 'post', action: '/auth/password' })
            .children(
              h.label(
                'Mot de passe actuel',
                h.input.attrs({
                  type: 'password',
                  name: 'current',
                  autocomplete: 'current-password',
                  required: '',
                })
              ),
              h.label(
                'Nouveau',
                h.input.attrs({
                  type: 'password',
                  name: 'password',
                  autocomplete: 'new-password',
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
              changed !== undefined && h.div.class('note').children('Mot de passe changé.'),
              h.button.class('primary').attr('type', 'submit').children('Changer')
            )
        )
    )
  },
})
