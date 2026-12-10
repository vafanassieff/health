import { Effect, Layer, Schema } from 'effect'
import { FetchHttpClient } from 'effect/http'
import { Router } from 'effect/ui'
import { BrowserRouter, HtmlHydrate } from 'effect/ui/html'

import { App } from './app.ts'
import { AppRoute } from './routes.ts'
import { Api } from './rpc.ts'

// The browser's entry: the page the server rendered (see server/pages.ts) comes alive in place,
// with the state it was rendered from. Only the platform is provided here: the router, and the
// client of the server's calls.

// What the server wrote with serializeState, for the same component: each part of the page
// decodes its own
const Rendered = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown))

const container = document.querySelector('#app')
const state = document.querySelector('#state')

if (container !== null && state !== null) {
  Schema.decodeEffect(Rendered)(state.textContent).pipe(
    Effect.flatMap((rendered) =>
      HtmlHydrate.hydrate(App, Router.props(AppRoute), container, rendered).pipe(
        Layer.provide([
          BrowserRouter.layer({ routes: AppRoute }),
          Api.layerHttp.pipe(Layer.provide(FetchHttpClient.layer)),
        ]),
        Layer.launch
      )
    ),
    Effect.runFork
  )
}
