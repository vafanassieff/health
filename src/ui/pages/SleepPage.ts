import { Schema } from 'effect'
import { Head } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { AppRoute } from '../routes.ts'

// A placeholder until the page is ported
export const SleepPage = Html.component({
  name: 'SleepPage',
  props: Schema.Struct({ route: AppRoute.subset(['Sleep']) }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  head: () => [Head.title('Sommeil')],
  view: (h) => h.main(h.h1('Sommeil')),
})
