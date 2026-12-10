import { Schema } from 'effect'
import { Head } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { AppRoute } from '../routes.ts'

// A placeholder until the page is ported
export const BodyPage = Html.component({
  name: 'BodyPage',
  props: Schema.Struct({ route: AppRoute.subset(['Body']) }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  head: () => [Head.title('Corps')],
  view: (h) => h.main(h.h1('Corps')),
})
