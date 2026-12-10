import { Schema } from 'effect'
import { Head } from 'effect/ui'
import { Html } from 'effect/ui/html'

// A placeholder until the page is ported
export const AccessPage = Html.component({
  name: 'AccessPage',
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  head: () => [Head.title('Accès MCP')],
  view: (h) => h.main(h.h1('Accès MCP')),
})
