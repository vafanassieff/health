import { Schema } from 'effect'
import { Head } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { AppRoute } from '../routes.ts'

// A placeholder until the page is ported
export const StrengthPage = Html.component({
  name: 'StrengthPage',
  props: Schema.Struct({ route: AppRoute.subset(['Strength']) }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  head: () => [Head.title('Renfo')],
  view: (h) => h.main(h.h1('Renfo')),
})
