import { Schema } from 'effect'
import { Head } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { AppRoute } from '../routes.ts'

// A placeholder until the page is ported
export const RunsPage = Html.component({
  name: 'RunsPage',
  props: Schema.Struct({ route: AppRoute.subset(['Runs']) }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  head: () => [Head.title('Courses')],
  view: (h) => h.main(h.h1('Courses')),
})
