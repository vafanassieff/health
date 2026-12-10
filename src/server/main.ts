// oxlint-disable-next-line effecttsgo/node-builtin-import -- NodeHttpServer takes Node's server factory
import { createServer } from 'node:http'

import * as NodeHttpServer from '@effect/platform-node/NodeHttpServer'
import * as NodeRuntime from '@effect/platform-node/NodeRuntime'
import { Config, Layer } from 'effect'
import { HttpRouter } from 'effect/http'

import { App, Jobs } from '../app.ts'

import { Assets } from './assets.ts'
import { Routes } from './routes.ts'

// The server: the app's routes on Node's HTTP server and the background jobs, over one set of the
// app's services (one SQLite connection, the only writer). `pnpm build` first: the pages load the
// client it builds. Ctrl-C or SIGTERM stops the jobs and closes SQLite.

const Http = NodeHttpServer.layerConfig(createServer, {
  port: Config.Int('PORT').pipe(Config.withDefault(3000)),
  host: Config.String('HOST').pipe(Config.withDefault('localhost')),
})

const Server = HttpRouter.serve(Routes.pipe(Layer.provide(Assets.layerBuilt)), {
  // No line a request: the health check alone asks every few seconds
  disableLogger: true,
}).pipe(Layer.provide(Http))

Layer.mergeAll(Server, Jobs).pipe(Layer.provide(App), Layer.launch, NodeRuntime.runMain)
