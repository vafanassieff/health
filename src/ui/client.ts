import { Effect, Layer } from 'effect'
import { FetchHttpClient } from 'effect/http'
import { type Renderer, Router } from 'effect/ui'
import { BrowserRouter, HtmlHydrate } from 'effect/ui/html'

import { App } from './App.ts'
import { AppRoute } from './routes.ts'
import { Api } from './rpc.ts'

// The browser's entry: the page the server rendered (see server/pages.ts) comes alive in place,
// with the state it was rendered from. Only the platform is provided here: the router, and the
// client of the server's calls.

const container = document.querySelector('#app')
const state = document.querySelector('#state')

if (container !== null && state !== null) {
  // What the server wrote with serializeState, for the same component
  const rendered = JSON.parse(state.textContent) as Renderer.State
  HtmlHydrate.hydrate(App, Router.props(AppRoute), container, rendered).pipe(
    Layer.provide([
      BrowserRouter.layer({ routes: AppRoute }),
      Api.layerHttp.pipe(Layer.provide(FetchHttpClient.layer)),
    ]),
    Layer.launch,
    Effect.runFork
  )
}
