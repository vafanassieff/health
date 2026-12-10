import { Schema } from 'effect'
import { Head } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { AppRoute } from '../routes.ts'

// A placeholder until the page is ported
export const NutritionPage = Html.component({
  name: 'NutritionPage',
  props: Schema.Struct({ route: AppRoute.subset(['Nutrition']) }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  head: () => [Head.title('Poids & nutrition')],
  view: (h) => h.main(h.h1('Poids & nutrition')),
})
