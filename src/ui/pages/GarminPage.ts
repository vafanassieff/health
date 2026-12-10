import { Schema } from 'effect'
import { Head } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { AppRoute } from '../routes.ts'

// A placeholder until the page is ported
export const GarminPage = Html.component({
  name: 'GarminPage',
  props: Schema.Struct({ route: AppRoute.subset(['Garmin']) }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  head: () => [Head.title('Connexion Garmin')],
  view: (h) => h.main(h.h1('Connexion Garmin')),
})
