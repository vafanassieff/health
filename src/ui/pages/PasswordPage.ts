import { Schema } from 'effect'
import { Head } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { AppRoute } from '../routes.ts'

// A placeholder until the page is ported
export const PasswordPage = Html.component({
  name: 'PasswordPage',
  props: Schema.Struct({ route: AppRoute.subset(['Password']) }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  head: () => [Head.title('Mot de passe')],
  view: (h) => h.main(h.h1('Mot de passe')),
})
