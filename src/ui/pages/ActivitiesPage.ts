import { Schema } from 'effect'
import { Head } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { AppRoute } from '../routes.ts'

// A placeholder until the page is ported
export const ActivitiesPage = Html.component({
  name: 'ActivitiesPage',
  props: Schema.Struct({ route: AppRoute.subset(['Activities']) }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  head: () => [Head.title('Activités')],
  view: (h) => h.main(h.h1('Activités')),
})
