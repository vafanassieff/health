import { Schema } from 'effect'
import { Head } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { AppRoute } from '../routes.ts'

// A placeholder until the page is ported
export const RacePage = Html.component({
  name: 'RacePage',
  props: Schema.Struct({ route: AppRoute.subset(['Race']) }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  head: () => [Head.title('Objectif')],
  view: (h) => h.main(h.h1('Objectif')),
})
