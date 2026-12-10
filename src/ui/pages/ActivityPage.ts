import { Schema } from 'effect'
import { Head } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { AppRoute } from '../routes.ts'

// A placeholder until the page is ported
export const ActivityPage = Html.component({
  name: 'ActivityPage',
  props: Schema.Struct({ route: AppRoute.subset(['Activity']) }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  head: () => [Head.title('Activité')],
  view: (h) => h.main(h.h1('Activité')),
})
