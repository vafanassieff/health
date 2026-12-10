import { Schema } from 'effect'
import { Head } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { AppRoute } from '../routes.ts'

// A placeholder until the page is ported
export const StrengthSessionPage = Html.component({
  name: 'StrengthSessionPage',
  props: Schema.Struct({ route: AppRoute.subset(['StrengthSession']) }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  head: () => [Head.title('Séance')],
  view: (h) => h.main(h.h1('Séance')),
})
