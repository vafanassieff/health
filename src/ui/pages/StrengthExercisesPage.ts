import { Schema } from 'effect'
import { Head } from 'effect/ui'
import { Html } from 'effect/ui/html'

// A placeholder until the page is ported
export const StrengthExercisesPage = Html.component({
  name: 'StrengthExercisesPage',
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  head: () => [Head.title('Exercices')],
  view: (h) => h.main(h.h1('Exercices')),
})
