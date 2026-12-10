import * as NodeHttpServer from '@effect/platform-node/NodeHttpServer'
import { Layer } from 'effect'

import { App, Jobs } from '../app.ts'

import { Assets } from './assets.ts'
import { Routes } from './routes.ts'

// `vite dev`'s server entry (see vite.config.ts): Vite answers the modules and the files of
// public/, every other request comes to these routes. Built on the first request, with the
// background jobs; an edit of the server's code builds it again.
export default Layer.mergeAll(Routes.pipe(Layer.provide(Assets.layerDev)), Jobs).pipe(
  Layer.provide(App),
  Layer.provide(NodeHttpServer.layerHttpServices)
)
